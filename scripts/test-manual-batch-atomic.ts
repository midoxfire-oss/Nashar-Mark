import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { assertResultingStockQty } from '../src/lib/qtyRules';

// The reported defect: legacy fractional piece balance 3.5 + manual batch 2.
assert.throws(() => assertResultingStockQty(3.5, 2, 'قطعة', 'كمية الصنف «س»'), /كسرية/);
assert.equal(assertResultingStockQty(3, 2, 'قطعة', 'كمية الصنف «س»'), 5);
assert.equal(assertResultingStockQty(3.5, 2, 'كيلو', 'كمية الصنف «س»'), 5.5);
assert.equal(assertResultingStockQty(0, 2, 'قطعة', 'كمية الصنف «س»'), 2);

const read = (f: string) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const svc = read('src/services/restaurantService.ts');
const local = svc.slice(svc.indexOf('if (isLocalOfflineUid(uid)) {', svc.indexOf('createStockBatch')));
// Local: validation runs before the batch is pushed/saved.
assert(local.indexOf('assertLocalItemStockIncrement') < local.indexOf('state.batches.push'));
assert(local.indexOf('assertLocalItemStockIncrement') < local.indexOf('saveRestState(state)'));
// Local: both storage keys snapshot + rollback on failure (no trace on retry).
assert(local.includes('prevRestRaw') && local.includes('prevDbRaw'));
assert(local.includes('localStorage.setItem(LOCAL_REST_KEY, prevRestRaw)'));
assert(local.includes('localStorage.setItem(LOCAL_DB_KEY, prevDbRaw)'));
// Cloud: resulting balances validated before the atomic writeBatch commits
// batch + movement + item/branch stock together.
const cloud = svc.slice(svc.indexOf('const path = `shops/${uid}/batches/${id}`;'));
assert(cloud.indexOf('assertResultingStockQty') < cloud.indexOf('writeBatch(db)'));
assert(cloud.includes('batch.set(doc(db, \'shops\', uid, \'stockMovements\''));
assert(cloud.includes("stockQty: increment(qty)"));
assert(read('src/services/localOfflineStore.ts').includes('export function assertLocalItemStockIncrement'));
console.log('test-manual-batch-atomic: all passed');
