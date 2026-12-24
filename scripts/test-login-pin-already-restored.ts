import {
  clearPinLockState,
  collectBackupPinCandidateIds,
  getPinLockState,
  hashStaffPin,
  recordPinFailure,
  verifyLoginPin,
  verifyStaffPin,
} from '../src/lib/staffAuth';
import type { StaffUser } from '../src/types/shop';

// localStorage shim for lock-state checks.
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

let pass = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++; else process.exitCode = 1;
};

// Exact live scenario: backup exported from cloud workspace with ownerId
// stripped, restored BEFORE PR #56 into an empty local workspace. No
// remembered candidates exist; restore overwrote every ownerId with the
// new workspace and the rebind did not land. The old workspace uid only
// survives as branchId on restored sales records.
const OLD_UID = 'cloud-owner-uid-456';
const NEW_UID = 'local_offline_shop';
const MGR_PIN = '4321';
const CASHIER_PIN = '9876';

const mgrHash = await hashStaffPin(OLD_UID, MGR_PIN);
const cashierHash = await hashStaffPin(OLD_UID, CASHIER_PIN);
const staff = [
  { id: 'usr_owner_admin', ownerId: NEW_UID, name: 'المدير العام', role: 'مدير', pinHash: mgrHash, hasPin: true, active: true, isOwnerAdmin: true, permissions: {} },
  { id: 'usr_cashier', ownerId: NEW_UID, name: 'احمد', role: 'كاشير', pinHash: cashierHash, hasPin: true, active: true, isOwnerAdmin: false, permissions: {} },
] as unknown as StaffUser[];

const currentData = {
  shop: { ownerId: NEW_UID, etaBranchId: 'branch_main' },
  staff,
  branches: [{ id: 'branch_main', ownerId: NEW_UID }],
  auditLogs: [{ actorId: 'usr_owner_admin' }],
  items: [{ branchId: 'branch_main', ownerId: NEW_UID }],
  sales: [{ branchId: OLD_UID, ownerId: NEW_UID }],
  purchases: [], treasury: [], closings: [], branchStock: [],
  restaurant: { orders: [{ branchId: 'branch_main' }] },
};

ok('reproduced: current-uid-only login rejects correct manager PIN',
  !(await verifyStaffPin(NEW_UID, MGR_PIN, mgrHash)));

const candidates = collectBackupPinCandidateIds(currentData);
ok('current-data scan finds old uid in restored sales branchId', candidates.includes(OLD_UID));

const mgrMatch = await verifyLoginPin(NEW_UID, MGR_PIN, staff[0], staff, candidates);
ok('manager logs in with correct PIN, matched old uid',
  mgrMatch?.user.id === 'usr_owner_admin' && mgrMatch.matchedCandidateId === OLD_UID);
ok('manager wrong PIN still rejected',
  (await verifyLoginPin(NEW_UID, '0000', staff[0], staff, candidates)) === null);

const cashierMatch = await verifyLoginPin(NEW_UID, CASHIER_PIN, staff[1], staff, candidates);
ok('cashier logs in with own PIN only', cashierMatch?.user.id === 'usr_cashier');
ok('cashier selection never falls through to manager record',
  (await verifyLoginPin(NEW_UID, MGR_PIN, staff[1], staff, candidates)) === null);

// Verified restore re-import clears burned attempts.
recordPinFailure(NEW_UID); recordPinFailure(NEW_UID); recordPinFailure(NEW_UID);
ok('attempts recorded before recovery', getPinLockState(NEW_UID).attempts === 3);
clearPinLockState(NEW_UID);
ok('verified restore clears lock attempts', getPinLockState(NEW_UID).attempts === 0);

console.log(`${pass}/8`);
