// Run: node scripts/test-license-modules-server.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_PW = 'test-owner-password';
let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marsaa-mod-'));
const port = 18763;
const srv = spawn('./node_modules/.bin/tsx', ['server.ts'], {
  cwd: root,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port),
    APP_FULL_PASSWORD: OWNER_PW, LICENSE_STORE_PATH: path.join(tmp, 'lic.json'),
    FIREBASE_SERVICE_ACCOUNT_JSON: '', FIREBASE_PROJECT_ID: '', FIRESTORE_DATABASE_ID: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
const jar = () => ({ cookie: '' });
async function req(method, url, body, j) {
  const res = await fetch(`http://127.0.0.1:${port}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest',
      ...(j?.cookie ? { Cookie: j.cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie?.() || [];
  if (j && set.length) {
    const m = new Map(j.cookie.split('; ').filter(Boolean).map((c) => [c.split('=')[0], c]));
    for (const c of set) { const kv = c.split(';')[0]; m.set(kv.split('=')[0], kv); }
    j.cookie = [...m.values()].join('; ');
  }
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
try {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/license/status`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  const owner = jar();
  await req('POST', '/api/license/verify', { password: OWNER_PW, requireOwner: true }, owner);
  const gen = async (o) => (await req('POST', '/api/license/demo-codes',
    { adminPassword: OWNER_PW, label: 'test', ttlHours: 168, revokePreviousUnused: false, createdBy: 'test', ...o }, owner)).json;

  const basic = await gen({ codeType: 'demo', allowedActivities: ['seafood'],
    allowedModules: ['sales', 'purchases'], durationDays: 7, maxUses: 1, maxBranches: 1 });
  check('basic code modules stored', JSON.stringify(basic.record?.allowedModules) === '["sales","purchases"]');

  const client = jar();
  const act = await req('POST', '/api/license/verify', { password: basic.code }, client);
  check('activation returns modules', JSON.stringify(act.json.license?.allowedModules) === '["sales","purchases"]');

  const bad = await req('POST', '/api/license/demo-codes',
    { adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['seafood'],
      allowedModules: ['bogus'], durationDays: 7, maxUses: 1, ttlHours: 168 }, owner);
  check('invalid module rejected 400', bad.status === 400);

  const old = await gen({ codeType: 'demo', allowedActivities: ['seafood'], durationDays: 7, maxUses: 1 });
  check('no modules field = all', old.record?.allowedModules === 'all');

  const up = await req('POST', '/api/license/codes/upgrade',
    { adminPassword: OWNER_PW, id: basic.record.id, allowedActivities: ['seafood'],
      allowedModules: ['sales', 'purchases', 'treasury', 'customers', 'suppliers'] }, owner);
  check('upgrade widens modules', up.json.record?.allowedModules?.includes('treasury'));
  const st = await req('GET', '/api/license/status', null, client);
  check('client sees upgraded modules live', st.json.license?.allowedModules?.includes('treasury'));
} finally {
  srv.kill();
}
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
