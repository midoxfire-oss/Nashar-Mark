// Run: npx tsx scripts/test-local-restart-persistence.ts
import assert from 'node:assert/strict';

const store = new Map<string, string>();
const sessionMap = new Map<string, string>();

let dropWrites = false;
function makeStorage(map: Map<string, string>, allowDrop: boolean): Storage {
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      if (allowDrop && dropWrites) {
        // Simulate a browser/WebView that silently drops or truncates writes without throwing.
        map.set(key, '{}');
        return;
      }
      map.set(key, String(value));
    },
  };
}

Object.defineProperty(globalThis, 'localStorage', {
  value: makeStorage(store, true),
  configurable: true,
});
Object.defineProperty(globalThis, 'sessionStorage', {
  value: makeStorage(sessionMap, false),
  configurable: true,
});

// Fresh dynamic module load helper (simulates full app exit + restart).
let nonce = 0;
async function loadFreshModules() {
  nonce += 1;
  const local = await import(`../src/services/localOfflineStore.ts?r=${nonce}`);
  const rest = await import(`../src/services/restaurantService.ts?r=${nonce}`);
  const branches = await import(`../src/lib/branches.ts?r=${nonce}`);
  return { local, rest, branches };
}

const actor = { id: 'owner_1', name: 'المدير العام', role: 'مدير' as const };
const today = new Date().toISOString().slice(0, 10);

async function run() {
  // 1) Initial session: item with 2 kg, sequence starting at 33 (with INV-0032 already recorded)
  const s1 = await loadFreshModules();
  s1.local.setLocalOfflineModeEnabled(true);
  s1.branches.setActiveWriteBranchId('main');

  const itemId = s1.local.saveLocalFishItem({
    name: 'صنف اختبار الاستمرارية',
    category: 'أسماك طازجة',
    unit: 'كجم',
    buyPrice: 60,
    sellPrice: 100,
    stockQty: 2,
    minStock: 0,
    active: true,
  }, actor);

  // Seed DB to match seq=33 before INV-0033
  const seeded = JSON.parse(store.get('mersaa_offline_db_v1')!);
  seeded.shop.nextSaleSeq = 33;
  seeded.sales.push({
    id: 'sale_prev_32',
    ownerId: s1.local.LOCAL_OFFLINE_UID,
    branchId: 'main',
    invoiceNumber: 'INV-0032',
    customerId: '',
    customerName: 'عميل نقدي',
    customerPhone: '',
    items: [],
    subtotal: 0,
    serviceFee: 0,
    discount: 0,
    total: 0,
    totalCost: 0,
    paidAmount: 0,
    paymentMethod: 'نقدي',
    status: 'مكتملة',
    notes: '',
    invoiceDate: today,
  });
  store.set('mersaa_offline_db_v1', JSON.stringify(seeded));

  const shiftId = await s1.rest.openCashierShift(s1.local.LOCAL_OFFLINE_UID, {
    registerName: 'كاشير 1',
    openingFloat: 200,
    actor,
  });

  const saleRes = s1.local.createLocalSaleInvoice({
    customerName: 'عميل نقدي',
    customerPhone: '',
    lines: [{ itemId, qty: 0.75, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 75,
    notes: '',
    invoiceDate: today,
    shiftId,
    branchId: 'main',
  }, actor);

  assert.equal(saleRes.invoiceNumber, 'INV-0033', 'First sale should get INV-0033');

  const dbAfterSale = JSON.parse(store.get('mersaa_offline_db_v1')!);
  const restAfterSale = JSON.parse(store.get('mersaa_restaurant_db_v1')!);
  const openedShift = restAfterSale.shifts.find((x: { id: string }) => x.id === shiftId);
  assert.ok(openedShift, 'Opened shift must exist');

  const closed = await s1.rest.closeCashierShift(s1.local.LOCAL_OFFLINE_UID, openedShift, {
    countedCash: 275,
    varianceReason: '',
    actor,
    sales: dbAfterSale.sales,
    treasury: dbAfterSale.treasury,
  });
  assert.equal(closed.status, 'مغلقة');
  assert.equal(closed.expectedCash, 275);
  assert.equal(closed.countedCash, 275);
  assert.equal(closed.variance, 0);
  assert.equal(closed.salesCount, 1);

  // Simulate Exit Workspace (clears sessionStorage + local mode flag, then re-enters)
  sessionStorage.clear();
  s1.local.setLocalOfflineModeEnabled(false);

  // 2) Full app re-initialization (fresh module instances reading persisted localStorage)
  const s2 = await loadFreshModules();
  s2.local.setLocalOfflineModeEnabled(true);
  s2.branches.setActiveWriteBranchId('main');

  let loadedShifts: any[] = [];
  const unsubShifts = s2.rest.subscribeShifts(s2.local.LOCAL_OFFLINE_UID, (rows: any[]) => {
    loadedShifts = rows;
  });
  unsubShifts();

  const reloadedShift = loadedShifts.find((x) => x.id === shiftId);
  assert.ok(reloadedShift, 'Same shift ID must exist after restart');
  assert.equal(reloadedShift.status, 'مغلقة', 'Closed shift must remain closed after full restart');
  assert.equal(reloadedShift.expectedCash, 275);
  assert.equal(reloadedShift.countedCash, 275);
  assert.equal(reloadedShift.variance, 0);
  assert.equal(reloadedShift.salesCount, 1);

  let loadedSales: any[] = [];
  let loadedItems: any[] = [];
  const u1 = s2.local.subscribeLocalSales((rows: any[]) => { loadedSales = rows; });
  const u2 = s2.local.subscribeLocalItems((rows: any[]) => { loadedItems = rows; });
  u1();
  u2();

  const reloadedSale = loadedSales.find((x) => x.id === saleRes.saleId);
  assert.ok(reloadedSale, 'INV-0033 must survive full exit/restart');
  assert.equal(reloadedSale.invoiceNumber, 'INV-0033');
  assert.equal(reloadedSale.total, 75);
  assert.equal(reloadedSale.shiftId, shiftId);

  const reloadedItem = loadedItems.find((x) => x.id === itemId);
  assert.equal(reloadedItem.stockQty, 1.25, 'Stock must remain deducted at 1.25 kg after restart');

  const reloadedShop = s2.local.ensureLocalShopProfile();
  assert.equal(reloadedShop.nextSaleSeq, 34, 'nextSaleSeq must remain 34 after restart');

  // 3) Attempting to sell using the old closed shift ID must NOT attach to it
  const newShiftId = await s2.rest.openCashierShift(s2.local.LOCAL_OFFLINE_UID, {
    registerName: 'كاشير 1',
    openingFloat: 100,
    actor,
  });
  assert.notEqual(newShiftId, shiftId);

  const secondSale = s2.local.createLocalSaleInvoice({
    customerName: 'عميل نقدي',
    customerPhone: '',
    lines: [{ itemId, qty: 0.25, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 25,
    notes: '',
    invoiceDate: today,
    shiftId: newShiftId,
    branchId: 'main',
  }, actor);
  assert.equal(secondSale.invoiceNumber, 'INV-0034', 'Next sale must receive INV-0034');

  const staleAttachAttempt = s2.local.createLocalSaleInvoice({
    customerName: 'عميل نقدي',
    customerPhone: '',
    lines: [{ itemId, qty: 0.25, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 25,
    notes: '',
    invoiceDate: today,
    shiftId, // old closed shift!
    branchId: 'main',
  }, actor);
  assert.equal(staleAttachAttempt.invoiceNumber, 'INV-0035');
  const dbAfter3 = JSON.parse(store.get('mersaa_offline_db_v1')!);
  const detached = dbAfter3.sales.find((x: { id: string }) => x.id === staleAttachAttempt.saleId);
  assert.equal(detached.shiftId, undefined, 'Sale must not attach to a closed shift');
  assert.equal(detached.noShift, true);

  // 4) Stale shop.nextSaleSeq rollback (even if INV-0033..INV-0035 were lost from shop DB)
  const rolledBack = JSON.parse(store.get('mersaa_offline_db_v1')!);
  rolledBack.shop.nextSaleSeq = 33;
  rolledBack.sales = rolledBack.sales.filter((x: { invoiceNumber: string }) => x.invoiceNumber === 'INV-0032');
  store.set('mersaa_offline_db_v1', JSON.stringify(rolledBack));

  const s3 = await loadFreshModules();
  s3.branches.setActiveWriteBranchId('main');
  assert.equal(
    s3.local.ensureLocalShopProfile().nextSaleSeq,
    36,
    'Durable counter must repair stale nextSaleSeq forward to 36',
  );
  const afterRollbackSale = s3.local.createLocalSaleInvoice({
    customerName: 'عميل نقدي',
    customerPhone: '',
    lines: [{ itemId, qty: 0.25, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 25,
    notes: '',
    invoiceDate: today,
    shiftId: newShiftId,
    branchId: 'main',
  }, actor);
  assert.equal(afterRollbackSale.invoiceNumber, 'INV-0036', 'Must never reuse INV-0033..INV-0035');

  // 5) Missing durable counter key still derives high-water mark from existing sales
  store.delete('mersaa_invoice_counters_v1');
  const lagDb = JSON.parse(store.get('mersaa_offline_db_v1')!);
  lagDb.shop.nextSaleSeq = 10;
  store.set('mersaa_offline_db_v1', JSON.stringify(lagDb));
  const s4 = await loadFreshModules();
  assert.equal(
    s4.local.ensureLocalShopProfile().nextSaleSeq,
    37,
    'Must derive next sequence from existing INV-0036 even if durable counter key is missing',
  );

  // 6) Custom invoice number INV-0040 advances counter to 41; purchase counter behaves identically
  const customRes = s4.local.createLocalSaleInvoice({
    invoiceNumber: 'INV-0040',
    customerName: 'عميل نقدي',
    customerPhone: '',
    lines: [{ itemId, qty: 0.25, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 25,
    notes: '',
    invoiceDate: today,
    shiftId: newShiftId,
    branchId: 'main',
  }, actor);
  assert.equal(customRes.invoiceNumber, 'INV-0040');
  assert.equal(s4.local.ensureLocalShopProfile().nextSaleSeq, 41);

  const pur1 = s4.local.createLocalPurchaseInvoice({
    supplierName: 'مورد اختبار',
    supplierPhone: '',
    lines: [{ itemId, qty: 1, unitCost: 60, updateItemBuyPrice: false }],
    paymentMethod: 'نقدي',
    paidAmount: 60,
    notes: '',
    invoiceDate: today,
    branchId: 'main',
  });
  assert.equal(pur1.invoiceNumber, 'PUR-0001');
  const purLag = JSON.parse(store.get('mersaa_offline_db_v1')!);
  purLag.shop.nextPurchaseSeq = 1;
  store.set('mersaa_offline_db_v1', JSON.stringify(purLag));
  const pur2 = s4.local.createLocalPurchaseInvoice({
    supplierName: 'مورد اختبار',
    supplierPhone: '',
    lines: [{ itemId, qty: 1, unitCost: 60, updateItemBuyPrice: false }],
    paymentMethod: 'نقدي',
    paidAmount: 60,
    notes: '',
    invoiceDate: today,
    branchId: 'main',
  });
  assert.equal(pur2.invoiceNumber, 'PUR-0002');

  // 7) Silent localStorage write drop/truncation throws Arabic error instead of silently succeeding
  dropWrites = true;
  assert.throws(
    () =>
      s4.local.adjustLocalItemStock(itemId, 5, actor, { branchId: 'main' }),
    /تعذّر حفظ/,
    'saveState must throw Arabic error on silent write corruption',
  );
  await assert.rejects(
    () =>
      s4.rest.openCashierShift(s4.local.LOCAL_OFFLINE_UID, {
        registerName: 'كاشير 2',
        openingFloat: 50,
        actor,
      }),
    /تعذّر حفظ/,
    'saveRestState must throw Arabic error on silent write corruption',
  );
  dropWrites = false;

  // 8) Factory reset never rolls counters back: issued numbers (up to
  // INV-0040 here) must not be reused after a wipe.
  const seqBeforeReset = s4.local.ensureLocalShopProfile().nextSaleSeq;
  s4.local.factoryResetLocalShop();
  assert.equal(s4.local.ensureLocalShopProfile().nextSaleSeq, seqBeforeReset);
  assert.ok(seqBeforeReset > 40, 'counter stays ahead of issued INV-0040');
  const countersAfterReset = JSON.parse(store.get('mersaa_invoice_counters_v1')!);
  assert.equal(countersAfterReset.nextSaleSeq, seqBeforeReset);

  console.log('ALL PASS: local restart persistence & durable monotonic invoice counters');
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
