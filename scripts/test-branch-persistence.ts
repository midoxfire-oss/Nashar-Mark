import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Minimal localStorage shim with toggleable write failure to simulate quota/storage errors.
const storage = new Map<string, string>();
let failWrites = false;

const localStorageMock = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (failWrites) {
      throw new Error('QuotaExceededError');
    }
    storage.set(key, String(value));
  },
  removeItem: (key: string) => {
    storage.delete(key);
  },
  clear: () => {
    storage.clear();
  },
  key: (index: number) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  },
};

Object.defineProperty(globalThis, 'window', {
  value: { localStorage: localStorageMock },
  writable: true,
  configurable: true,
});
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
  configurable: true,
});

import {
  ALL_BRANCHES_ID,
  ALL_BRANCHES_WRITE_ERROR_MESSAGE,
  INVALID_BRANCH_ERROR_MESSAGE,
  MAIN_BRANCH_ID,
  getItemStockForBranch,
  setActiveWriteBranchId,
} from '../src/lib/branches';
import { evaluateLockedBranch } from '../src/components/BranchTargetBanner';
import {
  addLocalManualTreasuryTx,
  adjustLocalItemStock,
  cancelLocalPurchaseInvoice,
  cancelLocalSaleInvoice,
  collectLocalSalePayment,
  commitLocalInventoryStocktake,
  createLocalPurchaseInvoice,
  createLocalSaleInvoice,
  ensureLocalShopProfile,
  payLocalPurchaseBalance,
  readLocalBranchStockEntries,
  restoreLocalShopBackup,
  saveLocalFishItem,
  saveLocalPartyAccount,
  subscribeLocalAuditLogs,
  subscribeLocalItems,
  subscribeLocalPurchases,
  subscribeLocalSales,
  subscribeLocalStocktakes,
  subscribeLocalTreasury,
} from '../src/services/localOfflineStore';
import type {
  AuditActor,
  AuditLogEntry,
  FishItem,
  PurchaseInvoice,
  SaleInvoice,
  StocktakeRecord,
  TreasuryTransaction,
} from '../src/types/shop';

const TEST_BRANCH_ID = 'Q1912';
const TODAY = '2026-12-19';
const actor: AuditActor = { id: 'owner_test', name: 'المدير العام', role: 'مالك' };

function readSnapshot() {
  let items: FishItem[] = [];
  let sales: SaleInvoice[] = [];
  let purchases: PurchaseInvoice[] = [];
  let treasury: TreasuryTransaction[] = [];
  let stocktakes: StocktakeRecord[] = [];
  let auditLogs: AuditLogEntry[] = [];
  subscribeLocalItems((d) => (items = d))();
  subscribeLocalSales((d) => (sales = d))();
  subscribeLocalPurchases((d) => (purchases = d))();
  subscribeLocalTreasury((d) => (treasury = d))();
  subscribeLocalStocktakes((d) => (stocktakes = d))();
  subscribeLocalAuditLogs((d) => (auditLogs = d))();
  const branchStock = readLocalBranchStockEntries();
  return { items, sales, purchases, treasury, stocktakes, auditLogs, branchStock };
}

function getStock(snap: ReturnType<typeof readSnapshot>, itemId: string, branchId: string): number {
  const item = snap.items.find((i) => i.id === itemId);
  assert.ok(item, `Item ${itemId} must exist`);
  return getItemStockForBranch(item.id, branchId, item.stockQty, snap.branchStock);
}

function treasuryBalance(snap: ReturnType<typeof readSnapshot>, branchId: string): number {
  return snap.treasury
    .filter((t) => t.branchId === branchId)
    .reduce((sum, t) => sum + (t.type === 'وارد' ? t.amount : -t.amount), 0);
}

function simulateReload() {
  // Deep copy via JSON round-trip simulates full browser reload from localStorage.
  const raw = localStorageMock.getItem('mersaa_offline_db_v1');
  assert.ok(raw, 'mersaa_offline_db_v1 must exist in localStorage');
  storage.set('mersaa_offline_db_v1', JSON.stringify(JSON.parse(raw)));
}

function run() {
  const results: { name: string; details: string }[] = [];
  ensureLocalShopProfile();

  // Setup: Shared catalog item with main = 5.75 kg, Q1912 = 0 kg
  const itemId = saveLocalFishItem(
    {
      name: 'بوري طازج مشترك',
      category: 'أسماك طازجة',
      unit: 'كجم',
      buyPrice: 60,
      sellPrice: 100,
      openingStock: 5.75,
      stockQty: 5.75,
      minStock: 1,
      active: true,
    },
    actor,
  );
  const supplierId = saveLocalPartyAccount(
    {
      name: 'مورد اختبار',
      type: 'مورد',
      accountType: 'مختلط',
      phone: '01000000001',
      notes: '',
      openingBalance: 0,
    },
    actor,
  );
  const customerId = saveLocalPartyAccount(
    {
      name: 'عميل اختبار',
      type: 'عميل',
      accountType: 'مختلط',
      phone: '01000000002',
      notes: '',
      openingBalance: 0,
    },
    actor,
  );

  // Test 1: Setup balances
  setActiveWriteBranchId(TEST_BRANCH_ID);
  let snap = readSnapshot();
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 5.75);
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 0);
  results.push({ name: 'Setup main=5.75 / Q1912=0', details: 'main=5.75, Q1912=0' });

  // Test 2: Quick stock adjust in Q1912 -> 5 kg
  adjustLocalItemStock(itemId, 5, actor, { branchId: TEST_BRANCH_ID });
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 5, 'Q1912 must become 5');
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 5.75, 'main must stay 5.75');
  assert.equal(snap.treasury.length, 0, 'Quick adjust must not touch treasury');
  assert.equal(snap.auditLogs[0]?.branchId, TEST_BRANCH_ID, 'Audit log must carry Q1912');
  simulateReload();
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 5);
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 5.75);
  results.push({
    name: 'Quick adjust Q1912 -> 5 kg',
    details: 'Q1912: 0->5, main: 5.75->5.75, treasury: 0',
  });

  // Test 3: Cash purchase in Q1912 (3 kg × 60 = 180)
  const qPur = createLocalPurchaseInvoice({
    supplierId,
    supplierName: 'مورد اختبار',
    supplierPhone: '01000000001',
    lines: [{ itemId, qty: 3, unitCost: 60, updateItemBuyPrice: true }],
    paymentMethod: 'نقدي',
    paidAmount: 180,
    notes: 'شراء نقدي Q1912',
    invoiceDate: TODAY,
    branchId: TEST_BRANCH_ID,
  });
  simulateReload();
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 8, 'Q1912 stock must become 8');
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 5.75, 'main stock must stay 5.75');
  assert.equal(
    snap.purchases.find((p) => p.id === qPur.purchaseId)?.branchId,
    TEST_BRANCH_ID,
  );
  const qPurTxs = snap.treasury.filter((t) => t.branchId === TEST_BRANCH_ID);
  assert.equal(qPurTxs.length, 1, 'Exactly one treasury tx in Q1912');
  assert.equal(qPurTxs[0].amount, 180);
  assert.equal(qPurTxs[0].type, 'منصرف');
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -180);
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), 0);
  results.push({
    name: 'Cash purchase Q1912 (3x60=180)',
    details: 'Q1912: 5->8 / treasury -180, main: 5.75 / treasury 0',
  });

  // Test 3b: Independent cash purchase in main (2 kg × 60 = 120)
  const mainPur = createLocalPurchaseInvoice({
    supplierId,
    supplierName: 'مورد اختبار',
    supplierPhone: '01000000001',
    lines: [{ itemId, qty: 2, unitCost: 60, updateItemBuyPrice: true }],
    paymentMethod: 'نقدي',
    paidAmount: 120,
    notes: 'شراء نقدي الرئيسي',
    invoiceDate: TODAY,
    branchId: MAIN_BRANCH_ID,
  });
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7.75);
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 8);
  assert.equal(snap.purchases.find((p) => p.id === mainPur.purchaseId)?.branchId, MAIN_BRANCH_ID);
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -120);
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -180);
  results.push({
    name: 'Independent cash purchase main (2x60=120)',
    details: 'main: 5.75->7.75 / -120, Q1912: 8 / -180',
  });

  // Test 4: Manual cash expense 7 in Q1912
  const expId = addLocalManualTreasuryTx({
    type: 'منصرف',
    category: 'مصروف تشغيل',
    amount: 7,
    description: 'مصروف يدوي Q1912',
    txDate: TODAY,
    paymentMethod: 'نقدي',
    branchId: TEST_BRANCH_ID,
  });
  simulateReload();
  snap = readSnapshot();
  assert.equal(snap.treasury.find((t) => t.id === expId)?.branchId, TEST_BRANCH_ID);
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -187);
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -120);
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 8, 'Expense must not affect stock');
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7.75, 'Expense must not affect main stock');
  results.push({
    name: 'Manual cash expense Q1912 (7)',
    details: 'Q1912 treasury: -180->-187, main treasury: -120',
  });

  // Test 5: Cash sale 1 kg in Q1912 (8 -> 7)
  const qSale = createLocalSaleInvoice({
    customerId,
    customerName: 'عميل اختبار',
    customerPhone: '01000000002',
    lines: [{ itemId, qty: 1, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 100,
    notes: 'بيع نقدي Q1912',
    invoiceDate: TODAY,
    branchId: TEST_BRANCH_ID,
  });
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 7);
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7.75);
  assert.equal(snap.sales.find((s) => s.id === qSale.saleId)?.branchId, TEST_BRANCH_ID);
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -87);
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -120);

  // Independent sale on main (0.75 kg × 100 = 75)
  createLocalSaleInvoice({
    customerId,
    customerName: 'عميل اختبار',
    customerPhone: '01000000002',
    lines: [{ itemId, qty: 0.75, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'نقدي',
    paidAmount: 75,
    notes: 'بيع نقدي الرئيسي',
    invoiceDate: TODAY,
    branchId: MAIN_BRANCH_ID,
  });
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7);
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 7);
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -45);
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -87);

  // Reject sale exceeding branch stock (Q1912 has 7, try selling 10)
  const beforeRejectRaw = localStorageMock.getItem('mersaa_offline_db_v1');
  assert.throws(
    () =>
      createLocalSaleInvoice({
        customerId,
        customerName: 'عميل اختبار',
        customerPhone: '01000000002',
        lines: [{ itemId, qty: 10, unitPrice: 100 }],
        serviceFee: 0,
        discount: 0,
        paymentMethod: 'نقدي',
        paidAmount: 1000,
        notes: 'يتجاوز رصيد الفرع',
        invoiceDate: TODAY,
        branchId: TEST_BRANCH_ID,
      }),
    /المتوفرة|أقل من المطلوب|غير كاف|متاح|رصيد/,
  );
  assert.equal(localStorageMock.getItem('mersaa_offline_db_v1'), beforeRejectRaw);
  results.push({
    name: 'Cash sales & insufficient stock guard',
    details: 'Q1912: 8->7 / -87, main: 7.75->7 / -45, oversell rejected atomically',
  });

  // Test 6: Credit purchase in Q1912 (paidAmount = 0)
  const qCreditPur = createLocalPurchaseInvoice({
    supplierId,
    supplierName: 'مورد اختبار',
    supplierPhone: '01000000001',
    lines: [{ itemId, qty: 4, unitCost: 60, updateItemBuyPrice: false }],
    paymentMethod: 'آجل',
    paidAmount: 0,
    notes: 'شراء آجل Q1912',
    invoiceDate: TODAY,
    branchId: TEST_BRANCH_ID,
  });
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 11);
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7);
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -87, 'Credit purchase must not touch cash');
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -45);

  // Pay balance / collect / cancel isolation even when active header branch is switched to main
  setActiveWriteBranchId(MAIN_BRANCH_ID);
  const creditPurRecord = snap.purchases.find((p) => p.id === qCreditPur.purchaseId)!;
  payLocalPurchaseBalance(creditPurRecord, 100, { txDate: TODAY });
  snap = readSnapshot();
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -187, 'Payment must hit Q1912');
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -45, 'main treasury must stay untouched');

  cancelLocalPurchaseInvoice(
    snap.purchases.find((p) => p.id === qCreditPur.purchaseId)!,
    actor,
  );
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 7, 'Cancel must reverse Q1912 stock only');
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7, 'main stock must remain 7');
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -87, 'Cancel must refund Q1912 only');
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -45, 'main treasury must remain -45');

  // Credit sale + collect + cancel while active branch is main
  const qCreditSale = createLocalSaleInvoice({
    customerId,
    customerName: 'عميل اختبار',
    customerPhone: '01000000002',
    lines: [{ itemId, qty: 2, unitPrice: 100 }],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'آجل',
    paidAmount: 0,
    notes: 'بيع آجل Q1912',
    invoiceDate: TODAY,
    branchId: TEST_BRANCH_ID,
  });
  snap = readSnapshot();
  collectLocalSalePayment(snap.sales.find((s) => s.id === qCreditSale.saleId)!, 50);
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 5);
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -37);
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -45);
  cancelLocalSaleInvoice(snap.sales.find((s) => s.id === qCreditSale.saleId)!, actor);
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 7);
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7);
  assert.equal(treasuryBalance(snap, TEST_BRANCH_ID), -87);
  assert.equal(treasuryBalance(snap, MAIN_BRANCH_ID), -45);
  results.push({
    name: 'Credit purchase/sale + pay/collect/cancel isolation',
    details: 'All reversals stayed on Q1912 even while active branch = main',
  });

  // Test 7: Stocktake in Q1912
  commitLocalInventoryStocktake(
    {
      type: 'جرد دوري',
      stocktakeDate: TODAY,
      notes: 'جرد Q1912',
      branchId: TEST_BRANCH_ID,
      lines: [{ itemId, actualQty: 6.5 }],
    },
    actor,
  );
  snap = readSnapshot();
  assert.equal(getStock(snap, itemId, TEST_BRANCH_ID), 6.5);
  assert.equal(getStock(snap, itemId, MAIN_BRANCH_ID), 7);
  assert.equal(snap.stocktakes[0]?.branchId, TEST_BRANCH_ID);
  results.push({
    name: 'Stocktake isolation Q1912',
    details: 'Q1912: 7->6.5, main: 7->7',
  });

  // Test 8: Reject 'all' and invalid branch IDs with zero mutation
  const beforeInvalidRaw = localStorageMock.getItem('mersaa_offline_db_v1');
  setActiveWriteBranchId(ALL_BRANCHES_ID);
  assert.throws(
    () => adjustLocalItemStock(itemId, 99, actor),
    (err: Error) => err.message === ALL_BRANCHES_WRITE_ERROR_MESSAGE,
  );
  assert.throws(
    () =>
      addLocalManualTreasuryTx({
        type: 'منصرف',
        category: 'مصروف تشغيل',
        amount: 10,
        description: 'مرفوض',
        txDate: TODAY,
        branchId: 'bad/id',
      }),
    (err: Error) => err.message === INVALID_BRANCH_ERROR_MESSAGE,
  );
  assert.equal(localStorageMock.getItem('mersaa_offline_db_v1'), beforeInvalidRaw);
  results.push({
    name: 'Reject all/invalid branch IDs',
    details: 'Clear Arabic errors thrown, zero mutation',
  });

  // Test 9: Simulated localStorage write failure throws Arabic error & leaves prior state intact
  const beforeFailRaw = localStorageMock.getItem('mersaa_offline_db_v1');
  failWrites = true;
  try {
    assert.throws(
      () =>
        createLocalPurchaseInvoice({
          supplierId,
          supplierName: 'مورد اختبار',
          supplierPhone: '01000000001',
          lines: [{ itemId, qty: 5, unitCost: 60, updateItemBuyPrice: false }],
          paymentMethod: 'نقدي',
          paidAmount: 300,
          notes: 'يجب أن يفشل دون أثر جزئي',
          invoiceDate: TODAY,
          branchId: TEST_BRANCH_ID,
        }),
      /تعذ[ّ]?ر حفظ|مساحة/,
    );
  } finally {
    failWrites = false;
  }
  assert.equal(localStorageMock.getItem('mersaa_offline_db_v1'), beforeFailRaw);
  results.push({
    name: 'Atomic localStorage failure rollback',
    details: 'Threw Arabic error, snapshot byte-for-byte unchanged',
  });

  // Test 10: Branch-change detection while form is open
  const changedState = evaluateLockedBranch(
    {
      selectedBranchId: MAIN_BRANCH_ID,
      selectedBranchName: 'الفرع الرئيسي',
      hasMultipleBranches: true,
      activeBranches: [
        { id: MAIN_BRANCH_ID, name: 'الفرع الرئيسي', active: true },
        { id: TEST_BRANCH_ID, name: 'Q1912', active: true },
      ],
      isBranchAccount: false,
    },
    TEST_BRANCH_ID,
  );
  assert.equal(changedState.valid, true);
  assert.equal(changedState.changed, true);
  assert.equal(changedState.targetBranchName, 'Q1912');
  assert.equal(changedState.currentBranchName, 'الفرع الرئيسي');
  results.push({
    name: 'Form branch-change guard',
    details: 'Detected Q1912 -> main switch while open',
  });

  // Test 11: Backup restore preserves branchId and does NOT auto-assign legacy records
  const sampleLine = {
    itemId,
    itemName: 'بوري طازج مشترك',
    unit: 'كجم' as const,
    qty: 1,
    unitPrice: 50,
    costPrice: 20,
    lineTotal: 50,
  };
  restoreLocalShopBackup({
    version: 1,
    exportedAt: new Date().toISOString(),
    shop: ensureLocalShopProfile(),
    items: snap.items,
    purchases: [],
    treasury: [],
    sales: [
      {
        id: 'legacy_sale_1',
        invoiceNumber: 'INV-LEGACY',
        customerName: 'عميل قديم',
        customerPhone: '',
        notes: '',
        items: [sampleLine],
        subtotal: 50,
        serviceFee: 0,
        discount: 0,
        total: 50,
        totalCost: 20,
        paidAmount: 50,
        paymentMethod: 'نقدي',
        status: 'مكتملة',
        invoiceDate: TODAY,
      },
      {
        id: 'branch_sale_1',
        branchId: TEST_BRANCH_ID,
        invoiceNumber: 'INV-Q1912',
        customerName: 'عميل فرع',
        customerPhone: '',
        notes: '',
        items: [{ ...sampleLine, unitPrice: 70, costPrice: 30, lineTotal: 70 }],
        subtotal: 70,
        serviceFee: 0,
        discount: 0,
        total: 70,
        totalCost: 30,
        paidAmount: 70,
        paymentMethod: 'نقدي',
        status: 'مكتملة',
        invoiceDate: TODAY,
      },
    ],
  });
  snap = readSnapshot();
  assert.ok(snap.sales.find((s) => s.id === 'legacy_sale_1'), 'Legacy sale must be restored');
  assert.ok(snap.sales.find((s) => s.id === 'branch_sale_1'), 'Branch sale must be restored');
  assert.equal(
    snap.sales.find((s) => s.id === 'legacy_sale_1')?.branchId,
    undefined,
    'Legacy record without branchId must NOT be reassigned automatically',
  );
  assert.equal(
    snap.sales.find((s) => s.id === 'branch_sale_1')?.branchId,
    TEST_BRANCH_ID,
    'Restored record branchId must be preserved',
  );
  results.push({
    name: 'Backup restore branch preservation',
    details: 'Preserved Q1912, kept legacy branchId undefined',
  });

  // Test 12: Static cloud & UI wiring parity checks
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
  for (const rel of [
    'src/components/views/ItemsView.tsx',
    'src/components/views/PurchasesView.tsx',
    'src/components/views/TreasuryView.tsx',
    'src/components/views/SalesView.tsx',
    'src/components/views/TablesPosView.tsx',
    'src/components/views/BatchesView.tsx',
  ]) {
    const src = read(rel);
    assert.ok(src.includes('BranchTargetBanner'), `${rel} must render BranchTargetBanner`);
    assert.ok(src.includes('evaluateLockedBranch'), `${rel} must validate via evaluateLockedBranch`);
    assert.ok(src.includes('branchId:'), `${rel} must pass explicit branchId`);
  }
  const shopSrc = read('src/services/shopService.ts');
  assert.ok(shopSrc.includes('resolveWriteBranchId(payload.branchId)'));
  assert.ok(shopSrc.includes('resolveWriteBranchId(options?.branchId)'));
  const restSrc = read('src/services/restaurantService.ts');
  assert.ok(restSrc.includes('restoreLocalBranchStockDelta'));
  results.push({
    name: 'Static UI & cloud parity checks',
    details: 'All 6 views + shopService + restaurantService wired',
  });


  // Test 13: Backup payload carries branch definitions + branch stock, restore replaces both
  restoreLocalShopBackup({
    version: 5, exportedAt: TODAY,
    shop: { shopName: 'اختبار', currency: 'ج.م', phone: '', address: '', nextSaleSeq: 1, nextPurchaseSeq: 1 },
    items: [], sales: [], purchases: [], treasury: [],
    branches: [
      { id: 'main', name: 'الفرع الرئيسي', code: 'MAIN', address: '', phone: '', linkedEmail: '', isMain: true, active: true },
      { id: TEST_BRANCH_ID, name: 'فرع اختبار', code: 'Q', address: '', phone: '', linkedEmail: '', isMain: false, active: true },
    ],
    branchStock: [{ id: `${TEST_BRANCH_ID}__itm1`, branchId: TEST_BRANCH_ID, itemId: 'itm1', itemName: 'سمك', unit: 'كجم', stockQty: 7, minStock: 1 }],
  } as never, actor);
  const restoredStock = readLocalBranchStockEntries();
  assert.equal(restoredStock.length, 1);
  assert.equal(restoredStock[0].stockQty, 7);
  const restoredBranches = JSON.parse(storage.get('mersaa_local_branches_v1') || '[]');
  assert.equal(restoredBranches.length, 2);
  assert.equal(restoredBranches[1].name, 'فرع اختبار');
  const shopBackupSrc = read('src/services/shopService.ts');
  assert.ok(shopBackupSrc.includes('branches?: Omit<Branch'));
  assert.ok(shopBackupSrc.includes('branchStock?: Omit<BranchStockEntry'));
  results.push({ name: 'Backup branches + branchStock restore', details: '2 branches, Q1912 stock 7 restored, stale stock replaced' });

  console.log('\nPASS — Branch persistence & isolation suite:');
  for (const r of results) {
    console.log(`  ✓ ${r.name}: ${r.details}`);
  }
}

run();
