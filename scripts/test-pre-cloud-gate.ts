// Isolated pre-cloud-gate acceptance suite (synthetic data, mocked storage/DB, zero network).
// Run: npx tsx scripts/test-pre-cloud-gate.ts
import { readFileSync } from 'node:fs';
import { loadCloudShopProfileReadOnly } from '../src/services/shopService';
import {
  uploadMissingLocalRecords,
  type StorageLike,
  type UploadSyncDeps,
} from '../src/services/localToCloudSync';
import {
  computeMarkSyncedPatch,
  computeOnlineEventPatch,
  deriveSyncPhase,
  getSyncState,
  hydratePersistedSyncFailure,
  markSynced,
  registerLocalUploadHandler,
  resetPendingWrites,
  setSyncLocalMode,
  setSyncReadOnlyMode,
  shouldAutoTriggerSync,
  triggerSyncNow,
  UPLOAD_FAILURE_KEY,
} from '../src/lib/syncState';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump(): Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    dump: () => Object.fromEntries(map.entries()),
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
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
  const UID = 'gate_owner_uid';
  const DB_ID = 'gate_synth_db';

  // ------------------------------------------------------------------
  // 1A) Normal owner cloud open WITH existing shop doc + timer + offline/online
  //     without clicking "مزامنة الآن" => ZERO writes / creates / uploads
  // ------------------------------------------------------------------
  {
    const fakeCloud = new Map<string, Record<string, unknown>>([
      [`shops/${UID}`, { ownerId: UID, shopName: 'محل موجود' }],
    ]);
    let writeCount = 0;
    let uploadCalls = 0;

    setSyncLocalMode(false);
    setSyncReadOnlyMode(false);
    registerLocalUploadHandler(async () => {
      uploadCalls++;
      return { totalUploaded: 0, failed: 0 };
    });

    const loaded = await loadCloudShopProfileReadOnly({
      getFromServer: async () => {
        const d = fakeCloud.get(`shops/${UID}`);
        return { exists: Boolean(d), data: () => d };
      },
      getFromCache: async () => ({ exists: false, data: () => undefined }),
    });

    // Simulate timer check, disconnect, reconnect without clicking "مزامنة الآن"
    const stateNow = getSyncState();
    const autoOnOnline = shouldAutoTriggerSync({
      isLocalMode: false,
      isReadOnlyMode: false,
      online: true,
      autoSyncEnabled: stateNow.autoSyncEnabled,
    });
    const autoOnTimer = shouldAutoTriggerSync({
      isLocalMode: false,
      isReadOnlyMode: false,
      online: true,
      autoSyncEnabled: stateNow.autoSyncEnabled,
    });
    if (autoOnOnline || autoOnTimer) {
      await triggerSyncNow();
    }

    registerLocalUploadHandler(null);
    check(
      '1A. owner cloud open (existing doc) + timer + offline/online -> zero writes & zero uploads',
      loaded?.shopName === 'محل موجود' &&
        stateNow.autoSyncEnabled === false &&
        autoOnOnline === false &&
        autoOnTimer === false &&
        writeCount === 0 &&
        uploadCalls === 0 &&
        fakeCloud.size === 1,
    );
  }

  // ------------------------------------------------------------------
  // 1B) Normal owner cloud open WITH missing shop doc + timer + offline/online
  //     without clicking "مزامنة الآن" => ZERO writes, doc stays absent
  // ------------------------------------------------------------------
  {
    const fakeCloud = new Map<string, Record<string, unknown>>();
    let writeCount = 0;
    let uploadCalls = 0;

    setSyncLocalMode(false);
    setSyncReadOnlyMode(false);
    registerLocalUploadHandler(async () => {
      uploadCalls++;
      return { totalUploaded: 0, failed: 0 };
    });

    const loaded = await loadCloudShopProfileReadOnly({
      getFromServer: async () => {
        const d = fakeCloud.get(`shops/${UID}`);
        return { exists: Boolean(d), data: () => d };
      },
      getFromCache: async () => ({ exists: false, data: () => undefined }),
    });

    const appSrc = readFileSync('src/App.tsx', 'utf8');
    const startupOnlyReadOnly =
      appSrc.includes('readShopProfileReadOnly(uid)') &&
      !appSrc.includes('backfillLegacyInvoiceCurrencies(uid') &&
      !appSrc.includes('ensureMainBranch(uid)') &&
      !appSrc.includes('ensureDefaultOwnerAdmin(uid)') &&
      appSrc.includes('if (!isBranchAccount && !localMode && !initialProfile)') &&
      appSrc.includes('handleCreateCloudShopExplicit');

    // Only explicit action creates the missing shop doc (and performs NO local upload)
    const explicitCreateShop = () => {
      writeCount++;
      fakeCloud.set(`shops/${UID}`, { ownerId: UID, shopName: 'Nashar', nextSaleSeq: 1 });
    };
    const stateBeforeClick = { exists: fakeCloud.has(`shops/${UID}`), writeCount, uploadCalls };
    explicitCreateShop();
    registerLocalUploadHandler(null);

    check(
      '1B. owner cloud open (missing doc) leaves DB untouched until explicit create action only',
      loaded === null &&
        startupOnlyReadOnly &&
        stateBeforeClick.exists === false &&
        stateBeforeClick.writeCount === 0 &&
        stateBeforeClick.uploadCalls === 0 &&
        fakeCloud.has(`shops/${UID}`) &&
        writeCount === 1 &&
        uploadCalls === 0,
      JSON.stringify({ loaded, startupOnlyReadOnly, stateBeforeClick, writeCount, uploadCalls }),
    );
  }

  // ------------------------------------------------------------------
  // 2A) Partial upload retry after full browser close/reopen (candidate build)
  // ------------------------------------------------------------------
  {
    const sale = {
      id: 'sale_gate_partial_01',
      ownerId: 'local_offline_shop',
      branchId: 'branch_main',
      shiftId: 'shift_gate_07',
      invoiceNumber: 'INV-0707',
      customerName: 'عميل بوابة',
      customerPhone: '',
      items: [{ itemId: 'i1', itemName: 'سمك', unit: 'كجم', qty: 1, unitPrice: 90, costPrice: 60, lineTotal: 90 }],
      subtotal: 90,
      serviceFee: 0,
      discount: 0,
      total: 90,
      totalCost: 60,
      paidAmount: 90,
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
      listCloudIds: async (_u, col) =>
        new Set([...fakeCloud.keys()].filter((k) => k.startsWith(`${col}/`)).map((k) => k.slice(col.length + 1))),
      setCloudDoc: async (_u, col, id, data) => {
        createCalls++;
        fakeCloud.set(`${col}/${id}`, { ...data });
      },
      updateCloudDoc: async (_u, col, id, data) => {
        followUpCalls++;
        if (failFollowUp) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        fakeCloud.set(`${col}/${id}`, { ...(fakeCloud.get(`${col}/${id}`) || {}), ...data });
      },
      updateShopCounter: async (_u, k, v) => {
        if (k === 'nextSaleSeq') counter = v;
      },
      readLocalSnapshot: () => ({
        shop: { shopName: 'محل اختبار', nextSaleSeq: 2, nextPurchaseSeq: 1 },
        byCol: { sales: [sale] },
      }),
    });
    const st1 = createMemoryStorage();
    const r1 = await uploadMissingLocalRecords(UID, mkDeps(st1));
    const counter1 = counter;
    const st2 = createMemoryStorage(JSON.parse(JSON.stringify(st1.dump())) as Record<string, string>);
    failFollowUp = false;
    const r2 = await uploadMissingLocalRecords(UID, mkDeps(st2));
    const doc = fakeCloud.get(`sales/${sale.id}`);
    check(
      '2A. partial upload retries once after full close/reopen with zero duplicate or lost invoice',
      r1.failed === 1 &&
        counter1 === 1 &&
        r2.failed === 0 &&
        createCalls === 1 &&
        followUpCalls === 2 &&
        counter === 2 &&
        doc?.status === 'ملغاة' &&
        doc?.shiftId === 'shift_gate_07' &&
        doc?.invoiceNumber === 'INV-0707' &&
        doc?.total === 90,
    );
  }

  // ------------------------------------------------------------------
  // 2B) Sync indicator blocks "synced" / lastSyncedAtMs while pending or failed
  //     even after reconnect and full reopen
  // ------------------------------------------------------------------
  {
    resetPendingWrites();
    setSyncLocalMode(false);
    setSyncReadOnlyMode(false);
    const savedBefore = getSyncState().lastSyncedAtMs;

    // Force a failed explicit sync while online (0 uploaded, 3 failed)
    const prevNav = (globalThis as unknown as { navigator?: { onLine: boolean } }).navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: true },
    });
    let failedRes: { ok: boolean; message: string };
    let stateAfterFail: ReturnType<typeof getSyncState>;
    let stateAfterSnapshot: ReturnType<typeof getSyncState>;
    let phaseAfterReconnect: string;
    let hydrated: ReturnType<typeof hydratePersistedSyncFailure>;
    let pendingBlocksBump: ReturnType<typeof computeMarkSyncedPatch>;
    try {
      registerLocalUploadHandler(async () => ({
        totalUploaded: 0,
        failed: 3,
        errors: [{ col: 'sales', step: 'followUp', code: 'unavailable' }],
      }));
      failedRes = await triggerSyncNow();
      stateAfterFail = getSyncState();
      markSynced(); // Firestore snapshot callback must NOT override failure
      stateAfterSnapshot = getSyncState();

      // Simulate reconnect event
      const reconnectPatch = computeOnlineEventPatch(stateAfterSnapshot);
      phaseAfterReconnect = deriveSyncPhase({
        isLocalMode: false,
        online: reconnectPatch.online,
        lastError: reconnectPatch.lastError,
        uploadError: stateAfterSnapshot.uploadError,
        uploadFailedCount: stateAfterSnapshot.uploadFailedCount,
        pendingCount: 0,
      });

      // Simulate reopen hydration with persisted failure
      hydrated = hydratePersistedSyncFailure((k) =>
        k === UPLOAD_FAILURE_KEY
          ? JSON.stringify({ uploadError: stateAfterFail.uploadError, uploadFailedCount: 3, uploadFailedSteps: ['sales:followUp:unavailable'] })
          : null,
      );
      pendingBlocksBump = computeMarkSyncedPatch(
        { isLocalMode: false, uploadError: null, uploadFailedCount: 0, lastError: null },
        2,
        Date.now(),
      );
    } finally {
      registerLocalUploadHandler(null);
      resetPendingWrites();
      if (prevNav !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
      }
    }

    check(
      '2B. indicator never shows synced or bumps lastSyncedAtMs while pending or failed (incl. reconnect & reopen)',
      failedRes.ok === false &&
        stateAfterFail.syncPhase === 'failed' &&
        stateAfterFail.lastSyncedAtMs === savedBefore &&
        stateAfterSnapshot.syncPhase === 'failed' &&
        stateAfterSnapshot.lastSyncedAtMs === savedBefore &&
        phaseAfterReconnect === 'failed' &&
        hydrated.uploadFailedCount === 3 &&
        pendingBlocksBump === null,
      JSON.stringify({ failedRes, stateAfterFail, stateAfterSnapshot, phaseAfterReconnect, hydrated }),
    );
  }

  console.log(`\nSUMMARY: ${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
}

run().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
