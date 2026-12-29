import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computePurchaseReturn,
  computeSaleReturn,
  nextReturnNumber,
  remainingReturnQty,
  returnedTotalAbs,
  returnsFor,
} from '../src/lib/returns';
import { computePartyLedger } from '../src/lib/partyBalance';
import { getInvoiceTaxAmount, getSaleLineNetRevenue } from '../src/lib/taxUtils';
import { buildItemSalesReport } from '../src/lib/itemSalesReport';
import type { PartyAccount, PurchaseInvoice, SaleInvoice } from '../src/types/shop';

// Sale: 10 x 100 + 5 x 40 = 1200 subtotal, discount 200, tax 150 (15% of
// 1000), total 1150, cost 700. Fully paid.
const sale: SaleInvoice = {
  id: 'sale1', ownerId: 'u1', invoiceNumber: 'INV-0001',
  customerId: 'cust1', customerName: 'عميل', customerPhone: '',
  items: [
    { itemId: 'a', itemName: 'سكر', unit: 'قطعة', qty: 10, unitPrice: 100, costPrice: 60, lineTotal: 1000 },
    { itemId: 'b', itemName: 'أرز', unit: 'كجم', qty: 5, unitPrice: 40, costPrice: 20, lineTotal: 200 },
  ],
  subtotal: 1200, serviceFee: 0, discount: 200, total: 1150, totalCost: 700,
  paidAmount: 1150, paymentMethod: 'نقدي', status: 'مكتملة', notes: '',
  invoiceDate: '2026-12-29', branchId: 'main',
  subtotalBeforeTax: 1000, taxAmount: 150, taxRate: 15, taxInclusive: false,
  currency: 'ر.س',
};

// Partial return: 4 sugar (400/1200 = 1/3 share).
const r1 = computeSaleReturn(sale, [], [{ lineIndex: 0, qty: 4 }]);
assert.equal(r1.subtotal, -400);
assert.equal(r1.discount, -66.67);
assert.equal(r1.taxAmount, -50);
assert.equal(r1.subtotalBeforeTax, -333.33);
assert.equal(r1.total, -383.33); // 1150/3
assert.equal(r1.totalCost, -240);
assert.equal(r1.refund, 383.33); // fully paid -> all refunded
assert.equal(r1.receivableReduction, 0);
assert.equal(r1.paidAmount, -383.33);
assert.equal(r1.lines[0].qty, 4);
assert.equal(r1.lines[0].lineTotal, -400);
assert.equal(r1.qtyByItem.get('a'), 4);

const r1Doc: SaleInvoice = {
  ...sale, id: 'sret1', invoiceNumber: 'SR-0001', items: r1.lines,
  subtotal: r1.subtotal, discount: r1.discount, total: r1.total,
  totalCost: r1.totalCost, paidAmount: r1.paidAmount,
  subtotalBeforeTax: r1.subtotalBeforeTax, taxAmount: r1.taxAmount,
  isReturn: true, originalInvoiceId: 'sale1', originalInvoiceNumber: 'INV-0001',
};
assert.deepEqual(remainingReturnQty(sale, [r1Doc]), [6, 5]);
assert.equal(returnedTotalAbs('sale1', [sale, r1Doc]), 383.33);
assert.equal(returnsFor('sale1', [sale, r1Doc]).length, 1);
assert.equal(nextReturnNumber('SR', [sale, r1Doc]), 'SR-0002');
assert.equal(nextReturnNumber('PR', []), 'PR-0001');

// Over-return rejected (more than remaining, and return-of-return, cancelled).
assert.throws(
  () => computeSaleReturn(sale, [r1Doc], [{ lineIndex: 0, qty: 7 }]),
  /أكبر من المتبقي القابل للإرجاع/,
);
assert.throws(() => computeSaleReturn(r1Doc, [], [{ lineIndex: 0, qty: 1 }]), /مرتجع بالفعل/);
assert.throws(
  () => computeSaleReturn({ ...sale, status: 'ملغاة' }, [], [{ lineIndex: 0, qty: 1 }]),
  /ملغاة/,
);
assert.throws(() => computeSaleReturn(sale, [], [{ lineIndex: 0, qty: 0 }]), /أكبر من صفر/);
assert.throws(
  () => computeSaleReturn(sale, [], [{ lineIndex: 0, qty: 1.5 }]),
  /أرقاماً صحيحة|قطعة/,
);

// Full remaining return reverses the original exactly (no rounding residue).
const r2 = computeSaleReturn(sale, [r1Doc], [
  { lineIndex: 0, qty: 6 },
  { lineIndex: 1, qty: 5 },
]);
assert.equal(r1.total + r2.total, -1150);
assert.equal(r1.taxAmount + r2.taxAmount, -150);
assert.equal(r1.discount + r2.discount, -200);
assert.equal(r1.refund + r2.refund, 1150);

// Credit sale: nothing paid -> return reduces receivable, no refund.
const creditSale = { ...sale, id: 'sale2', paidAmount: 0, paymentMethod: 'آجل' as const, status: 'آجل' as const };
const rc = computeSaleReturn(creditSale, [], [{ lineIndex: 0, qty: 10 }]);
assert.equal(rc.total, -958.33); // 1150 * 1000/1200
assert.equal(rc.refund, 0);
assert.equal(rc.receivableReduction, 958.33);
assert.equal(rc.paidAmount, 0);

// Part-paid: paid 500 of 1150; return 383.33 -> net owed 766.67 > paid,
// so no refund yet; a second return pushing net owed below paid refunds excess.
const partPaid = { ...sale, id: 'sale3', paidAmount: 500, status: 'آجل' as const };
const rp1 = computeSaleReturn(partPaid, [], [{ lineIndex: 0, qty: 4 }]);
assert.equal(rp1.refund, 0);
assert.equal(rp1.receivableReduction, 383.33);
const rp1Doc: SaleInvoice = { ...r1Doc, id: 'sret3', originalInvoiceId: 'sale3', paidAmount: rp1.paidAmount };
const rp2 = computeSaleReturn(partPaid, [rp1Doc], [
  { lineIndex: 0, qty: 6 },
  { lineIndex: 1, qty: 5 },
]);
assert.equal(rp2.total, -766.67);
assert.equal(rp2.refund, 500); // everything paid comes back
assert.equal(rp2.receivableReduction, 266.67);

// Party balance nets returns: customer owed 1150-500=650; after rp1 266.67.
const customer: PartyAccount = {
  id: 'cust1', ownerId: 'u1', name: 'عميل', phone: '', type: 'عميل',
  accountType: 'آجل', openingBalance: 0, notes: '',
};
const ledger = computePartyLedger(
  customer,
  [{ ...partPaid, customerId: 'cust1' }, { ...rp1Doc, customerId: 'cust1' }],
  [], [], { currency: 'ر.س', shopCurrency: 'ر.س' },
);
assert.equal(ledger.receivableBalance, 266.67);
assert.equal(ledger.salesVolume, 766.67);

// Tax + line revenue sign: return tax nets, line net revenue is negative.
assert.equal(getInvoiceTaxAmount(r1Doc), -50);
assert.ok(getSaleLineNetRevenue(r1Doc, r1Doc.items[0]) < 0);

// Item sales report nets qty/revenue/cost.
const report = buildItemSalesReport({
  items: [{
    id: 'a', ownerId: 'u1', name: 'سكر', category: 'عام', unit: 'قطعة',
    buyPrice: 60, sellPrice: 100, stockQty: 14, minStock: 0, active: true,
  }],
  sales: [sale, r1Doc],
  fallbackCurrency: 'ر.س', dateFrom: '2026-12-01', dateTo: '2026-12-31',
});
const sugar = report.rows.find((r) => r.itemId === 'a')!;
assert.equal(sugar.soldQty, 6);
assert.equal(sugar.grossRevenue, 600);
assert.equal(sugar.totalCost, 360);

// Purchase: 20 x 50 = 1000 + tax 150 = 1150, paid 1150 (cash).
const purchase: PurchaseInvoice = {
  id: 'pur1', ownerId: 'u1', invoiceNumber: 'PUR-0001',
  supplierId: 'sup1', supplierName: 'مورد', supplierPhone: '',
  items: [{ itemId: 'a', itemName: 'سكر', unit: 'قطعة', qty: 20, unitCost: 50, lineTotal: 1000, expiryDate: '2027-06-01' }],
  total: 1150, paidAmount: 1150, paymentMethod: 'نقدي', status: 'مكتملة',
  notes: '', invoiceDate: '2026-12-29', branchId: 'main',
  subtotalBeforeTax: 1000, taxAmount: 150, taxRate: 15, taxInclusive: false,
  currency: 'ر.س',
};
const pr1 = computePurchaseReturn(purchase, [], [{ lineIndex: 0, qty: 5 }]);
assert.equal(pr1.total, -287.5);
assert.equal(pr1.taxAmount, -37.5);
assert.equal(pr1.subtotalBeforeTax, -250);
assert.equal(pr1.refund, 287.5);
assert.equal(pr1.payableReduction, 0);
assert.equal(pr1.qtyByItem.get('a'), 5);

const pr1Doc: PurchaseInvoice = {
  ...purchase, id: 'pret1', invoiceNumber: 'PR-0001', items: pr1.lines,
  total: pr1.total, paidAmount: pr1.paidAmount, taxAmount: pr1.taxAmount,
  subtotalBeforeTax: pr1.subtotalBeforeTax,
  isReturn: true, originalInvoiceId: 'pur1', originalInvoiceNumber: 'PUR-0001',
};
assert.deepEqual(remainingReturnQty(purchase, [pr1Doc]), [15]);
assert.throws(
  () => computePurchaseReturn(purchase, [pr1Doc], [{ lineIndex: 0, qty: 16 }]),
  /أكبر من المتبقي القابل للإرجاع/,
);
// Credit purchase: return reduces payable, no cash back.
const creditPur = { ...purchase, id: 'pur2', paidAmount: 0, paymentMethod: 'آجل' as const, status: 'آجل' as const };
const prc = computePurchaseReturn(creditPur, [], [{ lineIndex: 0, qty: 20 }]);
assert.equal(prc.total, -1150);
assert.equal(prc.refund, 0);
assert.equal(prc.payableReduction, 1150);

// Wiring: services, UI entry points, rules.
const shopService = readFileSync('src/services/shopService.ts', 'utf8');
assert.match(shopService, /export async function createSaleReturn/);
assert.match(shopService, /export async function createPurchaseReturn/);
assert.match(shopService, /planCloudRestoreForCancelledSale\(/);
assert.match(shopService, /planCloudBatchesForPurchaseReturn/);
const localStore = readFileSync('src/services/localOfflineStore.ts', 'utf8');
assert.match(localStore, /export function createLocalSaleReturn/);
assert.match(localStore, /export function createLocalPurchaseReturn/);
const salesView = readFileSync('src/components/views/SalesView.tsx', 'utf8');
assert.match(salesView, /مرتجع مبيعات \(جزئي أو كامل\)/);
assert.match(salesView, /ReturnInvoiceModal/);
const purchasesView = readFileSync('src/components/views/PurchasesView.tsx', 'utf8');
assert.match(purchasesView, /مرتجع مشتريات \(جزئي أو كامل\)/);
const rules = readFileSync('firestore.rules', 'utf8');
assert.match(rules, /'isReturn', 'originalInvoiceId', 'originalInvoiceNumber'/);
assert.match(rules, /data\.get\('isReturn', false\) \? -10000000 : 0/);

console.log('test-returns: all assertions passed');
