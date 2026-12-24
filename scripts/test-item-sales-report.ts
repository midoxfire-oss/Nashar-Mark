import assert from 'node:assert/strict';
import { buildItemSalesReport, formatUnitQtyTotals } from '../src/lib/itemSalesReport';
import type { FishItem, SaleInvoice } from '../src/types/shop';

const items: FishItem[] = [
  {
    id: 'it-bolti',
    ownerId: 'u1',
    name: 'بلطي طازج',
    category: 'أسماك طازجة',
    unit: 'كجم',
    buyPrice: 50,
    sellPrice: 80,
    openingStock: 20,
    stockQty: 7.5,
    minStock: 10,
    imageUrl: '',
    active: true,
  },
  {
    id: 'it-shrimp',
    ownerId: 'u1',
    name: 'جمبري جامبو',
    category: 'قشريات',
    unit: 'كجم',
    buyPrice: 200,
    sellPrice: 300,
    openingStock: 5,
    stockQty: 0,
    minStock: 2,
    imageUrl: '',
    active: true,
  },
  {
    id: 'it-meal',
    ownerId: 'u1',
    name: 'وجبة مشاوي',
    category: 'وجبات',
    unit: 'وجبة',
    buyPrice: 40,
    sellPrice: 90,
    openingStock: 10,
    stockQty: 10,
    minStock: 2,
    imageUrl: '',
    active: true,
  },
];

const sales: SaleInvoice[] = [
  {
    id: 's1',
    ownerId: 'u1',
    invoiceNumber: 'INV-1',
    customerId: '',
    customerName: 'عميل 1',
    customerPhone: '',
    items: [
      { itemId: 'it-bolti', itemName: 'بلطي طازج', unit: 'كجم', qty: 10, unitPrice: 80, costPrice: 50, lineTotal: 800 },
      { itemId: 'it-shrimp', itemName: 'جمبري جامبو', unit: 'كجم', qty: 5, unitPrice: 300, costPrice: 200, lineTotal: 1500 },
    ],
    subtotal: 2300,
    serviceFee: 0,
    discount: 0,
    total: 2300,
    totalCost: 1500,
    paidAmount: 2300,
    paymentMethod: 'نقدي',
    status: 'مكتملة',
    notes: '',
    invoiceDate: '2026-12-22',
    currency: 'ج.م',
  },
  {
    // Cancelled sale must be excluded
    id: 's-cancel',
    ownerId: 'u1',
    invoiceNumber: 'INV-2',
    customerId: '',
    customerName: 'عميل ملغي',
    customerPhone: '',
    items: [
      { itemId: 'it-bolti', itemName: 'بلطي طازج', unit: 'كجم', qty: 99, unitPrice: 80, costPrice: 50, lineTotal: 7920 },
    ],
    subtotal: 7920,
    serviceFee: 0,
    discount: 0,
    total: 7920,
    totalCost: 4950,
    paidAmount: 0,
    paymentMethod: 'نقدي',
    status: 'ملغاة',
    notes: '',
    invoiceDate: '2026-12-22',
    currency: 'ج.م',
  },
  {
    // Second sale with discount + different currency to test dedup of remaining stock
    id: 's3',
    ownerId: 'u1',
    invoiceNumber: 'INV-3',
    customerId: '',
    customerName: 'عميل 2',
    customerPhone: '',
    items: [
      { itemId: 'it-bolti', itemName: 'بلطي طازج', unit: 'كجم', qty: 2.5, unitPrice: 20, costPrice: 12, lineTotal: 50 },
    ],
    subtotal: 50,
    serviceFee: 0,
    discount: 10,
    total: 40,
    totalCost: 30,
    paidAmount: 40,
    paymentMethod: 'تحويل بنكي',
    status: 'مكتملة',
    notes: '',
    invoiceDate: '2026-12-22',
    currency: 'ر.س',
  },
  {
    // Archived item sold historically
    id: 's4',
    ownerId: 'u1',
    invoiceNumber: 'INV-4',
    customerId: '',
    customerName: 'عميل 3',
    customerPhone: '',
    items: [
      { itemId: 'it-old', itemName: 'بوري قديم', unit: 'كجم', qty: 3, unitPrice: 100, costPrice: 70, lineTotal: 300 },
    ],
    subtotal: 300,
    serviceFee: 0,
    discount: 0,
    total: 300,
    totalCost: 210,
    paidAmount: 300,
    paymentMethod: 'نقدي',
    status: 'مكتملة',
    notes: '',
    invoiceDate: '2026-12-22',
    currency: 'ج.م',
  },
];

// 1. All rows, multi-currency
const full = buildItemSalesReport({
  items,
  sales,
  fallbackCurrency: 'ج.م',
  dateFrom: '2026-12-01',
  dateTo: '2026-12-31',
});

assert.equal(full.isMultiCurrency, true);
assert.equal(full.soldItemCount, 3); // bolti, shrimp, old
assert.equal(full.unsoldItemCount, 1); // meal
assert.equal(full.lowStockCount, 1); // bolti (7.5 <= 10)
assert.equal(full.outOfStockCount, 1); // shrimp (0)

const boltiEg = full.rows.find((r) => r.itemId === 'it-bolti' && r.currency === 'ج.م')!;
assert.equal(boltiEg.soldQty, 10);
assert.equal(boltiEg.netRevenue, 800);
assert.equal(boltiEg.avgUnitPrice, 80);
assert.equal(boltiEg.remainingQty, 7.5);
assert.equal(boltiEg.stockStatus, 'low');

const boltiSa = full.rows.find((r) => r.itemId === 'it-bolti' && r.currency === 'ر.س')!;
assert.equal(boltiSa.soldQty, 2.5);
assert.equal(boltiSa.netRevenue, 40); // 50 - 10 discount
assert.equal(boltiSa.avgUnitPrice, 16); // 40 / 2.5
assert.equal(boltiSa.remainingQty, 7.5);

// Remaining stock must NOT double-count bolti across ج.م & ر.س rows!
const remainingKg = full.remainingByUnit.find((u) => u.unit === 'كجم')?.qty;
assert.equal(remainingKg, 7.5); // only bolti (7.5) + shrimp (0)
const remainingMeals = full.remainingByUnit.find((u) => u.unit === 'وجبة')?.qty;
assert.equal(remainingMeals, 10);

// Sold qty sums active sales only (cancelled 99 excluded): 10 + 5 + 2.5 + 3 = 20.5 كجم
assert.equal(full.soldByUnit.find((u) => u.unit === 'كجم')?.qty, 20.5);
assert.equal(formatUnitQtyTotals(full.remainingByUnit), '10 وجبة · 7.5 كجم');

// Archived item preserved with archived status
const oldRow = full.rows.find((r) => r.itemId === 'it-old')!;
assert.equal(oldRow.stockStatus, 'archived');
assert.equal(oldRow.soldQty, 3);
assert.equal(oldRow.isCatalogItem, false);

// 2. Scope filters
const onlySold = buildItemSalesReport({
  items,
  sales,
  fallbackCurrency: 'ج.م',
  dateFrom: '2026-12-01',
  dateTo: '2026-12-31',
  scope: 'sold',
});
assert.ok(onlySold.rows.every((r) => r.soldQty > 0));
assert.equal(onlySold.unsoldItemCount, 0);

const onlyUnsold = buildItemSalesReport({
  items,
  sales,
  fallbackCurrency: 'ج.م',
  dateFrom: '2026-12-01',
  dateTo: '2026-12-31',
  scope: 'unsold',
});
assert.equal(onlyUnsold.rows.length, 1);
assert.equal(onlyUnsold.rows[0].itemId, 'it-meal');

// 3. Revenue per currency strictly separated
const revEg = full.revenueByCur.find((e) => e.currency === 'ج.م')?.amount;
const revSa = full.revenueByCur.find((e) => e.currency === 'ر.س')?.amount;
assert.equal(revEg, 2600); // 800 + 1500 + 300
assert.equal(revSa, 40);

console.log('ALL ITEM SALES & REMAINING STOCK REPORT TESTS PASSED.');
