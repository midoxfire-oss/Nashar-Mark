// Pre-sale honesty: cloud truncation banner + partial-restore surfacing.
import { readFileSync } from 'node:fs';
import { cloudTruncationWarningAr, CLOUD_COLLECTION_CAPS } from '../src/lib/syncSchedule';

let pass = 0;
const ok = (cond: boolean, name: string) => {
  if (!cond) throw new Error(`FAIL ${name}`);
  pass++; console.log(`PASS ${name}`);
};

// Caps match the subscription limit() values named in the review.
ok(CLOUD_COLLECTION_CAPS.sales.cap === 1000 && CLOUD_COLLECTION_CAPS.purchases.cap === 1000, 'sales/purchases cap 1000');
ok(CLOUD_COLLECTION_CAPS.treasury.cap === 1500, 'treasury cap 1500');
ok(CLOUD_COLLECTION_CAPS.items.cap === 500 && CLOUD_COLLECTION_CAPS.parties.cap === 500, 'items/parties cap 500');
ok(CLOUD_COLLECTION_CAPS.orders.cap === 400 && CLOUD_COLLECTION_CAPS.shifts.cap === 500, 'orders 400 / shifts 500');

ok(cloudTruncationWarningAr({}) === null, 'no warning when empty');
ok(cloudTruncationWarningAr({ sales: 999, treasury: 1499, orders: 399 }) === null, 'no warning below caps');
const atCap = cloudTruncationWarningAr({ sales: 1000 });
ok(!!atCap && atCap.includes('المبيعات (1000)') && atCap.includes('قد توجد سجلات إضافية'), 'warning at sales cap, honest wording');
const multi = cloudTruncationWarningAr({ items: 500, shifts: 500, sales: 3 });
ok(!!multi && multi.includes('الأصناف (500)') && multi.includes('الورديات (500)') && !multi.includes('المبيعات'), 'warning names only at-cap collections');

// Banner wired persistently (not dismissible) in the indicator, fed from App.
const ind = readFileSync('src/components/OfflineIndicator.tsx', 'utf8');
ok(ind.includes('truncationWarning') && ind.includes('!sync.isLocalMode && truncationWarning'), 'banner cloud-only in OfflineIndicator');
ok(ind.includes('return truncationBanner'), 'banner shows while online');
const app = readFileSync('src/App.tsx', 'utf8');
ok(app.includes('cloudTruncationWarningAr({') && app.includes('sales: sales.length'), 'App feeds live counts');

// Restore: failed ops counted, paginated wipe, modal never claims full success.
const shop = readFileSync('src/services/shopService.ts', 'utf8');
ok(shop.includes('failedRestoreOps?: number'), 'result carries failedRestoreOps');
ok(shop.includes('failedDeleteCount + failedOps.length + failedTreasury.length'), 'failed deletes+ops+treasury summed');
ok(shop.includes('استعادة جزئية (فشل'), 'audit log says partial');
const rest = readFileSync('src/services/restaurantService.ts', 'utf8');
for (const [name, src] of [['shop', shop], ['restaurant', rest]] as const) {
  ok(src.includes('snap.docs.length < 1500) break'), `${name} wipe paginates until empty`);
  ok(!src.includes('getDocs(q).catch(() => null);\n      if (snap)'), `${name} delete-fetch failure not silently ignored`);
}
const modal = readFileSync('src/components/BackupAndShareModal.tsx', 'utf8');
ok(modal.includes('(res.failedRestoreOps ?? 0) > 0') && modal.includes('الاستعادة جزئية وليست كاملة'), 'modal partial message, no full-success claim');
ok(modal.includes('استعادة جزئية — فشل'), 'report box partial title');

console.log(`ALL PASS (${pass})`);
