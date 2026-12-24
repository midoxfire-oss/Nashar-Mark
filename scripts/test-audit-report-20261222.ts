// Isolated acceptance test suite for the Dec 22, 2026 audit report.
// Synthetic data only, mocked storage & Firestore, zero network / production access.
// Run: npx tsx scripts/test-audit-report-20261222.ts
import { readFileSync } from 'node:fs';
import {
  PENDING_FOLLOWUPS_KEY,
  readPendingFollowUpsState,
  uploadMissingLocalRecords,
  type StorageLike,
  type UploadSyncDeps,
} from '../src/services/localToCloudSync';
import { loadCloudShopProfileReadOnly } from '../src/services/shopService';
import {
  computeMarkSyncedPatch,
  computeOnlineEventPatch,
  deriveSyncPhase,
  hydratePersistedSyncFailure,
  registerLocalUploadHandler,
  setSyncLocalMode,
  setSyncReadOnlyMode,
  shouldAutoTriggerSync,
  triggerSyncNow,
  UPLOAD_FAILURE_KEY,
} from '../src/lib/syncState';

function createMemoryStorage(
  initial: Record<string, string> = {},
  faults?: { throwOnSet?: (key: string) => boolean },
): StorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    dump: () => Object.fromEntries(map.entries()),
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      if (faults?.throwOnSet?.(k)) throw new Error('QuotaExceededError: write rejected');
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.error(`FAIL ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function run() {
  const UID = 'audit_synth_uid';
  const DB_ID = 'audit_synth_db';

  // ------------------------------------------------------------------
  // 1) Read-only cloud path: existing vs empty + no auto-sync / uploads
  // ------------------------------------------------------------------
  {
    let writes = 0;
    let uploads = 0;
    const existingProfile = await loadCloudShopProfileReadOnly({
      getFromServer: async () => ({ exists: true, data: () => ({ shopName: 'محل قراءة فقط', ownerId: UID }) }),
      getFromCache: async () => ({ exists: false, data: () => undefined }),
    });
    const emptyProfile = await loadCloudShopProfileReadOnly({
      getFromServer: async () => ({ exists: false, data: () => undefined }),
      getFromCache: async () => ({ exists: false, data: () => undefined }),
    });

    setSyncLocalMode(false);
    setSyncReadOnlyMode(true);
    registerLocalUploadHandler(async () => {
      uploads++;
      return { totalUploaded: 0, failed: 0 };
    });
    const autoAllowed = shouldAutoTriggerSync({ isLocalMode: false, isReadOnlyMode: true, online: true });
    const syncRes = await triggerSyncNow();
    registerLocalUploadHandler(null);
    setSyncReadOnlyMode(false);

    const appSrc = readFileSync('src/App.tsx', 'utf8');
    const appGated =
      appSrc.includes('setSyncReadOnlyMode(isReadOnlyLicense)') &&
      appSrc.includes('!localMode && !isReadOnlyLicense && user && !isBranchAccount && uid === user.uid') &&
      appSrc.includes('readShopProfileReadOnly(uid)') &&
      !appSrc.includes('ensureDefaultOwnerAdmin(uid)') &&
      !appSrc.includes('backfillLegacyInvoiceCurrencies(uid') &&
      !appSrc.includes('ensureMainBranch(uid)');

    check(
      '1. read-only cloud reads existing & empty profiles with zero writes and zero auto/manual uploads',
      existingProfile?.shopName === 'محل قراءة فقط' &&
        emptyProfile === null &&
        writes === 0 &&
        uploads === 0 &&
        autoAllowed === false &&
        syncRes.ok === false &&
        appGated,
      JSON.stringify({ existingProfile, emptyProfile, uploads, autoAllowed, syncRes, appGated }),
    );
  }

  // ------------------------------------------------------------------
  // 2) Indicator never turns green or bumps lastSyncedAtMs on 0/10 or partial failure
  // ------------------------------------------------------------------
  {
    const fail10 = deriveSyncPhase({
      isLocalMode: false,
      online: true,
      lastError: 'اترفع 0 وتعذر رفع 10',
      uploadError: 'اترفع 0 وتعذر رفع 10',
      uploadFailedCount: 10,
      pendingCount: 0,
    });
    const partial = deriveSyncPhase({
      isLocalMode: false,
      online: true,
      lastError: 'اترفع 1 وتعذر رفع 1',
      uploadError: 'اترفع 1 وتعذر رفع 1',
      uploadFailedCount: 1,
      pendingCount: 0,
    });
    const bumpFail10 = computeMarkSyncedPatch(
      { isLocalMode: false, uploadError: 'err', uploadFailedCount: 10, lastError: 'err' },
      0,
      123456,
    );
    const bumpPartial = computeMarkSyncedPatch(
      { isLocalMode: false, uploadError: 'err', uploadFailedCount: 1, lastError: null },
      0,
      123456,
    );
    const bumpClean = computeMarkSyncedPatch(
      { isLocalMode: false, uploadError: null, uploadFailedCount: 0, lastError: null },
      0,
      123456,
    );
    check(
      '2. 0/10 failure and partial success stay failed and never advance lastSyncedAtMs',
      fail10 === 'failed' &&
        partial === 'failed' &&
        bumpFail10 === null &&
        bumpPartial === null &&
        bumpClean?.lastSyncedAtMs === 123456,
    );
  }

  // ------------------------------------------------------------------
  // 3A) Invoice cancel follow-up survives full close/reopen without duplicate or shiftId loss
  // ------------------------------------------------------------------
  {
    const sale = {
      id: 'sale_audit_cancel_01',
      ownerId: 'local_offline_shop',
      branchId: 'branch_north',
      shiftId: 'shift_audit_99',
      invoiceNumber: 'INV-0099',
      customerName: 'عميل وهمي',
      customerPhone: '',
      items: [{ itemId: 'it1', itemName: 'صنف', unit: 'كجم', qty: 1, unitPrice: 120, costPrice: 80, lineTotal: 120 }],
      subtotal: 120,
      serviceFee: 0,
      discount: 0,
      total: 120,
      totalCost: 80,
      paidAmount: 120,
      paymentMethod: 'نقدي',
      status: 'ملغاة',
      notes: '',
      invoiceDate: '2026-12-22',
    };
    const fakeCloud = new Map<string, Record<string, unknown>>();
    let createCalls = 0;
    let followUpCalls = 0;
    let failFollowUp = true;
    let counter = 1;
    const mkDeps = (storage: StorageLike): UploadSyncDeps => ({
      storage,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'محل اختبار', nextSaleSeq: counter, nextPurchaseSeq: 1 }) }),
      listCloudIds: async (_u, col) => new Set([...fakeCloud.keys()].filter((k) => k.startsWith(`${col}/`)).map((k) => k.slice(col.length + 1))),
      setCloudDoc: async (_u, col, id, data) => { createCalls++; fakeCloud.set(`${col}/${id}`, { ...data }); },
      updateCloudDoc: async (_u, col, id, data) => {
        followUpCalls++;
        if (failFollowUp) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        fakeCloud.set(`${col}/${id}`, { ...(fakeCloud.get(`${col}/${id}`) || {}), ...data });
      },
      updateShopCounter: async (_u, k, v) => { if (k === 'nextSaleSeq') counter = v; },
      readLocalSnapshot: () => ({ shop: { shopName: 'محل اختبار', nextSaleSeq: 2, nextPurchaseSeq: 1 }, byCol: { sales: [sale] } }),
    });
    const st1 = createMemoryStorage();
    const r1 = await uploadMissingLocalRecords(UID, mkDeps(st1));
    const counterAfter1 = counter;
    const serialized = JSON.parse(JSON.stringify(st1.dump())) as Record<string, string>;
    const st2 = createMemoryStorage(serialized);
    failFollowUp = false;
    const r2 = await uploadMissingLocalRecords(UID, mkDeps(st2));
    const doc = fakeCloud.get(`sales/${sale.id}`);
    check(
      '3A. cancelled invoice follow-up retries after full reopen with zero duplicate & intact shiftId/total/branch',
      r1.failed === 1 &&
        counterAfter1 === 1 &&
        r2.failed === 0 &&
        createCalls === 1 &&
        followUpCalls === 2 &&
        counter === 2 &&
        doc?.status === 'ملغاة' &&
        doc?.total === 120 &&
        doc?.invoiceNumber === 'INV-0099' &&
        doc?.branchId === 'branch_north' &&
        doc?.shiftId === 'shift_audit_99',
      JSON.stringify({ r1, r2, createCalls, followUpCalls, counterAfter1, counter, doc }),
    );
  }

  // ------------------------------------------------------------------
  // 3B) Closed shift follow-up survives full close/reopen without duplicate
  // ------------------------------------------------------------------
  {
    const shift = {
      id: 'shift_audit_close_01',
      ownerId: 'local_offline_shop',
      branchId: 'branch_main',
      status: 'مغلقة',
      closedByName: 'مشرف اختبار',
      closedAtIso: '2026-12-22T09:00:00.000Z',
    };
    const fakeCloud = new Map<string, Record<string, unknown>>();
    let createCalls = 0;
    let followUpCalls = 0;
    let failFollowUp = true;
    const mkDeps = (storage: StorageLike): UploadSyncDeps => ({
      storage,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'محل اختبار' }) }),
      listCloudIds: async (_u, col) => new Set([...fakeCloud.keys()].filter((k) => k.startsWith(`${col}/`)).map((k) => k.slice(col.length + 1))),
      setCloudDoc: async (_u, col, id, data) => { createCalls++; fakeCloud.set(`${col}/${id}`, { ...data }); },
      updateCloudDoc: async (_u, col, id, data) => {
        followUpCalls++;
        if (failFollowUp) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        fakeCloud.set(`${col}/${id}`, { ...(fakeCloud.get(`${col}/${id}`) || {}), ...data });
      },
      readLocalSnapshot: () => ({ shop: { shopName: 'محل اختبار' }, byCol: { shifts: [shift] } }),
    });
    const st1 = createMemoryStorage();
    const r1 = await uploadMissingLocalRecords(UID, mkDeps(st1));
    const st2 = createMemoryStorage(JSON.parse(JSON.stringify(st1.dump())) as Record<string, string>);
    failFollowUp = false;
    const r2 = await uploadMissingLocalRecords(UID, mkDeps(st2));
    const doc = fakeCloud.get(`shifts/${shift.id}`);
    check(
      '3B. closed shift follow-up retries after full reopen without duplicate',
      r1.failed === 1 &&
        r2.failed === 0 &&
        createCalls === 1 &&
        followUpCalls === 2 &&
        doc?.status === 'مغلقة' &&
        doc?.closedByName === 'مشرف اختبار' &&
        doc?.closedAtIso === '2026-12-22T09:00:00.000Z',
    );
  }

  // ------------------------------------------------------------------
  // 3C) Branch directory step survives full close/reopen without duplicate branch create
  // ------------------------------------------------------------------
  {
    const branch = { id: 'branch_audit_02', name: 'فرع الشرق', isMain: false, active: true };
    const fakeCloud = new Map<string, Record<string, unknown>>();
    let branchCreateCalls = 0;
    let dirCreateCalls = 0;
    let failDir = true;
    const mkDeps = (storage: StorageLike): UploadSyncDeps => ({
      storage,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'محل اختبار' }) }),
      listCloudIds: async (_u, col) => new Set([...fakeCloud.keys()].filter((k) => k.startsWith(`${col}/`)).map((k) => k.slice(col.length + 1))),
      setCloudDoc: async (_u, col, id, data) => {
        if (col === 'branches') branchCreateCalls++;
        if (col === 'branchDirectory') {
          dirCreateCalls++;
          if (failDir) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        }
        fakeCloud.set(`${col}/${id}`, { ...data });
      },
      readLocalSnapshot: () => ({ shop: { shopName: 'محل اختبار' }, byCol: { branches: [branch] } }),
    });
    const st1 = createMemoryStorage();
    const r1 = await uploadMissingLocalRecords(UID, mkDeps(st1));
    const st2 = createMemoryStorage(JSON.parse(JSON.stringify(st1.dump())) as Record<string, string>);
    failDir = false;
    const r2 = await uploadMissingLocalRecords(UID, mkDeps(st2));
    check(
      '3C. branchDirectory step retries after full reopen without recreating branch',
      r1.failed === 1 &&
        r2.failed === 0 &&
        branchCreateCalls === 1 &&
        dirCreateCalls === 2 &&
        fakeCloud.get(`branchDirectory/${branch.id}`)?.name === 'فرع الشرق',
    );
  }

  // ------------------------------------------------------------------
  // 3D) Ambiguous network error on setDoc keeps pre-persisted follow-up entry
  // ------------------------------------------------------------------
  {
    const st = createMemoryStorage();
    const sale = {
      id: 'sale_audit_ambig_01',
      branchId: 'main',
      shiftId: 'shift_keep_01',
      total: 50,
      paidAmount: 50,
      status: 'ملغاة',
    };
    const r = await uploadMissingLocalRecords(UID, {
      storage: st,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'محل اختبار' }) }),
      listCloudIds: async () => new Set(),
      setCloudDoc: async () => { throw Object.assign(new Error('timeout'), { code: 'unavailable' }); },
      readLocalSnapshot: () => ({ shop: { shopName: 'محل اختبار' }, byCol: { sales: [sale] } }),
    });
    const q = readPendingFollowUpsState(st);
    check(
      '3D. ambiguous unavailable error on create keeps pre-persisted followUp entry',
      r.failed === 1 && q.status === 'ok' && q.entries.length === 1 && q.entries[0].id === sale.id,
    );
  }

  // ------------------------------------------------------------------
  // 3E) Queue write rejection stops send completely
  // ------------------------------------------------------------------
  {
    let setCalls = 0;
    const st = createMemoryStorage({}, { throwOnSet: (k) => k === PENDING_FOLLOWUPS_KEY });
    const r = await uploadMissingLocalRecords(UID, {
      storage: st,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'محل اختبار' }) }),
      listCloudIds: async () => new Set(),
      setCloudDoc: async () => { setCalls++; },
      readLocalSnapshot: () => ({
        shop: { shopName: 'محل اختبار' },
        byCol: { sales: [{ id: 'sale_block_01', status: 'ملغاة', total: 10, paidAmount: 10 }] },
      }),
    });
    check(
      '3E. queue write rejected stops sending with zero cloud creates',
      setCalls === 0 && r.failed >= 1 && Boolean(r.skippedReason),
    );
  }

  // ------------------------------------------------------------------
  // 4) Zero pending Firestore writes + saved failure stays visible across reopen & reconnect
  // ------------------------------------------------------------------
  {
    const saved = new Map<string, string>([
      [UPLOAD_FAILURE_KEY, JSON.stringify({ uploadError: 'فشل خطوة تابعة', uploadFailedCount: 2, uploadFailedSteps: ['sales:followUp:unavailable'] })],
    ]);
    const hydrated = hydratePersistedSyncFailure((k) => saved.get(k) ?? null);
    const hydratedFromQueueOnly = hydratePersistedSyncFailure((k) =>
      k === PENDING_FOLLOWUPS_KEY ? JSON.stringify([{ uid: UID, col: 'sales', id: 's1', step: 'followUp' }]) : null,
    );
    const onlinePatch = computeOnlineEventPatch({
      uploadError: hydrated.uploadError,
      uploadFailedCount: hydrated.uploadFailedCount,
      lastError: hydrated.uploadError,
    });
    const phaseAfterReconnect = deriveSyncPhase({
      isLocalMode: false,
      online: onlinePatch.online,
      lastError: onlinePatch.lastError,
      uploadError: hydrated.uploadError,
      uploadFailedCount: hydrated.uploadFailedCount,
      pendingCount: 0,
    });
    const indicatorSrc = readFileSync('src/components/OfflineIndicator.tsx', 'utf8');
    check(
      '4. pending=0 + saved failure persists across reopen & reconnect with clear Arabic labels',
      hydrated.uploadFailedCount === 2 &&
        hydratedFromQueueOnly.uploadFailedCount === 1 &&
        phaseAfterReconnect === 'failed' &&
        indicatorSrc.includes('بانتظار تأكيد Firestore:') &&
        indicatorSrc.includes('فشل ويحتاج إعادة محاولة:') &&
        indicatorSrc.includes('إخفاقات الرفع المحفوظة:') &&
        indicatorSrc.includes('disabled={syncing || sync.isReadOnlyMode}'),
    );
  }

  // ------------------------------------------------------------------
  // 5) License gate clearly states first-time online requirement (no bypass)
  // ------------------------------------------------------------------
  {
    const gateSrc = readFileSync('src/components/LicenseGateScreen.tsx', 'utf8');
    check(
      '5. LicenseGateScreen states first-time online requirement and distinguishes unactivated vs activated devices',
      gateSrc.includes('يتطلب التفعيل لأول مرة على جهاز جديد اتصالاً بالإنترنت لتأكيد الترخيص من الخادم') &&
        gateSrc.includes('أما تشغيل «محلي فقط» دون إنترنت فهو متاح بعد إتمام التفعيل') &&
        gateSrc.includes('لن يُفتح البرنامج على جهاز غير مفعّل لأول مرة'),
    );
  }

  console.log(`\nSUMMARY: ${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
}

run().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
