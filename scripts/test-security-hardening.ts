// Security hardening regression (source checks; live auth tested separately).
import { readFileSync } from 'node:fs';
import { normalizeAllowedActivities, isActivityAllowedByLicense } from '../src/lib/licenseActivity';
import { getEffectivePermissions } from '../src/lib/staffAuth';

let pass = 0;
const ok = (c: boolean, n: string) => { if (!c) throw new Error(`FAIL ${n}`); pass++; console.log(`PASS ${n}`); };
const server = readFileSync('server.ts', 'utf8');

ok(!server.includes("fwd.split(',')[0]"), 'client IP not from raw XFF');
ok(server.includes('readServiceAccount() && !firestoreLoaded'), 'setup fail-closed when durable store failed');
ok(server.includes('LICENSE_SETUP_TOKEN'), 'optional setup bootstrap token');
ok(server.includes('fullPassword.length < 10') && server.includes('newFull.length < 10'), 'new owner password min 10');
ok(server.includes("status.license.codeType === 'full'"), 'ETA full-license only');
ok(server.includes('`ai:${aiIp}`') && server.includes('`eta:${etaIp}`'), 'AI/ETA rate limited');
ok(server.includes('X-Content-Type-Options'), 'security headers');
ok(!server.includes("? 'all'\n        : parseAllowedActivitiesStrict"), 'code generation requires explicit activities');

ok(JSON.stringify(normalizeAllowedActivities(undefined)) === '[]', 'missing activities fail closed');
ok(JSON.stringify(normalizeAllowedActivities('bogus')) === '[]', 'corrupt activities fail closed');
ok(normalizeAllowedActivities('all') === 'all', 'explicit all preserved');
ok(!isActivityAllowedByLicense('seafood', null), 'null activities deny');
ok(getEffectivePermissions(null).canManageSettings === false, 'null staff is not admin');

console.log(`ALL PASS (${pass})`);
