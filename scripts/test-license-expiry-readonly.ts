// Expiry rescue: lost license session + existing local shop => read-only,
// never the activation gate; empty device => gate; explicit lock => gate.
// Run: ./node_modules/.bin/tsx scripts/test-license-expiry-readonly.ts
import {
  hasExistingLocalShopData,
  rescueReadOnlyStatus,
  saveLicenseSnapshot,
  setLicenseExplicitlyLocked,
  type LicenseStatusResponse,
} from '../src/services/licenseService';
import { assertNotReadOnly, setLicenseReadOnly } from '../src/lib/readOnlyGuard';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };

const local = new Map<string, string>();
const session = new Map<string, string>();
const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => { m.set(k, v); },
  removeItem: (k: string) => { m.delete(k); },
  key: (i: number) => [...m.keys()][i] ?? null,
  get length() { return m.size; },
});
(globalThis as never as { localStorage: unknown }).localStorage = storage(local);
(globalThis as never as { sessionStorage: unknown }).sessionStorage = storage(session);

const unauth: LicenseStatusResponse = {
  configured: true, envConfigured: true, hasFullPassword: true, hasDemoPassword: false,
  serverNowMs: Date.now(),
  license: { valid: false, readOnly: false, mode: null, isOwner: false, expired: false },
};

// Empty device: gate stays.
ok('empty device has no local shop', !hasExistingLocalShopData());
ok('empty device stays unauthenticated (gate)', !rescueReadOnlyStatus(unauth).license.readOnly);

// Default seeded db only (Nashar, no records, owner without PIN): gate stays.
local.set('mersaa_offline_db_v1', JSON.stringify({
  shop: { shopName: 'Nashar', onboardingCompleted: false },
  sales: [], items: [], staff: [{ name: 'المدير العام', hasPin: false, pinHash: '' }],
}));
ok('default seeded db is not an existing shop', !hasExistingLocalShopData());
ok('default seeded db stays gate', !rescueReadOnlyStatus(unauth).license.readOnly);

// Expired trial shop on device (the Dec-24 case): read-only rescue.
local.set('mersaa_offline_db_v1', JSON.stringify({
  shop: { shopName: 'محل تجريبي انتهاء الترخيص', onboardingCompleted: true },
  sales: [{ id: 'INV-0001', total: 30 }],
  items: [{ id: 'i1', stockQty: 9 }],
  staff: [{ name: 'المدير العام', hasPin: true, pinHash: 'x' }],
}));
ok('existing shop detected', hasExistingLocalShopData());
const rescued = rescueReadOnlyStatus(unauth);
ok('lost session + existing shop => read-only', rescued.license.readOnly === true && rescued.license.expired === true && !rescued.license.valid);

// Writes rejected in rescued mode.
setLicenseReadOnly(Boolean(rescued.license.readOnly));
let threw = false;
try { assertNotReadOnly(); } catch { threw = true; }
ok('write/sale rejected in rescued read-only', threw);
setLicenseReadOnly(false);

// Snapshot scope preserved when saved before session loss.
saveLicenseSnapshot({
  ...unauth,
  license: {
    valid: true, readOnly: false, mode: 'demo', codeId: 'c1',
    allowedActivities: ['seafood'], allowedModules: 'all', maxBranches: 1,
    expiresAtMs: Date.now() - 1000, expired: false,
  },
});
const scoped = rescueReadOnlyStatus(unauth);
ok('snapshot scope preserved', JSON.stringify(scoped.license.allowedActivities) === '["seafood"]' && scoped.license.codeId === 'c1');

// Valid / server read-only statuses untouched.
const valid: LicenseStatusResponse = { ...unauth, license: { valid: true, readOnly: false, mode: 'demo', expired: false } };
ok('valid status untouched', rescueReadOnlyStatus(valid) === valid);
const serverRO: LicenseStatusResponse = { ...unauth, license: { valid: false, readOnly: true, mode: 'demo', expired: true } };
ok('server read-only untouched', rescueReadOnlyStatus(serverRO) === serverRO);

// Explicit lock in this tab goes to gate, unlock restores rescue.
setLicenseExplicitlyLocked(true);
ok('explicit lock stays gate', !rescueReadOnlyStatus(unauth).license.readOnly);
setLicenseExplicitlyLocked(false);
ok('after unlock rescue applies again', rescueReadOnlyStatus(unauth).license.readOnly === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
