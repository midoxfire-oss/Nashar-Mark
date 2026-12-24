import { readFileSync } from 'node:fs';
import {
  allocateInvoiceDiscountTax,
  computeTaxBreakdown,
  encodeZatcaQr,
  getSaleLineNetRevenue,
  getShopTaxConfig,
  isValidSaudiVatNumber,
  purchaseCostExclVat,
} from '../src/lib/taxUtils';
import { buildEtaInvoiceDocument } from '../src/lib/etaUtils';
import {
  planPurchaseBatchAdjustment,
  validatePurchaseEditStock,
} from '../src/lib/purchaseReversal';
import { computeWeightedAverageCosts } from '../src/lib/recipeUtils';

let pass = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++;
  else process.exitCode = 1;
};
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

// 1) Canonical discount allocation: lines first, excess reduces fees.
const a1 = allocateInvoiceDiscountTax({
  taxableAmount: 100, exemptAmount: 100, serviceAndFees: 20, discount: 50,
  enabled: true, rate: 15, inclusive: true,
});
ok('discount split taxable/exempt, fees untouched', a1.taxableAfterDiscount === 75 && a1.exemptAfterDiscount === 75 && a1.feesAfterDiscount === 20);
ok('tax on 75+20 inclusive 15%', near(a1.taxAmount, 95 - 95 / 1.15) && near(a1.total, 170));
const a2 = allocateInvoiceDiscountTax({
  taxableAmount: 100, exemptAmount: 0, serviceAndFees: 20, discount: 110,
  enabled: true, rate: 15, inclusive: false,
});
ok('discount exceeding lines reduces fees', a2.taxableAfterDiscount === 0 && a2.feesAfterDiscount === 10 && near(a2.taxAmount, 1.5) && near(a2.total, 11.5));
const a3 = allocateInvoiceDiscountTax({
  taxableAmount: 0, exemptAmount: 0, serviceAndFees: 20, discount: 5,
  enabled: true, rate: 15, inclusive: true,
});
ok('fees-only discount', a3.feesAfterDiscount === 15 && near(a3.total, 15));
// Sales/Tables/preview share the helper (source check)
for (const f of ['src/components/views/SalesView.tsx', 'src/components/views/TablesPosView.tsx']) {
  const src = readFileSync(f, 'utf8');
  ok(`${f} uses allocateInvoiceDiscountTax`, src.includes('allocateInvoiceDiscountTax') && !src.includes('computeTaxBreakdown'));
}
ok('Tables preview caps discount at subtotal+fees', readFileSync('src/components/views/TablesPosView.tsx', 'utf8').includes('Math.min(subtotal + fees'));

// Item revenue ties to invoice net (discount + fees + VAT inclusive).
const sale1 = {
  items: [
    { lineTotal: 115, taxExempt: false },
    { lineTotal: 50, taxExempt: true },
  ],
  discount: 16.5, serviceFee: 23, taxAmount: 15.9, taxRate: 15, taxInclusive: true,
};
// alloc: lineDiscount 16.5/165=10% -> taxable 103.5, exempt 45, fees 23; tax=(126.5)*15/115=16.5? recompute below via helper
const alloc1 = allocateInvoiceDiscountTax({
  taxableAmount: 115, exemptAmount: 50, serviceAndFees: 23, discount: 16.5,
  enabled: true, rate: 15, inclusive: true,
});
sale1.taxAmount = alloc1.taxAmount;
const lineRev = sale1.items.reduce((acc, l) => acc + getSaleLineNetRevenue(sale1, l), 0);
ok('item revenue + fees excl VAT = subtotalBeforeTax', near(lineRev + 23 / 1.15, alloc1.subtotalBeforeTax));
// Fallback without taxRate still accounts fee VAT.
const sale1b = { ...sale1, taxRate: undefined };
const lineRevB = sale1b.items.reduce((acc, l) => acc + getSaleLineNetRevenue(sale1b, l), 0);
ok('item revenue fallback includes fee VAT', near(lineRevB + 23 / 1.15, alloc1.subtotalBeforeTax));

// 2) ETA matches invoice discount/fees/tax/total.
const shop = {
  shopName: 'مطعم', taxRegistrationNumber: '123456789', etaEnabled: true,
  etaActivityCode: '5610', etaDefaultItemCode: 'EG-123456789-1',
} as never;
const etaSale = {
  invoiceNumber: 'INV-1', invoiceDate: '2026-12-24', customerName: 'عميل',
  items: [
    { itemId: 'a', itemName: 'وجبة', unit: 'وجبة', qty: 2, unitPrice: 57, lineTotal: 114, taxExempt: false },
    { itemId: 'b', itemName: 'معفى', unit: 'قطعة', qty: 1, unitPrice: 50, lineTotal: 50, taxExempt: true },
  ],
  serviceFee: 20, deliveryFee: 10, discount: 16.4,
  taxRate: 14, taxInclusive: true, sellerName: 'مطعم', sellerTaxNumber: '123456789',
  market: 'EG', status: 'مكتملة', total: 0, taxAmount: 0,
} as never;
const etaAlloc = allocateInvoiceDiscountTax({
  taxableAmount: 114, exemptAmount: 50, serviceAndFees: 30, discount: 16.4,
  enabled: true, rate: 14, inclusive: true,
});
(etaSale as { total: number }).total = etaAlloc.total;
(etaSale as { taxAmount: number }).taxAmount = etaAlloc.taxAmount;
const doc = buildEtaInvoiceDocument(etaSale, shop) as {
  totalAmount: number; netAmount: number; totalSalesAmount: number;
  totalDiscountAmount: number; extraDiscountAmount: number;
  taxTotals: { amount: number }[];
  invoiceLines: { netTotal: number; discount: { amount: number }; taxableItems: { amount: number; rate: number }[] }[];
};
ok('ETA total = invoice total', near(doc.totalAmount, etaAlloc.total));
ok('ETA tax = invoice tax', near(doc.taxTotals[0].amount, etaAlloc.taxAmount));
ok('ETA net + tax = total', near(doc.netAmount + doc.taxTotals[0].amount, doc.totalAmount));
ok('ETA sales - discount = net', near(doc.totalSalesAmount - doc.totalDiscountAmount, doc.netAmount));
ok('ETA discount in lines, extra = 0', doc.extraDiscountAmount === 0 && doc.totalDiscountAmount > 0);
ok('ETA fee lines taxable', doc.invoiceLines.slice(2).every((l) => l.taxableItems[0].rate === 14 && l.taxableItems[0].amount > 0));
ok('ETA exempt line untaxed', doc.invoiceLines[1].taxableItems[0].amount === 0);
// Legacy stored totals win even if allocation differs by cents.
(etaSale as { total: number }).total = etaAlloc.total - 0.03;
(etaSale as { taxAmount: number }).taxAmount = etaAlloc.taxAmount - 0.01;
const doc2 = buildEtaInvoiceDocument(etaSale, shop) as typeof doc;
ok('ETA reconciles to stored legacy total/tax', near(doc2.totalAmount, etaAlloc.total - 0.03) && near(doc2.taxTotals[0].amount, etaAlloc.taxAmount - 0.01) && near(doc2.netAmount + doc2.taxTotals[0].amount, doc2.totalAmount));

// 3) Saudi QR validation / no truncation / snapshot gate (source).
ok('valid Saudi VAT', isValidSaudiVatNumber('300000000000003') && isValidSaudiVatNumber('٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣'));
ok('invalid Saudi VAT rejected', !isValidSaudiVatNumber('123456789') && !isValidSaudiVatNumber('30000000000000') && !isValidSaudiVatNumber('400000000000003'));
const qr = encodeZatcaQr({ sellerName: 'متجر', vatNumber: '300000000000003', timestampIso: '2026-12-24T10:00:00Z', totalWithVat: 115, vatTotal: 15 });
ok('QR encodes valid', qr.length > 0);
ok('QR refuses invalid VAT', encodeZatcaQr({ sellerName: 'متجر', vatNumber: '123', timestampIso: '2026-12-24T10:00:00Z', totalWithVat: 115, vatTotal: 15 }) === '');
ok('QR refuses >255-byte seller name (no truncation)', encodeZatcaQr({ sellerName: 'م'.repeat(200), vatNumber: '300000000000003', timestampIso: '2026-12-24T10:00:00Z', totalWithVat: 115, vatTotal: 15 }) === '');
ok('QR refuses NaN / vat>total / bad time', encodeZatcaQr({ sellerName: 'x', vatNumber: '300000000000003', timestampIso: '2026-12-24T10:00:00Z', totalWithVat: NaN, vatTotal: 0 }) === ''
  && encodeZatcaQr({ sellerName: 'x', vatNumber: '300000000000003', timestampIso: '2026-12-24T10:00:00Z', totalWithVat: 10, vatTotal: 15 }) === ''
  && encodeZatcaQr({ sellerName: 'x', vatNumber: '300000000000003', timestampIso: 'junk', totalWithVat: 10, vatTotal: 1 }) === '');
const printSrc = readFileSync('src/components/PrintReceiptModal.tsx', 'utf8');
ok('QR uses seller snapshot', printSrc.includes('sale.sellerName') && printSrc.includes('qrSellerName'));
ok('no zero-tax QR without tax snapshot', printSrc.includes('taxAmount > 0 || (hasTaxSnapshot && taxRate > 0)'));

// 4) Purchase cost excl recoverable VAT, exempt, edit reject + FEFO.
ok('inclusive taxable cost excl VAT', purchaseCostExclVat(115, { enabled: true, rate: 15, inclusive: true }) === 100);
ok('exempt cost unchanged', purchaseCostExclVat(115, { taxExempt: true, enabled: true, rate: 15, inclusive: true }) === 115);
ok('exclusive cost already net', purchaseCostExclVat(100, { enabled: true, rate: 15, inclusive: false }) === 100);
ok('unregistered cost unchanged', purchaseCostExclVat(115, { enabled: false, rate: 15, inclusive: true }) === 115);
const wavg = computeWeightedAverageCosts(
  [{ id: 'a', buyPrice: 999, taxExempt: false }, { id: 'b', buyPrice: 999, taxExempt: true }] as never,
  [{ status: 'مكتملة', taxRate: 15, taxInclusive: true, items: [
    { itemId: 'a', qty: 2, lineTotal: 230 }, { itemId: 'b', qty: 1, lineTotal: 115 },
  ] }] as never,
);
ok('weighted avg excl VAT, exempt full', wavg.get('a') === 100 && wavg.get('b') === 115);
ok('purchase preview splits exempt', readFileSync('src/components/views/PurchasesView.tsx', 'utf8').includes('exemptAmount: exempt'));
const editCheck = validatePurchaseEditStock([{ itemId: 'a', itemName: 'أ', requiredQty: 5, availableQty: 3 }]);
ok('edit stock shortage rejects', !editCheck.ok && editCheck.message.includes('لا يمكن تعديل'));
ok('edit stock sufficient ok', validatePurchaseEditStock([{ itemId: 'a', itemName: 'أ', requiredQty: 3, availableQty: 3 }]).ok);
for (const f of ['src/services/shopService.ts', 'src/services/localOfflineStore.ts']) {
  const src = readFileSync(f, 'utf8');
  ok(`${f} edit validates stock + buyPrice excl VAT`, src.includes('validatePurchaseEditStock') && src.includes('purchaseCostExclVat'));
}
const batches = [
  { id: 'b1', itemId: 'a', itemName: 'أ', unit: 'كجم', qtyInitial: 10, qtyRemaining: 4, unitCost: 100, expiryDate: '2027-01-01', purchaseId: 'p1' },
  { id: 'b2', itemId: 'a', itemName: 'أ', unit: 'كجم', qtyInitial: 10, qtyRemaining: 10, unitCost: 100, expiryDate: '2027-06-01', purchaseId: 'p1' },
];
const planDown = planPurchaseBatchAdjustment(batches, [{ itemId: 'a', qty: 20 }], [{ itemId: 'a', itemName: 'أ', qty: 14, unitCost: 90 }]);
ok('FEFO decrease earliest expiry first', planDown.ok && planDown.updates[0].batchId === 'b1' && planDown.updates[0].qtyRemaining === 0 && planDown.updates[1].qtyRemaining === 8);
const planShort = planPurchaseBatchAdjustment(batches, [{ itemId: 'a', qty: 20 }], [{ itemId: 'a', qty: 2, unitCost: 90 }]);
ok('FEFO decrease beyond remaining rejects', !planShort.ok);
const planUp = planPurchaseBatchAdjustment(batches, [{ itemId: 'a', qty: 20 }], [{ itemId: 'a', qty: 25, unitCost: 90 }]);
ok('FEFO increase tops latest batch + cost', planUp.ok && planUp.updates[0].batchId === 'b2' && planUp.updates[0].qtyRemaining === 15 && planUp.updates[0].unitCost === 90);
const planCreate = planPurchaseBatchAdjustment([], [{ itemId: 'a', qty: 0 }], [{ itemId: 'a', itemName: 'أ', qty: 5, unitCost: 90, expiryDate: '2027-01-01' }]);
ok('FEFO increase without batch creates', planCreate.ok && planCreate.creates.length === 1 && planCreate.creates[0].qty === 5);

// 5) NaN guards + legacy Saudi taxEnabled.
const legacySa = getShopTaxConfig({ market: 'SA', currency: 'ر.س' } as never);
ok('legacy Saudi taxEnabled defaults on', legacySa.enabled && legacySa.rate === 15);
const legacyOther = getShopTaxConfig({ market: 'OTHER' } as never);
ok('legacy OTHER stays off', !legacyOther.enabled && legacyOther.rate === 0);
const explicitOff = getShopTaxConfig({ market: 'SA', taxEnabled: false, taxRate: 15 } as never);
ok('explicit off respected', !explicitOff.enabled && explicitOff.rate === 0);
const nanCfg = getShopTaxConfig({ market: 'SA', taxEnabled: true, taxRate: NaN } as never);
ok('NaN taxRate falls back to preset', nanCfg.rate === 15);
const nanBreak = computeTaxBreakdown({ taxableAmount: NaN, exemptAmount: NaN, serviceAndFees: Infinity, enabled: true, rate: NaN, inclusive: true });
ok('NaN breakdown finite zero', [nanBreak.taxableBase, nanBreak.taxAmount, nanBreak.total].every(Number.isFinite) && nanBreak.total === 0);
const nanAlloc = allocateInvoiceDiscountTax({ taxableAmount: 100, discount: NaN, enabled: true, rate: 15, inclusive: true });
ok('NaN discount treated zero', nanAlloc.discount === 0 && near(nanAlloc.total, 100));

console.log(`\n${pass} PASS`);
