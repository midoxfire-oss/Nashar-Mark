// Central support-contact server test (local only, dummy numbers/password).
// Run server first: APP_FULL_PASSWORD=test-owner-pass-123 LICENSE_STORE_PATH=/tmp/x.json PORT=3211 npx tsx server.ts
const BASE = process.env.BASE || 'http://127.0.0.1:3211';
const OWNER = 'test-owner-pass-123';
let cookie = '';
async function call(path, body, useCookie = true, headers = {}) {
  const res = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(useCookie && cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.() || [];
  if (set.length && useCookie) cookie = set.map((c) => c.split(';')[0]).join('; ');
  let data = {}; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const assert = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' :: ' + extra : '')); if (!cond) process.exitCode = 1; };

// Public GET, unset, only phone+updatedAt exposed
let r = await call('/api/support-contact', undefined, false);
assert('GET public unset', r.status === 200 && r.data.phone === null && r.data.updatedAt === null, JSON.stringify(r.data));
assert('GET exposes nothing else', Object.keys(r.data).sort().join(',') === 'phone,updatedAt');

// Customer (no owner session) cannot set, even knowing nothing / with a guess
r = await call('/api/support-contact', { adminPassword: 'guess', phone: '+201001234567' }, false);
assert('customer/no-session POST rejected 403', r.status === 403, String(r.status));

// Owner login
r = await call('/api/license/verify', { password: OWNER, requireOwner: true });
assert('owner login', r.status === 200 && r.data.license?.isOwner === true);

// Owner session but wrong admin password
r = await call('/api/support-contact', { adminPassword: 'wrong-pass', phone: '+201001234567' });
assert('wrong owner password 401', r.status === 401, String(r.status));

// Invalid numbers rejected (local without country code, junk, too short)
for (const bad of ['01001234567', 'abc', '+20', '+201001234567890123']) {
  r = await call('/api/support-contact', { adminPassword: OWNER, phone: bad });
  assert(`invalid rejected: ${bad}`, r.status === 400, String(r.status));
}

// Set with 00 + spaces/dashes -> normalized +digits
r = await call('/api/support-contact', { adminPassword: OWNER, phone: '00 20-100 123 4567' });
assert('set normalized', r.status === 200 && r.data.phone === '+201001234567' && !!r.data.updatedAt, JSON.stringify(r.data));

// Arabic-Indic digits
r = await call('/api/support-contact', { adminPassword: OWNER, phone: '+٩٦٦٥٥١٢٣٤٥٦٧' });
assert('arabic digits normalized', r.status === 200 && r.data.phone === '+966551234567', JSON.stringify(r.data));

// Public GET now returns it without auth
r = await call('/api/support-contact', undefined, false);
assert('GET public returns central', r.status === 200 && r.data.phone === '+966551234567', JSON.stringify(r.data));

// A customer code session cannot set it
r = await call('/api/license/demo-codes', { adminPassword: OWNER, label: 't', codeType: 'demo', allowedActivities: ['seafood'], durationDays: 7, maxUses: 1, ttlHours: 168, revokePreviousUnused: false });
const code = r.data.code;
assert('generate customer code', r.status < 300 && !!code);
const ownerCookie = cookie; cookie = '';
r = await call('/api/license/verify', { password: code });
assert('customer activates', r.status === 200 && r.data.license?.valid && !r.data.license?.isOwner);
r = await call('/api/support-contact', { adminPassword: OWNER, phone: '+201001234567' });
assert('customer session cannot set even with owner password', r.status === 403, String(r.status));
cookie = ownerCookie;
await call('/api/license/verify', { password: OWNER, requireOwner: true });

// Clear with empty
r = await call('/api/support-contact', { adminPassword: OWNER, phone: '' });
assert('clear', r.status === 200 && r.data.phone === null && !!r.data.updatedAt, JSON.stringify(r.data));
r = await call('/api/support-contact', undefined, false);
assert('GET after clear is null', r.status === 200 && r.data.phone === null, JSON.stringify(r.data));
console.log('done');
