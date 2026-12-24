// Unique invoice/purchase numbers + branch assignment + report-only
// migration proposal. Isolated: pure lib, local store with fake storage,
// sync upload with injected fakes. Never touches real data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildNumberingMigrationProposal,
  findDuplicateNumbers,
  findNumberConflicts,
  formatNumberingMigrationReport,
  getOrCreateDeviceTag,
  invoiceReservationDocId,
  makeOfflineInvoiceNumber,
  nextSeqAfterRecords,
  normalizeInvoiceNumberKey,
  parsePlainSeq,
} from '../src/lib/invoiceNumbers';
import { prepareUploadDoc, uploadMissingLocalRecords } from '../src/services/localToCloudSync';

let passed = 0;
const ok = (name: string, cond: unknown) => {
  assert.ok(cond, name);
  passed++;
  console.log(`ok ${passed} - ${name}`);
};

// --- pure numbering helpers ---
ok('normalize key trims/cases', normalizeInvoiceNumberKey(' inv-0237 ') === 'INV-0237');
ok('parse plain seq', parsePlainSeq('INV', 'INV-0237') === 237);
ok('tagged number is not plain seq', parsePlainSeq('INV', 'INV-MAIN-ABC123-0237') === 0);
ok('next seq after records respects floor',
  nextSeqAfterRecords('INV', [{ invoiceNumber: 'INV-0242' }], 100) === 243 &&
  nextSeqAfterRecords('INV', [], 50) === 50);

const store = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
};
const tag1 = getOrCreateDeviceTag(fakeStorage);
ok('device tag stable per device', tag1 === getOrCreateDeviceTag(fakeStorage) && /^[A-Z0-9]{6}$/.test(tag1));
const offlineA = makeOfflineInvoiceNumber('INV', 'main', 'ABC123', 237);
const offlineB = makeOfflineInvoiceNumber('INV', 'main', 'XYZ789', 237);
const offlineC = makeOfflineInvoiceNumber('INV', 'branch_2', 'ABC123', 237);
ok('offline numbers unique across devices/branches at same seq',
  new Set([offlineA, offlineB, offlineC]).size === 3 && offlineA === 'INV-MAIN-ABC123-0237');
ok('reservation id normalized + firestore-safe',
  invoiceReservationDocId('sale', ' inv-0237 ') === invoiceReservationDocId('sale', 'INV-0237') &&
  /^[a-zA-Z0-9_-]{1,128}$/.test(invoiceReservationDocId('purchase', 'فاتورة/١٢٣')));

// --- duplicate detection / conflicts (the reported shape) ---
const sales = [
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `old-${i}`, invoiceNumber: `INV-0${237 + i}`, invoiceDate: '2026-12-20',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `dup-${i}`, invoiceNumber: `INV-0${237 + i}`, invoiceDate: '2026-12-21',
  })),
  { id: 'extra', invoiceNumber: 'INV-0242', invoiceDate: '2026-12-22' },
  { id: 'clean', invoiceNumber: 'INV-0300', branchId: 'main', invoiceDate: '2026-12-22' },
];
const dups = findDuplicateNumbers('sale', sales);
ok('detects INV-0237..INV-0242 duplicates (13 records, 6 numbers)',
  dups.length === 6 && dups.reduce((n, d) => n + d.recordIds.length, 0) === 13);
ok('conflict = same number, different id only',
  findNumberConflicts(sales, [{ id: 'old-0', invoiceNumber: 'INV-0237' }]).length === 0 &&
  findNumberConflicts(sales, [{ id: 'new', invoiceNumber: 'inv-0237' }]).length === 1);

// --- migration proposal: report only ---
const proposal = buildNumberingMigrationProposal({
  sales,
  purchases: [
    { id: 'p1', invoiceNumber: 'PUR-0004' }, { id: 'p2', invoiceNumber: 'PUR-0004' },
    { id: 'p3', invoiceNumber: 'PUR-0005' }, { id: 'p4', invoiceNumber: 'PUR-0005' },
    { id: 'p5', invoiceNumber: 'PUR-0006' }, { id: 'p6', invoiceNumber: 'PUR-0006' },
  ],
  branchScoped: {
    treasury: [{ id: 't1' }, { id: 't2', branchId: 'main' }],
    shifts: [{ id: 's1' }],
    stockMovements: [{ id: 'm1' }],
  },
  branchCount: 1,
  nextSaleSeq: 243,
});
ok('proposal never applies, requires approval',
  proposal.applied === false && proposal.requiresApproval === true);
ok('renumber keeps earliest, proposes above max, preserves original reference',
  proposal.renumber.length === 7 + 3 &&
  proposal.renumber.every((r) => r.keepOriginalReference && r.proposedNumber !== r.currentNumber) &&
  new Set(proposal.renumber.map((r) => r.proposedNumber)).size === proposal.renumber.length &&
  proposal.renumber.filter((r) => r.kind === 'sale').every((r) => parsePlainSeq('INV', r.proposedNumber) > 300));
ok('branchless counted per collection, single-branch proposes main',
  proposal.branchlessCounts.sales === 13 && proposal.branchlessCounts.treasury === 1 &&
  proposal.branchlessCounts.shifts === 1 && proposal.branchlessCounts.stockMovements === 1 &&
  proposal.branchless.every((b) => b.proposedBranchId === 'main' && !b.needsOwnerChoice));
const multi = buildNumberingMigrationProposal({ sales, purchases: [], branchCount: 3 });
ok('multi-branch branchless needs owner choice, nothing guessed',
  multi.branchless.every((b) => b.proposedBranchId === null && b.needsOwnerChoice));
const report = formatNumberingMigrationReport(proposal);
ok('arabic report states report-only + original reference',
  report.includes('لم يتم تعديل أي سجل') && report.includes('مرجع أصلي') && report.includes('INV-0237'));

// --- sync upload: branch assignment + duplicate conflict block ---
for (const col of ['sales', 'purchases', 'treasury', 'shifts', 'stockMovements', 'orders', 'closings']) {
  const { data } = prepareUploadDoc(col, { id: 'x1', invoiceNumber: 'INV-1' }, 'uid1', 'TS');
  assert.equal(data.branchId, 'main', `${col} upload gets explicit branch`);
}
passed++; console.log(`ok ${passed} - prepareUploadDoc assigns explicit branch to branch-scoped cols`);
ok('prepareUploadDoc keeps existing branch',
  prepareUploadDoc('sales', { id: 'x1', branchId: 'branch_2' }, 'uid1', 'TS').data.branchId === 'branch_2');

const uploadedDocs: string[] = [];
const memStorage = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
  };
};
const syncRes = await uploadMissingLocalRecords('uid1', {
  storage: memStorage(),
  databaseId: 'db1',
  getShopDoc: async () => ({ exists: true, data: () => ({ shopName: 'Shop', nextSaleSeq: 250, nextPurchaseSeq: 10 }) }),
  listCloudIds: async () => new Set<string>(),
  listCloudInvoiceNumbers: async (_u, col) =>
    col === 'sales' ? new Map([['INV-0237', 'cloud-sale-1']]) : new Map(),
  setCloudDoc: async (_u, col, id) => { uploadedDocs.push(`${col}/${id}`); },
  updateCloudDoc: async () => {},
  updateShopCounter: async () => {},
  makeServerTimestamp: () => 'TS',
  readLocalSnapshot: () => ({
    shop: { shopName: 'Shop', nextSaleSeq: 250, nextPurchaseSeq: 10 },
    byCol: {
      sales: [
        { id: 'local-dup', invoiceNumber: 'INV-0237', total: 10, paidAmount: 10, status: 'مكتملة', items: [] },
        { id: 'local-ok', invoiceNumber: 'INV-0240', total: 10, paidAmount: 10, status: 'مكتملة', items: [] },
        { id: 'local-dup2', invoiceNumber: 'INV-0240', total: 5, paidAmount: 5, status: 'مكتملة', items: [] },
      ],
      treasury: [{ id: 'tx1', amount: 10 }],
    },
  }),
});
ok('sync blocks duplicate numbers (cloud + within batch), uploads the rest',
  syncRes.numberConflicts?.length === 2 &&
  uploadedDocs.includes('sales/local-ok') &&
  !uploadedDocs.includes('sales/local-dup') &&
  !uploadedDocs.includes('sales/local-dup2') &&
  syncRes.failed === 2);

// --- source guards: allocation paths + branch assignment ---
const shopSrc = readFileSync(new URL('../src/services/shopService.ts', import.meta.url), 'utf8');
const localSrc = readFileSync(new URL('../src/services/localOfflineStore.ts', import.meta.url), 'utf8');
const restSrc = readFileSync(new URL('../src/services/restaurantService.ts', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
ok('cloud auto numbers reserved by transaction, offline tagged fallback',
  shopSrc.includes('runTransaction(db') && shopSrc.includes('allocateAutoInvoiceNumber') &&
  shopSrc.includes('makeOfflineInvoiceNumber') && !shopSrc.includes('Date.now().toString(36).slice(-5)'));
ok('custom numbers: shop-wide check + reservation doc in batch (create + edit)',
  shopSrc.includes('addInvoiceNumberReservation(batch') &&
  (shopSrc.match(/addInvoiceNumberReservation\(batch/g) || []).length >= 4 &&
  shopSrc.includes('numberChanged'));
ok('counters never roll back on restore/reset (cloud + local)',
  !shopSrc.includes('nextSaleSeq: 1,\n      nextPurchaseSeq: 1,\n      onboardingCompleted') &&
  !localSrc.includes('nextSaleSeq: 1,\n      nextPurchaseSeq: 1,\n      onboardingCompleted') &&
  shopSrc.includes('nextSeqAfterRecords'));
ok('closings + audit logs carry branchId (cloud, local, restaurant shifts)',
  shopSrc.includes('branchId: isConcreteBranchId(getActiveWriteBranchSelection())') &&
  localSrc.includes('branchId: cleanBranchId') &&
  restSrc.includes('branchId: payload.branchId') &&
  restSrc.includes('branchId: shift.branchId'));
ok('rules: counters never decrease + branch +1 reservation + create-only invoiceNumbers',
  rules.includes('countersNeverDecrease()') &&
  rules.includes('isBranchCounterReservation(shopId)') &&
  rules.includes('match /invoiceNumbers/{reservationId}') &&
  rules.includes('allow update, delete: if false;'));

console.log(`\n${passed} passed`);
