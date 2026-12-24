import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_BRANCHES_ID,
  canCreateAnotherBranch,
  filterByBranch,
  formatBranchLimitLabel,
  getActiveWriteBranchId,
  getBranchDisplayName,
  getItemStockForBranch,
  getMaxBranchesLimit,
  isValidBranchDocId,
  isValidBranchEmail,
  MAIN_BRANCH_ID,
  makeBranchStockDocId,
  matchesSelectedBranch,
  normalizeBranchEmail,
  normalizeBranchId,
  sanitizeBranchCode,
  setActiveWriteBranchId,
} from '../src/lib/branches';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Pure helper tests
test('normalizeBranchEmail lowercases and trims', () => {
  assert.equal(normalizeBranchEmail('  Branch1@Gmail.COM '), 'branch1@gmail.com');
  assert.equal(normalizeBranchEmail(null), '');
});

test('isValidBranchEmail validates Google email format', () => {
  assert.equal(isValidBranchEmail('branch.one+pos@gmail.com'), true);
  assert.equal(isValidBranchEmail('not-an-email'), false);
  assert.equal(isValidBranchEmail('bad/id@gmail.com'), false);
  assert.equal(isValidBranchEmail(''), false);
});

test('isValidBranchDocId validates safe Firestore IDs', () => {
  assert.equal(isValidBranchDocId('main'), true);
  assert.equal(isValidBranchDocId('br_123-abc'), true);
  assert.equal(isValidBranchDocId('br/123'), false);
  assert.equal(isValidBranchDocId(''), false);
});

test('makeBranchStockDocId builds deterministic branchId__itemId key', () => {
  assert.equal(makeBranchStockDocId('br_1', 'item_9'), 'br_1__item_9');
  assert.equal(makeBranchStockDocId('', 'item_9'), `${MAIN_BRANCH_ID}__item_9`);
});

test('active write branch rejects all and null without coercing to main', () => {
  setActiveWriteBranchId(ALL_BRANCHES_ID);
  assert.throws(() => getActiveWriteBranchId(), /كل الفروع/);
  setActiveWriteBranchId('br_alex');
  assert.equal(getActiveWriteBranchId(), 'br_alex');
  setActiveWriteBranchId(null);
  assert.throws(() => getActiveWriteBranchId(), /لا يوجد فرع صالح/);
});

test('getMaxBranchesLimit handles owner unlimited, code limits, and missing fallback', () => {
  assert.equal(getMaxBranchesLimit(null), 1);
  assert.equal(
    getMaxBranchesLimit({
      ok: true,
      license: { valid: true, mode: 'full', isOwner: true, maxBranches: null },
    } as never),
    null,
  );
  assert.equal(
    getMaxBranchesLimit({
      ok: true,
      license: { valid: true, mode: 'demo', isOwner: false, maxBranches: 3 },
    } as never),
    3,
  );
  assert.equal(
    getMaxBranchesLimit({
      ok: true,
      license: { valid: true, mode: 'demo', isOwner: false, maxBranches: 999 },
    } as never),
    50,
  );
  assert.equal(
    getMaxBranchesLimit({
      ok: true,
      license: { valid: true, mode: 'demo', isOwner: false, maxBranches: 0 },
    } as never),
    1,
  );
});

test('canCreateAnotherBranch enforces maxBranches limit strictly', () => {
  assert.equal(canCreateAnotherBranch(1, 1), false);
  assert.equal(canCreateAnotherBranch(1, 2), true);
  assert.equal(canCreateAnotherBranch(2, 2), false);
  assert.equal(canCreateAnotherBranch(25, null), true);
});

test('formatBranchLimitLabel produces clear Arabic labels', () => {
  assert.equal(formatBranchLimitLabel(null), 'غير محدود');
  assert.equal(formatBranchLimitLabel(1), 'فرع واحد');
  assert.equal(formatBranchLimitLabel(2), 'فرعان');
  assert.equal(formatBranchLimitLabel(5), '5 فروع');
  assert.equal(formatBranchLimitLabel(15), '15 فرعاً');
});

test('filterByBranch and matchesSelectedBranch handle legacy docs without branchId as main', () => {
  const rows = [
    { id: '1' },
    { id: '2', branchId: 'main' },
    { id: '3', branchId: 'br_nasr' },
  ];
  assert.equal(filterByBranch(rows, ALL_BRANCHES_ID).length, 3);
  assert.deepEqual(
    filterByBranch(rows, MAIN_BRANCH_ID).map((r) => r.id),
    ['1', '2'],
  );
  assert.deepEqual(
    filterByBranch(rows, 'br_nasr').map((r) => r.id),
    ['3'],
  );
  assert.equal(matchesSelectedBranch(undefined, MAIN_BRANCH_ID), true);
  assert.equal(matchesSelectedBranch(undefined, 'br_nasr'), false);
});

test('getItemStockForBranch isolates branch quantities with main fallback only', () => {
  const stock = [
    { branchId: 'br_nasr', itemId: 'fish_1', stockQty: 14 },
  ];
  assert.equal(getItemStockForBranch('fish_1', MAIN_BRANCH_ID, 25, stock), 25);
  assert.equal(getItemStockForBranch('fish_1', 'br_nasr', 25, stock), 14);
  assert.equal(getItemStockForBranch('fish_1', 'br_maadi', 25, stock), 0);
  assert.equal(normalizeBranchId(''), MAIN_BRANCH_ID);
  assert.equal(getBranchDisplayName('br_nasr', [{ id: 'br_nasr', name: 'مدينة نصر' }]), 'مدينة نصر');
  assert.equal(sanitizeBranchCode('nc-1 @#!'), 'NC-1');
});

// 2. Server license maxBranches tests
test('server.ts defines and enforces maxBranches across license codes and responses', () => {
  const server = read('server.ts');
  assert.match(server, /MIN_MAX_BRANCHES\s*=\s*1/);
  assert.match(server, /MAX_MAX_BRANCHES\s*=\s*50/);
  assert.match(server, /maxBranches:\s*number/);
  assert.match(server, /sanitizeDemoCodeRecord/);
  assert.match(server, /serializeDemoCode/);
  assert.match(server, /maxBranches:\s*record\.maxBranches/);
  assert.match(server, /maxBranches:\s*null/);
});

// 3. Firestore security rules tests
test('firestore.rules isolates branches, PII, branchStock doc IDs, and catalog reads', () => {
  const rules = read('firestore.rules');
  assert.match(rules, /match \/branchLinks\/\{emailKey\}/);
  assert.match(rules, /match \/branches\/\{branchId\}/);
  assert.match(rules, /match \/branchDirectory\/\{branchId\}/);
  assert.match(rules, /match \/branchStock\/\{stockDocId\}/);
  assert.match(rules, /stockDocId == incoming\(\)\.branchId \+ '__' \+ incoming\(\)\.itemId/);
  assert.match(rules, /incoming\(\)\.branchId == existing\(\)\.branchId/);
  assert.match(rules, /canReadShopCatalog\(shopId\)/);
  assert.match(rules, /canReadBranchScoped\(shopId, existing\(\)\)/);
  assert.match(rules, /!\('branchId' in existing\(\)\) \|\| incoming\(\)\.branchId == existing\(\)\.branchId/);
  // Branches subcollection must remain owner-only for PII protection
  assert.match(rules, /match \/branches\/\{branchId\}\s*\{\s*allow get: if isValidId\(shopId\) && isValidId\(branchId\) && isShopOwnerPath\(shopId\);/);
  // No stock transfer collection requested
  assert.doesNotMatch(rules, /match \/stockTransfers\//);
  assert.doesNotMatch(rules, /match \/branchTransfers\//);
});

// 4. Blueprint sync test
test('firebase-blueprint.json declares all multi-branch entities and paths', () => {
  const bp = JSON.parse(read('firebase-blueprint.json')) as {
    entities?: Record<string, unknown>;
    firestore?: Record<string, unknown> | Array<{ path?: string }>;
  };
  for (const name of ['Branch', 'BranchDirectoryEntry', 'BranchLink', 'BranchStockEntry']) {
    assert.ok(bp.entities && name in bp.entities, `Missing entity ${name}`);
  }
  const paths = new Set(
    Array.isArray(bp.firestore)
      ? bp.firestore.map((c) => c.path)
      : Object.keys(bp.firestore || {}),
  );
  for (const p of [
    '/branchLinks/{emailKey}',
    '/shops/{shopId}/branches/{branchId}',
    '/shops/{shopId}/branchDirectory/{branchId}',
    '/shops/{shopId}/branchStock/{stockDocId}',
  ]) {
    assert.ok(paths.has(p), `Missing blueprint path ${p}`);
  }
});

// 5. Client query & UI wiring tests
test('branchService list queries include ownerId filter and limit bounds', () => {
  const svc = read('src/services/branchService.ts');
  assert.match(svc, /collection\(db, 'shops', ownerId, 'branches'\),\s*where\('ownerId', '==', ownerId\),\s*limit\(100\)/);
  assert.match(svc, /collection\(db, 'shops', shopId, 'branchDirectory'\),\s*where\('ownerId', '==', shopId\),\s*limit\(100\)/);
  assert.match(svc, /collection\(db, 'shops', shopId, 'branchStock'\),\s*where\('ownerId', '==', shopId\),\s*limit\(1000\)/);
});

test('App.tsx wires branch filtering, branch-safe setup guards, switcher, and modals without transfers', () => {
  const app = read('src/App.tsx');
  assert.match(app, /expectedCollectionsCount = isBranchAccount \? 14 : 15/);
  assert.match(app, /if \(isBranchAccount\) return;/);
  assert.match(app, /effectiveFilterBranchId = isBranchAccount\s*\? branchAccess!\.branchId\s*: assignedBranchId \|\| selectedBranchId/);
  assert.match(app, /<BranchManagementModal/);
  assert.match(app, /<OtherBranchesStockModal/);
  assert.match(app, /items=\{visibleItems\}/);
  assert.match(app, /sales=\{visibleSales\}/);
  assert.match(app, /purchases=\{visiblePurchases\}/);
  assert.match(app, /treasury=\{visibleTreasury\}/);
  assert.match(app, /stocktakes=\{visibleStocktakes\}/);
  assert.match(app, /كل الفروع/);
  assert.match(app, /مخزون الفروع الأخرى/);
});

test('OwnerLicensePanel exposes maxBranches control and stock modals exclude prices/transfers', () => {
  const ownerPanel = read('src/components/OwnerLicensePanel.tsx');
  assert.match(ownerPanel, /عدد الفروع المتاحة/);
  assert.match(ownerPanel, /maxBranches/);

  const stockModal = read('src/components/OtherBranchesStockModal.tsx');
  assert.doesNotMatch(stockModal, /sellPrice|buyPrice|totalCost|paidAmount/);
  assert.doesNotMatch(stockModal, /تحويل مخزون|transferStock/i);

  const mgmtModal = read('src/components/BranchManagementModal.tsx');
  assert.match(mgmtModal, /linkedEmail/);
  assert.match(mgmtModal, /فك الربط/);
  assert.doesNotMatch(mgmtModal, /تحويل مخزون|transferStock/i);
});

console.log(`\nALL ${passed} BRANCH CHECKS PASSED`);
