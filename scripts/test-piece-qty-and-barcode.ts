// Run: ./node_modules/.bin/tsx scripts/test-piece-qty-and-barcode.ts
// Verifies whole-number enforcement for 'قطعة' items across all local store paths
// and hard duplicate-barcode blocking + cleanup detection helpers.

// @ts-ignore minimal localStorage shim
globalThis.localStorage = (() => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  };
})();

const {
  assertUnitQty,
  defaultQtyForUnit,
  isWholeNumberUnit,
  quickQuantitiesForUnit,
  validateUnitQty,
} = await import('../src/lib/qtyRules');
const {
  duplicateBarcodeErrorMessage,
  findBarcodeMatches,
  findDuplicateBarcodeGroups,
  findDuplicateBarcodeItem,
  normalizeBarcodeKey,
} = await import('../src/lib/barcodeUtils');
const {
  adjustLocalItemStock,
  buildLocalShopRestoreBundle,
  commitLocalInventoryStocktake,
  createLocalPurchaseInvoice,
  createLocalSaleInvoice,
  readLocalDbSnapshot,
  saveLocalFishItem,
  updateLocalPurchaseInvoice,
  updateLocalSaleInvoice,
} = await import('../src/services/localOfflineStore');
const { parseShopBackup } = await import('../src/services/shopService');

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  console.log(cond ? 'PASS' : 'FAIL', name);
  if (cond) pass++;
  else fail++;
}
function throwsMatching(name: string, fn: () => unknown, pattern: RegExp) {
  try {
    fn();
    ok(`${name} (expected throw)`, false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const matched = pattern.test(msg);
    if (!matched) console.log('  got:', msg);
    ok(name, matched);
  }
}

const actor = { id: 'owner', name: 'المدير العام', role: 'مالك' as const };
const today = '2026-12-24';

// ── 1) Pure qtyRules ──────────────────────────────────────────────────────────
ok('isWholeNumberUnit قطعة', isWholeNumberUnit('قطعة') === true);
ok('isWholeNumberUnit كجم', isWholeNumberUnit('كجم') === false);
ok('defaultQtyForUnit قطعة is 1', defaultQtyForUnit('قطعة') === 1);
ok('defaultQtyForUnit كجم is 1', defaultQtyForUnit('كجم') === 1);
ok(
  'quickQuantitiesForUnit قطعة are whole numbers',
  JSON.stringify(quickQuantitiesForUnit('قطعة')) === JSON.stringify([1, 2, 3, 5, 10]),
);
ok(
  'quickQuantitiesForUnit كجم include fractions',
  JSON.stringify(quickQuantitiesForUnit('كجم')) === JSON.stringify([0.25, 0.5, 1, 2, 5]),
);
ok('validateUnitQty rejects 0.5 for قطعة', validateUnitQty(0.5, 'قطعة', 'الكمية') !== null);
ok('validateUnitQty rejects 3.5 for قطعة', validateUnitQty(3.5, 'قطعة', 'الرصيد', { allowZero: true }) !== null);
ok('validateUnitQty accepts 0 with allowZero for قطعة', validateUnitQty(0, 'قطعة', 'الرصيد', { allowZero: true }) === null);
ok('validateUnitQty accepts 4 for قطعة', validateUnitQty(4, 'قطعة', 'الكمية') === null);
ok('validateUnitQty accepts 0.5 for كجم', validateUnitQty(0.5, 'كجم', 'الكمية') === null);
throwsMatching('assertUnitQty throws on 0.5 قطعة', () => assertUnitQty(0.5, 'قطعة', 'الكمية'), /أرقاماً صحيحة/);

// ── 2) Pure barcodeUtils ──────────────────────────────────────────────────────
ok('normalizeBarcodeKey handles Arabic digits, whitespace, case', normalizeBarcodeKey(' ٦٢٢ AB 123 ') === '622ab123');

const sampleItems = [
  { id: '1', name: 'شاحن', barcode: '62210001', active: true },
  { id: '2', name: 'كابل', barcode: '٦٢٢١٠٠٠١ ', active: true },
  { id: '3', name: 'سماعة', barcode: '62210002', active: true },
  { id: '4', name: 'جراب أ', barcode: '', active: true },
  { id: '5', name: 'جراب ب', barcode: '   ', active: true },
  { id: '6', name: 'قديم غير نشط', barcode: '62210002', active: false },
];

ok('findDuplicateBarcodeItem finds normalized dup', findDuplicateBarcodeItem(sampleItems, '62210001', '99')?.id === '1');
ok('findDuplicateBarcodeItem ignores self', findDuplicateBarcodeItem(sampleItems, '62210002', '3')?.id === '6');
ok('findDuplicateBarcodeItem ignores empty', findDuplicateBarcodeItem(sampleItems, '', '99') === null);

const groups = findDuplicateBarcodeGroups(sampleItems);
ok('findDuplicateBarcodeGroups returns 2 duplicate groups', groups.length === 2);
ok('group 62210001 has items 1 & 2', groups[0].items.map((i) => i.id).join(',') === '1,2');
ok('group 62210002 has items 3 & 6', groups[1].items.map((i) => i.id).join(',') === '3,6');

const activeMatches = findBarcodeMatches(sampleItems, new Set(['62210001']), true);
ok('findBarcodeMatches returns both duplicates (not first only)', activeMatches.length === 2);
const activeSingle = findBarcodeMatches(sampleItems, new Set(['62210002']), true);
ok('findBarcodeMatches activeOnly excludes inactive item', activeSingle.length === 1 && activeSingle[0].id === '3');
const allMatches = findBarcodeMatches(sampleItems, new Set(['62210002']), false);
ok('findBarcodeMatches activeOnly=false returns both', allMatches.length === 2);
ok('duplicateBarcodeErrorMessage mentions barcode and name', duplicateBarcodeErrorMessage('1234', 'شاحن').includes('شاحن') && duplicateBarcodeErrorMessage('1234', 'شاحن').includes('1234'));

// ── 3) localOfflineStore guards ───────────────────────────────────────────────
throwsMatching(
  'saveLocalFishItem blocks fractional stockQty for قطعة',
  () =>
    saveLocalFishItem(
      {
        name: 'سماعة',
        barcode: 'BC-100',
        category: 'إكسسوارات',
        unit: 'قطعة',
        buyPrice: 50,
        sellPrice: 100,
        openingStock: 4,
        stockQty: 3.5,
        minStock: 1,
        active: true,
      },
      actor,
    ),
  /أرقاماً صحيحة/,
);
throwsMatching(
  'saveLocalFishItem blocks fractional openingStock for قطعة',
  () =>
    saveLocalFishItem(
      {
        name: 'سماعة',
        barcode: 'BC-101',
        category: 'إكسسوارات',
        unit: 'قطعة',
        buyPrice: 50,
        sellPrice: 100,
        openingStock: 1.5,
        stockQty: 2,
        minStock: 1,
        active: true,
      },
      actor,
    ),
  /أرقاماً صحيحة/,
);
throwsMatching(
  'saveLocalFishItem blocks fractional minStock for قطعة',
  () =>
    saveLocalFishItem(
      {
        name: 'سماعة',
        barcode: 'BC-102',
        category: 'إكسسوارات',
        unit: 'قطعة',
        buyPrice: 50,
        sellPrice: 100,
        openingStock: 2,
        stockQty: 2,
        minStock: 0.5,
        active: true,
      },
      actor,
    ),
  /أرقاماً صحيحة/,
);

const pieceId = saveLocalFishItem(
  {
    name: 'شاحن أصلي',
    barcode: '62299901',
    category: 'إكسسوارات',
    unit: 'قطعة',
    buyPrice: 100,
    sellPrice: 150,
    openingStock: 4,
    stockQty: 4,
    minStock: 1,
    active: true,
  },
  actor,
);
const kgId = saveLocalFishItem(
  {
    name: 'مكسرات',
    barcode: '62299902',
    category: 'بقالة',
    unit: 'كجم',
    buyPrice: 200,
    sellPrice: 300,
    openingStock: 5.5,
    stockQty: 5.5,
    minStock: 0.5,
    active: true,
  },
  actor,
);
ok('saveLocalFishItem allows whole قطعة & decimal كجم', Boolean(pieceId && kgId));

// Self-edit keeping same barcode succeeds
saveLocalFishItem(
  {
    id: pieceId,
    name: 'شاحن أصلي',
    barcode: '62299901',
    category: 'إكسسوارات',
    unit: 'قطعة',
    buyPrice: 100,
    sellPrice: 160,
    openingStock: 4,
    stockQty: 4,
    minStock: 1,
    active: true,
  },
  actor,
);
ok('saveLocalFishItem allows self-edit with same barcode', true);

// Duplicate barcode (normalized Arabic digits + spaces) is hard-blocked
throwsMatching(
  'saveLocalFishItem hard-blocks duplicate barcode on create',
  () =>
    saveLocalFishItem(
      {
        name: 'كابل مقلد',
        barcode: ' ٦٢٢٩٩٩٠١ ',
        category: 'إكسسوارات',
        unit: 'قطعة',
        buyPrice: 20,
        sellPrice: 50,
        openingStock: 2,
        stockQty: 2,
        minStock: 1,
        active: true,
      },
      actor,
    ),
  /مسجل بالفعل/,
);

// Multiple empty barcodes are allowed
const empty1 = saveLocalFishItem(
  {
    name: 'صنف بدون باركود 1',
    barcode: '',
    category: 'إكسسوارات',
    unit: 'قطعة',
    buyPrice: 10,
    sellPrice: 20,
    openingStock: 5,
    stockQty: 5,
    minStock: 1,
    active: true,
  },
  actor,
);
const empty2 = saveLocalFishItem(
  {
    name: 'صنف بدون باركود 2',
    barcode: '   ',
    category: 'إكسسوارات',
    unit: 'قطعة',
    buyPrice: 10,
    sellPrice: 20,
    openingStock: 5,
    stockQty: 5,
    minStock: 1,
    active: true,
  },
  actor,
);
ok('saveLocalFishItem allows multiple empty barcodes', Boolean(empty1 && empty2));

// Duplicate barcode on edit is also blocked
throwsMatching(
  'saveLocalFishItem hard-blocks duplicate barcode on edit',
  () =>
    saveLocalFishItem(
      {
        id: empty1,
        name: 'صنف بدون باركود 1',
        barcode: '62299901',
        category: 'إكسسوارات',
        unit: 'قطعة',
        buyPrice: 10,
        sellPrice: 20,
        openingStock: 5,
        stockQty: 5,
        minStock: 1,
        active: true,
      },
      actor,
    ),
  /مسجل بالفعل/,
);

// Quick stock adjust
throwsMatching(
  'adjustLocalItemStock blocks 3.5 for قطعة',
  () => adjustLocalItemStock(pieceId, 3.5, actor),
  /أرقاماً صحيحة/,
);
adjustLocalItemStock(pieceId, 4, actor);
ok('adjustLocalItemStock allows whole 4 for قطعة', readLocalDbSnapshot().items.find((i) => i.id === pieceId)?.stockQty === 4);

// Stocktake
throwsMatching(
  'commitLocalInventoryStocktake blocks 2.5 for قطعة',
  () =>
    commitLocalInventoryStocktake(
      {
        stocktakeDate: today,
        type: 'جرد دوري',
        notes: '',
        lines: [{ itemId: pieceId, actualQty: 2.5 }],
      },
      actor,
    ),
  /أرقاماً صحيحة/,
);
commitLocalInventoryStocktake(
  {
    stocktakeDate: today,
    type: 'جرد دوري',
    notes: '',
    lines: [{ itemId: pieceId, actualQty: 4 }],
  },
  actor,
);
ok('commitLocalInventoryStocktake allows whole 4 for قطعة', true);

// Sale invoice create & update
throwsMatching(
  'createLocalSaleInvoice blocks 0.5 for قطعة',
  () =>
    createLocalSaleInvoice(
      {
        customerName: 'عميل نقدي',
        customerPhone: '',
        paymentMethod: 'نقدي',
        paidAmount: 80,
        serviceFee: 0,
        discount: 0,
        notes: '',
        invoiceDate: today,
        lines: [{ itemId: pieceId, qty: 0.5, unitPrice: 160 }],
      },
      actor,
    ),
  /أرقاماً صحيحة/,
);

const saleRes = createLocalSaleInvoice(
  {
    customerName: 'عميل نقدي',
    customerPhone: '',
    paymentMethod: 'نقدي',
    paidAmount: 160,
    serviceFee: 0,
    discount: 0,
    notes: '',
    invoiceDate: today,
    lines: [{ itemId: pieceId, qty: 1, unitPrice: 160 }],
  },
  actor,
);
ok(
  'createLocalSaleInvoice allows 1 قطعة and stock becomes integer 3',
  readLocalDbSnapshot().items.find((i) => i.id === pieceId)?.stockQty === 3,
);

throwsMatching(
  'updateLocalSaleInvoice blocks 0.5 for قطعة',
  () =>
    updateLocalSaleInvoice(
      saleRes.saleId,
      {
        customerName: 'عميل نقدي',
        customerPhone: '',
        paymentMethod: 'نقدي',
        paidAmount: 80,
        serviceFee: 0,
        discount: 0,
        notes: '',
        invoiceDate: today,
        lines: [{ itemId: pieceId, qty: 0.5, unitPrice: 160 }],
      },
      actor,
    ),
  /أرقاماً صحيحة/,
);

// Decimal sale on كجم still works
createLocalSaleInvoice(
  {
    customerName: 'عميل نقدي',
    customerPhone: '',
    paymentMethod: 'نقدي',
    paidAmount: 150,
    serviceFee: 0,
    discount: 0,
    notes: '',
    invoiceDate: today,
    lines: [{ itemId: kgId, qty: 0.5, unitPrice: 300 }],
  },
  actor,
);
ok(
  'createLocalSaleInvoice allows 0.5 كجم',
  readLocalDbSnapshot().items.find((i) => i.id === kgId)?.stockQty === 5,
);

// Purchase invoice create & update
throwsMatching(
  'createLocalPurchaseInvoice blocks 1.5 for قطعة',
  () =>
    createLocalPurchaseInvoice({
      supplierName: 'مورد',
      supplierPhone: '',
      paymentMethod: 'نقدي',
      paidAmount: 150,
      notes: '',
      invoiceDate: today,
      lines: [{ itemId: pieceId, qty: 1.5, unitCost: 100, updateItemBuyPrice: false }],
    }),
  /أرقاماً صحيحة/,
);

const purchaseRes = createLocalPurchaseInvoice({
  supplierName: 'مورد',
  supplierPhone: '',
  paymentMethod: 'نقدي',
  paidAmount: 200,
  notes: '',
  invoiceDate: today,
  lines: [{ itemId: pieceId, qty: 2, unitCost: 100, updateItemBuyPrice: false }],
});
ok(
  'createLocalPurchaseInvoice allows 2 قطعة and stock becomes 5',
  readLocalDbSnapshot().items.find((i) => i.id === pieceId)?.stockQty === 5,
);

throwsMatching(
  'updateLocalPurchaseInvoice blocks 1.5 for قطعة',
  () =>
    updateLocalPurchaseInvoice(
      purchaseRes.purchaseId,
      {
        supplierName: 'مورد',
        supplierPhone: '',
        paymentMethod: 'نقدي',
        paidAmount: 150,
        notes: '',
        invoiceDate: today,
        lines: [{ itemId: pieceId, qty: 1.5, unitCost: 100, updateItemBuyPrice: false }],
      },
      actor,
    ),
  /أرقاماً صحيحة/,
);

// Restore / Import blocks fractional قطعة in items and branchStock
const badItemBackup = parseShopBackup(
  JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    shop: { shopName: 'نشار', currency: 'ج.م', phone: '', address: '', onboardingCompleted: true },
    items: [
      {
        id: 'imp-1',
        name: 'شاحن مستورد',
        category: 'إكسسوارات',
        unit: 'قطعة',
        buyPrice: 10,
        sellPrice: 20,
        openingStock: 3.5,
        stockQty: 3.5,
        minStock: 1,
        active: true,
      },
    ],
    parties: [],
    stocktakes: [],
    sales: [],
    purchases: [],
    treasury: [],
  }),
);
throwsMatching(
  'buildLocalShopRestoreBundle blocks unapproved fractional قطعة item stock',
  () => buildLocalShopRestoreBundle(badItemBackup, actor),
  /معاينة الترحيل/,
);

const badBranchBackup = parseShopBackup(
  JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    shop: { shopName: 'نشار', currency: 'ج.م', phone: '', address: '', onboardingCompleted: true },
    items: [
      {
        id: 'imp-2',
        name: 'شاحن سليم',
        category: 'إكسسوارات',
        unit: 'قطعة',
        buyPrice: 10,
        sellPrice: 20,
        openingStock: 4,
        stockQty: 4,
        minStock: 1,
        active: true,
      },
    ],
    branchStock: [
      { id: 'bs-1', branchId: 'main', itemId: 'imp-2', stockQty: 2.5, minStock: 1 },
    ],
    parties: [],
    stocktakes: [],
    sales: [],
    purchases: [],
    treasury: [],
  }),
);
throwsMatching(
  'buildLocalShopRestoreBundle blocks unapproved fractional قطعة branchStock',
  () => buildLocalShopRestoreBundle(badBranchBackup, actor),
  /معاينة الترحيل/,
);

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
