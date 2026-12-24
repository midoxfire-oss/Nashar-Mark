import { hashStaffPin, verifyAnyManagerPin, verifyStaffPin } from '../src/lib/staffAuth';
import type { StaffUser } from '../src/types/shop';

let pass = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++; else process.exitCode = 1;
};

const OLD_UID = 'cloud-owner-uid-123';
const NEW_UID = 'local_offline_shop';
const PIN = '4321';

const mgr = (pinHash: string): StaffUser => ({
  id: 'usr_owner_admin', ownerId: OLD_UID, name: 'المدير', role: 'مدير',
  pinHash, hasPin: true, active: true, isOwnerAdmin: true,
  permissions: {} as StaffUser['permissions'],
});

// Backup exported from cloud workspace, restored into new local workspace:
// PIN hash was bound to the OLD workspace uid in the salted material.
const p2Hash = await hashStaffPin(OLD_UID, PIN);
ok('p2 hash format', p2Hash.startsWith('p2:'));
ok('correct old PIN verifies in new workspace via backup ownerId',
  (await verifyAnyManagerPin(NEW_UID, PIN, [mgr(p2Hash)])) !== null);
ok('wrong PIN rejected in new workspace',
  (await verifyAnyManagerPin(NEW_UID, '9999', [mgr(p2Hash)])) === null);
ok('Arabic-Indic digits verify', (await verifyAnyManagerPin(NEW_UID, '٤٣٢١', [mgr(p2Hash)])) !== null);

// Legacy SHA-256 hash (pre-p2), also uid-bound.
const legacy = Buffer.from(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(`mersaa:${OLD_UID}:${PIN}`))).toString('hex');
ok('legacy hash correct PIN verifies in new workspace',
  (await verifyAnyManagerPin(NEW_UID, PIN, [mgr(legacy)])) !== null);
ok('legacy hash wrong PIN rejected',
  (await verifyAnyManagerPin(NEW_UID, '0000', [mgr(legacy)])) === null);

// Same-workspace restore still works, and rehash to new uid verifies there.
ok('same workspace verify', await verifyStaffPin(OLD_UID, PIN, p2Hash));
const rehashed = await hashStaffPin(NEW_UID, PIN);
ok('rehashed PIN verifies under new uid (post-restore login)',
  await verifyStaffPin(NEW_UID, PIN, rehashed));

console.log(`${pass} PASS`);
