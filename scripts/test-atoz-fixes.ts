// A-Z critical fixes regression (1-8): local logic + cloud/UI source checks.
// Run: ./node_modules/.bin/tsx scripts/test-atoz-fixes.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let passed = 0;
const ok = (name: string, cond: boolean) => {
  assert.ok(cond, name);
  passed += 1;
  console.log(`PASS: ${name}`);
};

// In-memory localStorage before importing the local store.
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};

const local = await import('../src/services/localOfflineStore');
const { computePeriodClosingPreview } = await import('../src/lib/closingUtils');
const { encodeZatcaQr } = await import('../src/lib/taxUtils');
const { setLicenseReadOnly } = await import('../src/lib/readOnlyGuard');
const branchSvc = await import('../src/services/branchService');

const today = new Date().toISOString().slice(0, 10);
const itemId = local.saveLocalFishItem({
  name: 'صنف عادي', category: 'مأكولات أخرى' as never, unit: 'قطعة' as never,
  buyPrice: 5, sellPrice: 100, stockQty: 10, minStock: 0, active: true,
});
const dishId = local.saveLocalFishItem({
  name: 'طبق وصفة', category: 'مأكولات أخرى' as never, unit: 'قطعة' as never,
  buyPrice: 20, sellPrice: 50, stockQty: 0, minStock: 0, active: true,
  itemKind: 'طبق بيع' as never,
});
const snap = () => {
  let sales: any[] = [], purchases: any[] = [], items: any[] = [], treasury: any[] = [], staff: any[] = [];
  local.subscribeLocalSales((r) => (sales = r))();
  local.subscribeLocalPurchases((r) => (purchases = r))();
  local.subscribeLocalItems((r) => (items = r))();
  local.subscribeLocalTreasury((r) => (treasury = r))();
  local.subscribeLocalStaff((r) => (staff = r))();
  return { sales, purchases, items, treasury, staff };
};
const stockOf = (id: string) => snap().items.find((i) => i.id === id)?.stockQty;

// 1) Exclusive purchase: taxInclusive persisted; edit keeps total, no invented refund.
const pur = local.createLocalPurchaseInvoice({
  supplierName: 'مورد', supplierPhone: '', paymentMethod: 'نقدي' as never,
  paidAmount: 114, notes: '', invoiceDate: today,
  lines: [{ itemId, qty: 2, unitCost: 50, updateItemBuyPrice: false }],
  subtotalBeforeTax: 100, taxAmount: 14, taxRate: 14, taxInclusive: false,
});
let p = snap().purchases.find((x) => x.id === pur.purchaseId);
ok('1 purchase taxInclusive=false persisted, total 114', p.taxInclusive === false && p.total === 114);
const txBefore = snap().treasury.length;
local.updateLocalPurchaseInvoice(pur.purchaseId, {
  supplierName: 'مورد', supplierPhone: '', paymentMethod: 'نقدي' as never,
  paidAmount: 114, notes: '', invoiceDate: today,
  lines: [{ itemId, qty: 2, unitCost: 50, updateItemBuyPrice: false }],
  subtotalBeforeTax: 100, taxAmount: 14, taxRate: 14, taxInclusive: false,
});
p = snap().purchases.find((x) => x.id === pur.purchaseId);
ok('1 exclusive purchase edit keeps 114, no refund tx',
  p.total === 114 && p.taxInclusive === false && snap().treasury.length === txBefore);
// Legacy record without the field: service infers exclusive from total > lines.
const db = JSON.parse(store.get('mersaa_offline_db_v1')!);
delete db.purchases.find((x: any) => x.id === pur.purchaseId).taxInclusive;
store.set('mersaa_offline_db_v1', JSON.stringify(db));
local.updateLocalPurchaseInvoice(pur.purchaseId, {
  supplierName: 'مورد', supplierPhone: '', paymentMethod: 'نقدي' as never,
  paidAmount: 114, notes: '', invoiceDate: today,
  lines: [{ itemId, qty: 2, unitCost: 50, updateItemBuyPrice: false }],
  subtotalBeforeTax: 100, taxAmount: 14, taxRate: 14,
});
p = snap().purchases.find((x) => x.id === pur.purchaseId);
ok('1 legacy purchase inferred exclusive + backfilled', p.total === 114 && p.taxInclusive === false);
const purchasesView = read('src/components/views/PurchasesView.tsx');
ok('1 PurchasesView edit uses editing.taxInclusive + legacy infer',
  purchasesView.includes('editingPurchase.taxInclusive') &&
  purchasesView.includes('editingPurchase.total > linesSum') &&
  !purchasesView.includes('inclusive: true,'));

// 2+3) Sale with deliveryFee, sized/tax-exempt line, recipe dish (skip stock).
const stockBeforeSale = stockOf(itemId); // 10 + 2 purchased = 12
const sale = local.createLocalSaleInvoice({
  customerName: 'عميل', customerPhone: '', serviceFee: 0, discount: 0,
  paymentMethod: 'نقدي' as never, paidAmount: 220, notes: '', invoiceDate: today,
  deliveryFee: 20, skipStockCheckItemIds: [dishId],
  lines: [
    { itemId, qty: 1, unitPrice: 100, costPrice: 33, sizeName: 'كبير', sizeMultiplier: 2, taxExempt: true },
    { itemId: dishId, qty: 2, unitPrice: 50 },
  ],
});
let s = snap().sales.find((x) => x.id === sale.saleId);
ok('3 dish line flagged skipStock, dish stock untouched',
  s.items[1].skipStock === true && stockOf(dishId) === 0 && stockOf(itemId) === stockBeforeSale - 1);
ok('2 sale total includes deliveryFee (220)', s.total === 220 && s.deliveryFee === 20);
// Edit without deliveryFee / line extras in payload: all preserved.
local.updateLocalSaleInvoice(sale.saleId, {
  customerName: 'عميل', customerPhone: '', serviceFee: 0, discount: 0,
  paymentMethod: 'نقدي' as never, paidAmount: 270, notes: '', invoiceDate: today,
  lines: [
    { itemId, qty: 1, unitPrice: 100 },
    { itemId: dishId, qty: 3, unitPrice: 50 },
  ],
});
s = snap().sales.find((x) => x.id === sale.saleId);
ok('2 update preserves deliveryFee in total (270)', s.total === 270 && s.deliveryFee === 20);
ok('2 update preserves costPrice/sizeName/taxExempt',
  s.items[0].costPrice === 33 && s.items[0].sizeName === 'كبير' && s.items[0].taxExempt === true);
ok('3 update dish qty change moves no stock', stockOf(dishId) === 0 && stockOf(itemId) === stockBeforeSale - 1);
local.cancelLocalSaleInvoice(s);
ok('3 cancel restores normal line only, dish not invented',
  stockOf(itemId) === stockBeforeSale && stockOf(dishId) === 0);
// Legacy dish line without flag: itemKind guard on cancel.
const legacy = local.createLocalSaleInvoice({
  customerName: 'عميل', customerPhone: '', serviceFee: 0, discount: 0,
  paymentMethod: 'نقدي' as never, paidAmount: 50, notes: '', invoiceDate: today,
  skipStockCheckItemIds: [dishId],
  lines: [{ itemId: dishId, qty: 1, unitPrice: 50 }],
});
const db2 = JSON.parse(store.get('mersaa_offline_db_v1')!);
delete db2.sales.find((x: any) => x.id === legacy.saleId).items[0].skipStock;
store.set('mersaa_offline_db_v1', JSON.stringify(db2));
local.cancelLocalSaleInvoice(snap().sales.find((x) => x.id === legacy.saleId));
ok("3 legacy itemKind='طبق بيع' cancel invents no stock", stockOf(dishId) === 0);
ok('2 SalesView passes deliveryFee on edit',
  read('src/components/views/SalesView.tsx').includes('deliveryFee: editingSale.deliveryFee || 0'));

// 4) ZATCA QR: SA + real VAT only, no fake 000.
ok('4 encodeZatcaQr empty VAT -> empty', encodeZatcaQr({
  sellerName: 'x', vatNumber: '  ', timestampIso: '2026-12-20T00:00:00Z', totalWithVat: 115, vatTotal: 15,
}) === '');
ok('4 encodeZatcaQr real VAT encodes', encodeZatcaQr({
  sellerName: 'x', vatNumber: '300000000000003', timestampIso: '2026-12-20T00:00:00Z', totalWithVat: 115, vatTotal: 15,
}).length > 0);
const receipt = read('src/components/PrintReceiptModal.tsx');
ok('4 receipt QR gated SA + sellerTaxNumber',
  receipt.includes("invMarket === 'SA' && sellerTaxNumber.trim()"));

// 5) Net profit subtracts delivery commission (closing logic + reports source).
const preview = computePeriodClosingPreview({
  toDate: today, defaultCurrency: 'ج.م',
  sales: [{
    id: 's1', invoiceDate: today, status: 'مكتملة', total: 100, totalCost: 30,
    deliveryCommissionAmount: 18, currency: 'ج.م', items: [],
  } as never],
  purchases: [], treasury: [], stocktakes: [], auditLogs: [],
});
ok('5 closing net = 100-30-18 = 52', preview.netProfit === 52 && preview.deliveryCommissionTotal === 18);
ok('5 closing byCurrency net subtracts commission', preview.byCurrency[0]?.netProfit === 52);
ok('5 ReportsView subtracts deliveryCommissionAmount',
  read('src/components/views/ReportsView.tsx').includes('deliveryCommissionAmount') &&
  read('src/components/views/ReportsView.tsx').includes('grossProfit - operatingExpenses - deliveryCommissionTotal'));

// 6) Branch writes blocked read-only; ensure/sync auto paths not guarded.
setLicenseReadOnly(true);
const rejects = async (fn: () => Promise<unknown>) => {
  try { await fn(); return false; } catch { return true; }
};
ok('6 saveBranch read-only rejected', await rejects(() => branchSvc.saveBranch({
  ownerId: local.LOCAL_OFFLINE_UID, input: { name: 'فرع' }, existingBranches: [], maxBranches: null,
})));
ok('6 toggleBranchActive read-only rejected', await rejects(() => branchSvc.toggleBranchActive({
  ownerId: local.LOCAL_OFFLINE_UID, branch: { id: 'br_x', isMain: false } as never, active: false,
})));
ok('6 unlinkBranchEmail read-only rejected', await rejects(() => branchSvc.unlinkBranchEmail({
  ownerId: local.LOCAL_OFFLINE_UID, branch: { id: 'br_x', linkedEmail: 'a@b.com' } as never,
})));
ok('6 setBranchStockQty read-only rejected', await rejects(() => branchSvc.setBranchStockQty({
  shopId: local.LOCAL_OFFLINE_UID, branchId: 'br_x',
  item: { id: itemId, name: 'x', unit: 'قطعة' as never, minStock: 0 }, stockQty: 1,
})));
await branchSvc.ensureMainBranch(local.LOCAL_OFFLINE_UID);
ok('6 ensureMainBranch not read-only guarded', true);
setLicenseReadOnly(false);

// 7) Per-branch cashier: local save/preserve/clear/owner + App/modal wiring.
const cashierId = local.saveLocalStaffUser({
  name: 'كاشير فرع', role: 'كاشير' as never, pinHash: 'h', hasPin: true,
  active: true, isOwnerAdmin: false, assignedBranchId: 'br_x',
  permissions: {} as never,
});
ok('7 assignedBranchId saved locally',
  snap().staff.find((u) => u.id === cashierId)?.assignedBranchId === 'br_x');
local.saveLocalStaffUser({
  id: cashierId, name: 'كاشير فرع', role: 'كاشير' as never, hasPin: true,
  active: true, isOwnerAdmin: false, permissions: {} as never,
});
ok('7 undefined preserves assignment (PIN change)',
  snap().staff.find((u) => u.id === cashierId)?.assignedBranchId === 'br_x');
local.saveLocalStaffUser({
  id: cashierId, name: 'كاشير فرع', role: 'كاشير' as never, hasPin: true,
  active: true, isOwnerAdmin: false, assignedBranchId: null, permissions: {} as never,
});
ok('7 null clears to all branches',
  !snap().staff.find((u) => u.id === cashierId)?.assignedBranchId);
const ownerId = local.saveLocalStaffUser({
  name: 'مالك', role: 'مدير' as never, pinHash: 'h', hasPin: true,
  active: true, isOwnerAdmin: true, assignedBranchId: 'br_x', permissions: {} as never,
});
ok('7 owner admin never branch-locked',
  !snap().staff.find((u) => u.id === ownerId)?.assignedBranchId);
const app = read('src/App.tsx');
ok('7 App effectiveFilter + write context use assignedBranchId',
  app.includes('assignedBranchId || selectedBranchId') &&
  app.includes('setActiveWriteBranchId(assignedBranchId)') &&
  app.includes('branches={branches.length ? branches : branchDirectory}'));
const modal = read('src/components/StaffManagementModal.tsx');
ok('7 StaffManagementModal branch select wired',
  modal.includes('الفرع المخصص') && modal.includes('assignedBranchId: isOwner ? null'));

// 8) KDS advances only lines at the order's current kitchen status.
ok('8 KDS line advance gated by order.kitchenStatus',
  read('src/services/restaurantService.ts')
    .includes('l.sentToKitchen && l.kitchenStatus === order.kitchenStatus'));

// Cloud mirrors (source): purchase tax, sale delivery/skip, staff, rules.
const shop = read('src/services/shopService.ts');
ok('cloud purchase create/update persist taxInclusive',
  (shop.match(/taxInclusive,\n/g) || []).length >= 3 &&
  shop.includes('current.taxInclusive !== undefined'));
ok('cloud sale update preserves deliveryFee + skipStock cancel/update',
  shop.includes('current.deliveryFee || 0') &&
  shop.includes("kindByItemId.get(line.itemId) === 'طبق بيع'") &&
  shop.includes('skipStockSet.has(item.id)'));
ok('cloud staff assignedBranchId save/preserve/clear',
  shop.includes('assignedBranchId: assignedBranchId || deleteField()') &&
  shop.includes('input.assignedBranchId === undefined'));
ok('rules allow purchase taxInclusive',
  read('firestore.rules').includes("'taxRate', 'taxInclusive', 'currency'"));

console.log(`\n${passed} PASS, 0 FAIL`);
