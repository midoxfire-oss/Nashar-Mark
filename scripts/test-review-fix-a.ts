// Critical batch A: shift/platform, recipe stock, party currency/branch/name.
// Run: ./node_modules/.bin/tsx scripts/test-review-fix-a.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
const local = await import('../src/services/localOfflineStore');
const rest = await import('../src/services/restaurantService');
const { computePartyLedger, computeGlobalReceivablesAndPayables } = await import('../src/lib/partyBalance');
const { buildSaleIngredientDeductions } = await import('../src/lib/recipeUtils');
let n = 0;
const ok = (name: string, c: boolean) => { assert.ok(c, name); n++; console.log('PASS', name); };
const throwsAr = (name: string, fn: () => unknown) => {
  let msg = '';
  try { fn(); } catch (e) { msg = e instanceof Error ? e.message : ''; }
  ok(name, /[\u0600-\u06FF]/.test(msg));
};

// ---------- 1) Shift totals: platform settlement is bank net, never cash ----------
const shift = { id: 'sh1', openingFloat: 200 } as any;
const sale = (extra: any) => ({
  id: 's1', shiftId: 'sh1', status: 'مكتملة', total: 100, paidAmount: 100,
  paymentMethod: 'آجل', taxAmount: 0, discount: 0, ...extra,
});
// Bank net 80 + commission 20 closes 100: drawer stays at float, bank +80.
let tot = rest.computeShiftTotals(shift,
  [sale({ platformCommissionSettled: 20 })] as any,
  [{ id: 't1', shiftId: 'sh1', referenceType: 'sale', referenceId: 's1', type: 'وارد', amount: 80, paymentMethod: 'تحويل بنكي', category: 'تحصيل آجل' }] as any);
ok('1 bank-net settlement: expectedCash = float 200', tot.expectedCash === 200 && tot.cashSalesTotal === 0);
ok('1 bank-net settlement: expectedBank 80', tot.expectedBank === 80 && tot.bankSalesTotal === 80);
// Zero-net: commission = total, no treasury movement at all.
tot = rest.computeShiftTotals(shift, [sale({ platformCommissionSettled: 100 })] as any, []);
ok('1 zero-net settlement: cash/bank both 0 received', tot.expectedCash === 200 && tot.expectedBank === 0);
// Legacy untagged collection: fallback still excludes commission, lands bank.
tot = rest.computeShiftTotals(shift, [sale({ platformCommissionSettled: 20 })] as any, []);
ok('1 legacy untagged: bank 80, cash float only', tot.expectedBank === 80 && tot.expectedCash === 200);
// Collection in a later shift counts there, not in the invoice shift.
const later = { id: 'sh2', openingFloat: 50 } as any;
tot = rest.computeShiftTotals(later, [sale({ platformCommissionSettled: 20 })] as any,
  [{ id: 't1', shiftId: 'sh2', referenceType: 'sale', referenceId: 's1', type: 'وارد', amount: 80, paymentMethod: 'تحويل بنكي', category: 'تحصيل آجل' }] as any);
ok('1 collection counts in collecting shift (bank 80)', tot.expectedBank === 80 && tot.expectedCash === 50);
tot = rest.computeShiftTotals(shift, [sale({ platformCommissionSettled: 20 })] as any,
  [{ id: 't1', shiftId: 'sh2', referenceType: 'sale', referenceId: 's1', type: 'وارد', amount: 80, paymentMethod: 'تحويل بنكي', category: 'تحصيل آجل' }] as any);
ok('1 invoice shift does not double-count later collection', tot.expectedBank === 0 && tot.expectedCash === 200);
// Cancel reversal in its shift subtracts from that channel.
tot = rest.computeShiftTotals(later, [] as any,
  [{ id: 't2', shiftId: 'sh2', referenceType: 'sale', referenceId: 's1', type: 'منصرف', amount: 80, paymentMethod: 'تحويل بنكي', category: 'استرداد' }] as any);
ok('1 cancel reversal subtracts bank in cancelling shift', tot.expectedBank === -80 && tot.expectedCash === 50);
// Plain cash/bank sales unchanged (legacy, no treasury rows).
tot = rest.computeShiftTotals(shift, [
  sale({ id: 'a', total: 75, paidAmount: 75, paymentMethod: 'نقدي' }),
  sale({ id: 'b', total: 50, paidAmount: 50, paymentMethod: 'تحويل بنكي' }),
] as any, []);
ok('1 plain cash 275 / bank 50', tot.expectedCash === 275 && tot.expectedBank === 50);

// Local collection + cancel treasury rows carry the acting shiftId.
const today = new Date().toISOString().slice(0, 10);
const itemId = local.saveLocalFishItem({
  name: 'صنف', category: 'مأكولات أخرى' as never, unit: 'قطعة' as never,
  buyPrice: 5, sellPrice: 100, stockQty: 10, minStock: 0, active: true,
});
const snap = () => {
  let sales: any[] = [], treasury: any[] = [], items: any[] = [], parties: any[] = [];
  local.subscribeLocalSales((r) => (sales = r))();
  local.subscribeLocalTreasury((r) => (treasury = r))();
  local.subscribeLocalItems((r) => (items = r))();
  local.subscribeLocalParties((r) => (parties = r))();
  return { sales, treasury, items, parties };
};
const created = local.createLocalSaleInvoice({
  customerName: 'منصة', customerPhone: '', serviceFee: 0, discount: 0,
  paymentMethod: 'آجل' as never, paidAmount: 0, notes: '', invoiceDate: today,
  lines: [{ itemId, qty: 1, unitPrice: 100 }],
  deliveryPlatformName: 'منصة', deliveryCommissionPercent: 20, deliveryCommissionAmount: 20,
} as any);
let inv = snap().sales.find((s) => s.id === created.saleId);
local.collectLocalSalePayment(inv, 80, { platformSettlement: true, shiftId: 'sh2' });
let tx = snap().treasury.find((t) => t.referenceId === created.saleId);
ok('1 local platform collection tx: bank 80 + shiftId sh2',
  tx?.amount === 80 && tx?.paymentMethod === 'تحويل بنكي' && tx?.shiftId === 'sh2');
inv = snap().sales.find((s) => s.id === created.saleId);
local.cancelLocalSaleInvoice(inv, undefined, { shiftId: 'sh3' });
tx = snap().treasury.find((t) => t.referenceId === created.saleId && t.type === 'منصرف');
ok('1 local cancel reversal tx: bank 80 out + shiftId sh3',
  tx?.amount === 80 && tx?.type === 'منصرف' && tx?.paymentMethod === 'تحويل بنكي' && tx?.shiftId === 'sh3');
const shopSrc = readFileSync('src/services/shopService.ts', 'utf8');
ok('1 cloud collect+cancel write shiftId',
  (shopSrc.match(/\.\.\.\(options\?\.shiftId \? \{ shiftId: clampStr\(options\.shiftId, 128\) \} : \{\}\)/g) || []).length === 2);
ok('1 SalesView passes activeShift to collect+cancel',
  readFileSync('src/components/views/SalesView.tsx', 'utf8').includes('shiftId: activeShift?.id });'));

// ---------- 2) Recipe deduction ----------
const flourId = local.saveLocalFishItem({
  name: 'دقيق', category: 'مأكولات أخرى' as never, unit: 'كجم' as never,
  buyPrice: 10, sellPrice: 20, stockQty: 1, minStock: 0, active: true,
});
const dish = { id: 'dish1', name: 'طبق', unit: 'قطعة', stockQty: 0, buyPrice: 0, sellPrice: 50 } as any;
const flour = () => snap().items.find((i) => i.id === flourId);
const recipe = (qty: number, unit: string) => [{
  id: 'r1', dishItemId: 'dish1', baseQty: 1, sizes: [],
  ingredients: [{ ingredientItemId: flourId, ingredientName: 'دقيق', qty, unit, wastePercent: 0 }],
}] as any;
// Needs 2 كجم, stock 1: blocked, nothing deducted, no movement.
throwsAr('2 deduction above stock throws Arabic', () =>
  rest.assertRecipeDeductionsAvailable({ lines: [{ itemId: 'dish1', qty: 1 }], items: [dish, flour()], recipes: recipe(2, 'كجم') }));
let adjustErr = '';
try {
  await rest.applyPostSaleInventoryEffects({
    uid: local.LOCAL_OFFLINE_UID, saleId: 'sale-x', invoiceNumber: 'INV-X', invoiceDate: today,
    lines: [{ itemId: 'dish1', qty: 1 }], items: [dish, flour()], recipes: recipe(2, 'كجم'),
    batches: [], purchases: [],
    adjustItemStockFn: async (id, q) => local.adjustLocalItemStock(id, q),
  });
} catch (e) { adjustErr = e instanceof Error ? e.message : ''; }
ok('2 apply above stock throws, stock untouched (1)', /غير كافٍ/.test(adjustErr) && flour().stockQty === 1);
// Unit mismatch: 500 جم recipe against كجم is fine (0.5); against قطعة blocks raw.
throwsAr('2 unit mismatch blocks, no raw deduction', () =>
  buildSaleIngredientDeductions({
    lines: [{ itemId: 'dish1', qty: 1 }], recipes: recipe(500, 'جم'),
    items: [dish, { ...flour(), unit: 'قطعة' }],
  }));
ok('2 compatible جم->كجم converts 0.5',
  buildSaleIngredientDeductions({ lines: [{ itemId: 'dish1', qty: 1 }], recipes: recipe(500, 'جم'), items: [dish, flour()] })
    .get(flourId)?.qty === 0.5);
throwsAr('2 missing ingredient throws', () =>
  buildSaleIngredientDeductions({ lines: [{ itemId: 'dish1', qty: 1 }], recipes: recipe(1, 'كجم'), items: [dish] }));
// Within stock: deduct 0.5, cancel restores exactly the actual 0.5.
await rest.applyPostSaleInventoryEffects({
  uid: local.LOCAL_OFFLINE_UID, saleId: 'sale-ok', invoiceNumber: 'INV-OK', invoiceDate: today,
  lines: [{ itemId: 'dish1', qty: 1 }], items: [dish, flour()], recipes: recipe(500, 'جم'),
  batches: [], purchases: [],
  adjustItemStockFn: async (id, q) => local.adjustLocalItemStock(id, q),
});
ok('2 within-stock deduction 1 -> 0.5', flour().stockQty === 0.5);
const restored = await rest.restoreBatchesForCancelledSale(local.LOCAL_OFFLINE_UID, 'sale-ok', 'INV-OK');
ok('2 cancel restores actual deducted only (0.5 -> 1)',
  restored.ingredientQtyRestored === 0.5 && flour().stockQty === 1);
const again = await rest.restoreBatchesForCancelledSale(local.LOCAL_OFFLINE_UID, 'sale-ok', 'INV-OK');
ok('2 second cancel restores nothing more', again.ingredientQtyRestored === 0 && flour().stockQty === 1);
// adjust failure surfaces instead of being swallowed.
let surfaced = '';
try {
  await rest.applyPostSaleInventoryEffects({
    uid: local.LOCAL_OFFLINE_UID, saleId: 'sale-err', invoiceNumber: 'INV-E', invoiceDate: today,
    lines: [{ itemId: 'dish1', qty: 1 }], items: [dish, flour()], recipes: recipe(500, 'جم'),
    batches: [], purchases: [],
    adjustItemStockFn: async () => { throw new Error('adjust failed'); },
  });
} catch (e) { surfaced = e instanceof Error ? e.message : ''; }
ok('2 adjustItemStock error not swallowed', surfaced === 'adjust failed');
const restSrc = readFileSync('src/services/restaurantService.ts', 'utf8');
ok('2 no swallowed adjust/commit errors left',
  !restSrc.includes('adjustItemStockFn(itemId, nextQty).catch') &&
  !restSrc.includes('ignoreOnlineError: true'));
ok('2 both POS views pre-validate before creating sale',
  readFileSync('src/components/views/SalesView.tsx', 'utf8').includes('assertRecipeDeductionsAvailable({ lines: builtPayloadLines') &&
  readFileSync('src/components/views/TablesPosView.tsx', 'utf8').includes('assertRecipeDeductionsAvailable({ lines: enrichedLines'));

// ---------- 3) Party ledger / settlement ----------
const party = (id: string, name: string, extra: any = {}) => ({
  id, ownerId: 'u', name, phone: '', type: 'عميل', accountType: 'آجل', openingBalance: 0, notes: '', ...extra,
});
const pSale = (extra: any) => ({
  id: 'x', ownerId: 'u', invoiceNumber: 'INV', customerName: 'أحمد', customerPhone: '',
  items: [], subtotal: 0, serviceFee: 0, discount: 0, totalCost: 0, notes: '',
  invoiceDate: today, status: 'آجل', paymentMethod: 'آجل', ...extra,
});
const ahmed = party('p1', 'أحمد');
const sales3 = [
  pSale({ id: 'a', customerId: 'p1', total: 100, paidAmount: 0, currency: 'ر.س', branchId: 'main' }),
  pSale({ id: 'b', customerId: 'p1', total: 50, paidAmount: 0, currency: 'ج.م', branchId: 'main' }),
  pSale({ id: 'c', customerId: 'p1', total: 30, paidAmount: 0, currency: 'ر.س', branchId: 'br2' }),
] as any;
let ledger = computePartyLedger(ahmed as any, sales3, [], [], { currency: 'ر.س', branchId: 'main', shopCurrency: 'ر.س', parties: [ahmed as any] });
ok('3 scoped ledger SAR/main = 100 only', ledger.netBalance === 100 && ledger.matchingSales.length === 1);
ok('3 breakdown separates currency+branch (3 groups)',
  ledger.balancesByCurrencyBranch.length === 3 &&
  ledger.balancesByCurrencyBranch.some((g) => g.currency === 'ج.م' && g.netBalance === 50) &&
  ledger.balancesByCurrencyBranch.some((g) => g.branchId === 'br2' && g.netBalance === 30));
// Settlement in SAR/main cannot allocate EGP or br2 invoices.
let plan = local.planPartySettlement({
  party: ahmed as any, sales: sales3, purchases: [], treasury: [],
  amount: 100, isCollect: true, currency: 'ر.س', branchId: 'main', shopCurrency: 'ر.س', parties: [ahmed as any],
});
ok('3 settlement allocates only SAR/main invoice', plan.allocations.length === 1 && plan.allocations[0].invoiceId === 'a');
throwsAr('3 settlement above scoped outstanding throws (180 total, 100 scoped)', () =>
  local.planPartySettlement({
    party: ahmed as any, sales: sales3, purchases: [], treasury: [],
    amount: 150, isCollect: true, currency: 'ر.س', branchId: 'main', shopCurrency: 'ر.س', parties: [ahmed as any],
  }));
// Name duplicates: name-only invoice in neither ledger, once globally.
const dup1 = party('d1', 'محمد علي');
const dup2 = party('d2', 'محمد على'); // ى/ي variant of the same name
const nameSale = [pSale({ id: 'n1', customerName: 'محمد علي', total: 70, paidAmount: 0, currency: 'ر.س', branchId: 'main' })] as any;
const l1 = computePartyLedger(dup1 as any, nameSale, [], [], { currency: 'ر.س', shopCurrency: 'ر.س', parties: [dup1, dup2] as any });
const l2 = computePartyLedger(dup2 as any, nameSale, [], [], { currency: 'ر.س', shopCurrency: 'ر.س', parties: [dup1, dup2] as any });
ok('3 duplicate-name invoice in neither ledger', l1.netBalance === 0 && l2.netBalance === 0 && l1.ambiguousNameInvoices === 1);
const global = computeGlobalReceivablesAndPayables([dup1, dup2] as any, nameSale, [], [], { currency: 'ر.س', shopCurrency: 'ر.س' });
ok('3 duplicate-name invoice counted once globally (70)', global.customerReceivables === 70);
throwsAr('3 settlement cannot collect ambiguous name invoice under either party', () =>
  local.planPartySettlement({
    party: dup1 as any, sales: nameSale, purchases: [], treasury: [],
    amount: 70, isCollect: true, currency: 'ر.س', branchId: 'main', shopCurrency: 'ر.س', parties: [dup1, dup2] as any,
  }));
// Unique name still links (normalized), opening only in shop currency/main.
const solo = party('p9', 'سارة', { openingBalance: 40 });
ledger = computePartyLedger(solo as any,
  [pSale({ id: 's9', customerName: 'ساره', total: 60, paidAmount: 0, currency: 'ر.س', branchId: 'main' })] as any,
  [], [], { currency: 'ر.س', branchId: 'main', shopCurrency: 'ر.س', parties: [solo as any] });
ok('3 unique normalized name links + opening (100)', ledger.netBalance === 100);
ledger = computePartyLedger(solo as any, [], [], [], { currency: 'ج.م', shopCurrency: 'ر.س', parties: [solo as any] });
ok('3 opening not folded into foreign currency', ledger.netBalance === 0);
console.log(`\n${n}/${n} PASS`);
