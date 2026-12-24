// Run: node scripts/test-license-cross-instance.mjs
// Two server instances sharing one Firestore license doc (mocked REST+OAuth).
// A code generated on instance A must activate on instance B, and B's
// device registration must not clobber A's registry (and vice versa).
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

// --- Mock Firestore + OAuth ---
let docData = null; // licenseStore/main stringValue payload
let docVersion = 0;
const codeDocs = new Map(); // licenseCodes/{id} -> stringValue payload
let patchDelayMs = 0;
let dropWrites = false;
let failGets = false;
const seenPaths = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    seenPaths.push(req.url);
    if (req.url.startsWith('/token')) {
      res.end(JSON.stringify({ access_token: 'mock-token', expires_in: 3600 }));
    } else if (req.method === 'GET') {
      const pathOnly = req.url.split('?')[0];
      if (failGets) { res.statusCode = 500; res.end('{}'); }
      else if (pathOnly.endsWith('/documents/licenseCodes')) {
        res.end(JSON.stringify({ documents: [...codeDocs.values()].map((d) => ({ fields: { data: { stringValue: d } } })) }));
      } else if (pathOnly.includes('/documents/licenseCodes/')) {
        const id = decodeURIComponent(pathOnly.split('/documents/licenseCodes/')[1]);
        if (!codeDocs.has(id)) { res.statusCode = 404; res.end('{}'); }
        else res.end(JSON.stringify({ updateTime: 'v1', fields: { data: { stringValue: codeDocs.get(id) } } }));
      }
      else if (docData === null) { res.statusCode = 404; res.end('{}'); }
      else res.end(JSON.stringify({ updateTime: `v${docVersion}`, fields: { data: { stringValue: docData } } }));
    } else if (req.method === 'PATCH') {
      const apply = () => {
        const u = new URL(req.url, 'http://x');
        if (u.pathname.includes('/documents/licenseCodes/')) {
          const id = decodeURIComponent(u.pathname.split('/documents/licenseCodes/')[1]);
          if (!dropWrites) codeDocs.set(id, JSON.parse(body).fields.data.stringValue);
          res.end(JSON.stringify({ updateTime: 'v1' })); return;
        }
        const want = u.searchParams.get('currentDocument.updateTime');
        const exists = u.searchParams.get('currentDocument.exists');
        if ((want && want !== `v${docVersion}`) || (exists === 'false' && docData !== null)) {
          res.statusCode = 412; res.end('{}'); return;
        }
        if (!dropWrites) docData = JSON.parse(body).fields.data.stringValue;
        docVersion++;
        res.end(JSON.stringify({ updateTime: `v${docVersion}` }));
      };
      const d = patchDelayMs ? (body.includes('race') ? 100 : 1500) : 0;
      if (d) setTimeout(apply, d); else apply();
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marsaa-xinst-'));
function startServer(port, storeFile) {
  const srv = spawn('./node_modules/.bin/tsx', ['server.ts'], {
    cwd: root,
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(port),
      APP_FULL_PASSWORD: OWNER_PW, LICENSE_STORE_PATH: storeFile,
      FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
      FIRESTORE_REST_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', (d) => process.stderr.write(`[srv${port}] ${d}`));
  return srv;
}
const portA = 18771, portB = 18772;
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

try {
  await waitUp(portA); await waitUp(portB);
  const ownerA = jar(), ownerB = jar();
  await req(portA, 'POST', '/api/license/verify', { password: OWNER_PW, requireOwner: true }, ownerA);
  await req(portB, 'POST', '/api/license/verify', { password: OWNER_PW, requireOwner: true }, ownerB);

  // Generate on A exactly like the live failure: 3 days, all activities, 9/9 modules
  const gen = await req(portA, 'POST', '/api/license/demo-codes', {
    adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['seafood'],
    allowedModules: ['sales','purchases','treasury','customers','suppliers','inventory','restaurant','reports','settings'],
    durationDays: 1, maxUses: 1, maxBranches: 1, label: 'xinst',
  }, ownerA);
  check('generate on A 201', gen.status === 201 && Boolean(gen.json.code));

  // Activate on B with a fresh device (the live rejection)
  const client = jar();
  const act = await req(portB, 'POST', '/api/license/verify', { password: gen.json.code }, client);
  check('activate A-code on B', act.status === 200 && act.json.license?.valid === true);
  check('activation scope fish/all-modules/1d/1branch', JSON.stringify(act.json.license?.allowedActivities) === '["seafood"]' && act.json.license?.allowedModules === 'all' && act.json.license?.durationDays === 1 && act.json.license?.maxBranches === 1);

  // Session cookie issued by B must be accepted by A (signing secret convergence)
  const stA = await req(portA, 'GET', '/api/license/status', null, client);
  check('B session valid on A', stA.json.license?.valid === true);

  // Registry on A shows the device registered via B, not clobbered back to unused
  const listA = await req(portA, 'GET', '/api/license/demo-codes', null, ownerA);
  const rec = (listA.json.codes || []).find((c) => c.id === gen.json.record?.id);
  check('registry on A shows used=1', rec?.usedCount === 1);

  // Second code generated on B activates on A
  const gen2 = await req(portB, 'POST', '/api/license/demo-codes', {
    adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['seafood'],
    durationDays: 3, maxUses: 1, maxBranches: 1, label: 'xinst2',
  }, ownerB);
  const client2 = jar();
  const act2 = await req(portA, 'POST', '/api/license/verify', { password: gen2.json.code }, client2);
  check('activate B-code on A', act2.status === 200 && act2.json.license?.valid === true);

  // Concurrent stale-instance save must not erase a just-generated code:
  // B persists a failed-attempt audit while A generates; PATCHes delayed
  // so both read the same doc version before either writes.
  patchDelayMs = 300;
  const [gen3] = await Promise.all([
    new Promise((r) => setTimeout(r, 250)).then(() => req(portA, 'POST', '/api/license/demo-codes', {
      adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['seafood'],
      allowedModules: 'all', durationDays: 1, maxUses: 1, maxBranches: 1, label: 'race',
    }, ownerA)),
    req(portB, 'POST', '/api/license/verify', { password: 'MRS-BBBBB-BBBBB' }, jar()),
  ]);
  await new Promise((r) => setTimeout(r, 1800)); // let B's stale save land
  patchDelayMs = 0;
  check('race generate on A 201', gen3.status === 201 && Boolean(gen3.json.code));
  const act3 = await req(portB, 'POST', '/api/license/verify', { password: gen3.json.code }, jar());
  check('race code activates on B (not clobbered)', act3.status === 200 && act3.json.license?.valid === true);

  const diag = await req(portA, 'GET', '/api/license/status', null, jar());
  check('status diagnostics name target + secret presence, no values',
    diag.json.licenseStorage?.targetProject === 'mock-project' &&
    diag.json.licenseStorage?.targetDatabase === '(default)' &&
    diag.json.licenseStorage?.serviceAccountConfigured === true &&
    diag.json.licenseStorage?.projectIdSecretConfigured === false &&
    diag.json.licenseStorage?.databaseIdSecretConfigured === false &&
    diag.json.licenseStorage?.firestoreLoaded === true);
  check('license doc is SA project + (default) db, never shop applet config',
    seenPaths.some((u) => u.includes('/projects/mock-project/databases/(default)/documents/licenseStore/main')) &&
    !seenPaths.some((u) => u.includes('perfect-summit') || u.includes('ai-studio-')));

  // Stale pre-merge instance overwrites the whole registry document
  // with an empty store after generation (live failure shape: owner
  // stats 0, activation invalid). Per-code mirrors must resurrect it.
  const gen4 = await req(portA, 'POST', '/api/license/demo-codes', {
    adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['seafood'],
    allowedModules: 'all', durationDays: 1, maxUses: 1, maxBranches: 1, label: 'wipe',
  }, ownerA);
  check('wipe-scenario generate on A 201', gen4.status === 201 && Boolean(gen4.json.code));
  docData = JSON.stringify({ demoDevices: {}, demoCodes: [], auditLog: [], updatedAtMs: Date.now() });
  docVersion++;
  const act4 = await req(portB, 'POST', '/api/license/verify', { password: gen4.json.code }, jar());
  check('code survives registry-doc wipe via mirror, activates on B', act4.status === 200 && act4.json.license?.valid === true);
  const listB = await req(portB, 'GET', '/api/license/demo-codes', null, ownerB);
  check('registry on B still lists wiped code', (listB.json.codes || []).some((c) => c.id === gen4.json.record?.id));
  const diag2 = await req(portB, 'GET', '/api/license/status', null, jar());
  check('diagnostics carry instance/doc-path/counts, no secrets',
    Boolean(diag2.json.licenseStorage?.instanceId) &&
    Boolean(diag2.json.licenseStorage?.docPathHash) &&
    diag2.json.licenseStorage?.serviceAccountProject === 'mock-project' &&
    diag2.json.licenseStorage?.restBaseConfigured === true &&
    diag2.json.licenseStorage?.mirroredCodeCount >= 1 &&
    typeof diag2.json.licenseStorage?.lastRemoteWriteMs === 'number');

  // PATCH that does not land in the durable doc: generation must 503,
  // not show a code activation elsewhere would reject.
  dropWrites = true;
  const genDrop = await req(portA, 'POST', '/api/license/demo-codes', {
    adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['seafood'],
    allowedModules: 'all', durationDays: 1, maxUses: 1, maxBranches: 1, label: 'drop',
  }, ownerA);
  dropWrites = false;
  check('unlanded write -> generate 503, no code shown', genDrop.status === 503 && !genDrop.json.code);

  // Store outage on activation miss: retryable 503, not "invalid code"
  failGets = true;
  const outage = await req(portB, 'POST', '/api/license/verify', { password: 'MRS-CCCCC-CCCCC' }, jar());
  failGets = false;
  check('refresh outage -> verify 503 not 401', outage.status === 503);

  // Fish alias from a client must canonicalize to seafood and activate
  const genAlias = await req(portA, 'POST', '/api/license/demo-codes', {
    adminPassword: OWNER_PW, codeType: 'demo', allowedActivities: ['fish'],
    allowedModules: 'all', durationDays: 1, maxUses: 1, maxBranches: 1, label: 'alias',
  }, ownerA);
  check('fish alias generates as seafood', genAlias.status === 201 &&
    JSON.stringify(genAlias.json.record?.allowedActivities) === '["seafood"]');
  const actAlias = await req(portB, 'POST', '/api/license/verify', { password: genAlias.json.code }, jar());
  check('fish alias code activates on B as seafood', actAlias.status === 200 &&
    JSON.stringify(actAlias.json.license?.allowedActivities) === '["seafood"]');

  // Wrong code still rejected
  const bad = await req(portB, 'POST', '/api/license/verify', { password: 'MRS-AAAAA-AAAAA' }, jar());
  check('wrong code rejected 401', bad.status === 401);
} finally {
  srvA.kill(); srvB.kill(); mock.close();
}
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
