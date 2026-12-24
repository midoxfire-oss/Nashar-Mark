import { useEffect, useState } from 'react';
import { waitForPendingWrites } from 'firebase/firestore';
import { db } from './firebase';
import {
  isSyncConfirmationDue,
  parseSyncIntervalMode,
  type SyncIntervalMode,
} from './syncSchedule';

export type SyncStatusKind = 'synced' | 'syncing' | 'offline' | 'local' | 'error';
export type SyncPhaseKind = 'local' | 'offline' | 'failed' | 'pending_firestore' | 'confirmed';

export interface UploadFailureSummaryItem {
  col: string;
  step: string;
  code: string;
}

export interface SyncStateSnapshot {
  online: boolean;
  isLocalMode: boolean;
  isReadOnlyMode: boolean;
  autoSyncEnabled: boolean;
  syncConfirmationDue: boolean;
  status: SyncStatusKind;
  syncPhase: SyncPhaseKind;
  lastSyncedAtMs: number | null;
  pendingCount: number;
  lastError: string | null;
  uploadError: string | null;
  uploadFailedCount: number;
  uploadFailedSteps: string[];
  syncIntervalMode: SyncIntervalMode;
  /** Cloud collections currently hitting their subscription cap (older rows may be hidden). */
  capWarnings: string[];
}

const pendingBySource = new Map<string, number>();
const capWarningBySource = new Map<string, string>();

const INTERVAL_KEY = 'mersaa_sync_interval';
const LAST_SYNCED_KEY = 'mersaa_last_synced_ms';
export const UPLOAD_FAILURE_KEY = 'mersaa_sync_upload_failure_v1';
const PENDING_FOLLOWUPS_MIRROR_KEY = 'mersaa_pending_cloud_followups_v1';

interface PersistedUploadFailure {
  uploadError: string | null;
  uploadFailedCount: number;
  uploadFailedSteps: string[];
}

function readPersisted(key: string): string | null {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; }
}
function persist(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage full/blocked: setting just won't persist */ }
}
function removePersisted(key: string): void {
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); } catch { /* ignore */ }
}

/** Pure: read persisted upload failure and pending follow-up queue count for reload hydration. */
export function hydratePersistedSyncFailure(
  readItem: (key: string) => string | null,
): PersistedUploadFailure {
  let uploadError: string | null = null;
  let uploadFailedCount = 0;
  let uploadFailedSteps: string[] = [];
  const rawFailure = readItem(UPLOAD_FAILURE_KEY);
  if (rawFailure) {
    try {
      const parsed = JSON.parse(rawFailure) as Partial<PersistedUploadFailure>;
      if (parsed && typeof parsed === 'object') {
        const count = Number(parsed.uploadFailedCount) || 0;
        if (count > 0 || (typeof parsed.uploadError === 'string' && parsed.uploadError.length > 0)) {
          uploadFailedCount = Math.max(count, parsed.uploadError ? 1 : 0);
          uploadError = typeof parsed.uploadError === 'string' && parsed.uploadError.length > 0
            ? parsed.uploadError
            : 'توجد خطوات رفع فاشلة تحتاج إعادة محاولة.';
          uploadFailedSteps = Array.isArray(parsed.uploadFailedSteps)
            ? parsed.uploadFailedSteps.filter((s): s is string => typeof s === 'string').slice(0, 8)
            : [];
        }
      }
    } catch {
      uploadFailedCount = Math.max(1, uploadFailedCount);
      uploadError = 'تعذّرت قراءة سجل أخطاء الرفع المحفوظة محلياً وتحتاج مراجعة.';
    }
  }
  const rawQueue = readItem(PENDING_FOLLOWUPS_MIRROR_KEY);
  if (rawQueue) {
    try {
      const parsedQ = JSON.parse(rawQueue);
      if (Array.isArray(parsedQ) && parsedQ.length > 0) {
        if (parsedQ.length > uploadFailedCount) uploadFailedCount = parsedQ.length;
        if (!uploadError) {
          uploadError = `توجد ${parsedQ.length} خطوة رفع غير مكتملة تحتاج إعادة محاولة.`;
        }
      } else if (!Array.isArray(parsedQ)) {
        uploadFailedCount = Math.max(1, uploadFailedCount);
        uploadError = uploadError || 'قائمة خطوات الرفع المعلقة تالفة وتحتاج مراجعة قبل المزامنة.';
      }
    } catch {
      uploadFailedCount = Math.max(1, uploadFailedCount);
      uploadError = uploadError || 'تعذّرت قراءة قائمة خطوات الرفع المعلقة وتحتاج مراجعة.';
    }
  }
  return { uploadError, uploadFailedCount, uploadFailedSteps };
}

function persistUploadFailureState(snap: Pick<SyncStateSnapshot, 'uploadError' | 'uploadFailedCount' | 'uploadFailedSteps'>): void {
  if (snap.uploadFailedCount > 0 || snap.uploadError) {
    persist(
      UPLOAD_FAILURE_KEY,
      JSON.stringify({
        uploadError: snap.uploadError,
        uploadFailedCount: snap.uploadFailedCount,
        uploadFailedSteps: snap.uploadFailedSteps,
      }),
    );
  } else {
    removePersisted(UPLOAD_FAILURE_KEY);
  }
}

/** Pure: whether reconnect/timer/interval-change may automatically trigger sync. Explicit-only by default. */
export function shouldAutoTriggerSync(
  snap: Pick<SyncStateSnapshot, 'isLocalMode' | 'isReadOnlyMode' | 'online'> & { autoSyncEnabled?: boolean },
): boolean {
  return Boolean(snap.autoSyncEnabled) && !snap.isLocalMode && !snap.isReadOnlyMode && snap.online;
}

const persistedLastSynced = Number(readPersisted(LAST_SYNCED_KEY));
const initialFailure = hydratePersistedSyncFailure(readPersisted);
const initialOnline =
  typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
    ? navigator.onLine
    : true;

let state: SyncStateSnapshot = {
  online: initialOnline,
  isLocalMode: false,
  isReadOnlyMode: false,
  autoSyncEnabled: false,
  syncConfirmationDue: false,
  status: !initialOnline
    ? 'offline'
    : initialFailure.uploadFailedCount > 0 || initialFailure.uploadError
      ? 'error'
      : 'synced',
  syncPhase: !initialOnline
    ? 'offline'
    : initialFailure.uploadFailedCount > 0 || initialFailure.uploadError
      ? 'failed'
      : 'confirmed',
  lastSyncedAtMs: Number.isFinite(persistedLastSynced) && persistedLastSynced > 0 ? persistedLastSynced : null,
  pendingCount: 0,
  lastError: initialFailure.uploadError,
  uploadError: initialFailure.uploadError,
  uploadFailedCount: initialFailure.uploadFailedCount,
  uploadFailedSteps: initialFailure.uploadFailedSteps,
  syncIntervalMode: parseSyncIntervalMode(readPersisted(INTERVAL_KEY)),
  capWarnings: [],
};

const listeners = new Set<(snap: SyncStateSnapshot) => void>();

export function deriveSyncPhase(snap: Pick<
  SyncStateSnapshot,
  'isLocalMode' | 'online' | 'lastError' | 'uploadError' | 'uploadFailedCount' | 'pendingCount'
>): SyncPhaseKind {
  if (snap.isLocalMode) return 'local';
  if (!snap.online) return 'offline';
  if (snap.uploadFailedCount > 0 || snap.uploadError || snap.lastError) return 'failed';
  if (snap.pendingCount > 0) return 'pending_firestore';
  return 'confirmed';
}

function recomputeStatus(): SyncStatusKind {
  const phase = deriveSyncPhase(state);
  if (phase === 'local') return 'local';
  if (phase === 'offline') return 'offline';
  if (phase === 'failed') return 'error';
  if (phase === 'pending_firestore') return 'syncing';
  return 'synced';
}

/** Pure: compute state update for browser `online` event without erasing unconfirmed upload errors. */
export function computeOnlineEventPatch(
  current: Pick<SyncStateSnapshot, 'uploadError' | 'uploadFailedCount' | 'lastError'>,
): Pick<SyncStateSnapshot, 'online' | 'lastError'> {
  const hasPersistedUploadFailure = current.uploadFailedCount > 0 || Boolean(current.uploadError);
  return {
    online: true,
    lastError: hasPersistedUploadFailure ? (current.uploadError || current.lastError) : null,
  };
}

/** Pure: compute state update for `onSnapshotsInSync`; refuses to turn green or bump lastSyncedAtMs while failures remain. */
export function computeMarkSyncedPatch(
  current: Pick<SyncStateSnapshot, 'isLocalMode' | 'uploadError' | 'uploadFailedCount' | 'lastError'>,
  pendingTotal: number,
  nowMs: number,
): { lastSyncedAtMs: number; lastError: null } | null {
  if (current.isLocalMode) return null;
  if (pendingTotal > 0) return null;
  if (current.uploadFailedCount > 0 || current.uploadError || current.lastError) return null;
  return {
    lastSyncedAtMs: nowMs,
    lastError: null,
  };
}

function emit(): void {
  const syncPhase = deriveSyncPhase(state);
  const next: SyncStateSnapshot = { ...state, syncPhase, status: recomputeStatus() };
  state = next;
  listeners.forEach((cb) => cb(next));
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    state = { ...state, ...computeOnlineEventPatch(state) };
    emit();
    // Explicit-only policy: do NOT auto-upload on reconnect unless opted in.
    if (shouldAutoTriggerSync(state)) void triggerSyncNow();
  });
  // Scheduled check per chosen interval: updates advisory reminder flag only;
  // never starts uploads or writes automatically in owner cloud mode.
  window.setInterval(() => {
    if (state.isLocalMode || state.isReadOnlyMode || !state.online) return;
    const due = isSyncConfirmationDue(state.syncIntervalMode, state.lastSyncedAtMs, Date.now());
    if (due !== state.syncConfirmationDue) {
      state = { ...state, syncConfirmationDue: due };
      emit();
    }
    if (shouldAutoTriggerSync(state) && due) {
      void triggerSyncNow();
    }
  }, 60 * 1000);
  window.addEventListener('offline', () => {
    state = { ...state, online: false };
    emit();
  });
}

export function setSyncReadOnlyMode(readOnly: boolean): void {
  const nextFlag = Boolean(readOnly);
  if (state.isReadOnlyMode === nextFlag) return;
  state = { ...state, isReadOnlyMode: nextFlag };
  emit();
}

export function setSyncLocalMode(isLocal: boolean): void {
  if (isLocal) {
    pendingBySource.clear();
    capWarningBySource.clear();
  }
  const hydrated = isLocal ? null : hydratePersistedSyncFailure(readPersisted);
  state = {
    ...state,
    isLocalMode: isLocal,
    pendingCount: isLocal ? 0 : state.pendingCount,
    capWarnings: isLocal ? [] : state.capWarnings,
    lastError: isLocal ? null : (hydrated?.uploadError || state.lastError),
    uploadError: isLocal ? null : (hydrated?.uploadError ?? state.uploadError),
    uploadFailedCount: isLocal ? 0 : (hydrated?.uploadFailedCount ?? state.uploadFailedCount),
    uploadFailedSteps: isLocal ? [] : (hydrated?.uploadFailedSteps ?? state.uploadFailedSteps),
  };
  emit();
}

export function reportPendingWrites(sourceKey: string, count: number): void {
  if (state.isLocalMode) return;
  const safe = Math.max(0, Math.floor(count));
  if (safe === 0) {
    pendingBySource.delete(sourceKey);
  } else {
    pendingBySource.set(sourceKey, safe);
  }
  let total = 0;
  pendingBySource.forEach((v) => {
    total += v;
  });
  if (total !== state.pendingCount) {
    state = { ...state, pendingCount: total };
    emit();
  }
}

/** A capped cloud subscription reports here so hitting the cap is never silent. */
export function reportCapWarning(sourceKey: string, warning: string | null): void {
  if (warning) capWarningBySource.set(sourceKey, warning);
  else capWarningBySource.delete(sourceKey);
  const capWarnings = [...capWarningBySource.values()];
  if (JSON.stringify(capWarnings) !== JSON.stringify(state.capWarnings)) {
    state = { ...state, capWarnings };
    emit();
  }
}

export function resetPendingWrites(): void {
  pendingBySource.clear();
  removePersisted(UPLOAD_FAILURE_KEY);
  state = {
    ...state,
    pendingCount: 0,
    lastError: null,
    uploadError: null,
    uploadFailedCount: 0,
    uploadFailedSteps: [],
  };
  emit();
}

export function markSynced(): void {
  if (state.isReadOnlyMode || !state.online) return;
  let total = 0;
  pendingBySource.forEach((v) => {
    total += v;
  });
  const patch = computeMarkSyncedPatch(state, total, Date.now());
  if (!patch) return;
  state = {
    ...state,
    lastSyncedAtMs: patch.lastSyncedAtMs,
    lastError: patch.lastError,
    syncConfirmationDue: false,
  };
  persist(LAST_SYNCED_KEY, String(state.lastSyncedAtMs));
  emit();
}

export function markSyncError(message: string): void {
  state = { ...state, lastError: message };
  emit();
}

/**
 * Additive local→cloud upload, registered by App when signed in as the shop
 * owner in cloud mode. Kept as a registered handler so this module does not
 * import the services (which import syncState back).
 */
export type LocalUploadHandler = () => Promise<{
  totalUploaded: number;
  failed: number;
  skippedReason?: string;
  errors?: UploadFailureSummaryItem[];
  numberConflicts?: { col: string; id: string; invoiceNumber: string; conflictingId: string }[];
}>;
let localUploadHandler: LocalUploadHandler | null = null;
export function registerLocalUploadHandler(handler: LocalUploadHandler | null): void {
  localUploadHandler = handler;
}

let syncInFlight = false;

export async function triggerSyncNow(): Promise<{ ok: boolean; message: string }> {
  if (syncInFlight) return { ok: true, message: 'المزامنة جارية بالفعل.' };
  syncInFlight = true;
  try {
    return await runSyncNow();
  } finally {
    syncInFlight = false;
  }
}

async function runSyncNow(): Promise<{ ok: boolean; message: string }> {
  if (state.isLocalMode) {
    return { ok: true, message: 'البرنامج يعمل بالوضع المحلي على هذا الجهاز فقط.' };
  }
  if (state.isReadOnlyMode) {
    return { ok: false, message: 'وضع القراءة فقط — تم إيقاف الرفع والمزامنة التلقائية.' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    state = { ...state, online: false };
    emit();
    return { ok: false, message: 'لا يوجد اتصال بالإنترنت حالياً. أعد المحاولة يدوياً بعد عودة الاتصال.' };
  }

  state = { ...state, online: true, status: 'syncing', syncPhase: 'pending_firestore' };
  listeners.forEach((cb) => cb({ ...state }));

  try {
    // Upload local-only records missing from the cloud first. Flushing the
    // Firestore queue alone never moved them, yet reported success.
    let uploadNote = '';
    if (localUploadHandler) {
      const up = await localUploadHandler();
      if (up.skippedReason) {
        const steps = (up.errors || [])
          .slice(0, 8)
          .map((e) => `${e.col}:${e.step}:${e.code}`);
        state = {
          ...state,
          uploadError: up.skippedReason,
          uploadFailedCount: Math.max(1, up.failed || 0),
          uploadFailedSteps: steps,
        };
        persistUploadFailureState(state);
        throw new Error(up.skippedReason);
      } else if (up.failed > 0) {
        const steps = (up.errors || [])
          .slice(0, 8)
          .map((e) => `${e.col}:${e.step}:${e.code}`);
        const conflictNote = up.numberConflicts?.length
          ? ` تنبيه: ${up.numberConflicts.length} فاتورة لم تُرفع لأن رقمها موجود أصلاً في السحابة بسجل مختلف (${up.numberConflicts.slice(0, 5).map((c) => c.invoiceNumber).join('، ')}) — لم تُكرَّر ولم يتغير رقمها، ويلزم قرارك قبل أي إعادة ترقيم.`
          : '';
        const msg = `اترفع ${up.totalUploaded} سجل محلي للسحابة وتعذر رفع ${up.failed} سجل. حاول المزامنة تاني.${conflictNote}`;
        state = {
          ...state,
          uploadError: msg,
          uploadFailedCount: up.failed,
          uploadFailedSteps: steps,
        };
        persistUploadFailureState(state);
        throw new Error(msg);
      } else {
        state = {
          ...state,
          uploadError: null,
          uploadFailedCount: 0,
          uploadFailedSteps: [],
        };
        persistUploadFailureState(state);
        if (up.totalUploaded > 0) {
          uploadNote = ` واترفع ${up.totalUploaded} سجل كان محليًا فقط.`;
        }
      }
    }
    await Promise.race([
      waitForPendingWrites(db),
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('انتهت مهلة المزامنة، تحقق من اتصال الإنترنت.')), 8000),
      ),
    ]);
    if (state.uploadFailedCount > 0 || state.uploadError) {
      throw new Error(state.uploadError || 'تعذر تأكيد اكتمال جميع خطوات الرفع.');
    }
    pendingBySource.clear();
    state = {
      ...state,
      online: true,
      pendingCount: 0,
      lastSyncedAtMs: Date.now(),
      lastError: null,
      uploadError: null,
      uploadFailedCount: 0,
      uploadFailedSteps: [],
    };
    persistUploadFailureState(state);
    persist(LAST_SYNCED_KEY, String(state.lastSyncedAtMs));
    emit();
    return { ok: true, message: `تمت مزامنة جميع البيانات بنجاح.${uploadNote}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذرت المزامنة حالياً.';
    state = { ...state, lastError: msg };
    emit();
    return { ok: false, message: msg };
  }
}

export function setSyncIntervalMode(mode: SyncIntervalMode): void {
  persist(INTERVAL_KEY, mode);
  const due = !state.isLocalMode && !state.isReadOnlyMode && state.online
    ? isSyncConfirmationDue(mode, state.lastSyncedAtMs, Date.now())
    : false;
  state = { ...state, syncIntervalMode: mode, syncConfirmationDue: due };
  emit();
  if (shouldAutoTriggerSync(state) && due) {
    void triggerSyncNow();
  }
}

export function getSyncState(): SyncStateSnapshot {
  return state;
}

export function useSyncState(): SyncStateSnapshot {
  const [snap, setSnap] = useState<SyncStateSnapshot>(state);
  useEffect(() => {
    setSnap(state);
    listeners.add(setSnap);
    return () => {
      listeners.delete(setSnap);
    };
  }, []);
  return snap;
}
