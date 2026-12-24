// Run: npx --yes tsx scripts/test-backup-piece-migration.ts
// Verifies legacy backup migration preview, explicit approval enforcement,
// approved stocktake adjustment records, original backup preservation, and
// untouched historical invoices.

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
  buildDefaultMigrationValues,
  buildMigrationAdjustmentRecords,
  inspectLegacyPieceFractions,
  makeBranchMigrationKey,
  makeItemMigrationKey,
  validatePieceMigrationApproval,
} = await import('../src/lib/backupMigration');
const { readLocalDbSnapshot } = await import('../src/services/localOfflineStore');
const { parseShopBackup, restoreShopBackup } = await import('../src/services/shopService');

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  console.log(cond ? 'PASS' : 'FAIL', name);
  if (cond) pass++;
  else fail++;
}

const actor = { id: 'owner', name: 'المدير العام', role: 'مالك' as const };

const legacyJson = JSON.stringify({
  version: 1,
  exportedAt: '2026-11-15T10:00:00.000Z',
  shop: {
    shopName: 'نشار',
    currency: 'ج.م',
    phone: '01000000000',
    address: 'القاهرة',
    nextSaleSeq: 5,
    nextPurchaseSeq: 3,
    onboardingCompleted: true,
  },
  branches: [
    { id: 'main', name: 'الفرع الرئيسي', isMain: true, active: true },
    { id: 'br_2', name: 'فرع المعادي', isMain: false, active: true },
  ],
  items: [
    {
      id: 'it_piece',
      name: 'شاحن سريع',
      category: 'إكسسوارات',
      unit: 'قطعة',
      buyPrice: 100,
      sellPrice: 150,
      openingStock: 4.5,
      stockQty: 3.5,
      minStock: 1.5,
      active: true,
    },
    {
      id: 'it_kg',
      name: 'مكسرات',
      category: 'بقالة',
      unit: 'كجم',
      buyPrice: 200,
      sellPrice: 300,
      openingStock: 5.5,
      stockQty: 2.25,
      minStock: 0.5,
      active: true,
    },
  ],
  branchStock: [
    { id: 'br_2__it_piece', branchId: 'br_2', itemId: 'it_piece', itemName: 'شاحن سريع', unit: 'قطعة', stockQty: 2.5, minStock: 1 },
  ],
  parties: [],
  stocktakes: [],
  sales: [
    {
      id: 'sale_1',
      invoiceNumber: 'INV-0001',
      customerName: 'عميل قديم',
      customerPhone: '',
      items: [
        { itemId: 'it_piece', itemName: 'شاحن سريع', unit: 'قطعة', qty: 0.5, unitPrice: 150, costPrice: 100, lineTotal: 75 },
      ],
      subtotal: 75,
      serviceFee: 0,
      discount: 0,
      total: 75,
      totalCost: 50,
      paidAmount: 75,
      paymentMethod: 'نقدي',
      status: 'مكتملة',
      notes: '',
      invoiceDate: '2026-11-10',
      currency: 'ج.م',
    },
  ],
  purchases: [
    {
      id: 'pur_1',
      invoiceNumber: 'PUR-0001',
      supplierName: 'مورد قديم',
      supplierPhone: '',
      items: [
        { itemId: 'it_piece', itemName: 'شاحن سريع', unit: 'قطعة', qty: 1.5, unitCost: 100, lineTotal: 150 },
      ],
      total: 150,
      paidAmount: 150,
      paymentMethod: 'نقدي',
      status: 'مكتملة',
      notes: '',
      invoiceDate: '2026-11-01',
      currency: 'ج.م',
    },
  ],
  treasury: [],
  staff: [],
  auditLogs: [],
  closings: [],
});

const parsed = parseShopBackup(legacyJson);
const snapshotBefore = JSON.stringify(parsed);

// 1) Preview detects all fractional قطعة fields and ignores كجم
const preview = inspectLegacyPieceFractions(parsed);
ok('preview affectedItemCount = 1', preview.affectedItemCount === 1);
ok('preview adjustments length = 4 (stock, opening, min, branch stock)', preview.adjustments.length === 4);
ok('preview stockAdjustCount = 2', preview.stockAdjustCount === 2);
ok('preview metadataAdjustCount = 2', preview.metadataAdjustCount === 2);
ok('preview historicalInvoiceLines = 2 (1 sale + 1 purchase)', preview.historicalInvoiceLines.length === 2);
ok('preview does not flag كجم item', !preview.adjustments.some((a) => a.itemId === 'it_kg'));

// 2) Rounding presets
const nearest = buildDefaultMigrationValues(preview, 'nearest');
const floor = buildDefaultMigrationValues(preview, 'floor');
const ceil = buildDefaultMigrationValues(preview, 'ceil');
const kStock = makeItemMigrationKey('it_piece', 'stockQty');
const kOpening = makeItemMigrationKey('it_piece', 'openingStock');
const kMin = makeItemMigrationKey('it_piece', 'minStock');
const kBrStock = makeBranchMigrationKey('br_2', 'it_piece', 'stockQty');
ok('nearest rounds 3.5 -> 4', nearest[kStock] === 4);
ok('floor rounds 3.5 -> 3', floor[kStock] === 3);
ok('ceil rounds 3.5 -> 4', ceil[kStock] === 4);
ok('branchStock key resolved', floor[kBrStock] === 2);

// 3) Approval validation
ok('rejects missing approval', !validatePieceMigrationApproval(preview).ok);
ok(
  'rejects fractional approval value',
  !validatePieceMigrationApproval(preview, { approved: true, valuesByKey: { ...floor, [kStock]: 3.5 } }).ok,
);
ok(
  'rejects negative approval value',
  !validatePieceMigrationApproval(preview, { approved: true, valuesByKey: { ...floor, [kMin]: -1 } }).ok,
);
ok('accepts valid whole approval values', validatePieceMigrationApproval(preview, { approved: true, valuesByKey: floor }).ok);

// 4) Build chunked adjustment records (max 200 lines per stocktake doc)
const bigPreview = {
  adjustments: Array.from({ length: 205 }, (_, i) => ({
    key: `item:it_${i}:stockQty`,
    scope: 'item' as const,
    itemId: `it_${i}`,
    itemName: `صنف ${i}`,
    field: 'stockQty' as const,
    fieldLabel: 'الرصيد الحالي',
    originalValue: 1.5,
    unitCost: 10,
    suggestedValue: 2,
  })),
  affectedItemCount: 205,
  stockAdjustCount: 205,
  metadataAdjustCount: 0,
  historicalInvoiceLines: [],
};
const bigValues = buildDefaultMigrationValues(bigPreview, 'floor');
const bigBundle = buildMigrationAdjustmentRecords({
  preview: bigPreview,
  valuesByKey: bigValues,
  backupExportedAt: '2026-11-15T10:00:00.000Z',
});
ok(
  'chunks >200 stocktake lines into 2 Firestore-safe docs (200 + 5)',
  Boolean(bigBundle && bigBundle.records.length === 2 && bigBundle.records[0].items.length === 200 && bigBundle.records[1].items.length === 5),
);
ok('notes clamped <= 300 chars', Boolean(bigBundle && bigBundle.records.every((r) => r.notes.length <= 300)));

// 5) restoreShopBackup without approval MUST reject (no silent rounding)
let rejectedUnapproved = false;
try {
  await restoreShopBackup('local_offline_shop', parsed, undefined, actor);
} catch (err) {
  rejectedUnapproved = /معاينة الترحيل/.test(err instanceof Error ? err.message : '');
}
ok('restoreShopBackup rejects unapproved legacy backup', rejectedUnapproved);
ok('input backup object untouched after rejection', JSON.stringify(parsed) === snapshotBefore);

// 6) restoreShopBackup WITH explicit approval applies integers, records official stocktakes + audit, preserves invoices
const customValues = {
  [kStock]: 3, // 3.5 -> 3 (diff -0.5, diffValue -50)
  [kOpening]: 4, // 4.5 -> 4
  [kMin]: 2, // 1.5 -> 2
  [kBrStock]: 3, // 2.5 -> 3 (diff +0.5, diffValue +50)
};
const res = await restoreShopBackup(
  'local_offline_shop',
  parsed,
  undefined,
  actor,
  { approved: true, valuesByKey: customValues, note: 'مطابقة الجرد الفعلي' },
);
ok('restore reports 2 migration stocktakes (main + br_2)', res.migrationStocktakesCreated === 2);
ok('restore reports 4 adjusted fields', res.migrationAdjustedCount === 4);
ok(
  'restore includes migration warning summary',
  Boolean((res.restoreWarnings || []).some((w) => w.includes('تسوية مخزون معتمدة'))),
);
ok('original parsed backup object never mutated', JSON.stringify(parsed) === snapshotBefore);

const db = readLocalDbSnapshot();
const pieceItem = db.items.find((i) => i.id === 'it_piece');
const kgItem = db.items.find((i) => i.id === 'it_kg');
const brEntry = (db.branchStock || []).find((e) => e.branchId === 'br_2' && e.itemId === 'it_piece');
ok('piece item stock updated to approved 3', pieceItem?.stockQty === 3 && pieceItem?.openingStock === 4 && pieceItem?.minStock === 2);
ok('kg item decimals preserved untouched', kgItem?.stockQty === 2.25 && kgItem?.openingStock === 5.5 && kgItem?.minStock === 0.5);
ok('branchStock updated to approved 3', brEntry?.stockQty === 3);

// Historical invoices preserved untouched
ok('sale invoice preserved with original 0.5 qty', db.sales[0]?.items[0]?.qty === 0.5 && db.sales[0]?.total === 75);
ok('purchase invoice preserved with original 1.5 qty', db.purchases[0]?.items[0]?.qty === 1.5 && db.purchases[0]?.total === 150);

// Approved StocktakeRecord entries recorded accurately
ok('2 approved StocktakeRecord entries stored', db.stocktakes.length === 2);
const mainSt = db.stocktakes.find((s) => !s.branchId);
const brSt = db.stocktakes.find((s) => s.branchId === 'br_2');
ok(
  'main stocktake records bookQty=3.5, actualQty=3, diffQty=-0.5, diffValue=-50',
  Boolean(
    mainSt &&
      mainSt.type === 'جرد دوري' &&
      mainSt.items[0].bookQty === 3.5 &&
      mainSt.items[0].actualQty === 3 &&
      mainSt.items[0].diffQty === -0.5 &&
      mainSt.totalDiffValue === -50 &&
      mainSt.notes.includes('مطابقة الجرد الفعلي'),
  ),
);
ok(
  'branch stocktake records bookQty=2.5, actualQty=3, diffQty=+0.5, diffValue=+50',
  Boolean(
    brSt &&
      brSt.items[0].bookQty === 2.5 &&
      brSt.items[0].actualQty === 3 &&
      brSt.items[0].diffQty === 0.5 &&
      brSt.totalDiffValue === 50,
  ),
);

// Audit log entry recorded
const migLog = db.auditLogs.find(
  (l) => l.action === 'تسوية مخزون' && l.entityType === 'جرد ومخزون',
);
ok(
  'audit log documents migration and preserved invoices',
  Boolean(migLog && migLog.details.includes('الفواتير الأصلية محفوظة') && migLog.details.includes('شاحن سريع')),
);

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
