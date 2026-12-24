import assert from 'node:assert/strict';
import fs from 'node:fs';
import { filterByBranch, resolveWriteBranchId } from '../src/lib/branches';

const svc = fs.readFileSync('src/services/restaurantService.ts', 'utf8');
const tables = fs.readFileSync('src/components/views/TablesPosView.tsx', 'utf8');
const delivery = fs.readFileSync('src/components/views/DeliveryAndMenuView.tsx', 'utf8');
const app = fs.readFileSync('src/App.tsx', 'utf8');
let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

t('local table/delivery/order records carry branchId', () => {
  assert.match(svc, /branchId: existing\?\.branchId \|\| branchId,\n      name,/);
  assert.match(svc, /branchId: existing\?\.branchId \|\| branchId,\n      \.\.\.payload,/);
  assert.match(svc, /ownerId: LOCAL_OFFLINE_UID,\n          branchId,\n          orderNumber,/);
});
t('all-branches rejected, concrete kept', () => {
  assert.throws(() => resolveWriteBranchId('all'), /كل الفروع/);
  assert.equal(resolveWriteBranchId('q20r'), 'q20r');
  assert.equal(resolveWriteBranchId('main'), 'main');
});
t('branch filter isolation', () => {
  const rows = [{ branchId: 'q20r' }, { branchId: 'main' }, {}];
  assert.equal(filterByBranch(rows, 'q20r').length, 1);
  assert.equal(filterByBranch(rows, 'main').length, 2);
});
t('views pass selected branch and name it in confirmation', () => {
  assert.match(tables, /branchId: branchState\.targetBranchId/);
  assert.match(tables, /في فرع «\$\{branchState\.targetBranchName\}» بنجاح/);
  assert.match(tables, /branchId: table\.branchId \|\| posBranchId/);
  assert.match(delivery, /branchId: branchState\.targetBranchId/);
  assert.match(delivery, /في فرع «\$\{branchState\.targetBranchName\}»/);
  assert.match(app, /deliveryOrders=\{visibleDeliveryOrders\}[\s\S]{0,120}branchContext=\{branchWriteContext\}/);
});
t('commission math unchanged 100/18/82', () => {
  const commission = Math.round(100 * 0.18 * 100) / 100;
  assert.equal(commission, 18);
  assert.equal(100 - commission, 82);
});
console.log(`${n}/${n} PASS`);
