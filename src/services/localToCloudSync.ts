import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { assertNotReadOnly } from '../lib/readOnlyGuard';
import { readLocalDbSnapshot, updateLocalShopProfile, LOCAL_OFFLINE_UID } from './localOfflineStore';
import { readLocalBranches } from './branchService';
import { getLocalRestaurantSnapshot } from './restaurantService';
import { normalizeInvoiceNumberKey } from '../lib/invoiceNumbers';
import { isConcreteBranchId, MAIN_BRANCH_ID } from '../lib/branches';

import firebaseConfig from '../../firebase-applet-config.json';

export type UploadStepKind =
  | 'list'
  | 'create'
  | 'followUp'
  | 'branchDirectory'
  | 'counter'
  | 'queue'
  | 'binding';

export interface UploadFailureDetail {
  col: string;
  step: UploadStepKind;
  code: string;
}

export interface PendingFollowUpEntry {
  uid: string;
  col: string;
  id: string;
  step: 'followUp' | 'branchDirectory';
}

export interface WorkspaceBinding {
  uid: string;
  databaseId: string;
}

export type WorkspaceBindingReadResult =
  | { status: 'missing' }
  | { status: 'ok'; binding: WorkspaceBinding }
  | { status: 'error'; reason: string };

export type PendingFollowUpsReadResult =
  | { status: 'ok'; entries: PendingFollowUpEntry[] }
  | { status: 'error'; reason: string };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface UploadSyncDeps {
  storage?: StorageLike | null;
  databaseId?: string;
  getShopDoc?: (uid: string) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  listCloudIds?: (uid: string, col: string) => Promise<Set<string>>;
  listCloudInvoiceNumbers?: (uid: string, col: string) => Promise<Map<string, string>>;
  setCloudDoc?: (uid: string, col: string, id: string, data: Record<string, unknown>) => Promise<void>;
  updateCloudDoc?: (uid: string, col: string, id: string, data: Record<string, unknown>) => Promise<void>;
  updateShopCounter?: (uid: string, key: 'nextSaleSeq' | 'nextPurchaseSeq', value: number) => Promise<void>;
  readLocalSnapshot?: () => {
    shop: Record<string, unknown>;
    byCol: Record<string, Rec[]>;
  };
  renameLocalShop?: (name: string) => void;
  makeServerTimestamp?: () => unknown;
}

export interface ShopIdentityInput {
  localName: string;
  cloudName: string;
  localOwnerId?: string;
  cloudOwnerId?: string;
  localOnboardingCompleted?: boolean;
  boundUid?: string | null;
  targetUid: string;
}

export type ShopIdentityResult =
  | { ok: true; adoptCloudName: boolean }
  | { ok: false; reason: string };

export interface LocalUploadResult {
  uploaded: Record<string, number>;
  totalUploaded: number;
  failed: number;
  errors?: UploadFailureDetail[];
  skippedReason?: string;
  /** Local invoices NOT uploaded because their number already exists in the
   *  cloud under a different record. Never silently renumbered/duplicated. */
  numberConflicts?: { col: string; id: string; invoiceNumber: string; conflictingId: string }[];
}

type Rec = Record<string, unknown> & { id?: unknown };

export const PENDING_FOLLOWUPS_KEY = 'mersaa_pending_cloud_followups_v1';
export const WORKSPACE_BINDING_KEY = 'mersaa_local_cloud_binding_v1';
const ALLOWED_UNITS = ['كجم', 'جم', 'لتر', 'مل', 'صندوق', 'قطعة', 'وجبة'];

/** Collections uploaded, in dependency-safe order (sales before shifts so a
 *  sale's shiftId points at a not-yet-existing shift, which rules allow;
 *  the closed shift itself is created open then closed). */
export const UPLOAD_COLLECTIONS = [
  'branches',
  'items',
  'parties',
  'recipes',
  'sales',
  'purchases',
  'treasury',
  'cheques',
  'stocktakes',
  'batches',
  'stockMovements',
  'tables',
  'orders',
  'deliveryOrders',
  'shifts',
  'closings',
  'branchStock',
] as const;

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

/** Pure: extract a compact redacted error code without PII or raw docs. */
export function extractUploadErrorCode(error: unknown): string {
  const rawCode = (error as { code?: unknown } | null)?.code;
  if (typeof rawCode === 'string' && rawCode.trim()) {
    return rawCode.trim().slice(0, 64);
  }
  const msg = error instanceof Error ? error.message : '';
  if (msg.includes('Missing or insufficient permissions')) return 'permission-denied';
  if (msg.includes('offline') || msg.includes('unavailable')) return 'unavailable';
  return 'unknown';
}

/** Pure: only advance cloud invoice counters when zero records failed. */
export function shouldAdvanceCounters(failedCount: number): boolean {
  return failedCount === 0;
}

/** Pure: verify an existing pinned workspace binding matches the target uid + databaseId. */
export function checkWorkspaceBinding(
  existing: WorkspaceBinding | null,
  targetUid: string,
  databaseId: string,
): { ok: true } | { ok: false; reason: string } {
  if (!existing) return { ok: true };
  if (existing.uid !== targetUid || existing.databaseId !== databaseId) {
    return {
      ok: false,
      reason: 'مساحة العمل المحلية مرتبطة بحساب أو قاعدة بيانات سحابية مختلفة، فلم يتم رفع البيانات المحلية.',
    };
  }
  return { ok: true };
}

/** Pure: verify workspace binding read result, explicitly blocking when unreadable or corrupt. */
export function checkWorkspaceBindingState(
  read: WorkspaceBindingReadResult,
  targetUid: string,
  databaseId: string,
): { ok: true } | { ok: false; reason: string } {
  if (read.status === 'error') {
    return { ok: false, reason: read.reason };
  }
  if (read.status === 'missing') {
    return { ok: true };
  }
  return checkWorkspaceBinding(read.binding, targetUid, databaseId);
}

/**
 * Pure: decide whether local records belong to the target cloud shop.
 * Exact non-empty name match is allowed as before. If names differ, only
 * adopt the cloud name when the workspace identity proves it is the same shop
 * (matching pinned binding uid or matching non-local ownerId == targetUid).
 */
export function reconcileShopIdentity(input: ShopIdentityInput): ShopIdentityResult {
  const cloudName = String(input.cloudName || '').trim();
  const localName = String(input.localName || '').trim();
  const mismatchReason = `اسم المحل المحلي (${localName || 'بدون اسم'}) مختلف عن السحابي (${cloudName || 'بدون اسم'})، فلم يتم رفع البيانات المحلية.`;

  if (!cloudName) {
    return { ok: false, reason: mismatchReason };
  }
  if (localName && localName === cloudName) {
    return { ok: true, adoptCloudName: false };
  }
  const sameBoundUid = Boolean(input.boundUid && input.boundUid === input.targetUid);
  const sameOwnerId = Boolean(
    input.localOwnerId &&
      input.cloudOwnerId &&
      input.localOwnerId === input.cloudOwnerId &&
      input.localOwnerId === input.targetUid,
  );
  if (sameBoundUid || sameOwnerId) {
    return { ok: true, adoptCloudName: true };
  }
  return { ok: false, reason: mismatchReason };
}

/** Pure: add/dedupe a pending follow-up step so retries execute it even if the base doc already exists. */
export function mergePendingFollowUp(
  list: PendingFollowUpEntry[],
  entry: PendingFollowUpEntry,
): PendingFollowUpEntry[] {
  const exists = list.some(
    (e) =>
      e.uid === entry.uid &&
      e.col === entry.col &&
      e.id === entry.id &&
      e.step === entry.step,
  );
  return exists ? list : [...list, entry];
}

/** Pure: remove a pending follow-up step once it succeeds. */
export function removePendingFollowUp(
  list: PendingFollowUpEntry[],
  entry: PendingFollowUpEntry,
): PendingFollowUpEntry[] {
  return list.filter(
    (e) =>
      !(
        e.uid === entry.uid &&
        e.col === entry.col &&
        e.id === entry.id &&
        e.step === entry.step
      ),
  );
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readPendingFollowUpsState(
  storage: StorageLike | null = defaultStorage(),
): PendingFollowUpsReadResult {
  if (!storage) {
    return {
      status: 'error',
      reason: 'تعذّر الوصول إلى التخزين المحلي لقراءة قائمة خطوات الرفع المعلقة، فتم إيقاف المزامنة لحماية البيانات.',
    };
  }
  try {
    const raw = storage.getItem(PENDING_FOLLOWUPS_KEY);
    if (raw === null) return { status: 'ok', entries: [] };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return {
        status: 'error',
        reason: 'قائمة خطوات الرفع المعلقة المحفوظة محلياً غير صالحة، فتم إيقاف المزامنة لحماية البيانات.',
      };
    }
    const valid = parsed.every(
      (e): e is PendingFollowUpEntry =>
        Boolean(e) &&
        typeof e.uid === 'string' &&
        e.uid.length > 0 &&
        typeof e.col === 'string' &&
        e.col.length > 0 &&
        typeof e.id === 'string' &&
        e.id.length > 0 &&
        (e.step === 'followUp' || e.step === 'branchDirectory'),
    );
    if (!valid) {
      return {
        status: 'error',
        reason: 'قائمة خطوات الرفع المعلقة تحتوي على عنصر تالف، فتم إيقاف المزامنة لحماية البيانات.',
      };
    }
    return { status: 'ok', entries: parsed };
  } catch {
    return {
      status: 'error',
      reason: 'تعذّرت قراءة قائمة خطوات الرفع المعلقة من التخزين المحلي، فتم إيقاف المزامنة لحماية البيانات.',
    };
  }
}

export function writePendingFollowUpsChecked(
  list: PendingFollowUpEntry[],
  storage: StorageLike | null = defaultStorage(),
): { ok: true } | { ok: false; reason: string } {
  if (!storage) {
    return {
      ok: false,
      reason: 'تعذّر الوصول إلى التخزين المحلي لحفظ قائمة خطوات الرفع المعلقة، فتم إيقاف الإرسال.',
    };
  }
  try {
    if (list.length === 0) {
      storage.removeItem(PENDING_FOLLOWUPS_KEY);
      if (storage.getItem(PENDING_FOLLOWUPS_KEY) !== null) {
        return {
          ok: false,
          reason: 'تعذّر تأكيد تحديث قائمة خطوات الرفع المعلقة محلياً، فتم إيقاف الإرسال.',
        };
      }
    } else {
      const serialized = JSON.stringify(list);
      storage.setItem(PENDING_FOLLOWUPS_KEY, serialized);
      if (storage.getItem(PENDING_FOLLOWUPS_KEY) !== serialized) {
        return {
          ok: false,
          reason: 'تعذّر تأكيد حفظ قائمة خطوات الرفع المعلقة محلياً، فتم إيقاف الإرسال.',
        };
      }
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: 'رفض المتصفح حفظ قائمة خطوات الرفع المعلقة محلياً، فتم إيقاف الإرسال دون تعديل السجل الأصلي.',
    };
  }
}

export function readWorkspaceBindingState(
  storage: StorageLike | null = defaultStorage(),
): WorkspaceBindingReadResult {
  if (!storage) {
    return {
      status: 'error',
      reason: 'تعذّر الوصول إلى التخزين المحلي للتحقق من ارتباط مساحة العمل بالسحابة، فتم إيقاف المزامنة.',
    };
  }
  try {
    const raw = storage.getItem(WORKSPACE_BINDING_KEY);
    if (raw === null) return { status: 'missing' };
    const parsed = JSON.parse(raw) as Partial<WorkspaceBinding>;
    if (
      typeof parsed?.uid === 'string' &&
      parsed.uid.trim().length > 0 &&
      typeof parsed?.databaseId === 'string' &&
      parsed.databaseId.trim().length > 0
    ) {
      return { status: 'ok', binding: { uid: parsed.uid, databaseId: parsed.databaseId } };
    }
    return {
      status: 'error',
      reason: 'بيانات ارتباط مساحة العمل بالسحابة غير صالحة أو تالفة، فتم إيقاف المزامنة حتى لا تختلط البيانات.',
    };
  } catch {
    return {
      status: 'error',
      reason: 'تعذّرت قراءة ارتباط مساحة العمل بالسحابة من هذا الجهاز، فتم إيقاف المزامنة حتى لا تختلط البيانات.',
    };
  }
}

export function writeWorkspaceBindingChecked(
  binding: WorkspaceBinding,
  storage: StorageLike | null = defaultStorage(),
): { ok: true } | { ok: false; reason: string } {
  if (!storage) {
    return {
      ok: false,
      reason: 'تعذّر الوصول إلى التخزين المحلي لحفظ ارتباط مساحة العمل بالسحابة.',
    };
  }
  try {
    const serialized = JSON.stringify(binding);
    storage.setItem(WORKSPACE_BINDING_KEY, serialized);
    if (storage.getItem(WORKSPACE_BINDING_KEY) !== serialized) {
      return {
        ok: false,
        reason: 'تعذّر تأكيد حفظ ارتباط مساحة العمل بالسحابة محلياً.',
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: 'رفض المتصفح حفظ ارتباط مساحة العمل بالسحابة محلياً.',
    };
  }
}

/** Pure: local records whose id is absent from the cloud id set. */
export function planMissingRecords<T extends { id?: unknown }>(
  local: T[],
  cloudIds: ReadonlySet<string>,
): T[] {
  const seen = new Set<string>();
  const missing: T[] = [];
  for (const rec of local || []) {
    const id = typeof rec?.id === 'string' ? rec.id : '';
    if (!VALID_ID_RE.test(id) || cloudIds.has(id) || seen.has(id)) continue;
    if ((rec as Rec).isDemo === true) continue;
    seen.add(id);
    missing.push(rec);
  }
  return missing;
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (value && typeof value === 'object' && !(value instanceof Timestamp)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out;
  }
  return value;
}

/**
 * Pure-ish preparation of one local record for cloud create.
 * Returns the create payload plus an optional follow-up update (cancelled
 * invoices and closed shifts cannot be created in their final state under
 * Firestore rules, same as backup restore).
 */
export function prepareUploadDoc(
  col: string,
  record: Rec,
  uid: string,
  ts: unknown,
): { data: Record<string, unknown>; followUp?: Record<string, unknown> } {
  const { id: _id, ownerId: _owner, createdAt: _c, updatedAt: _u, ...rest } =
    stripUndefined(record) as Rec;
  const data: Record<string, unknown> = { ...rest, ownerId: uid };
  let followUp: Record<string, unknown> | undefined;

  // New cloud records always carry an explicit branch. Legacy local records
  // without one were already treated as main everywhere; make it explicit
  // instead of uploading another branchless record.
  const BRANCH_SCOPED = ['sales', 'purchases', 'treasury', 'cheques', 'stocktakes', 'batches',
    'stockMovements', 'tables', 'orders', 'deliveryOrders', 'shifts', 'closings'];
  if (BRANCH_SCOPED.includes(col) && !isConcreteBranchId(data.branchId as string)) {
    data.branchId = MAIN_BRANCH_ID;
  }

  if ((col === 'sales' || col === 'purchases') && data.status === 'ملغاة') {
    const total = Number(data.total) || 0;
    const paid = Number(data.paidAmount) || 0;
    data.status = paid >= total ? 'مكتملة' : 'آجل';
    followUp = { status: 'ملغاة', updatedAt: ts };
  }
  if (col === 'shifts' && data.status === 'مغلقة') {
    followUp = {
      status: 'مغلقة',
      closedByName: typeof data.closedByName === 'string' ? data.closedByName : '',
      closedAtIso: typeof data.closedAtIso === 'string' ? data.closedAtIso : '',
      updatedAt: ts,
    };
    data.status = 'مفتوحة';
    data.closedByName = '';
    data.closedAtIso = '';
  }
  // Legacy local sales lines may carry unknown/missing units; normalize units
  // without altering totals, payment status, or shiftId links.
  if (col === 'sales' && Array.isArray(data.items)) {
    data.items = data.items.map((line) => {
      if (!line || typeof line !== 'object') return line;
      const rec = { ...(line as Record<string, unknown>) };
      if (!ALLOWED_UNITS.includes(String(rec.unit))) {
        rec.unit = 'قطعة';
      }
      if (typeof rec.itemName === 'string') {
        rec.itemName = rec.itemName.slice(0, 120);
      }
      return rec;
    });
  }
  // Legacy local items/branchStock may carry units/values the cloud rules
  // reject; sanitize so one old record cannot fail the upload (and later
  // block invoice saves that touch the item).
  if (col === 'items' || col === 'branchStock') {
    if (!ALLOWED_UNITS.includes(String(data.unit))) data.unit = 'قطعة';
    const clampNum = (v: unknown, max: number) =>
      Math.max(0, Math.min(max, Number(v) || 0));
    data.stockQty = clampNum(data.stockQty, 1_000_000);
    data.minStock = clampNum(data.minStock, 100_000);
  }
  if (col === 'items') {
    const clampNum = (v: unknown, max: number) =>
      Math.max(0, Math.min(max, Number(v) || 0));
    data.name = String(data.name || 'صنف').slice(0, 100) || 'صنف';
    data.category = String(data.category || 'عام').slice(0, 40) || 'عام';
    data.buyPrice = clampNum(data.buyPrice, 1_000_000);
    data.sellPrice = clampNum(data.sellPrice, 1_000_000);
    if (data.openingStock !== undefined) data.openingStock = clampNum(data.openingStock, 1_000_000);
    data.active = data.active !== false;
    if (typeof data.imageUrl === 'string' && data.imageUrl.length > 45000) delete data.imageUrl;
    if (typeof data.barcode === 'string') data.barcode = data.barcode.slice(0, 64);
    // Drop unknown legacy keys the rules whitelist rejects.
    const allowed = new Set(['ownerId','name','category','unit','buyPrice','sellPrice','openingStock','stockQty','minStock','imageUrl','barcode','active','isDemo','itemKind','taxExempt','showInMenu','businessType','offerPrice','offerStartsAt','offerEndsAt']);
    for (const k of Object.keys(data)) if (!allowed.has(k)) delete data[k];
    if (data.itemKind !== undefined && !['عادي','طبق بيع','خام ومخزون'].includes(String(data.itemKind))) delete data.itemKind;
    if (data.businessType !== undefined && !['seafood','meat','poultry','grills','general','cafe'].includes(String(data.businessType))) delete data.businessType;
  }
  if (col === 'branchStock') {
    data.itemName = String(data.itemName || 'صنف').slice(0, 100) || 'صنف';
    const allowed = new Set(['ownerId','branchId','itemId','itemName','unit','stockQty','minStock']);
    for (const k of Object.keys(data)) if (!allowed.has(k)) delete data[k];
  }
  if (col === 'cheques') {
    // Drop an oversized/foreign photo rather than failing the whole upload;
    // the cheque record itself still lands (photo can be re-attached).
    if (typeof data.photoUrl === 'string' && data.photoUrl.length > 350_000) delete data.photoUrl;
    const allowed = new Set(['ownerId','branchId','direction','voucherNumber','amount','currency','bankName','chequeNumber','partyId','partyName','issueDate','dueDate','status','notes','photoUrl','clearedDate','treasuryTxId','reversalTxId']);
    for (const k of Object.keys(data)) if (!allowed.has(k)) delete data[k];
  }
  if (col === 'closings' && data.unlockedAt !== undefined) {
    data.unlockedAt = ts;
  }
  // Rules require createdAt/updatedAt == request.time on create for most
  // collections; branchStock only carries updatedAt, stockMovements and
  // treasury/closings/stocktakes only createdAt.
  if (col !== 'branchStock') data.createdAt = ts;
  if (!['stockMovements', 'treasury', 'closings', 'stocktakes'].includes(col)) {
    data.updatedAt = ts;
  }
  return { data, followUp };
}

async function cloudIds(uid: string, col: string): Promise<Set<string>> {
  const snap = await getDocsFromServer(
    query(collection(db, 'shops', uid, col), where('ownerId', '==', uid), limit(10000)),
  );
  return new Set(snap.docs.map((d) => d.id));
}

export async function uploadMissingLocalRecords(
  uid: string,
  deps?: UploadSyncDeps,
): Promise<LocalUploadResult> {
  assertNotReadOnly();
  const storage = deps && 'storage' in deps ? (deps.storage ?? null) : defaultStorage();
  const databaseId = deps?.databaseId ?? firebaseConfig.firestoreDatabaseId;
  const makeTs = deps?.makeServerTimestamp ?? (() => serverTimestamp());
  const getShopDocFn =
    deps?.getShopDoc ??
    (async (targetUid: string) => {
      const snap = await getDocFromServer(doc(db, 'shops', targetUid));
      return { exists: snap.exists(), data: () => snap.data() as Record<string, unknown> | undefined };
    });
  const listCloudIdsFn = deps?.listCloudIds ?? cloudIds;
  const listCloudInvoiceNumbersFn =
    deps?.listCloudInvoiceNumbers ??
    (deps
      ? async () => new Map<string, string>()
      : async (targetUid: string, col: string) => {
          const snap = await getDocsFromServer(
            query(collection(db, 'shops', targetUid, col), where('ownerId', '==', targetUid), limit(10000)),
          );
          const map = new Map<string, string>();
          for (const d of snap.docs) {
            const key = normalizeInvoiceNumberKey((d.data() as { invoiceNumber?: string }).invoiceNumber);
            if (key && !map.has(key)) map.set(key, d.id);
          }
          return map;
        });
  const setCloudDocFn =
    deps?.setCloudDoc ??
    (async (targetUid: string, col: string, id: string, data: Record<string, unknown>) => {
      await setDoc(doc(db, 'shops', targetUid, col, id), data);
    });
  const updateCloudDocFn =
    deps?.updateCloudDoc ??
    (async (targetUid: string, col: string, id: string, data: Record<string, unknown>) => {
      await updateDoc(doc(db, 'shops', targetUid, col, id), data);
    });
  const updateShopCounterFn =
    deps?.updateShopCounter ??
    (async (targetUid: string, key: 'nextSaleSeq' | 'nextPurchaseSeq', value: number) => {
      await updateDoc(doc(db, 'shops', targetUid), {
        [key]: value,
        updatedAt: serverTimestamp(),
      });
    });

  const renameLocalShopFn =
    deps?.renameLocalShop ??
    ((name: string) => {
      updateLocalShopProfile({ shopName: name }, undefined, { skipAudit: true });
    });

  // 1) Verify workspace binding BEFORE any cloud read or write.
  const bindingRead = readWorkspaceBindingState(storage);
  const bindingCheck = checkWorkspaceBindingState(bindingRead, uid, databaseId);
  if (!bindingCheck.ok) {
    return {
      uploaded: {},
      totalUploaded: 0,
      failed: 1,
      skippedReason: bindingCheck.reason,
      errors: [{ col: 'workspace', step: 'binding', code: 'binding-unverified' }],
    };
  }

  // 2) Verify the pending follow-up retry queue is readable BEFORE any cloud write.
  const queueRead = readPendingFollowUpsState(storage);
  if (queueRead.status === 'error') {
    return {
      uploaded: {},
      totalUploaded: 0,
      failed: 1,
      skippedReason: queueRead.reason,
      errors: [{ col: 'queue', step: 'queue', code: 'storage-read-failed' }],
    };
  }

  const snap = deps?.readLocalSnapshot
    ? deps.readLocalSnapshot()
    : (() => {
        const local = readLocalDbSnapshot();
        const rest = getLocalRestaurantSnapshot();
        return {
          shop: local.shop as unknown as Record<string, unknown>,
          byCol: {
            branches: readLocalBranches(LOCAL_OFFLINE_UID) as unknown as Rec[],
            items: local.items as unknown as Rec[],
            parties: local.parties as unknown as Rec[],
            sales: local.sales as unknown as Rec[],
            purchases: local.purchases as unknown as Rec[],
            treasury: local.treasury as unknown as Rec[],
            cheques: local.cheques as unknown as Rec[],
            stocktakes: local.stocktakes as unknown as Rec[],
            closings: local.closings as unknown as Rec[],
            branchStock: local.branchStock as unknown as Rec[],
            recipes: rest.recipes as unknown as Rec[],
            batches: rest.batches as unknown as Rec[],
            stockMovements: rest.stockMovements as unknown as Rec[],
            shifts: rest.shifts as unknown as Rec[],
            tables: rest.tables as unknown as Rec[],
            orders: rest.orders as unknown as Rec[],
            deliveryOrders: rest.deliveryOrders as unknown as Rec[],
          } as Record<string, Rec[]>,
        };
      })();
  const localByCol = snap.byCol;
  const localTotal = Object.values(localByCol).reduce((n, rows) => n + rows.length, 0);
  if (localTotal === 0) {
    return { uploaded: {}, totalUploaded: 0, failed: 0, errors: [] };
  }

  // Guard against merging a different (e.g. test) local shop into the real
  // cloud shop: match names, or adopt the cloud name only when workspace
  // identity proves it is the same shop.
  const shopSnap = await getShopDocFn(uid);
  const cloudShopData = shopSnap.data() || {};
  const cloudName = String(cloudShopData.shopName || '').trim();
  const localName = String(snap.shop.shopName || '').trim();
  const identity = reconcileShopIdentity({
    localName,
    cloudName,
    localOwnerId: typeof snap.shop.ownerId === 'string' ? snap.shop.ownerId : undefined,
    cloudOwnerId: typeof cloudShopData.ownerId === 'string' ? cloudShopData.ownerId : undefined,
    localOnboardingCompleted:
      typeof snap.shop.onboardingCompleted === 'boolean' ? snap.shop.onboardingCompleted : undefined,
    boundUid: bindingRead.status === 'ok' ? bindingRead.binding.uid : null,
    targetUid: uid,
  });
  if (!identity.ok) {
    return {
      uploaded: {},
      totalUploaded: 0,
      failed: 0,
      skippedReason: identity.reason,
    };
  }
  if (identity.adoptCloudName) {
    try {
      renameLocalShopFn(cloudName);
      snap.shop.shopName = cloudName;
    } catch (err) {
      return {
        uploaded: {},
        totalUploaded: 0,
        failed: 1,
        skippedReason: 'تعذّر تحديث اسم المحل المحلي ليطابق السحابة، فتم إيقاف الرفع لحماية البيانات.',
        errors: [{ col: 'shops', step: 'queue', code: extractUploadErrorCode(err) }],
      };
    }
  }

  const uploaded: Record<string, number> = {};
  const errors: UploadFailureDetail[] = [];
  const numberConflicts: NonNullable<LocalUploadResult['numberConflicts']> = [];
  let failed = 0;
  let pendingFollowUps = queueRead.entries;
  let abortReason: string | undefined;

  const recordFailure = (col: string, step: UploadStepKind, error: unknown) => {
    failed++;
    errors.push({ col, step, code: extractUploadErrorCode(error) });
  };
  const persistQueueOrAbort = (nextList: PendingFollowUpEntry[], col: string): boolean => {
    const res = writePendingFollowUpsChecked(nextList, storage);
    if (!res.ok) {
      failed++;
      errors.push({ col, step: 'queue', code: 'storage-write-failed' });
      abortReason = res.reason;
      return false;
    }
    pendingFollowUps = nextList;
    return true;
  };
  const hasEntry = (list: PendingFollowUpEntry[], entry: PendingFollowUpEntry) =>
    list.some(
      (e) =>
        e.uid === entry.uid &&
        e.col === entry.col &&
        e.id === entry.id &&
        e.step === entry.step,
    );

  // First retry any previously created docs whose follow-up step failed.
  const targetFollowUps = pendingFollowUps.filter((entry) => entry.uid === uid);
  for (const entry of targetFollowUps) {
    if (abortReason) break;
    const rec = (localByCol[entry.col] || []).find((r) => r?.id === entry.id);
    if (!rec) {
      const next = removePendingFollowUp(pendingFollowUps, entry);
      if (!persistQueueOrAbort(next, entry.col)) break;
      continue;
    }
    if (entry.step === 'followUp') {
      const { followUp } = prepareUploadDoc(entry.col, rec, uid, makeTs());
      if (!followUp) {
        const next = removePendingFollowUp(pendingFollowUps, entry);
        if (!persistQueueOrAbort(next, entry.col)) break;
        continue;
      }
      try {
        await updateCloudDocFn(uid, entry.col, entry.id, followUp);
        const next = removePendingFollowUp(pendingFollowUps, entry);
        if (!persistQueueOrAbort(next, entry.col)) break;
        uploaded[entry.col] = (uploaded[entry.col] || 0) + 1;
      } catch (err) {
        recordFailure(entry.col, 'followUp', err);
      }
    } else if (entry.step === 'branchDirectory') {
      try {
        await setCloudDocFn(uid, 'branchDirectory', entry.id, {
          ownerId: uid,
          name: String(rec.name || ''),
          isMain: rec.isMain === true,
          active: rec.active !== false,
          updatedAt: makeTs(),
        });
        const next = removePendingFollowUp(pendingFollowUps, entry);
        if (!persistQueueOrAbort(next, entry.col)) break;
        uploaded.branches = (uploaded.branches || 0) + 1;
      } catch (err) {
        recordFailure('branches', 'branchDirectory', err);
      }
    }
  }

  for (const col of UPLOAD_COLLECTIONS) {
    if (abortReason) break;
    const rows = localByCol[col] || [];
    if (rows.length === 0) continue;
    let existing: Set<string>;
    try {
      existing = await listCloudIdsFn(uid, col);
    } catch (err) {
      recordFailure(col, 'list', err);
      continue;
    }
    const missing = planMissingRecords(rows, existing);
    // Duplicate-number guard: a local invoice whose number already exists in
    // the cloud under a different id (e.g. issued on two devices offline) is
    // NOT uploaded and NOT renumbered silently — it is reported as a
    // conflict for the owner's approval (migration proposal).
    let cloudNumbers: Map<string, string> | null = null;
    if ((col === 'sales' || col === 'purchases') && missing.length) {
      try {
        cloudNumbers = await listCloudInvoiceNumbersFn(uid, col);
      } catch (err) {
        recordFailure(col, 'list', err);
        continue;
      }
    }
    let count = 0;
    for (const rec of missing) {
      if (abortReason) break;
      const id = rec.id as string;
      if (cloudNumbers) {
        const key = normalizeInvoiceNumberKey(rec.invoiceNumber as string);
        const holder = key ? cloudNumbers.get(key) : undefined;
        if (key && holder && holder !== id) {
          numberConflicts.push({
            col, id, invoiceNumber: String(rec.invoiceNumber), conflictingId: holder,
          });
          failed++;
          errors.push({ col, step: 'create', code: 'duplicate-invoice-number' });
          continue;
        }
        if (key && !holder) cloudNumbers.set(key, id);
      }
      const { data, followUp } = prepareUploadDoc(col, rec, uid, makeTs());

      // Persist any required follow-up steps locally BEFORE calling setDoc, so
      // even a crash or browser close right after create preserves retry state.
      const requiredEntries: PendingFollowUpEntry[] = [];
      if (followUp) requiredEntries.push({ uid, col, id, step: 'followUp' });
      if (col === 'branches') requiredEntries.push({ uid, col, id, step: 'branchDirectory' });

      const newlyAddedEntries: PendingFollowUpEntry[] = [];
      if (requiredEntries.length > 0) {
        let preList = pendingFollowUps;
        for (const entry of requiredEntries) {
          if (!hasEntry(preList, entry)) {
            newlyAddedEntries.push(entry);
            preList = mergePendingFollowUp(preList, entry);
          }
        }
        if (newlyAddedEntries.length > 0 && !persistQueueOrAbort(preList, col)) {
          break;
        }
      }

      try {
        await setCloudDocFn(uid, col, id, data);
      } catch (err) {
        // Do NOT silently strip shiftId / alter invoice meaning to force a write.
        recordFailure(col, 'create', err);
        const code = extractUploadErrorCode(err);
        const definitelyNotCommitted =
          code === 'permission-denied' ||
          code === 'invalid-argument' ||
          code === 'failed-precondition' ||
          code === 'unauthenticated' ||
          code === 'resource-exhausted';
        if (newlyAddedEntries.length > 0 && definitelyNotCommitted) {
          let reverted = pendingFollowUps;
          for (const entry of newlyAddedEntries) {
            reverted = removePendingFollowUp(reverted, entry);
          }
          if (!persistQueueOrAbort(reverted, col)) break;
        }
        continue;
      }

      let fullyCompleted = true;
      if (followUp) {
        const entry: PendingFollowUpEntry = { uid, col, id, step: 'followUp' };
        try {
          await updateCloudDocFn(uid, col, id, followUp);
          const next = removePendingFollowUp(pendingFollowUps, entry);
          if (!persistQueueOrAbort(next, col)) {
            fullyCompleted = false;
            break;
          }
        } catch (err) {
          fullyCompleted = false;
          recordFailure(col, 'followUp', err);
        }
      }
      if (col === 'branches') {
        const entry: PendingFollowUpEntry = { uid, col, id, step: 'branchDirectory' };
        // Keep the PII-free directory in step, like saveBranch does.
        try {
          await setCloudDocFn(uid, 'branchDirectory', id, {
            ownerId: uid,
            name: String(rec.name || ''),
            isMain: rec.isMain === true,
            active: rec.active !== false,
            updatedAt: makeTs(),
          });
          const next = removePendingFollowUp(pendingFollowUps, entry);
          if (!persistQueueOrAbort(next, col)) {
            fullyCompleted = false;
            break;
          }
        } catch (err) {
          fullyCompleted = false;
          recordFailure('branches', 'branchDirectory', err);
        }
      }
      if (fullyCompleted) {
        count++;
      }
    }
    if (count > 0) uploaded[col] = (uploaded[col] || 0) + count;
  }

  // Advance cloud invoice counters past the uploaded numbers so the next
  // cloud invoice cannot reuse a number that now exists in the cloud.
  // Rules allow counter-only updates of +1, so step up one by one — only
  // after every record in this run completed without failure.
  const totalUploadedBeforeCounters = Object.values(uploaded).reduce((n, v) => n + v, 0);
  if (abortReason) {
    return {
      uploaded,
      totalUploaded: totalUploadedBeforeCounters,
      failed,
      errors,
      skippedReason: abortReason,
      numberConflicts,
    };
  }
  if (shouldAdvanceCounters(failed)) {
    const cloudShop = shopSnap.data() || {};
    try {
      for (const key of ['nextSaleSeq', 'nextPurchaseSeq'] as const) {
        let current = Math.max(1, Math.round(Number(cloudShop[key]) || 1));
        const target = Math.max(current, Math.round(Number(snap.shop[key]) || 1));
        while (current < target) {
          current++;
          await updateShopCounterFn(uid, key, current);
        }
      }
    } catch (err) {
      recordFailure('shops', 'counter', err);
    }
  }

  const totalUploaded = Object.values(uploaded).reduce((n, v) => n + v, 0);
  if (!abortReason && totalUploaded > 0 && failed === 0) {
    const bindRes = writeWorkspaceBindingChecked({ uid, databaseId }, storage);
    if (!bindRes.ok) {
      failed++;
      errors.push({ col: 'workspace', step: 'binding', code: 'storage-write-failed' });
      abortReason = bindRes.reason;
    }
  }
  return {
    uploaded,
    totalUploaded,
    failed,
    errors,
    numberConflicts,
    ...(abortReason ? { skippedReason: abortReason } : {}),
  };
}
