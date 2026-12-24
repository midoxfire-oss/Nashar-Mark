import {
  clearPinLockState, collectBackupPinCandidateIds, getPinLockState,
  hashStaffPin, recordPinFailure, verifyBackupManagerPin, verifyLoginPin,
} from '../src/lib/staffAuth';
import {
  applyManagerPinReset, isOwnerLicenseProof, pickResetManager, validateNewManagerPin,
} from '../src/lib/ownerPinReset';
import type { StaffUser } from '../src/types/shop';
import { readFileSync } from 'node:fs';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
let pass = 0;
const ok = (n: string, c: boolean) => { console.log(c ? 'PASS' : 'FAIL', n); if (c) pass++; else process.exitCode = 1; };

// Already-restored shop: hash bound to a workspace id present NOWHERE.
const NEW_UID = 'local_offline_shop';
const mgrHash = await hashStaffPin('vanished-workspace-uid', '4321');
const cashierHash = await hashStaffPin(NEW_UID, '9876');
let staff = [
  { id: 'usr_owner_admin', ownerId: NEW_UID, name: 'المدير العام', role: 'مدير', pinHash: mgrHash, hasPin: true, active: true, isOwnerAdmin: true, permissions: {} },
  { id: 'usr_cashier', ownerId: NEW_UID, name: 'احمد', role: 'كاشير', pinHash: cashierHash, hasPin: true, active: true, isOwnerAdmin: false, permissions: {} },
] as unknown as StaffUser[];

ok('rejected PIN scenario: manager login fails with every candidate',
  !(await verifyLoginPin(NEW_UID, '4321', staff[0], staff, collectBackupPinCandidateIds({ staff, sales: [{ branchId: 'branch_main' }] }))));

// Owner proof gate: only full owner license, never customer/trial code.
ok('owner proof accepts full owner', isOwnerLicenseProof({ valid: true, mode: 'full', isOwner: true }));
ok('owner proof rejects trial code', !isOwnerLicenseProof({ valid: true, mode: 'demo', isOwner: false }));
ok('owner proof rejects full customer code', !isOwnerLicenseProof({ valid: true, mode: 'full', isOwner: false }));
ok('owner proof rejects invalid', !isOwnerLicenseProof({ valid: false, mode: 'full', isOwner: true }));

ok('pickResetManager picks owner admin', pickResetManager(staff)?.id === 'usr_owner_admin');
ok('new PIN validation', validateNewManagerPin('123', '123') !== null
  && validateNewManagerPin('1234', '1235') !== null
  && validateNewManagerPin('١٢٣٤', '1234') === null);

// Burn attempts, then owner reset: new hash bound to current workspace.
recordPinFailure(NEW_UID); recordPinFailure(NEW_UID);
const newHash = await hashStaffPin(NEW_UID, '5555');
staff = applyManagerPinReset(staff, 'usr_owner_admin', newHash);
clearPinLockState(NEW_UID);
ok('lock attempts cleared after reset', getPinLockState(NEW_UID).attempts === 0);
ok('manager logs in with new PIN', Boolean(await verifyLoginPin(NEW_UID, '5555', staff[0], staff)));
ok('old PIN no longer works', !(await verifyLoginPin(NEW_UID, '4321', staff[0], staff)));
ok('cashier record untouched and logs in', staff[1].pinHash === cashierHash
  && Boolean(await verifyLoginPin(NEW_UID, '9876', staff[1], staff)));

// Restore still works: backup manager PIN verifies incl data-id scan,
// even with >80 audit actor ids that previously crowded the cap.
const backupStaff = [
  { id: 'usr_owner_admin', name: 'المدير العام', role: 'مدير', pinHash: await hashStaffPin('old-cloud-uid', '4321'), hasPin: true, active: true, isOwnerAdmin: true, permissions: {} },
] as unknown as StaffUser[];
const backup = {
  shop: { shopName: 'x' }, staff: backupStaff,
  auditLogs: Array.from({ length: 100 }, (_, i) => ({ actorId: `actor-${i}` })),
  sales: [{ branchId: 'old-cloud-uid' }], items: [], purchases: [], treasury: [],
};
ok('restore candidate scan finds old uid despite audit flood',
  collectBackupPinCandidateIds(backup).includes('old-cloud-uid'));
ok('restore verification accepts backup manager PIN',
  Boolean(await verifyBackupManagerPin(NEW_UID, '4321', backup as never)));
ok('restore verification rejects wrong PIN',
  !(await verifyBackupManagerPin(NEW_UID, '0000', backup as never)));

// UI wiring: reset form on PIN screen + restore-failure state, server verify.
const form = readFileSync('src/components/OwnerPinResetForm.tsx', 'utf8');
const modal = readFileSync('src/components/StaffSwitchModal.tsx', 'utf8');
const backupModal = readFileSync('src/components/BackupAndShareModal.tsx', 'utf8');
ok('form verifies owner password server-side requireOwner',
  form.includes('verifyLicensePassword(ownerPassword, true, true)'));
ok('PIN screen offers owner reset', modal.includes('OwnerPinResetForm'));
ok('restore failure state offers owner reset',
  backupModal.includes('backupPinError && staff.length > 0') && backupModal.includes('OwnerPinResetForm'));

console.log(`${pass} passed`);
