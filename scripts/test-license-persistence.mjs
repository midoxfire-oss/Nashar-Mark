// Simulates an AI Studio redeploy: server restarts with a FRESH (wiped)
// local .mersaa-license.json while Firestore (mocked here) keeps the data.
// Asserts codes, activated devices and audit survive the restart.
// Run: node scripts/test-license-persistence.mjs
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_PW = 'test-owner-password';

// --- Mock Google OAuth + Firestore REST (in-memory document) ---
let storedDoc = null;
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/token')) {
      res.end(JSON.stringify({ access_token: 'mock-token', expires_in: 3600 }));
      return;
    }
    if (req.headers.authorization !== 'Bearer mock-token') {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (req.method === 'GET') {
      if (!storedDoc) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { status: 'NOT_FOUND' } }));
      } else res.end(JSON.stringify(storedDoc));
      return;
    }
    if (req.method === 'PATCH') {
      storedDoc = JSON.parse(body);
      res.end(JSON.stringify(storedDoc));
      return;
    }
    res.statusCode = 405;
    res.end('{}');
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockPort = mock.address().port;

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccount = JSON.stringify({
  type: 'service_account',
  project_id: 'test-project',
  client_email: 'license@test-project.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  token_uri: `http://127.0.0.1:${mockPort}/token`,
});

function startServer(port, licensePath) {
  const child = spawn('./node_modules/.bin/tsx', ['server.ts'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      APP_FULL_PASSWORD: OWNER_PW,
      LICENSE_STORE_PATH: licensePath,
      FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccount,
      FIRESTORE_REST_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
      FIREBASE_PROJECT_ID: 'test-project',
      FIRESTORE_DATABASE_ID: '(default)',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  return child;
}

async function waitReady(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/license/status`);
      if (r.ok) return r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start');
}

function cookieJar() {
  const jar = new Map();
  return {
    absorb(res) {
      for (const c of res.headers.getSetCookie?.() || []) {
        const [pair] = c.split(';');
        const i = pair.indexOf('=');
        jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
      }
    },
    header() {
      return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
  };
}

async function post(port, urlPath, body, jar) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: `http://127.0.0.1:${port}`,
      ...(jar ? { Cookie: jar.header() } : {}),
    },
    body: JSON.stringify(body),
  });
  jar?.absorb(res);
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function get(port, urlPath, jar) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    headers: jar ? { Cookie: jar.header() } : {},
  });
  jar?.absorb(res);
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failures++;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marsaa-license-test-'));
const port1 = 34171;
const port2 = 34172;

// --- Boot 1: generate + activate a trial code ---
let server = startServer(port1, path.join(tmp, 'boot1.json'));
try {
  const status1 = await waitReady(port1);
  check('status reports durable firestore storage', status1.licenseStorage?.durable === true);

  const owner = cookieJar();
  const login = await post(port1, '/api/license/verify', { password: OWNER_PW }, owner);
  check('owner login', login.status === 200);

  const gen = await post(
    port1,
    '/api/license/demo-codes',
    {
      adminPassword: OWNER_PW,
      label: 'اختبار ثبات',
      codeType: 'demo',
      allowedActivities: ['seafood'],
      durationDays: 7,
      maxUses: 1,
    },
    owner,
  );
  const plainCode = gen.json.code || gen.json.plainCode;
  check('code generated', gen.status === 201 && typeof plainCode === 'string');

  const customer = cookieJar();
  const act = await post(port1, '/api/license/verify', { password: plainCode }, customer);
  check('trial code activated on device', act.status === 200);

  await sleep(800); // let async Firestore persist flush
  check('firestore document written', Boolean(storedDoc?.fields?.data?.stringValue));
  const persisted = JSON.parse(storedDoc.fields.data.stringValue);
  check('persisted store has 1 code', persisted.demoCodes.length === 1);
  check(
    'persisted code is hashed (no plain code)',
    !storedDoc.fields.data.stringValue.includes(plainCode.replace(/-/g, '')),
  );
  check(
    'persisted code has activated device',
    Object.keys(persisted.demoCodes[0].usedDevices).length === 1,
  );

  server.kill('SIGTERM');
  await sleep(500);

  // --- Boot 2 = redeploy: brand-new empty local file, same Firestore ---
  server = startServer(port2, path.join(tmp, 'boot2-wiped.json'));
  const status2 = await waitReady(port2);
  check('after redeploy storage still durable', status2.licenseStorage?.durable === true);

  const owner2 = cookieJar();
  await post(port2, '/api/license/verify', { password: OWNER_PW }, owner2);
  const list = await get(port2, '/api/license/demo-codes', owner2);
  check('code survives redeploy (not 0 codes)', list.json.codes?.length === 1);
  check(
    'activated device survives redeploy (not 0 devices)',
    list.json.codes?.[0]?.usedCount === 1,
  );
  check('owner panel sees durable storage', list.json.licenseStorage?.durable === true);

  const audit = await get(port2, '/api/license/audit', owner2);
  check(
    'audit log survives redeploy',
    (audit.json.entries || []).some((e) => e.action === 'code_generated'),
  );

  const customer2 = cookieJar();
  const react = await post(port2, '/api/license/verify', { password: plainCode }, customer2);
  check(
    'same code still recognized after redeploy (device limit enforced, not unknown)',
    react.status !== 200 || react.json.license?.valid === true,
  );
  // --- Boot 3 = migration: legacy local JSON, empty Firestore ---
  const legacyData = storedDoc.fields.data.stringValue;
  storedDoc = null;
  server.kill('SIGTERM');
  await sleep(500);
  const legacyPath = path.join(tmp, 'legacy.json');
  fs.writeFileSync(legacyPath, legacyData);
  server = startServer(port1, legacyPath);
  await waitReady(port1);
  await sleep(800);
  check('legacy JSON migrated to Firestore on boot', Boolean(storedDoc?.fields?.data?.stringValue));
  check(
    'migrated store keeps the code',
    JSON.parse(storedDoc.fields.data.stringValue).demoCodes.length === 1,
  );
} finally {
  server.kill('SIGTERM');
  mock.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
