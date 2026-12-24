// Run: node scripts/test-license-merge-batch-b.mjs
// Batch B license merge: stale instance must not revert an upgrade or
// resurrect a deactivated device; activation fails closed when the
// durable persist fails; simultaneous activations respect maxUses.
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_PW = 'test-owner-password';
let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}`); };

// Mock Firestore with updateTime preconditions + failure injection.
let docData = null;
let docVersion = 0;
let failPatch = false;
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const url = new URL(req.url, 'http://x');
    if (req.url.startsWith('/token')) {
      res.end(JSON.stringify({ access_token: 'mock-token', expires_in: 3600 }));
    } else if (req.method === 'GET') {
      if (docData === null) { res.statusCode = 404; res.end('{}'); }
      else res.end(JSON.stringify({
        fields: { data: { stringValue: docData } },
        updateTime: `v${docVersion}`,
      }));
    } else if (req.method === 'PATCH') {
      if (failPatch) { res.statusCode = 500; res.end('{}'); return; }
      const wantTime = url.searchParams.get('currentDocument.updateTime');
      const wantExists = url.searchParams.get('currentDocument.exists');
      if ((wantTime && wantTime !== `v${docVersion}`) ||
          (wantExists === 'false' && docData !== null)) {
        res.statusCode = 412; res.end('{}'); return;
      }
      docData = JSON.parse(body).fields.data.stringValue;
      docVersion += 1;
      res.end(JSON.stringify({ updateTime: `v${docVersion}` }));
    } else { res.statusCode = 405; res.end('{}'); }
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockPort = mock.address().port;

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const saJson = JSON.stringify({
  client_email: 'mock@mock.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  project_id: 'mock-project',
  token_uri: `http://127.0.0.1:${mockPort}/token`,
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marsaa-batchb-'));
function startServer(port, storeFile) {
  const srv = spawn('./node_modules/.bin/tsx', ['server.ts'], {
    cwd: root,
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(port),
      APP_FULL_PASSWORD: OWNER_PW, LICENSE_STORE_PATH: storeFile,
      FIREBASE_SERVICE_ACCOUNT_JSON: saJson, FIREBASE_PROJECT_ID: 'mock-project',
      FIRESTORE_DATABASE_ID: '(default)',
      FIRESTORE_REST_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', (d) => process.stderr.write(`[srv${port}] ${d}`));
  return srv;
}
const portA = 18781, portB = 18782;
const srvA = startServer(portA, path.join(tmp, 'a.json'));
const srvB = startServer(portB, path.join(tmp, 'b.json'));

const jar = () => ({ cookie: '' });
async function req(port, method, url, body, j) {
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
async function waitUp(port) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/license/status`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server ${port} did not start`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function listRec(port, owner, id) {
  const list = await req(port, 'GET', '/api/license/demo-codes', null, owner);
  return (list.json.codes || []).find((c) => c.id === id);
}

try {
  await waitUp(portA); await waitUp(portB);
  const ownerA = jar(), ownerB = jar();
  await req(portA, 'POST', '/api/license/verify', { password: OWNER_PW, requireOwner: true }, ownerA);
  await req(portB, 'POST', '/api/license/verify', { password: OWNER_PW, requireOwner: true }, ownerB);

  // Code: seafood only, 1 device.
  const gen = await req(portA, 'POST', '/api/license/demo-codes', {
    adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['seafood'],
    durationDays: 3, maxUses: 1, maxBranches: 1, label: 'batchb',
  }, ownerA);
  check('generate code', gen.status === 201 && Boolean(gen.json.code));
  const codeId = gen.json.record.id;
  await listRec(portB, ownerB, codeId); // B knows the code (seafood)

  // Owner upgrades on A; stale B writes immediately (refresh throttled).
  await req(portB, 'POST', '/api/license/verify', { password: 'MRS-AAAAA-AAAAA' }, jar());
  const up = await req(portA, 'POST', '/api/license/codes/upgrade', {
    adminPassword: OWNER_PW, id: codeId, allowedActivities: 'all',
  }, ownerA);
  check('upgrade on A ok', up.status === 200 && up.json.record?.allowedActivities === 'all');
  await req(portB, 'POST', '/api/license/verify', { password: 'MRS-BBBBB-BBBBB' }, jar());
  await sleep(400);
  let rec = await listRec(portA, ownerA, codeId);
  check('stale B write does not revert upgrade', rec?.allowedActivities === 'all');

  // Activate on B, deactivate on A, stale B write must not resurrect.
  const client = jar();
  const act = await req(portB, 'POST', '/api/license/verify', { password: gen.json.code }, client);
  check('activate on B', act.status === 200 && act.json.license?.valid === true);
  rec = await listRec(portA, ownerA, codeId);
  const didHash = rec?.devices?.[0]?.didHash;
  check('device visible on A', rec?.usedCount === 1 && Boolean(didHash));
  await req(portB, 'POST', '/api/license/verify', { password: 'MRS-CCCCC-CCCCC' }, jar());
  const deact = await req(portA, 'POST', '/api/license/codes/deactivate-device', {
    adminPassword: OWNER_PW, id: codeId, didHash,
  }, ownerA);
  check('deactivate on A ok', deact.status === 200 && deact.json.record?.usedCount === 0);
  await req(portB, 'POST', '/api/license/verify', { password: 'MRS-DDDDD-DDDDD' }, jar());
  await sleep(400);
  rec = await listRec(portA, ownerA, codeId);
  check('stale B write does not resurrect device', rec?.usedCount === 0);
  const stClient = await req(portA, 'GET', '/api/license/status', null, client);
  check('deactivated session invalid', stClient.json.license?.valid !== true);

  // Durable persist failure: activation must fail closed, slot rolled back.
  failPatch = true;
  const client2 = jar();
  const actFail = await req(portB, 'POST', '/api/license/verify', { password: gen.json.code }, client2);
  check('activation 503 when durable persist fails', actFail.status === 503);
  failPatch = false;
  await sleep(300);
  const actRetry = await req(portB, 'POST', '/api/license/verify', { password: gen.json.code }, client2);
  check('same device activates after recovery (rollback freed slot)',
    actRetry.status === 200 && actRetry.json.license?.valid === true);

  // Simultaneous activations on A+B for a fresh 1-device code.
  const gen2 = await req(portA, 'POST', '/api/license/demo-codes', {
    adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: 'all',
    durationDays: 3, maxUses: 1, maxBranches: 1, label: 'batchb-race',
  }, ownerA);
  await listRec(portB, ownerB, gen2.json.record.id);
  const jar1 = jar(), jar2 = jar();
  const [r1, r2] = await Promise.all([
    req(portA, 'POST', '/api/license/verify', { password: gen2.json.code }, jar1),
    req(portB, 'POST', '/api/license/verify', { password: gen2.json.code }, jar2),
  ]);
  const successes = [r1, r2].filter((r) => r.status === 200 && r.json.license?.valid).length;
  check('at least one simultaneous activation wins', successes >= 1);
  await sleep(400);
  rec = await listRec(portA, ownerA, gen2.json.record.id);
  check('registry respects maxUses after race', rec?.usedCount === 1);
  const s1 = await req(portA, 'GET', '/api/license/status', null, jar1);
  const s2 = await req(portB, 'GET', '/api/license/status', null, jar2);
  const validSessions = [s1, s2].filter((r) => r.json.license?.valid).length;
  check('exactly one race session remains valid', validSessions === 1);
} finally {
  srvA.kill(); srvB.kill(); mock.close();
}
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
