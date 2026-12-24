// No composite Firestore indexes: subscriptions must not combine an
// equality filter with orderBy on another field (that is what forced
// 30 manually-created indexes). Owner/catalog = orderBy only under
// shops/{shopId}/; branch = branchId equality only + client sort/cap.
import { readFileSync } from 'node:fs';
import { compareOrderValues } from '../src/lib/cloudSubscription';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) { pass += 1; console.log(`PASS ${name}`); }
  else { fail += 1; console.log(`FAIL ${name}`); }
};

// Branch client sort: newest first, cap keeps newest.
const rows = [
  { id: 'a', createdAt: { seconds: 100 } },
  { id: 'b', createdAt: { seconds: 300 } },
  { id: 'c', createdAt: { seconds: 200 } },
];
const sorted = [...rows].sort((x, y) => compareOrderValues(x.createdAt, y.createdAt, 'desc'));
ok('branch sort newest first (timestamp-like)', sorted.map((r) => r.id).join('') === 'bca');
ok('cap slice keeps newest', sorted.slice(0, 2).map((r) => r.id).join('') === 'bc');
ok('numeric asc (sortOrder)', compareOrderValues(2, 10, 'asc') < 0);
ok('iso string desc', compareOrderValues('2026-12-24', '2026-12-23', 'desc') < 0);
ok('missing value sorts last desc', compareOrderValues(undefined, { seconds: 5 }, 'desc') > 0);

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const helper = read('../src/lib/cloudSubscription.ts');
ok('primary owner query is orderBy-only with cap+1 probe',
  helper.includes('[orderBy(orderField, dir), limit(cap + 1)]'));
ok('primary branch query is branchId equality only',
  helper.includes("[where('branchId', '==', branchIdFilter)]"));
ok('legacy fallback only on permission-denied / failed-precondition',
  helper.includes("code.includes('permission-denied')") && helper.includes("code.includes('failed-precondition')"));

const shopSvc = read('../src/services/shopService.ts');
ok('backup pages by documentId without ownerId filter (legacy retry kept)',
  shopSvc.includes('legacyOwnerFilter') && shopSvc.includes('orderBy(documentId())') && shopSvc.includes('startAfter(cursor)'));

const rules = read('../firestore.rules');
ok('list rules are path-based, no ownerId conjunct',
  !rules.includes('allow list: if isShopOwnerPath(shopId) && existing().ownerId') &&
  !rules.includes('allow list: if canReadShopCatalog(shopId) && existing().ownerId') &&
  !rules.includes('allow list: if canReadBranchScoped'));
ok('branch list still bound to assigned branchId',
  rules.includes("existing().branchId == assignedBranchId(shopId)"));

const indexes = JSON.parse(read('../firestore.indexes.json')) as { indexes: unknown[] };
ok('firestore.indexes.json declares no composite indexes', indexes.indexes.length === 0);

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
