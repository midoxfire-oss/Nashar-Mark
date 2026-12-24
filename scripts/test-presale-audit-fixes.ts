/**
 * Isolated runtime verification for the 5 pre-sale audit fixes:
 * 1. Purchase cancel refunds each payment on its actual channel & is idempotent.
 * 2. Purchase cancel rejects insufficient stock (no silent clamp to 0) and leaves state untouched.
 * 3. Backup restore fails explicitly when branch directory save fails (no swallowed error).
 * 4. Backup restore preserves branchId links on closed shifts, orders, batches, etc.
 * 5. Local backup restore is atomic (all-or-nothing) with rollback across all stores.
 */
import assert from 'node:assert/strict';

type FailConfig = {
  failSetKeys?: Set<string>;
  corruptReadKeys?: Set<string>;
  failRemoveKeys?: Set<string>;
};

const backingStore = new Map<string, string>();
let failConfig: FailConfig = {};

const mockStorage: Storage = {
  get length() {
    return backingStore.size;
  },
  clear() {
    backingStore.clear();
  },
  getItem(key: string) {
    if (failConfig.corruptReadKeys?.has(key) && backingStore.has(key)) {
      return '{"corrupted":true}';
    }
    return backingStore.has(key) ? backingStore.get(key)! : null;
  },
  key(index: number) {
    return Array.from(backingStore.keys())[index] ?? null;
  },
  removeItem(key: string) {
    if (failConfig.failRemoveKeys?.has(key)) {
      throw new Error(`Simulated removeItem failure on ${key}`);
    }
    backingStore.delete(key);
  },
  setItem(key: string, value: string) {
    if (failConfig.failSetKeys?.has(key)) {
      throw new Error(`Simulated QuotaExceededError on ${key}`);
    }
    backingStore.set(key, String(value));
  },
};

(globalThis as unknown as { localStorage: Storage }).localStorage = mockStorage;
// Minimal window mock so services behave like browser without triggering real DOM.
(globalThis as unknown as { window: Record<string, unknown> }).window = {
  localStorage: mockStorage,
  addEventListener() {},
  removeEventListener() {},
  setInterval() {
    return 0;
  },
  clearInterval() {},
};

// Dynamic imports after localStorage polyfill is installed.
const { classifyTreasuryChannel } = await import('../src/lib/taxUtils');
const { computePurchaseReversal, validatePurchaseCancelStock } = await import('../src/lib/purchaseReversal');
const localStore = await import('../src/services/localOfflineStore');
const restService = await import('../src/services/restaurantService');
const shopService = await import('../src/services/shopService');
const { readLocalBranches, LOCAL_BRANCHES_KEY } = await import('../src/services/branchService');
const { LOCAL_OFFLINE_UID } = localStore;
const { MAIN_BRANCH_ID } = await import('../src/lib/branches');

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  failConfig = {};
  backingStore.clear();
  await fn();
  passed++;
  console.log(`PASS: ${name}`);
}

function channelSummary(
  txs: ReadonlyArray<{ type: 'وارد' | 'منصرف'; amount: number; paymentMethod?: string; referenceType?: 'sale' | 'purchase' | 'party' | 'manual'; referenceId?: string; description?: string }>,
  purchaseMethodMap: Map<string, string>,
) {
  let cash = 0;
  let bank = 0;
  for (const tx of txs) {
    const ch = classifyTreasuryChannel(tx, undefined, purchaseMethodMap);
    const signed = tx.type === 'وارد' ? tx.amount : -tx.amount;
    if (ch === 'bank') bank = Math.round((bank + signed) * 100) / 100;
    else cash = Math.round((cash + signed) * 100) / 100;
  }
  return { cash, bank, total: Math.round((cash + bank) * 100) / 100 };
}

function readDbRaw() {
  const raw = backingStore.get(localStore.LOCAL_DB_KEY);
  return raw ? JSON.parse(raw) : null;
}

function readRestRaw() {
  const raw = backingStore.get(restService.LOCAL_REST_KEY);
  return raw ? JSON.parse(raw) : null;
}

// ---------- Test 1: Defect #1 (Mixed / Cash / Bank purchase cancel + idempotency) ----------
await test('1a. Pure helper: mixed 30 credit/cash + 90 bank refunds per channel & is idempotent', () => {
  const txs = [
    { type: 'منصرف' as const, amount: 30, paymentMethod: 'آجل', referenceType: 'purchase' as const, referenceId: 'p1', description: 'فاتورة مشتريات PUR-0001 - مورد' },
    { type: 'منصرف' as const, amount: 90, paymentMethod: 'تحويل بنكي', referenceType: 'purchase' as const, referenceId: 'p1', description: 'سداد آجل فاتورة PUR-0001 - مورد' },
  ];
  const rev = computePurchaseReversal({ id: 'p1', paidAmount: 120, paymentMethod: 'آجل' }, txs);
  assert.equal(rev.length, 2);
  const cashEntry = rev.find((r) => r.channel === 'cash');
  const bankEntry = rev.find((r) => r.channel === 'bank');
  assert.deepEqual(cashEntry, { amount: 30, paymentMethod: 'نقدي', channel: 'cash' });
  assert.deepEqual(bankEntry, { amount: 90, paymentMethod: 'تحويل بنكي', channel: 'bank' });

  const afterTxs = [
    ...txs,
    ...rev.map((r) => ({
      type: 'وارد' as const,
      amount: r.amount,
      paymentMethod: r.paymentMethod,
      referenceType: 'purchase' as const,
      referenceId: 'p1',
      description: `استرداد إلغاء فاتورة مشتريات PUR-0001 (${r.paymentMethod})`,
    })),
  ];
  assert.deepEqual(channelSummary(afterTxs, new Map([['p1', 'آجل']])), { cash: 0, bank: 0, total: 0 });
  // Retry yields zero refunds.
  assert.deepEqual(computePurchaseReversal({ id: 'p1', paidAmount: 120, paymentMethod: 'آجل' }, afterTxs), []);
});

await test('1b. Runtime local: cash purchase cancel reconciles cash to 0, bank 0, retry idempotent', () => {
  localStore.ensureLocalShopProfile();
  const item = localStore.saveLocalFishItem({
    name: 'سمك بلطي',
    category: 'أسماك طازجة',
    unit: 'كجم',
    buyPrice: 50,
    sellPrice: 80,
    stockQty: 0,
    minStock: 1,
    imageUrl: '',
    active: true,
  });
  const { purchaseId } = localStore.createLocalPurchaseInvoice({
    supplierName: 'مورد تجريبي',
    supplierPhone: '',
    lines: [{ itemId: item, qty: 2, unitCost: 50, updateItemBuyPrice: false }],
    paymentMethod: 'نقدي',
    paidAmount: 100,
    notes: '',
    invoiceDate: '2026-12-22',
  });
  const dbBefore = readDbRaw();
  const pur = dbBefore.purchases.find((p: { id: string }) => p.id === purchaseId);
  localStore.cancelLocalPurchaseInvoice(pur);
  const dbAfter1 = readDbRaw();
  const txCountAfter1 = dbAfter1.treasury.length;
  assert.equal(txCountAfter1, 2);
  const summary = channelSummary(dbAfter1.treasury, new Map([[purchaseId, pur.paymentMethod]]));
  assert.deepEqual(summary, { cash: 0, bank: 0, total: 0 });
  // Retry with stale active purchase object -> no duplicate refund.
  localStore.cancelLocalPurchaseInvoice(pur);
  assert.equal(readDbRaw().treasury.length, txCountAfter1);
});

await test('1c. Runtime local: bank purchase cancel reconciles bank to 0, cash 0', () => {
  localStore.ensureLocalShopProfile();
  const item = localStore.saveLocalFishItem({
    name: 'جمبري',
    category: 'أسماك طازجة',
    unit: 'كجم',
    buyPrice: 100,
    sellPrice: 150,
    stockQty: 0,
    minStock: 1,
    imageUrl: '',
    active: true,
  });
  const { purchaseId } = localStore.createLocalPurchaseInvoice({
    supplierName: 'مورد بنك',
    supplierPhone: '',
    lines: [{ itemId: item, qty: 1, unitCost: 100, updateItemBuyPrice: false }],
    paymentMethod: 'تحويل بنكي',
    paidAmount: 100,
    notes: '',
    invoiceDate: '2026-12-22',
  });
  const pur = readDbRaw().purchases.find((p: { id: string }) => p.id === purchaseId);
  localStore.cancelLocalPurchaseInvoice(pur);
  const dbAfter = readDbRaw();
  const refund = dbAfter.treasury.find((t: { category: string }) => t.category === 'استرداد');
  assert.equal(refund.paymentMethod, 'تحويل بنكي');
  assert.deepEqual(channelSummary(dbAfter.treasury, new Map([[purchaseId, pur.paymentMethod]])), {
    cash: 0,
    bank: 0,
    total: 0,
  });
});

await test('1d. Runtime local: exact audit scenario (30 initial credit/cash + 90 bank transfer) reconciles each channel to 0', () => {
  localStore.ensureLocalShopProfile();
  const item = localStore.saveLocalFishItem({
    name: 'بوري',
    category: 'أسماك طازجة',
    unit: 'كجم',
    buyPrice: 60,
    sellPrice: 90,
    stockQty: 0,
    minStock: 0,
    imageUrl: '',
    active: true,
  });
  const { purchaseId } = localStore.createLocalPurchaseInvoice({
    supplierName: 'مورد مختلط',
    supplierPhone: '',
    lines: [{ itemId: item, qty: 2, unitCost: 60, updateItemBuyPrice: false }],
    paymentMethod: 'آجل',
    paidAmount: 30,
    notes: '',
    invoiceDate: '2026-12-22',
  });
  let pur = readDbRaw().purchases.find((p: { id: string }) => p.id === purchaseId);
  localStore.payLocalPurchaseBalance(pur, 90, { paymentMethod: 'تحويل بنكي', txDate: '2026-12-22' });
  pur = readDbRaw().purchases.find((p: { id: string }) => p.id === purchaseId);
  localStore.cancelLocalPurchaseInvoice(pur);
  const dbAfter = readDbRaw();
  const refunds = dbAfter.treasury.filter((t: { category: string }) => t.category === 'استرداد');
  assert.equal(refunds.length, 2);
  assert.deepEqual(channelSummary(dbAfter.treasury, new Map([[purchaseId, pur.paymentMethod]])), {
    cash: 0,
    bank: 0,
    total: 0,
  });
  // Idempotent retry
  localStore.cancelLocalPurchaseInvoice({ ...pur, status: 'مكتملة' });
  assert.equal(readDbRaw().treasury.length, dbAfter.treasury.length);
  // Even if status were somehow forced active, computePurchaseReversal emits zero duplicates.
  assert.deepEqual(computePurchaseReversal({ ...pur, status: 'مكتملة' }, dbAfter.treasury), []);
});

// ---------- Test 2: Defect #2 (Insufficient stock blocks purchase cancel) ----------
await test('2a. Pure helper: shortage produces explicit Arabic error', () => {
  const res = validatePurchaseCancelStock([
    { itemId: 'i1', itemName: 'بوري', requiredQty: 2, availableQty: 1 },
  ]);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.shortages[0].shortage, 1);
    assert.match(res.message, /بوري/);
    assert.match(res.message, /العجز: 1/);
  }
});

await test('2b. Runtime local: buy 2, sell 1, cancel purchase is blocked with state 100% untouched', () => {
  localStore.ensureLocalShopProfile();
  const itemId = localStore.saveLocalFishItem({
    name: 'دنيس طازج',
    category: 'أسماك طازجة',
    unit: 'كجم',
    buyPrice: 100,
    sellPrice: 140,
    stockQty: 0,
    minStock: 0,
    imageUrl: '',
    active: true,
  });
  const { purchaseId } = localStore.createLocalPurchaseInvoice({
    supplierName: 'مورد أسماك',
    supplierPhone: '',
    lines: [{ itemId, qty: 2, unitCost: 100, updateItemBuyPrice: false }],
    paymentMethod: 'نقدي',
    paidAmount: 200,
    notes: '',
    invoiceDate: '2026-12-22',
  });
  localStore.createLocalSaleInvoice({
    customerName: 'عميل نقدي',
    customerPhone: '',
    lines: [{ itemId, qty: 1, unitPrice: 140 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 140,
    notes: '',
    invoiceDate: '2026-12-22',
  });

  const beforeSnap = JSON.stringify(readDbRaw());
  const pur = readDbRaw().purchases.find((p: { id: string }) => p.id === purchaseId);
  assert.throws(
    () => localStore.cancelLocalPurchaseInvoice(pur),
    /المخزون المتاح غير كافٍ.*دنيس طازج.*العجز: 1/,
  );
  // Everything remains strictly identical.
  assert.equal(JSON.stringify(readDbRaw()), beforeSnap);
  assert.equal(readDbRaw().purchases.find((p: { id: string }) => p.id === purchaseId).status, 'مكتملة');
  assert.equal(readDbRaw().items.find((i: { id: string }) => i.id === itemId).stockQty, 1);
});

await test('2c. Runtime local: unconsumed purchase of 2 cancels cleanly and deducts exact qty (2 -> 0)', () => {
  localStore.ensureLocalShopProfile();
  const itemId = localStore.saveLocalFishItem({
    name: 'قاروص',
    category: 'أسماك طازجة',
    unit: 'كجم',
    buyPrice: 120,
    sellPrice: 170,
    stockQty: 0,
    minStock: 0,
    imageUrl: '',
    active: true,
  });
  const { purchaseId } = localStore.createLocalPurchaseInvoice({
    supplierName: 'مورد',
    supplierPhone: '',
    lines: [{ itemId, qty: 2, unitCost: 120, updateItemBuyPrice: false }],
    paymentMethod: 'نقدي',
    paidAmount: 240,
    notes: '',
    invoiceDate: '2026-12-22',
  });
  const pur = readDbRaw().purchases.find((p: { id: string }) => p.id === purchaseId);
  localStore.cancelLocalPurchaseInvoice(pur);
  const after = readDbRaw();
  assert.equal(after.purchases.find((p: { id: string }) => p.id === purchaseId).status, 'ملغاة');
  assert.equal(after.items.find((i: { id: string }) => i.id === itemId).stockQty, 0);
});

// Helper to build a realistic 2-branch backup payload with closed shift & order on each branch.
function makeTwoBranchBackup() {
  return {
    version: 2,
    exportedAt: '2026-12-22T12:00:00.000Z',
    shop: {
      shopName: 'مطعم مرسى التجريبي',
      currency: 'ر.س',
      phone: '0500000000',
      address: 'الرياض',
      nextSaleSeq: 5,
      nextPurchaseSeq: 3,
      onboardingCompleted: true,
    },
    branches: [
      { id: MAIN_BRANCH_ID, ownerId: LOCAL_OFFLINE_UID, name: 'الفرع الرئيسي', code: 'MAIN', address: '', phone: '', linkedEmail: '', isMain: true, active: true },
      { id: 'br-north', ownerId: LOCAL_OFFLINE_UID, name: 'فرع الشمال', code: 'NORTH', address: 'شمال', phone: '', linkedEmail: '', isMain: false, active: true },
    ],
    items: [
      { id: 'it-1', name: 'سلمون', category: 'أسماك طازجة', unit: 'كجم', buyPrice: 80, sellPrice: 120, openingStock: 10, stockQty: 10, minStock: 1, imageUrl: '', active: true },
    ],
    branchStock: [
      { id: `${MAIN_BRANCH_ID}__it-1`, ownerId: LOCAL_OFFLINE_UID, branchId: MAIN_BRANCH_ID, itemId: 'it-1', itemName: 'سلمون', unit: 'كجم', stockQty: 10, minStock: 1 },
      { id: 'br-north__it-1', ownerId: LOCAL_OFFLINE_UID, branchId: 'br-north', itemId: 'it-1', itemName: 'سلمون', unit: 'كجم', stockQty: 7, minStock: 1 },
    ],
    parties: [],
    stocktakes: [],
    sales: [
      {
        id: 'sale-main',
        branchId: MAIN_BRANCH_ID,
        invoiceNumber: 'INV-0001',
        customerId: '',
        customerName: 'عميل رئيسي',
        customerPhone: '',
        items: [{ itemId: 'it-1', itemName: 'سلمون', unit: 'كجم', qty: 1, unitPrice: 120, unitCost: 80, lineTotal: 120, lineCost: 80 }],
        subtotal: 120,
        serviceFee: 0,
        discount: 0,
        total: 120,
        totalCost: 80,
        paidAmount: 120,
        paymentMethod: 'نقدي',
        status: 'مكتملة',
        notes: '',
        invoiceDate: '2026-12-22',
      },
      {
        id: 'sale-north',
        branchId: 'br-north',
        invoiceNumber: 'INV-0002',
        customerId: '',
        customerName: 'عميل شمال',
        customerPhone: '',
        items: [{ itemId: 'it-1', itemName: 'سلمون', unit: 'كجم', qty: 2, unitPrice: 120, unitCost: 80, lineTotal: 240, lineCost: 160 }],
        subtotal: 240,
        serviceFee: 0,
        discount: 0,
        total: 240,
        totalCost: 160,
        paidAmount: 240,
        paymentMethod: 'تحويل بنكي',
        status: 'مكتملة',
        notes: '',
        invoiceDate: '2026-12-22',
      },
    ],
    purchases: [],
    treasury: [
      { id: 'tx-1', branchId: MAIN_BRANCH_ID, type: 'وارد', category: 'مبيعات', amount: 120, description: 'بيع رئيسي', referenceType: 'sale', referenceId: 'sale-main', txDate: '2026-12-22', paymentMethod: 'نقدي', currency: 'ر.س' },
      { id: 'tx-2', branchId: 'br-north', type: 'وارد', category: 'مبيعات', amount: 240, description: 'بيع شمال', referenceType: 'sale', referenceId: 'sale-north', txDate: '2026-12-22', paymentMethod: 'تحويل بنكي', currency: 'ر.س' },
    ],
    staff: [],
    auditLogs: [],
    closings: [],
    restaurant: {
      recipes: [],
      batches: [
        { id: 'bch-north', branchId: 'br-north', itemId: 'it-1', itemName: 'سلمون', unit: 'كجم', qtyInitial: 7, qtyRemaining: 7, unitCost: 80, receivedDate: '2026-12-22', expiryDate: '', purchaseId: '', notes: '' },
      ],
      stockMovements: [
        { id: 'mov-north', branchId: 'br-north', itemId: 'it-1', itemName: 'سلمون', unit: 'كجم', kind: 'شراء', qtyDelta: 7, unitCost: 80, totalCost: 560, batchId: 'bch-north', referenceId: '', reason: '', movementDate: '2026-12-22', actorName: 'مدير' },
      ],
      shifts: [
        {
          id: 'shf-main-closed',
          branchId: MAIN_BRANCH_ID,
          registerName: 'كاشير الرئيسي',
          openedById: 'owner',
          openedByName: 'المدير',
          openedAtIso: '2026-12-22T08:00:00.000Z',
          openingFloat: 100,
          status: 'مغلقة',
          closedByName: 'المدير',
          closedAtIso: '2026-12-22T11:00:00.000Z',
          expectedCash: 220,
          countedCash: 220,
          variance: 0,
          varianceReason: '',
          salesCount: 1,
          cashSalesTotal: 120,
          bankSalesTotal: 0,
          creditSalesTotal: 0,
          totalSales: 120,
          totalTax: 0,
          totalDiscounts: 0,
          cashInOther: 0,
          cashOutOther: 0,
          shiftDate: '2026-12-22',
        },
        {
          id: 'shf-north-closed',
          branchId: 'br-north',
          registerName: 'كاشير الشمال',
          openedById: 'br-user',
          openedByName: 'مشرف الشمال',
          openedAtIso: '2026-12-22T08:30:00.000Z',
          openingFloat: 50,
          status: 'مغلقة',
          closedByName: 'مشرف الشمال',
          closedAtIso: '2026-12-22T11:30:00.000Z',
          expectedCash: 50,
          countedCash: 50,
          variance: 0,
          varianceReason: '',
          salesCount: 1,
          cashSalesTotal: 0,
          bankSalesTotal: 240,
          creditSalesTotal: 0,
          totalSales: 240,
          totalTax: 0,
          totalDiscounts: 0,
          cashInOther: 0,
          cashOutOther: 0,
          shiftDate: '2026-12-22',
        },
      ],
      tables: [
        { id: 'tbl-north', branchId: 'br-north', name: 'T1', section: 'داخلي', seats: 4, status: 'فارغة', activeOrderId: '', sortOrder: 1 },
      ],
      orders: [
        {
          id: 'ord-north',
          branchId: 'br-north',
          orderNumber: 'ORD-9',
          orderType: 'صالة',
          tableId: 'tbl-north',
          tableName: 'T1',
          status: 'مكتمل',
          kitchenStatus: 'تم التسليم',
          lines: [],
          discount: 0,
          serviceFee: 0,
          deliveryFee: 0,
          customerName: '',
          customerPhone: '',
          deliveryAddress: '',
          driverName: '',
          driverStatus: '',
          notes: '',
          openedAtIso: '2026-12-22T09:00:00.000Z',
          updatedAtIso: '2026-12-22T09:15:00.000Z',
          currentRound: 1,
          saleId: 'sale-north',
          shiftId: 'shf-north-closed',
        },
      ],
      deliveryOrders: [
        {
          id: 'dlv-north',
          branchId: 'br-north',
          platformName: 'هنقرستيشن',
          externalOrderNumber: 'H-1',
          subtotal: 100,
          commissionPercent: 10,
          commissionAmount: 10,
          netAmount: 90,
          orderDate: '2026-12-22',
          status: 'مكتمل',
          notes: '',
        },
      ],
    },
  } as unknown as Parameters<typeof shopService.restoreShopBackup>[1];
}

// ---------- Test 3 & 4: Happy path + branchId preservation + simulated reopen ----------
await test('3 & 4. Happy path restore preserves 2 branches, branchStock, closed shifts, orders, and batches branchId links', async () => {
  const backup = makeTwoBranchBackup();
  const res = await shopService.restoreShopBackup(LOCAL_OFFLINE_UID, backup);
  assert.equal(res.salesRestored, 2);
  assert.equal(res.shiftsRestored, 2);
  assert.equal(res.ordersRestored, 1);
  assert.equal(res.batchesRestored, 1);

  // Simulate full browser close/reopen by reading directly from serialized storage.
  const branches = readLocalBranches(LOCAL_OFFLINE_UID);
  assert.equal(branches.length, 2);
  assert.ok(branches.some((b) => b.id === 'br-north' && b.name === 'فرع الشمال'));

  const db = readDbRaw();
  assert.equal(db.branchStock.find((s: { branchId: string }) => s.branchId === 'br-north').stockQty, 7);
  assert.equal(db.sales.find((s: { id: string }) => s.id === 'sale-north').branchId, 'br-north');
  assert.equal(db.treasury.find((t: { id: string }) => t.id === 'tx-2').branchId, 'br-north');

  const rest = readRestRaw();
  assert.equal(rest.shifts.find((s: { id: string }) => s.id === 'shf-main-closed').branchId, MAIN_BRANCH_ID);
  assert.equal(rest.shifts.find((s: { id: string }) => s.id === 'shf-north-closed').branchId, 'br-north');
  assert.equal(rest.shifts.find((s: { id: string }) => s.id === 'shf-north-closed').status, 'مغلقة');
  assert.equal(rest.orders.find((o: { id: string }) => o.id === 'ord-north').branchId, 'br-north');
  assert.equal(rest.batches.find((b: { id: string }) => b.id === 'bch-north').branchId, 'br-north');
  assert.equal(rest.stockMovements.find((m: { id: string }) => m.id === 'mov-north').branchId, 'br-north');
  assert.equal(rest.tables.find((t: { id: string }) => t.id === 'tbl-north').branchId, 'br-north');
  assert.equal(rest.deliveryOrders.find((d: { id: string }) => d.id === 'dlv-north').branchId, 'br-north');
});

// ---------- Test 3 & 5: Fault injection on EVERY store individually (empty target) ----------
for (const failKey of [
  localStore.LOCAL_DB_KEY,
  LOCAL_BRANCHES_KEY,
  restService.LOCAL_REST_KEY,
]) {
  await test(`5a. Atomic restore on EMPTY target: failure on ${failKey} leaves zero partial records`, async () => {
    const backup = makeTwoBranchBackup();
    failConfig = { failSetKeys: new Set([failKey]) };
    await assert.rejects(() => shopService.restoreShopBackup(LOCAL_OFFLINE_UID, backup));
    failConfig = {};
    // After simulated reopen, ALL keys must still be empty (null).
    assert.equal(backingStore.get(localStore.LOCAL_DB_KEY) ?? null, null);
    assert.equal(backingStore.get(localStore.LOCAL_COUNTERS_KEY) ?? null, null);
    assert.equal(backingStore.get(LOCAL_BRANCHES_KEY) ?? null, null);
    assert.equal(backingStore.get(restService.LOCAL_REST_KEY) ?? null, null);
  });
}

// ---------- Test 5b: Fault injection on EVERY store individually (populated target) ----------
for (const failKey of [
  localStore.LOCAL_DB_KEY,
  LOCAL_BRANCHES_KEY,
  restService.LOCAL_REST_KEY,
]) {
  await test(`5b. Atomic restore on POPULATED target: failure on ${failKey} rolls back exact pre-restore snapshot`, async () => {
    localStore.ensureLocalShopProfile();
    const existingItemId = localStore.saveLocalFishItem({
      name: 'صنف قديم',
      category: 'أسماك طازجة',
      unit: 'كجم',
      buyPrice: 20,
      sellPrice: 30,
      stockQty: 5,
      minStock: 1,
      imageUrl: '',
      active: true,
    });
    backingStore.set(
      LOCAL_BRANCHES_KEY,
      JSON.stringify([{ id: MAIN_BRANCH_ID, ownerId: LOCAL_OFFLINE_UID, name: 'الفرع الأصلي', code: 'MAIN', address: '', phone: '', linkedEmail: '', isMain: true, active: true }]),
    );
    const snapshotBefore = new Map(backingStore.entries());

    const backup = makeTwoBranchBackup();
    failConfig = { failSetKeys: new Set([failKey]) };
    await assert.rejects(() => shopService.restoreShopBackup(LOCAL_OFFLINE_UID, backup));
    failConfig = {};

    // Verify exact byte-for-byte rollback of every data key (diagnostic journal is append-only).
    for (const [k, v] of snapshotBefore.entries()) {
      if (k === 'mersaa_storage_journal_v1') continue;
      assert.equal(backingStore.get(k), v, `Key ${k} did not roll back exactly`);
    }
    assert.equal(backingStore.get(restService.LOCAL_REST_KEY) ?? null, snapshotBefore.get(restService.LOCAL_REST_KEY) ?? null);
    assert.equal(readDbRaw().items.some((i: { id: string }) => i.id === existingItemId), true);
    assert.equal(readDbRaw().sales.length, 0);
  });
}

// ---------- Test 3b: Silent drop / mismatch on branchDirectory read-back ----------
await test('3b. Silent mismatch on branchDirectory read-back fails explicitly and rolls back', async () => {
  const backup = makeTwoBranchBackup();
  failConfig = { corruptReadKeys: new Set([LOCAL_BRANCHES_KEY]) };
  await assert.rejects(
    () => shopService.restoreShopBackup(LOCAL_OFFLINE_UID, backup),
    /دليل الفروع/,
  );
  failConfig = {};
  assert.equal(backingStore.get(localStore.LOCAL_DB_KEY) ?? null, null);
  assert.equal(backingStore.get(LOCAL_BRANCHES_KEY) ?? null, null);
  assert.equal(backingStore.get(restService.LOCAL_REST_KEY) ?? null, null);
});

// ---------- Test 3c: Unlinked branchStock fails explicitly ----------
await test('3c. BranchStock referencing missing branch in directory fails explicitly and rolls back', async () => {
  const backup = makeTwoBranchBackup();
  backup.branches = [backup.branches![0]]; // Drop br-north from directory while keeping its stock
  await assert.rejects(
    () => shopService.restoreShopBackup(LOCAL_OFFLINE_UID, backup),
    /غير مرتبط بأي فرع/,
  );
  assert.equal(backingStore.get(localStore.LOCAL_DB_KEY) ?? null, null);
  assert.equal(backingStore.get(LOCAL_BRANCHES_KEY) ?? null, null);
  assert.equal(backingStore.get(restService.LOCAL_REST_KEY) ?? null, null);
});

console.log(`\nALL ${passed} PRE-SALE AUDIT TESTS PASSED.`);
