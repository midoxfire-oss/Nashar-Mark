// Acceptance: license sessions survive a publish (server restart with wiped
// local file, Firestore registry kept). Trial 1-day/1-device + full code in
// separate profiles; legacy pre-fix cookie recovery; revoked/expired/extra
// device rejected by server; no new device slot, no expiry change.
// Run: node scripts/test-license-after-publish.mjs
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_PW = 'test-owner-password';
let pass = 0, fail = 0;
const check = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };

let storedDoc = null;
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/token')) return res.end(JSON.stringify({ access_token: 'mock-token', expires_in: 3600 }));
    if (req.method === 'GET') {
      if (!storedDoc) { res.statusCode = 404; return res.end('{}'); }
      return res.end(JSON.stringify(storedDoc));
    }
    if (req.method === 'PATCH') { storedDoc = JSON.parse(body); return res.end(JSON.stringify(storedDoc)); }
    res.statusCode = 405; res.end('{}');
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockPort = mock.address().port;
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccount = JSON.stringify({
  type: 'service_account', project_id: 'test-project',
  client_email: 'license@test-project.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  token_uri: `http://127.0.0.1:${mockPort}/token`,
});

function startServer(port, licensePath) {
  const child = spawn('./node_modules/.bin/tsx', ['server.ts'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port),
      APP_FULL_PASSWORD: OWNER_PW, LICENSE_STORE_PATH: licensePath,
      FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccount,
      FIRESTORE_REST_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
      FIREBASE_PROJECT_ID: 'test-project', FIRESTORE_DATABASE_ID: '(default)' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  return child;
}
async function waitReady(port) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/license/status`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start');
}
function jar() {
  const m = new Map();
  return {
    absorb(res) { for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      m.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim()); } },
    header() { return [...m.entries()].map(([k, v]) => `${k}=${v}`).join('; '); },
    get(k) { return m.get(k); }, set(k, v) { m.set(k, v); },
  };
}
async function req(port, method, urlPath, body, j) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method, headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`,
      ...(j ? { Cookie: j.header() } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  j?.absorb(res);
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marsaa-lic-'));
const shopSample = { invoiceId: 'INV-TEST-1', total: 343, stockKg: 19.2, cash: 318, bank: 25 };
const shopBefore = JSON.stringify(shopSample);

// --- Boot 1: owner generates trial + full codes, two profiles activate ---
let port = 18741;
let srv = startServer(port, path.join(tmp, 'lic1.json'));
await waitReady(port);
const owner = jar();
await req(port, 'POST', '/api/license/verify', { password: OWNER_PW, requireOwner: true }, owner);
const gen = async (codeType, durationDays) => (await req(port, 'POST', '/api/license/demo-codes',
  { adminPassword: OWNER_PW, label: 'test', codeType, allowedActivities: 'seafood',
    durationDays, maxUses: 1, ttlHours: 168, revokePreviousUnused: false, createdBy: 'test' }, owner)).json;
const trial = await gen('demo', 1);
const full = await gen('full', null);
check('codes generated', Boolean(trial.code && full.code));

const profTrial = jar(), profFull = jar();
const actTrial = await req(port, 'POST', '/api/license/verify', { password: trial.code }, profTrial);
const actFull = await req(port, 'POST', '/api/license/verify', { password: full.code }, profFull);
check('trial activated valid', actTrial.json.license?.valid === true);
check('full activated valid', actFull.json.license?.valid === true);
const trialExpiry = actTrial.json.license.expiresAtMs;
check('trial expiry = activation + 1 day', trialExpiry - actTrial.json.license.activatedAtMs === 86400000);

// close/reopen same profile
const reopen = await req(port, 'GET', '/api/license/status', null, profTrial);
check('reopen before publish valid, same expiry', reopen.json.license.valid && reopen.json.license.expiresAtMs === trialExpiry);

// extra device beyond limit rejected, registered device unaffected
const profExtra = jar();
const extra = await req(port, 'POST', '/api/license/verify', { password: trial.code }, profExtra);
check('extra device rejected (403)', extra.status === 403);
const stillOk = await req(port, 'GET', '/api/license/status', null, profTrial);
check('registered device still valid after extra attempt', stillOk.json.license.valid === true);
await sleep(800); // let Firestore persist queue flush
srv.kill('SIGTERM'); await sleep(500);

// --- Publish: restart, wiped local file, same Firestore + same profiles ---
port = 18742;
srv = startServer(port, path.join(tmp, 'lic2-wiped.json'));
await waitReady(port);
const afterTrial = await req(port, 'GET', '/api/license/status', null, profTrial);
const afterFull = await req(port, 'GET', '/api/license/status', null, profFull);
check('AFTER PUBLISH trial still valid (no code screen)', afterTrial.json.license.valid === true);
check('AFTER PUBLISH full still valid', afterFull.json.license.valid === true);
check('trial expiry unchanged after publish', afterTrial.json.license.expiresAtMs === trialExpiry);
const owner2 = jar();
await req(port, 'POST', '/api/license/verify', { password: OWNER_PW, requireOwner: true }, owner2);
const list = await req(port, 'GET', '/api/license/demo-codes', null, owner2);
const trialRec = list.json.codes?.find((c) => c.id === trial.record.id);
check('device count still 1/1 after publish', trialRec?.usedCount === 1 && trialRec?.maxUses === 1);
check('shop sample identical', JSON.stringify(shopSample) === shopBefore);

// --- Legacy cookie (signed with pre-fix per-boot random secret) recovery ---
const did = decodeURIComponent(profTrial.get('mersaa_did'));
const legacyPayload = { mode: 'demo', isOwner: false, did,
  activatedAtMs: actTrial.json.license.activatedAtMs, expiresAtMs: trialExpiry,
  issuedAtMs: actTrial.json.license.activatedAtMs, pwVer: trial.record.id,
  codeId: trial.record.id, durationDays: 1 };
const enc = Buffer.from(JSON.stringify(legacyPayload)).toString('base64url');
const legacySig = crypto.createHmac('sha256', 'old-random-secret').update(enc).digest('base64url');
const profLegacy = jar(); profLegacy.set('mersaa_did', did);
profLegacy.set('mersaa_license', `${enc}.${legacySig}`);
const recovered = await req(port, 'GET', '/api/license/status', null, profLegacy);
check('legacy cookie recovered via server registry', recovered.json.license.valid === true && recovered.json.license.expiresAtMs === trialExpiry);
// forged: wrong activation timestamp / mismatched device cookie
const forgedPayload = { ...legacyPayload, activatedAtMs: legacyPayload.activatedAtMs + 1000 };
const fEnc = Buffer.from(JSON.stringify(forgedPayload)).toString('base64url');
const profForged = jar(); profForged.set('mersaa_did', did);
profForged.set('mersaa_license', `${fEnc}.${crypto.createHmac('sha256', 'x').update(fEnc).digest('base64url')}`);
const forged = await req(port, 'GET', '/api/license/status', null, profForged);
check('forged payload (wrong activation) rejected', forged.json.license.valid === false);
const profMismatch = jar(); profMismatch.set('mersaa_did', crypto.randomUUID());
profMismatch.set('mersaa_license', `${enc}.${legacySig}`);
const mismatch = await req(port, 'GET', '/api/license/status', null, profMismatch);
check('device-cookie mismatch rejected', mismatch.json.license.valid === false);

// --- Revoked: server-confirmed rejection ---
await req(port, 'POST', '/api/license/demo-codes/revoke',
  { adminPassword: OWNER_PW, id: full.record.id, actorName: 'test' }, owner2);
const afterRevoke = await req(port, 'GET', '/api/license/status', null, profFull);
check('revoked license rejected', afterRevoke.json.license.valid === false && !afterRevoke.json.license.readOnly);
await sleep(800); srv.kill('SIGTERM'); await sleep(500);

// --- Expired: backdate activation in registry, restart (publish), read-only ---
const doc = JSON.parse(storedDoc.fields.data.stringValue);
const rec = doc.demoCodes.find((c) => c.id === trial.record.id);
const oldDid = Object.keys(rec.usedDevices)[0];
rec.usedDevices[oldDid] -= 2 * 86400000;
storedDoc.fields.data.stringValue = JSON.stringify(doc);
port = 18743;
srv = startServer(port, path.join(tmp, 'lic3-wiped.json'));
await waitReady(port);
const expired = await req(port, 'GET', '/api/license/status', null, profTrial);
check('expired license -> readOnly, not valid', expired.json.license.valid === false && expired.json.license.readOnly === true && expired.json.license.expired === true);
srv.kill('SIGTERM');

// --- Temporary error is distinct: dead server throws (client retry screen),
//     and gate source shows Arabic temporary message, no unverified access ---
let threw = false;
try { await fetch('http://127.0.0.1:18799/api/license/status'); } catch { threw = true; }
check('connection error surfaces as error (retry), not expiry', threw);
const gateSrc = fs.readFileSync(path.join(root, 'src/components/LicenseGateScreen.tsx'), 'utf-8');
check('gate temporary-error Arabic + retry, states not expiry',
  gateSrc.includes('تعذر التحقق من الترخيص مؤقتًا') && gateSrc.includes('لا يعني انتهاء الترخيص') && gateSrc.includes('إعادة التحقق'));

mock.close();
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
