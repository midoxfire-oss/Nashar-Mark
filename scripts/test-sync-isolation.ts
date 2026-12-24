// Fully isolated test suite (synthetic data, mocked storage, mocked Firestore, zero network).
// Run: npx tsx scripts/test-sync-isolation.ts
import { readFileSync } from 'node:fs';
import {
  checkWorkspaceBindingState,
  PENDING_FOLLOWUPS_KEY,
  readPendingFollowUpsState,
  readWorkspaceBindingState,
  reconcileShopIdentity,
  uploadMissingLocalRecords,
  WORKSPACE_BINDING_KEY,
  writePendingFollowUpsChecked,
  type StorageLike,
  type UploadSyncDeps,
} from '../src/services/localToCloudSync';
import {
  computeMarkSyncedPatch,
  computeOnlineEventPatch,
  deriveSyncPhase,
} from '../src/lib/syncState';
import {
  extractRedactedFirestoreDiagnostic,
  OperationType,
} from '../src/lib/firebase';
import { mapGoogleSignInError } from '../src/components/SignInScreen';

interface MemoryStorage extends StorageLike {
  dump(): Record<string, string>;
  raw: Map<string, string>;
}

function createMemoryStorage(
  initial: Record<string, string> = {},
  faults?: {
    throwOnGet?: (key: string) => boolean;
    throwOnSet?: (key: string) => boolean;
    throwOnRemove?: (key: string) => boolean;
  },
): MemoryStorage {
  const raw = new Map<string, string>(Object.entries(initial));
  return {
    raw,
    dump: () => Object.fromEntries(raw.entries()),
    getItem(key) {
      if (faults?.throwOnGet?.(key)) throw new Error('SecurityError: storage read blocked');
      return raw.has(key) ? raw.get(key)! : null;
    },
    setItem(key, value) {
      if (faults?.throwOnSet?.(key)) throw new Error('QuotaExceededError: storage write rejected');
      raw.set(key, value);
    },
    removeItem(key) {
      if (faults?.throwOnRemove?.(key)) throw new Error('SecurityError: storage remove rejected');
      raw.delete(key);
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
  const UID = 'synth_owner_uid';
  const DB_ID = 'synth_db_id';

  const makeSale = () => ({
    id: 'sale_synth_001',
    ownerId: 'local_offline_shop',
    branchId: 'branch_main',
    shiftId: 'shift_synth_01',
    invoiceNumber: 'INV-0001',
    customerName: 'عميل اختبار',
    customerPhone: '',
    items: [{ itemId: 'item_1', itemName: 'سمك اختبار', unit: 'كجم', qty: 2, unitPrice: 75, costPrice: 50, lineTotal: 150 }],
    subtotal: 150,
    serviceFee: 0,
    discount: 0,
    total: 150,
    totalCost: 100,
    paidAmount: 150,
    paymentMethod: 'نقدي',
    status: 'ملغاة',
    notes: '',
    invoiceDate: '2026-12-21',
  });

  // ------------------------------------------------------------------
  // 1) Queue write rejected BEFORE any cloud write
  // ------------------------------------------------------------------
  {
    const sale = makeSale();
    const originalCopy = JSON.stringify(sale);
    const storage = createMemoryStorage({}, {
      throwOnSet: (k) => k === PENDING_FOLLOWUPS_KEY,
    });
    let setCalls = 0;
    let updateCalls = 0;
    const deps: UploadSyncDeps = {
      storage,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'محل اختبار', nextSaleSeq: 1 }) }),
      listCloudIds: async () => new Set(),
      setCloudDoc: async () => { setCalls++; },
      updateCloudDoc: async () => { updateCalls++; },
      updateShopCounter: async () => {},
      readLocalSnapshot: () => ({
        shop: { shopName: 'محل اختبار', nextSaleSeq: 2, nextPurchaseSeq: 1 },
        byCol: { sales: [sale] },
      }),
    };
    const res = await uploadMissingLocalRecords(UID, deps);
    check(
      '1. queue write rejected -> aborts before cloud write, preserves original record',
      setCalls === 0 &&
        updateCalls === 0 &&
        res.failed >= 1 &&
        Boolean(res.skippedReason) &&
        res.errors?.some((e) => e.step === 'queue' && e.code === 'storage-write-failed') === true &&
        JSON.stringify(sale) === originalCopy,
      JSON.stringify({ setCalls, updateCalls, res }),
    );

    const directWrite = writePendingFollowUpsChecked(
      [{ uid: UID, col: 'sales', id: 'sale_synth_001', step: 'followUp' }],
      storage,
    );
    check(
      '1b. writePendingFollowUpsChecked never swallows QuotaExceededError',
      !directWrite.ok && directWrite.reason.length > 0,
    );
  }

  // ------------------------------------------------------------------
  // 2) Queue read error / corrupt JSON must NOT return empty list silently
  // ------------------------------------------------------------------
  {
    const unreadable = createMemoryStorage({}, { throwOnGet: (k) => k === PENDING_FOLLOWUPS_KEY });
    const corrupt = createMemoryStorage({ [PENDING_FOLLOWUPS_KEY]: '{broken-json' });
    const badShape = createMemoryStorage({ [PENDING_FOLLOWUPS_KEY]: JSON.stringify([{ bad: 1 }]) });
    let cloudCalls = 0;
    const baseDeps = (storage: StorageLike): UploadSyncDeps => ({
      storage,
      databaseId: DB_ID,
      getShopDoc: async () => { cloudCalls++; return { exists: true, data: () => ({ shopName: 'محل اختبار' }) }; },
      listCloudIds: async () => { cloudCalls++; return new Set(); },
      setCloudDoc: async () => { cloudCalls++; },
      updateCloudDoc: async () => { cloudCalls++; },
      readLocalSnapshot: () => ({
        shop: { shopName: 'محل اختبار', nextSaleSeq: 2 },
        byCol: { sales: [makeSale()] },
      }),
    });

    const r1 = await uploadMissingLocalRecords(UID, baseDeps(unreadable));
    const r2 = await uploadMissingLocalRecords(UID, baseDeps(corrupt));
    const r3 = await uploadMissingLocalRecords(UID, baseDeps(badShape));
    check(
      '2. unreadable/corrupt retry queue -> explicit error, zero cloud calls',
      readPendingFollowUpsState(unreadable).status === 'error' &&
        readPendingFollowUpsState(corrupt).status === 'error' &&
        readPendingFollowUpsState(badShape).status === 'error' &&
        cloudCalls === 0 &&
        r1.failed === 1 && r2.failed === 1 && r3.failed === 1 &&
        Boolean(r1.skippedReason && r2.skippedReason && r3.skippedReason),
      JSON.stringify({ cloudCalls, r1, r2, r3 }),
    );
  }

  // ------------------------------------------------------------------
  // 3) Binding missing vs unreadable/corrupt vs mismatched
  // ------------------------------------------------------------------
  {
    const missingStorage = createMemoryStorage();
    const unreadable = createMemoryStorage({}, { throwOnGet: (k) => k === WORKSPACE_BINDING_KEY });
    const corrupt = createMemoryStorage({ [WORKSPACE_BINDING_KEY]: 'not-json' });
    const emptyUid = createMemoryStorage({ [WORKSPACE_BINDING_KEY]: JSON.stringify({ uid: '', databaseId: DB_ID }) });
    const mismatch = createMemoryStorage({ [WORKSPACE_BINDING_KEY]: JSON.stringify({ uid: 'other_uid', databaseId: DB_ID }) });

    const sMissing = readWorkspaceBindingState(missingStorage);
    const sUnreadable = readWorkspaceBindingState(unreadable);
    const sCorrupt = readWorkspaceBindingState(corrupt);
    const sEmptyUid = readWorkspaceBindingState(emptyUid);

    let cloudCalls = 0;
    const mkDeps = (storage: StorageLike): UploadSyncDeps => ({
      storage,
      databaseId: DB_ID,
      getShopDoc: async () => { cloudCalls++; return { exists: true, data: () => ({ shopName: 'محل اختبار' }) }; },
      listCloudIds: async () => { cloudCalls++; return new Set(); },
      setCloudDoc: async () => { cloudCalls++; },
      readLocalSnapshot: () => ({
        shop: { shopName: 'محل اختبار', nextSaleSeq: 2 },
        byCol: { sales: [makeSale()] },
      }),
    });

    const uErr = await uploadMissingLocalRecords(UID, mkDeps(unreadable));
    const cErr = await uploadMissingLocalRecords(UID, mkDeps(corrupt));
    const eErr = await uploadMissingLocalRecords(UID, mkDeps(emptyUid));
    const mErr = await uploadMissingLocalRecords(UID, mkDeps(mismatch));

    check(
      '3. binding missing vs unreadable/corrupt/mismatched strictly distinguished, zero cloud calls on error',
      sMissing.status === 'missing' &&
        checkWorkspaceBindingState(sMissing, UID, DB_ID).ok &&
        sUnreadable.status === 'error' &&
        sCorrupt.status === 'error' &&
        sEmptyUid.status === 'error' &&
        !checkWorkspaceBindingState(sUnreadable, UID, DB_ID).ok &&
        cloudCalls === 0 &&
        uErr.failed === 1 && cErr.failed === 1 && eErr.failed === 1 && mErr.failed === 1 &&
        Boolean(uErr.skippedReason && cErr.skippedReason && eErr.skippedReason && mErr.skippedReason),
      JSON.stringify({ cloudCalls, sMissing, sUnreadable, sCorrupt, sEmptyUid }),
    );
  }

  // ------------------------------------------------------------------
  // 4) Partial success -> full close -> reopen -> retry follow-up only (no duplicate)
  // ------------------------------------------------------------------
  {
    const sale = makeSale();
    const originalCopy = JSON.stringify(sale);
    const fakeCloud = new Map<string, Record<string, unknown>>();
    const eventLog: string[] = [];
    let counterValue = 1;
    let createCalls = 0;
    let followUpCalls = 0;
    let failFollowUp = true;

    const storageRun1 = createMemoryStorage();
    const makeDeps = (storage: StorageLike): UploadSyncDeps => ({
      storage,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'محل اختبار', nextSaleSeq: counterValue, nextPurchaseSeq: 1 }) }),
      listCloudIds: async (_u, col) => {
        const ids = new Set<string>();
        for (const k of fakeCloud.keys()) {
          if (k.startsWith(`${col}/`)) ids.add(k.slice(col.length + 1));
        }
        return ids;
      },
      setCloudDoc: async (_u, col, id, data) => {
        const queueNow = readPendingFollowUpsState(storage);
        eventLog.push(`preCreateQueueLen:${queueNow.status === 'ok' ? queueNow.entries.length : 'ERR'}`);
        createCalls++;
        fakeCloud.set(`${col}/${id}`, { ...data });
      },
      updateCloudDoc: async (_u, col, id, data) => {
        followUpCalls++;
        if (failFollowUp) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        const prev = fakeCloud.get(`${col}/${id}`) || {};
        fakeCloud.set(`${col}/${id}`, { ...prev, ...data });
      },
      updateShopCounter: async (_u, key, value) => {
        if (key === 'nextSaleSeq') counterValue = value;
      },
      readLocalSnapshot: () => ({
        shop: { shopName: 'محل اختبار', nextSaleSeq: 2, nextPurchaseSeq: 1 },
        byCol: { sales: [sale] },
      }),
    });

    const run1 = await uploadMissingLocalRecords(UID, makeDeps(storageRun1));
    const counterAfterRun1 = counterValue;
    const persistedSnapshot = JSON.parse(JSON.stringify(storageRun1.dump())) as Record<string, string>;
    const queueAfterRun1 = readPendingFollowUpsState(storageRun1);

    // Simulate FULL browser close & reopen with fresh Storage instance from serialized JSON
    const storageRun2 = createMemoryStorage(persistedSnapshot);
    failFollowUp = false;
    const run2 = await uploadMissingLocalRecords(UID, makeDeps(storageRun2));
    const counterAfterRun2 = counterValue;
    const queueAfterRun2 = readPendingFollowUpsState(storageRun2);
    const finalCloudSale = fakeCloud.get(`sales/${sale.id}`);

    check(
      '4. partial success -> pre-persisted before setDoc -> full reopen -> retries followUp without duplicating invoice',
      eventLog[0] === 'preCreateQueueLen:1' &&
        run1.failed === 1 &&
        run1.totalUploaded === 0 &&
        counterAfterRun1 === 1 &&
        queueAfterRun1.status === 'ok' && queueAfterRun1.entries.length === 1 &&
        run2.failed === 0 &&
        run2.totalUploaded === 1 &&
        createCalls === 1 &&
        followUpCalls === 2 &&
        counterAfterRun2 === 2 &&
        queueAfterRun2.status === 'ok' && queueAfterRun2.entries.length === 0 &&
        finalCloudSale?.status === 'ملغاة' &&
        finalCloudSale?.total === 150 &&
        finalCloudSale?.branchId === 'branch_main' &&
        finalCloudSale?.shiftId === 'shift_synth_01' &&
        readWorkspaceBindingState(storageRun2).status === 'ok' &&
        JSON.stringify(sale) === originalCopy,
      JSON.stringify({ eventLog, run1, run2, createCalls, followUpCalls, counterAfterRun1, counterAfterRun2, finalCloudSale }),
    );
  }

  // ------------------------------------------------------------------
  // 5) Offline -> back online, pending vs retryable error separation, no false "synced"
  // ------------------------------------------------------------------
  {
    const offlinePhase = deriveSyncPhase({
      isLocalMode: false,
      online: false,
      lastError: null,
      uploadError: 'تعذر الرفع',
      uploadFailedCount: 1,
      pendingCount: 2,
    });
    const backOnlineWithErr = computeOnlineEventPatch({
      uploadError: 'تعذر الرفع',
      uploadFailedCount: 1,
      lastError: 'تعذر الرفع',
    });
    const backOnlinePhase = deriveSyncPhase({
      isLocalMode: false,
      online: backOnlineWithErr.online,
      lastError: backOnlineWithErr.lastError,
      uploadError: 'تعذر الرفع',
      uploadFailedCount: 1,
      pendingCount: 0,
    });
    const pendingPhase = deriveSyncPhase({
      isLocalMode: false,
      online: true,
      lastError: null,
      uploadError: null,
      uploadFailedCount: 0,
      pendingCount: 3,
    });
    const blockedBumpWithErr = computeMarkSyncedPatch(
      { isLocalMode: false, uploadError: 'تعذر الرفع', uploadFailedCount: 1, lastError: null },
      0,
      99999,
    );
    const blockedBumpWithPending = computeMarkSyncedPatch(
      { isLocalMode: false, uploadError: null, uploadFailedCount: 0, lastError: null },
      2,
      99999,
    );
    const cleanBump = computeMarkSyncedPatch(
      { isLocalMode: false, uploadError: null, uploadFailedCount: 0, lastError: null },
      0,
      99999,
    );
    const syncSrc = readFileSync('src/lib/syncState.ts', 'utf8');
    const skippedBlocksSynced =
      syncSrc.includes('if (up.skippedReason)') &&
      syncSrc.includes('throw new Error(up.skippedReason)') &&
      syncSrc.includes('if (state.uploadFailedCount > 0 || state.uploadError)');

    check(
      '5. offline->online preserves retryable error, separates pending vs failed, blocks false synced/lastSyncedAtMs',
      offlinePhase === 'offline' &&
        backOnlineWithErr.lastError === 'تعذر الرفع' &&
        backOnlinePhase === 'failed' &&
        pendingPhase === 'pending_firestore' &&
        blockedBumpWithErr === null &&
        blockedBumpWithPending === null &&
        cleanBump?.lastSyncedAtMs === 99999 &&
        skippedBlocksSynced,
    );
  }

  // ------------------------------------------------------------------
  // 6) Local-only offline persistence across full browser close (independent of cloud offline)
  // ------------------------------------------------------------------
  {
    const localPhase = deriveSyncPhase({
      isLocalMode: true,
      online: false,
      lastError: null,
      uploadError: null,
      uploadFailedCount: 0,
      pendingCount: 0,
    });
    const localNoBump = computeMarkSyncedPatch(
      { isLocalMode: true, uploadError: null, uploadFailedCount: 0, lastError: null },
      0,
      99999,
    );
    // Simulate local-only persistence with mocked global localStorage + full reload
    const storeMap = new Map<string, string>();
    const prevLS = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    const prevNav = (globalThis as unknown as { navigator?: { onLine: boolean } }).navigator;
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      get length() { return storeMap.size; },
      clear() { storeMap.clear(); },
      key(i: number) { return Array.from(storeMap.keys())[i] ?? null; },
      getItem(k: string) { return storeMap.has(k) ? storeMap.get(k)! : null; },
      setItem(k: string, v: string) { storeMap.set(k, v); },
      removeItem(k: string) { storeMap.delete(k); },
    };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: false },
    });
    try {
      const store = await import('../src/services/localOfflineStore');
      // Add an item first, then create a real synthetic local sale invoice offline
      const itemId = store.saveLocalFishItem({
        name: 'صنف محلي اصطناعي',
        category: 'أسماك',
        unit: 'كجم',
        buyPrice: 40,
        sellPrice: 60,
        stockQty: 10,
        minStock: 1,
        active: true,
        barcode: '',
      });
      const inv = store.createLocalSaleInvoice({
        customerName: 'عميل محلي',
        customerPhone: '',
        lines: [{ itemId, qty: 2, unitPrice: 60, costPrice: 40 }],
        serviceFee: 0,
        discount: 0,
        paymentMethod: 'نقدي',
        paidAmount: 120,
        notes: 'اختبار محلي معزول',
        invoiceDate: '2026-12-21',
        branchId: 'main',
      });
      // Simulate full close & reopen by reading directly from serialized localStorage JSON
      const rawJson = storeMap.get('mersaa_offline_db_v1') || '{}';
      const reloaded = JSON.parse(rawJson) as {
        shop?: { nextSaleSeq?: number };
        sales?: { id: string; total: number; branchId?: string; invoiceNumber: string }[];
      };
      const found = reloaded.sales?.find((s) => s.id === inv.saleId);
      check(
        '6. local-only mode offline persists invoice across full reopen with zero network',
        localPhase === 'local' &&
          localNoBump === null &&
          Boolean(found) &&
          found?.total === 120 &&
          found?.branchId === 'main' &&
          found?.invoiceNumber === inv.invoiceNumber &&
          (reloaded.shop?.nextSaleSeq || 0) >= 2,
        JSON.stringify({ found, seq: reloaded.shop?.nextSaleSeq, keys: Array.from(storeMap.keys()) }),
      );
    } finally {
      if (prevLS) (globalThis as unknown as { localStorage: Storage }).localStorage = prevLS;
      else delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      if (prevNav !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
      }
    }
  }

  // ------------------------------------------------------------------
  // 7) Isolated diagnostics check (permission-denied redaction & Google Sign-In error codes)
  //    NOTE: Live cloud permission rejection & live Google Auth are NOT tested against production.
  // ------------------------------------------------------------------
  {
    const d = extractRedactedFirestoreDiagnostic(
      { code: 'permission-denied', message: 'Missing or insufficient permissions' },
      OperationType.CREATE,
      'shops/REAL_UID_HIDDEN/sales/SALE_DOC_HIDDEN',
    );
    const e1 = mapGoogleSignInError({ code: 'auth/popup-blocked' });
    const e2 = mapGoogleSignInError({ code: 'auth/unauthorized-domain' });
    const e3 = mapGoogleSignInError({ code: 'auth/network-request-failed' });
    const e4 = mapGoogleSignInError({ code: 'auth/internal-error' });
    check(
      '7. isolated permission-denied redaction & Google sign-in error mapping',
      d.col === 'shops/sales' &&
        d.code === 'permission-denied' &&
        !JSON.stringify(d).includes('REAL_UID_HIDDEN') &&
        !JSON.stringify(d).includes('SALE_DOC_HIDDEN') &&
        e1.code === 'auth/popup-blocked' &&
        e2.code === 'auth/unauthorized-domain' &&
        e3.message.includes('auth/network-request-failed') &&
        e4.message.includes('auth/internal-error'),
    );
  }


  // ------------------------------------------------------------------
  // 8) Shop identity: same workspace id + stale local name syncs and
  //    renames local; different id + different custom name stays blocked
  // ------------------------------------------------------------------
  {
    const cloudName = 'محل تجريبي سحابي - اختبار مرساة';
    const mkIdentityDeps = (opts: {
      storage: StorageLike;
      localShop: Record<string, unknown>;
      renamed: string[];
      writes: { n: number };
    }): UploadSyncDeps => ({
      storage: opts.storage,
      databaseId: DB_ID,
      makeServerTimestamp: () => ({ __ts: true }),
      getShopDoc: async () => ({
        exists: true,
        data: () => ({ ownerId: UID, shopName: cloudName, nextSaleSeq: 1, nextPurchaseSeq: 1 }),
      }),
      listCloudIds: async () => new Set<string>(),
      setCloudDoc: async () => { opts.writes.n++; },
      updateCloudDoc: async () => {},
      updateShopCounter: async () => {},
      renameLocalShop: (name) => { opts.renamed.push(name); },
      readLocalSnapshot: () => ({
        shop: opts.localShop,
        byCol: { sales: [{ ...makeSale(), status: 'مكتملة' }] },
      }),
    });

    // Same workspace id (bound) + stale default local name -> sync + rename.
    const boundStorage = createMemoryStorage({
      [WORKSPACE_BINDING_KEY]: JSON.stringify({ uid: UID, databaseId: DB_ID }),
    });
    const renamed1: string[] = []; const writes1 = { n: 0 };
    const localShop1: Record<string, unknown> = {
      ownerId: 'local_offline_shop', shopName: 'Nashar', onboardingCompleted: false,
      nextSaleSeq: 2, nextPurchaseSeq: 1,
    };
    const rSame = await uploadMissingLocalRecords(UID, mkIdentityDeps({
      storage: boundStorage, localShop: localShop1, renamed: renamed1, writes: writes1,
    }));
    check(
      '8a. same workspace id + stale Nashar name -> uploads existing sale and renames local to cloud name',
      rSame.failed === 0 && rSame.totalUploaded === 1 && writes1.n === 1 &&
        renamed1.length === 1 && renamed1[0] === cloudName && localShop1.shopName === cloudName,
      JSON.stringify({ rSame, renamed1, writes1 }),
    );

    // Same owner id on both docs + different name -> adopt, pure check.
    check(
      '8b. same owner id + different name -> reconcile adopts cloud name',
      reconcileShopIdentity({
        localName: 'اسم قديم', cloudName, localOwnerId: UID, cloudOwnerId: UID,
        localOnboardingCompleted: true, boundUid: null, targetUid: UID,
      }).ok === true,
    );

    // Different id (unbound, local owner) + different custom name -> blocked, zero writes.
    const renamed2: string[] = []; const writes2 = { n: 0 };
    const rDiff = await uploadMissingLocalRecords(UID, mkIdentityDeps({
      storage: createMemoryStorage(),
      localShop: {
        ownerId: 'local_offline_shop', shopName: 'محل مختلف تمامًا',
        onboardingCompleted: true, nextSaleSeq: 2, nextPurchaseSeq: 1,
      },
      renamed: renamed2, writes: writes2,
    }));
    check(
      '8c. different id + different custom name -> blocked, zero cloud writes, no rename',
      rDiff.totalUploaded === 0 && writes2.n === 0 && renamed2.length === 0 &&
        Boolean(rDiff.skippedReason?.includes('مختلف عن السحابي')),
      JSON.stringify({ rDiff, renamed2, writes2 }),
    );
  }

  console.log(`\nSUMMARY: ${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
}

run().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
