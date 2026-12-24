// Isolated unit tests for sync indicator, local->cloud upload queue,
// redacted Firestore diagnostics, and Google Sign-In error mapping.
// Run: npx tsx scripts/test-incident-fixes.ts
import { readFileSync } from 'node:fs';
import {
  computeMarkSyncedPatch,
  computeOnlineEventPatch,
  deriveSyncPhase,
} from '../src/lib/syncState';
import {
  checkWorkspaceBinding,
  extractUploadErrorCode,
  mergePendingFollowUp,
  prepareUploadDoc,
  removePendingFollowUp,
  shouldAdvanceCounters,
} from '../src/services/localToCloudSync';
import { mapGoogleSignInError } from '../src/components/SignInScreen';
import {
  extractRedactedFirestoreDiagnostic,
  OperationType,
} from '../src/lib/firebase';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) {
    pass++;
    console.log('PASS', name);
  } else {
    fail++;
    console.error('FAIL', name);
  }
}

// 1) Sync indicator state transitions (prevents false green "متزامن" on 0/10)
ok(
  'deriveSyncPhase -> failed when uploadFailedCount > 0 and pendingCount === 0',
  deriveSyncPhase({
    isLocalMode: false,
    online: true,
    lastError: null,
    uploadError: null,
    uploadFailedCount: 10,
    pendingCount: 0,
  }) === 'failed',
);
ok(
  'deriveSyncPhase -> pending_firestore when pendingCount > 0 and no failure',
  deriveSyncPhase({
    isLocalMode: false,
    online: true,
    lastError: null,
    uploadError: null,
    uploadFailedCount: 0,
    pendingCount: 3,
  }) === 'pending_firestore',
);
ok(
  'deriveSyncPhase -> confirmed only when clean',
  deriveSyncPhase({
    isLocalMode: false,
    online: true,
    lastError: null,
    uploadError: null,
    uploadFailedCount: 0,
    pendingCount: 0,
  }) === 'confirmed',
);
ok(
  'markSynced refuses to clear upload failure or advance timestamp',
  computeMarkSyncedPatch(
    {
      isLocalMode: false,
      uploadError: 'اترفع 0 وتعذر 10',
      uploadFailedCount: 10,
      lastError: 'اترفع 0 وتعذر 10',
    },
    0,
    12345,
  ) === null,
);
ok(
  'markSynced confirms when clean and pending === 0',
  computeMarkSyncedPatch(
    { isLocalMode: false, uploadError: null, uploadFailedCount: 0, lastError: null },
    0,
    12345,
  )?.lastSyncedAtMs === 12345,
);
const onlineWithErr = computeOnlineEventPatch({
  uploadError: 'فشل رفع 10',
  uploadFailedCount: 10,
  lastError: 'فشل رفع 10',
});
ok(
  'online event preserves uploadError until retry succeeds',
  onlineWithErr.online === true && onlineWithErr.lastError === 'فشل رفع 10',
);
const onlineClean = computeOnlineEventPatch({
  uploadError: null,
  uploadFailedCount: 0,
  lastError: 'قديم',
});
ok(
  'online event clears transient non-upload error',
  onlineClean.online === true && onlineClean.lastError === null,
);

// 2) Local->cloud upload queue, follow-ups, counters, binding, and sales sanitize
ok(
  'extractUploadErrorCode reads explicit code and falls back safely',
  extractUploadErrorCode({ code: 'permission-denied', message: 'secret' }) === 'permission-denied' &&
    extractUploadErrorCode(new Error('Missing or insufficient permissions')) === 'permission-denied' &&
    extractUploadErrorCode(new Error('random failure')) === 'unknown',
);
ok('shouldAdvanceCounters only allows bump when failed === 0', shouldAdvanceCounters(0) && !shouldAdvanceCounters(1));
ok(
  'checkWorkspaceBinding blocks mismatched uid or databaseId',
  checkWorkspaceBinding(null, 'u1', 'db1').ok &&
    checkWorkspaceBinding({ uid: 'u1', databaseId: 'db1' }, 'u1', 'db1').ok &&
    !checkWorkspaceBinding({ uid: 'u2', databaseId: 'db1' }, 'u1', 'db1').ok &&
    !checkWorkspaceBinding({ uid: 'u1', databaseId: 'db2' }, 'u1', 'db1').ok,
);

const entry = { uid: 'u1', col: 'sales', id: 's1', step: 'followUp' as const };
const merged = mergePendingFollowUp(mergePendingFollowUp([], entry), entry);
ok('mergePendingFollowUp dedupes entries', merged.length === 1);
ok('removePendingFollowUp clears only matching entry', removePendingFollowUp(merged, entry).length === 0);

const legacySale = prepareUploadDoc(
  'sales',
  {
    id: 'sale_legacy',
    shiftId: 'sh_123',
    total: 100,
    paidAmount: 100,
    status: 'مكتملة',
    items: [{ itemName: 'سمك مشوي', unit: 'وحدة_قديمة', qty: 1 }],
  },
  'uid_1',
  { __ts: true },
);
ok(
  'legacy sale unit normalized without altering shiftId/total',
  legacySale.data.shiftId === 'sh_123' &&
    legacySale.data.total === 100 &&
    Array.isArray(legacySale.data.items) &&
    (legacySale.data.items[0] as { unit: string }).unit === 'قطعة',
);

// 3) Redacted Firestore diagnostic helper (strips document IDs / UIDs)
const diag = extractRedactedFirestoreDiagnostic(
  { code: 'permission-denied', message: 'denied' },
  OperationType.CREATE,
  'shops/secretUid123/sales/saleDoc999',
);
ok(
  'extractRedactedFirestoreDiagnostic strips doc IDs and UIDs',
  diag.op === OperationType.CREATE &&
    diag.col === 'shops/sales' &&
    diag.code === 'permission-denied',
);

// 4) Google Sign-In error code mapping
ok(
  'mapGoogleSignInError surfaces redacted auth codes explicitly',
  mapGoogleSignInError({ code: 'auth/network-request-failed' }).message.includes('auth/network-request-failed') &&
    mapGoogleSignInError({ code: 'auth/internal-error' }).message.includes('auth/internal-error') &&
    mapGoogleSignInError({ code: 'auth/cancelled-popup-request' }).code === 'auth/cancelled-popup-request' &&
    mapGoogleSignInError({ code: 'auth/too-many-requests' }).message.includes('auth/too-many-requests') &&
    mapGoogleSignInError({ code: 'auth/popup-closed-by-user' }).code === 'auth/popup-closed-by-user',
);

// 5) Static invariants across edited files
const fb = readFileSync('src/lib/firebase.ts', 'utf8');
const sync = readFileSync('src/services/localToCloudSync.ts', 'utf8');
const indicator = readFileSync('src/components/OfflineIndicator.tsx', 'utf8');
ok(
  'firebase.ts enables auto long-polling and gates testConnection',
  fb.includes('experimentalAutoDetectLongPolling: true') &&
    fb.includes('isLocalOnlyPreference()') &&
    fb.includes('auth.authStateReady()') &&
    fb.includes('cacheSizeBytes: 50 * 1024 * 1024') &&
    !fb.includes('clearPersistence'),
);
const uploadBody = sync.slice(sync.indexOf('export async function uploadMissingLocalRecords'));
ok(
  'localToCloudSync.ts upload loop has no bare catch and no silent shiftId strip',
  !uploadBody.includes('catch {') &&
    !sync.includes('delete retry.shiftId') &&
    sync.includes('if (fullyCompleted)') &&
    sync.includes('if (shouldAdvanceCounters(failed))'),
);
ok(
  'OfflineIndicator separates failed/pending/confirmed states',
  indicator.includes('فشل محفوظ') &&
    indicator.includes('بانتظار التأكيد') &&
    indicator.includes('مؤكد بالكامل') &&
    indicator.includes('إخفاقات الرفع المحفوظة:'),
);

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
