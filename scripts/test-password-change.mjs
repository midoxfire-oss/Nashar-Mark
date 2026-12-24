// Run: node scripts/test-password-change.mjs
import fs from 'fs'; import os from 'os'; import path from 'path';
import { spawn } from 'child_process'; import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marsaa-pw-'));
const port = 18764; let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}`); };
const srv = spawn('./node_modules/.bin/tsx', ['server.ts'], { cwd: root,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port),
    APP_FULL_PASSWORD: 'old-owner-pass-1', LICENSE_STORE_PATH: path.join(tmp, 'lic.json'),
    FIREBASE_SERVICE_ACCOUNT_JSON: '', FIREBASE_PROJECT_ID: '', FIRESTORE_DATABASE_ID: '' },
  stdio: ['ignore', 'pipe', 'pipe'] });
srv.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
const jar = () => ({ cookie: '' });
async function req(method, url, body, j) {
  const res = await fetch(`http://127.0.0.1:${port}${url}`, { method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest',
      ...(j?.cookie ? { Cookie: j.cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined });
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
  const a = jar(), b = jar();
  await req('POST', '/api/license/verify', { password: 'old-owner-pass-1', requireOwner: true }, a);
  await req('POST', '/api/license/verify', { password: 'old-owner-pass-1', requireOwner: true }, b);
  check('both owner sessions valid', (await req('GET', '/api/license/status', null, b)).json.license?.isOwner === true);
  check('wrong current rejected', (await req('POST', '/api/license/update-passwords',
    { currentFullPassword: 'wrong-pass-123', newFullPassword: 'new-owner-pass-2' }, a)).status === 401);
  check('short new rejected', (await req('POST', '/api/license/update-passwords',
    { currentFullPassword: 'old-owner-pass-1', newFullPassword: 'short' }, a)).status === 400);
  check('same new rejected', (await req('POST', '/api/license/update-passwords',
    { currentFullPassword: 'old-owner-pass-1', newFullPassword: 'old-owner-pass-1' }, a)).status === 400);
  check('change ok', (await req('POST', '/api/license/update-passwords',
    { currentFullPassword: 'old-owner-pass-1', newFullPassword: 'new-owner-pass-2' }, a)).json.updated === true);
  check('changing session stays valid', (await req('GET', '/api/license/status', null, a)).json.license?.isOwner === true);
  check('other owner session invalidated (pwVer)', (await req('GET', '/api/license/status', null, b)).json.license?.valid !== true);
  check('old password no longer works', (await req('POST', '/api/license/verify',
    { password: 'old-owner-pass-1', requireOwner: true }, jar())).status !== 200);
  check('new password works', (await req('POST', '/api/license/verify',
    { password: 'new-owner-pass-2', requireOwner: true }, jar())).json.license?.isOwner === true);
  // UI wiring (self PIN + owner confirm)
  const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const modal = fs.readFileSync(path.join(root, 'src/components/ChangePinModal.tsx'), 'utf8');
  const panel = fs.readFileSync(path.join(root, 'src/components/OwnerLicensePanel.tsx'), 'utf8');
  const staff = fs.readFileSync(path.join(root, 'src/components/StaffManagementModal.tsx'), 'utf8');
  check('self PIN button+modal wired', app.includes('تغيير رمز PIN بتاعي') && modal.includes('verifyStaffPin'));
  check('owner confirm field', panel.includes('تأكيد كلمة المرور الجديدة'));
  check('panel visible even with Secrets', panel.includes('كلمة مرور المالك الأساسية (قبل PIN)') && !panel.includes('لا يمكن تعديلها'));
  check('secret no longer works after override', (await req('POST', '/api/license/verify', { password: 'old-owner-pass-1', requireOwner: true }, jar())).status !== 200);
  check('manager reset PIN for staff exists', staff.includes('تغيير رمز PIN (اتركه فارغاً للإبقاء)'));
} finally { srv.kill(); }
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
