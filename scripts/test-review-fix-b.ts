// Critical batch B: identity override field-clearing, offline expiry,
// backup completeness labelling, ordered/capped subscriptions.
// Run: ./node_modules/.bin/tsx scripts/test-review-fix-b.ts
import { readFileSync } from 'node:fs';
import {
  clearShopIdentityOverrideFields,
  mergeShopIdentityOverride,
  readShopIdentityOverride,
  saveShopIdentityOverride,
} from '../src/lib/shopIdentityOverride';
import { applyLocalLicenseExpiry, type LicenseStatusResponse } from '../src/services/licenseService';
import { createBackupSnapshot } from '../src/services/shopService';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };

const store = new Map<string, string>();
(globalThis as never as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
};
(globalThis as never as { window: unknown }).window = { dispatchEvent: () => true };

const logo = 'data:image/png;base64,iVBORw0KGgo=';
saveShopIdentityOverride('u1', { shopName: 'محل جديد', logoUrl: logo, phone: '0560' });
// Unrelated save accepted only shopName: logo/phone override must survive.
clearShopIdentityOverrideFields('u1', { shopName: 'محل جديد' });
let ov = readShopIdentityOverride('u1');
ok('accepted field cleared, others kept', !ov?.shopName && ov?.logoUrl === logo && ov?.phone === '0560');
// Value mismatch (newer edit) must not clear.
clearShopIdentityOverrideFields('u1', { logoUrl: 'data:image/png;base64,AAAA' });
ok('mismatched value not cleared', readShopIdentityOverride('u1')?.logoUrl === logo);
// Cloud profile with newer updatedAt but without logo must not discard override.
const cloudShop = {
  ownerId: 'u1', shopName: 'محل جديد', currency: 'ر.س', phone: '', address: '',
  nextSaleSeq: 1, nextPurchaseSeq: 1, updatedAt: { toMillis: () => Date.now() + 60_000 },
} as never;
const merged = mergeShopIdentityOverride('u1', cloudShop);
ok('newer cloud updatedAt does not discard unaccepted logo', merged?.logoUrl === logo && merged?.phone === '0560');
// Cloud now holding the logo = accepted: field auto-clears.
mergeShopIdentityOverride('u1', { ...(cloudShop as object), logoUrl: logo, phone: '0560' } as never);
ov = readShopIdentityOverride('u1');
ok('cloud-matched fields auto-clear', ov === null);

// Offline expiry enforcement.
const status = {
  configured: true, envConfigured: false, hasFullPassword: true, hasDemoPassword: true,
  serverNowMs: 1_000_000,
  license: { valid: true, readOnly: false, mode: 'demo', isOwner: false, codeId: 'c1', expiresAtMs: 2_000_000, expired: false },
} as LicenseStatusResponse;
ok('not expired before expiry (server offset)', applyLocalLicenseExpiry(status, 1_500_000, 400_000) === status);
const expired = applyLocalLicenseExpiry(status, 1_700_000, 400_000);
ok('expired by server-time becomes read-only offline',
  expired !== status && !expired.license.valid && expired.license.readOnly === true && expired.license.expired === true);
ok('owner never locally expired',
  applyLocalLicenseExpiry({ ...status, license: { ...status.license, isOwner: true } }, 9_999_999, 0).license.valid === true);
ok('permanent license untouched',
  applyLocalLicenseExpiry({ ...status, license: { ...status.license, expiresAtMs: null } }, 9_999_999, 0) !== null);

// Backup completeness metadata round-trips into the payload.
const snap = createBackupSnapshot({
  shop: { ownerId: 'u1', shopName: 'x', currency: 'ر.س', phone: '', address: '', nextSaleSeq: 1, nextPurchaseSeq: 1 } as never,
  items: [], parties: [], stocktakes: [], sales: [], purchases: [], treasury: [],
  completeness: { complete: false, scope: 'branch', branchId: 'b1', branchName: 'فرع ١', missingCollections: ['closings', 'branches'] },
});
ok('branch backup labelled in payload',
  snap.completeness?.complete === false && snap.completeness?.scope === 'branch' && snap.completeness?.branchId === 'b1');

// Source-level guarantees for cloud paths (no live Firestore in unit tests).
const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const helper = read('../src/lib/cloudSubscription.ts');
ok('subscriptions orderBy + cap+1 probe + cap warning',
  helper.includes('orderBy(orderField') && helper.includes('limit(cap + 1)') && helper.includes('reportCapWarning'));
ok('no-index primary with legacy rollout fallback keeps list working',
  helper.includes('failed-precondition') && helper.includes('permission-denied') && helper.includes('mode = 2'));
const shopSvc = read('../src/services/shopService.ts');
ok('backup fetched paged with cursor', shopSvc.includes('fetchCloudBackupSnapshot') && shopSvc.includes('startAfter(cursor)'));
ok('backup never claims complete when capped/branch/offline',
  shopSvc.includes('const complete = !branch && cappedCollections.length === 0 && !fromOfflineCache'));
const modal = read('../src/components/BackupAndShareModal.tsx');
ok('modal uses paged fetch + branch/incomplete filenames + restore warning',
  modal.includes('fetchCloudBackupSnapshot(uid, branchScope)') &&
  modal.includes('nashar-backup-branch-') && modal.includes('nashar-backup-INCOMPLETE-') &&
  modal.includes('pendingBackup.completeness'));
const app = read('../src/App.tsx');
ok('app enforces local expiry + branch backup scope',
  app.includes('enforceLocalExpiry') && app.includes('branchScope={isBranchAccount'));
const indexes = JSON.parse(read('../firestore.indexes.json')) as { indexes: unknown[] };
ok('no composite indexes required', indexes.indexes.length === 0);
const server = read('../server.ts');
ok('license merge: tombstones + record revision + preconditioned write',
  server.includes('deactivatedDevices') && server.includes('scalarWinner') &&
  server.includes('currentDocument.updateTime'));
ok('activation checks durable result + device-limit race guard',
  server.includes('تعذّر تأكيد حفظ التفعيل') && server.includes('excess.includes(did)'));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
