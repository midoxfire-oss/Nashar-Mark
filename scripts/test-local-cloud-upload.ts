// Run: npx tsx scripts/test-local-cloud-upload.ts
// Bug: 237 local sales vs 181 cloud; "sync now" only flushed Firestore's
// pending queue (waitForPendingWrites) and reported success, so the 56
// local-only invoices never uploaded. Sync must additively upload local
// records missing from the cloud (by id), never delete/overwrite cloud docs.
import { readFileSync } from 'node:fs';
import {
  planMissingRecords,
  prepareUploadDoc,
  UPLOAD_COLLECTIONS,
} from '../src/services/localToCloudSync';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };

// The reported case: 237 local, first 181 already in cloud -> exactly 56.
const localSales = Array.from({ length: 237 }, (_, i) => ({ id: `sale_${i + 1}` }));
const cloudIds = new Set(Array.from({ length: 181 }, (_, i) => `sale_${i + 1}`));
const missing = planMissingRecords(localSales, cloudIds);
ok('237 local vs 181 cloud -> 56 missing', missing.length === 56 && missing[0].id === 'sale_182');
ok('retry after upload -> nothing missing', planMissingRecords(localSales, new Set(localSales.map((s) => s.id))).length === 0);
ok('demo/invalid/duplicate ids skipped',
  planMissingRecords(
    [{ id: 'a1' }, { id: 'a1' }, { id: 'bad id!' }, { id: 'demo1', isDemo: true }, {}],
    new Set(),
  ).length === 1);

const TS = { __serverTs: true };
const cancelled = prepareUploadDoc('sales',
  { id: 's1', ownerId: 'local_offline_shop', status: 'ملغاة', total: 25, paidAmount: 25, shiftId: 'sh1', createdAt: 1, updatedAt: 2 },
  'uid1', TS);
ok('cancelled sale created non-cancelled then follow-up cancels',
  cancelled.data.status === 'مكتملة' && cancelled.followUp?.status === 'ملغاة');
ok('owner rewritten, id stripped, timestamps are server ts',
  cancelled.data.ownerId === 'uid1' && !('id' in cancelled.data)
  && cancelled.data.createdAt === TS && cancelled.data.updatedAt === TS);

const shift = prepareUploadDoc('shifts',
  { id: 'sh1', status: 'مغلقة', closedByName: 'المدير', closedAtIso: '2026-12-20T10:00:00Z', countedCash: 125 },
  'uid1', TS);
ok('closed shift created open then follow-up closes with same fields',
  shift.data.status === 'مفتوحة' && shift.followUp?.status === 'مغلقة'
  && shift.followUp?.closedByName === 'المدير' && shift.data.countedCash === 125);

const tx = prepareUploadDoc('treasury', { id: 't1', amount: 25, createdAtMs: 123 }, 'uid1', TS);
ok('treasury keeps createdAtMs, no updatedAt (rules hasOnly)',
  tx.data.createdAtMs === 123 && tx.data.createdAt === TS && !('updatedAt' in tx.data));
const bs = prepareUploadDoc('branchStock', { id: 'b_i', stockQty: 9 }, 'uid1', TS);
ok('branchStock updatedAt only', bs.data.updatedAt === TS && !('createdAt' in bs.data));

ok('sales uploaded before shifts (shiftId rules)',
  UPLOAD_COLLECTIONS.indexOf('sales') < UPLOAD_COLLECTIONS.indexOf('shifts'));

const svc = readFileSync('src/services/localToCloudSync.ts', 'utf8');
const sync = readFileSync('src/lib/syncState.ts', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
ok('upload is additive only (no delete/overwrite of cloud docs)',
  !svc.includes('deleteDoc') && svc.includes('planMissingRecords(rows, existing)'));
ok('shop-identity guard blocks merging a different local shop, stale name adopts cloud name',
  svc.includes('reconcileShopIdentity') && svc.includes('adoptCloudName') && svc.includes('skippedReason'));
ok('cloud ids read from server, not cache', svc.includes('getDocsFromServer'));
ok('counters stepped +1 past uploaded numbers',
  svc.includes("['nextSaleSeq', 'nextPurchaseSeq']") && svc.includes('while (current < target)'));
ok('sync now runs upload before flushing queue and reports count/failure',
  sync.indexOf('localUploadHandler()') > -1
  && sync.indexOf('localUploadHandler()') < sync.indexOf('waitForPendingWrites(db)')
  && sync.includes('اترفع') && sync.includes('تعذر رفع'));
ok('handler registered for owner cloud workspace only',
  app.includes('registerLocalUploadHandler(() => uploadMissingLocalRecords(user.uid))')
  && app.includes('!isBranchAccount && uid === user.uid'));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
