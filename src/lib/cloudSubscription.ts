import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type QueryConstraint,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { markSyncError, reportCapWarning, reportPendingWrites } from './syncState';

export interface CloudDocRow {
  id: string;
  data: Record<string, unknown>;
  hasPendingWrites: boolean;
}

/** Comparable sort key for branch-mode client sorting. */
function sortKey(value: unknown): number | string {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value;
  const v = value as { toMillis?: () => number; seconds?: number } | null;
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  if (v && typeof v.seconds === 'number') return v.seconds * 1000;
  return '';
}

export function compareOrderValues(a: unknown, b: unknown, dir: 'asc' | 'desc'): number {
  const ka = sortKey(a);
  const kb = sortKey(b);
  const cmp =
    typeof ka === 'number' && typeof kb === 'number'
      ? ka - kb
      : String(ka).localeCompare(String(kb), 'ar');
  return dir === 'desc' ? -cmp : cmp;
}

/**
 * One capped cloud subscription with NO composite index:
 * - The collection already lives under shops/{shopId}/, so filtering
 *   where('ownerId','==',shopId) was redundant — and where+orderBy is
 *   exactly what forced 30 composite indexes. Owner/catalog queries
 *   are now orderBy-only (automatic single-field index), so the cap
 *   still keeps the newest/most relevant rows.
 * - Branch-device queries are where('branchId','==',…) only (single
 *   equality, automatic index), sorted and capped client-side. That
 *   reads the branch's full collection; correctness (newest cap)
 *   beats the old arbitrary doc-id subset.
 * - limit(cap + 1) on the ordered path: the extra row proves the cap
 *   was hit and is reported as a visible warning.
 * - Rollout fallback: until the path-based list rules are published,
 *   the primary query can be permission-denied by the old rules
 *   (which required the ownerId filter). Then fall back to the old
 *   where+orderBy query, and if its composite index is missing
 *   (failed-precondition) to the unordered capped query — the app
 *   keeps working in every combination, never an empty screen.
 */
export function subscribeCappedCollection(opts: {
  uid: string;
  col: string;
  cap: number;
  labelAr: string;
  orderField: string;
  orderDir?: 'asc' | 'desc';
  branchIdFilter?: string;
  pendingKey?: string;
  onRows: (rows: CloudDocRow[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  const { uid, col, cap, labelAr, orderField, branchIdFilter, onRows } = opts;
  const dir = opts.orderDir || 'desc';
  const pendingKey = opts.pendingKey || `cap:${col}`;
  const path = `shops/${uid}/${col}`;
  let unsub: Unsubscribe | null = null;
  let closed = false;
  // 0 = no-index primary, 1 = legacy where+orderBy, 2 = unordered legacy
  let mode = 0;

  const constraintsFor = (m: number): QueryConstraint[] => {
    if (m === 0) {
      return branchIdFilter
        ? [where('branchId', '==', branchIdFilter)]
        : [orderBy(orderField, dir), limit(cap + 1)];
    }
    const legacy: QueryConstraint[] = [where('ownerId', '==', uid)];
    if (branchIdFilter) legacy.push(where('branchId', '==', branchIdFilter));
    if (m === 1) legacy.push(orderBy(orderField, dir));
    legacy.push(limit(cap + 1));
    return legacy;
  };

  const start = () => {
    const m = mode;
    const q = query(collection(db, 'shops', uid, col), ...constraintsFor(m));
    unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        if (closed || m !== mode) return;
        let rows: CloudDocRow[] = snap.docs.map((d) => ({
          id: d.id,
          data: d.data() as Record<string, unknown>,
          hasPendingWrites: d.metadata.hasPendingWrites,
        }));
        if (m === 0 && branchIdFilter) {
          rows.sort((a, b) => compareOrderValues(a.data[orderField], b.data[orderField], dir));
        }
        const capped = rows.length > cap;
        if (capped) rows = rows.slice(0, cap);
        reportCapWarning(
          pendingKey,
          capped
            ? `${labelAr}: وصلت لحد العرض (${cap})${m === 2 ? ' وبدون ترتيب لعدم وجود فهرس' : ''}`
            : m === 2
              ? `${labelAr}: بدون ترتيب لعدم وجود فهرس سحابي`
              : null,
        );
        reportPendingWrites(
          pendingKey,
          rows.filter((r) => r.hasPendingWrites).length,
        );
        onRows(rows);
      },
      (err) => {
        if (closed || m !== mode) return;
        const code = (err as { code?: string })?.code || '';
        if (m === 0 && code.includes('permission-denied')) {
          // Old published rules still require the ownerId filter.
          mode = 1;
          if (unsub) unsub();
          start();
          return;
        }
        if (m === 1 && code.includes('failed-precondition')) {
          mode = 2;
          markSyncError(
            `قائمة «${labelAr}» تعمل بدون ترتيب لأن قواعد Firestore الجديدة غير منشورة بعد. انشر ملف القواعد مرة واحدة من Firebase Console.`,
          );
          if (unsub) unsub();
          start();
          return;
        }
        if (opts.onError) opts.onError(err);
        else handleFirestoreError(err, OperationType.LIST, path);
      },
    );
  };
  start();
  return () => {
    closed = true;
    if (unsub) unsub();
    reportPendingWrites(pendingKey, 0);
    reportCapWarning(pendingKey, null);
  };
}
