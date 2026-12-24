// Acceptance test for activity licensing server endpoints (local only, test passwords)
const BASE = process.env.BASE || 'http://127.0.0.1:3210';
const OWNER = 'test-owner-pass-123';
let cookie = '';
async function call(path, body, useCookie = true) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(useCookie && cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie?.() || [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  let data = {}; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const assert = (name, cond, extra='') => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' :: ' + extra : '')); if (!cond) process.exitCode = 1; };

// owner login
let r = await call('/api/license/verify', { password: OWNER, requireOwner: true });
assert('owner login', r.status === 200 && r.data.license?.isOwner === true, JSON.stringify(r.data.license));

// generate fish-only trial, 7 days, 1 device
r = await call('/api/license/demo-codes', { adminPassword: OWNER, label: 'اختبار', codeType: 'demo', allowedActivities: ['seafood'], durationDays: 7, maxUses: 1, ttlHours: 168, revokePreviousUnused: false });
assert('generate fish-only code', r.status < 300 && !!r.data.code, r.data.error || '');
const fishCode = r.data.code;

// wrong owner password on upgrade-activity -> rejected + audit
const savedCookie = cookie;
r = await call('/api/license/verify', { password: fishCode });
assert('activate fish code', r.status === 200 && r.data.license?.valid && JSON.stringify(r.data.license.allowedActivities) === '["seafood"]', JSON.stringify(r.data.license));
r = await call('/api/license/upgrade-activity', { adminPassword: 'wrong-pass', allowedActivities: ['poultry'] });
assert('wrong owner password rejected', r.status === 401, r.data.error || '');

// device limit: second device (no cookies) same code
cookie = '';
r = await call('/api/license/verify', { password: fishCode }, false);
assert('device limit enforced Arabic', r.status >= 400 && /أجهزة/.test(r.data.error || ''), r.data.error || '');

// upgrade code: all activities full
cookie = savedCookie;
r = await call('/api/license/demo-codes', { adminPassword: OWNER, label: 'ترقية', codeType: 'full', allowedActivities: 'all', durationDays: 365, maxUses: 2, ttlHours: 168, revokePreviousUnused: false });
const upCode = r.data.code;
assert('generate all-activities code', r.status < 300 && !!upCode);
r = await call('/api/license/verify', { password: upCode });
assert('upgrade opens all activities', r.status === 200 && r.data.license?.allowedActivities === 'all', JSON.stringify(r.data.license));

await call('/api/license/verify', { password: OWNER, requireOwner: true });
// expired code -> read-only (duration 0? use 1 day then check fields; simulate via ttl) generate 1-day, check expiry fields present
r = await call('/api/license/demo-codes', { adminPassword: OWNER, label: 'قصير', codeType: 'demo', allowedActivities: ['cafe'], durationDays: 1, maxUses: 1, ttlHours: 168, revokePreviousUnused: false });
assert('generate cafe 1-day', r.status < 300 && r.data.record?.durationDays === 1);

// code log + audit
r = await call('/api/license/demo-codes');
assert('code log fields', r.status < 300 && r.data.codes?.length >= 3 && r.data.codes.every(c => 'allowedActivities' in c && 'durationDays' in c && 'usedCount' in c && 'maxUses' in c && 'status' in c));
r = await call('/api/license/audit');
const actions = (r.data.entries || []).map(e => e.action);
assert('audit has generate/activate/upgrade/fail', ['activity_upgraded','verify_full_fail'].every(a => actions.includes(a)) && actions.some(a => a.includes('demo') || a.includes('code')), actions.join(','));
console.log('done');
