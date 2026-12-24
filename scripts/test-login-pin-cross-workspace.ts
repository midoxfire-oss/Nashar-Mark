import {
  collectBackupPinCandidateIds,
  getPinLockState,
  hashStaffPin,
  loadPinCandidateIds,
  MAX_PIN_ATTEMPTS,
  recordPinFailure,
  rememberPinCandidateIds,
  verifyBackupManagerPin,
  verifyLoginPin,
  verifyStaffPin,
} from '../src/lib/staffAuth';
import { createBackupSnapshot } from '../src/services/shopService';
import type { StaffUser } from '../src/types/shop';

// localStorage shim for lockout + remembered-candidate checks.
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

const OLD_UID = 'cloud-owner-uid-123';
const NEW_UID = 'local_offline_shop';
const PIN = '4321';

const mgr = (id: string, ownerId: string, pinHash: string): StaffUser => ({
  id, ownerId, name: 'المدير العام', role: 'مدير',
  pinHash, hasPin: true, active: true, isOwnerAdmin: true,
  permissions: {} as StaffUser['permissions'],
});

// --- Synthetic cross-workspace restore -> logout -> login -----------------
// Backup exported from the cloud workspace; manager hash bound to OLD_UID.
const oldHash = await hashStaffPin(OLD_UID, PIN);
const snapshot = createBackupSnapshot({
  shop: { ownerId: OLD_UID, shopName: 'x', currency: 'SAR', phone: '', address: '', nextSaleSeq: 1, nextPurchaseSeq: 1 } as never,
  items: [], parties: [], stocktakes: [], sales: [], purchases: [], treasury: [],
  staff: [mgr('usr_owner_admin', OLD_UID, oldHash)], auditLogs: [], closings: [],
  branches: [{ id: 'branch_main', ownerId: OLD_UID, name: 'الرئيسي', code: 'MAIN', address: '', phone: '', linkedEmail: '', isMain: true, active: true } as never],
});
ok('export keeps shop.ownerId', snapshot.shop.ownerId === OLD_UID);
ok('export keeps staff ownerId', snapshot.staff?.[0]?.ownerId === OLD_UID);
ok('restore verify accepts old manager PIN in new workspace',
  (await verifyBackupManagerPin(NEW_UID, PIN, snapshot as never))?.id === 'usr_owner_admin');
ok('restore verify rejects wrong PIN',
  (await verifyBackupManagerPin(NEW_UID, '9999', snapshot as never)) === null);

// Restore overwrites ownerId with the new workspace; the PR #55 rebind
// does not land on the record picked at login (live defect). Old login
// path (current uid only) rejects the correct PIN:
const restored = mgr('usr_owner_admin', NEW_UID, oldHash);
ok('reproduced: current-uid-only login rejects correct PIN',
  !(await verifyStaffPin(NEW_UID, PIN, restored.pinHash)));

// Fixed login tries the ids remembered at restore, matches the old
// workspace, and the caller rebinds + persists under the current uid.
rememberPinCandidateIds(NEW_UID, collectBackupPinCandidateIds(snapshot));
const remembered = loadPinCandidateIds(NEW_UID);
ok('remembered candidates include backup workspace id', remembered.includes(OLD_UID));
const match = await verifyLoginPin(NEW_UID, PIN, restored, [restored], remembered);
ok('login accepts correct PIN via remembered candidate',
  match?.user.id === 'usr_owner_admin' && match?.matchedCandidateId === OLD_UID);
const rebound = await hashStaffPin(NEW_UID, PIN);
ok('rebound hash verifies under current uid (next login)',
  await verifyStaffPin(NEW_UID, PIN, rebound));
ok('login rejects wrong PIN across all candidates',
  (await verifyLoginPin(NEW_UID, '9999', restored, [restored], remembered)) === null);
ok('login accepts Arabic-Indic digits',
  (await verifyLoginPin(NEW_UID, '٤٣٢١', restored, [restored], remembered)) !== null);

// --- Duplicate manager records --------------------------------------------
// Selected «المدير العام» still carries the old-bound hash; the duplicate
// record restore verified was rebound. Login must match the duplicate.
const staleDup = mgr('usr_dup_stale', NEW_UID, oldHash);
const reboundDup = mgr('usr_owner_admin', NEW_UID, rebound);
const dupMatch = await verifyLoginPin(NEW_UID, PIN, staleDup, [staleDup, reboundDup]);
ok('duplicate managers: login matches the rebound record',
  dupMatch?.user.id === 'usr_owner_admin' && dupMatch?.matchedCandidateId === NEW_UID);
ok('duplicate managers: wrong PIN still rejected',
  (await verifyLoginPin(NEW_UID, '0000', staleDup, [staleDup, reboundDup])) === null);

// --- Record ownerId preserved (sync download), uid switched ---------------
const synced = mgr('usr_owner_admin', OLD_UID, oldHash);
const syncMatch = await verifyLoginPin(NEW_UID, PIN, synced, [synced]);
ok('login matches via staff record ownerId', syncMatch?.matchedCandidateId === OLD_UID);

// Hash bound to a branch id that survives in current state (App extras).
const branchHash = await hashStaffPin('branch_main', PIN);
const branchMgr = mgr('usr_owner_admin', NEW_UID, branchHash);
ok('login matches via branch-id candidate',
  (await verifyLoginPin(NEW_UID, PIN, branchMgr, [branchMgr], ['branch_main']))
    ?.matchedCandidateId === 'branch_main');

// --- Non-manager selection never falls through to a manager record ---------
const cashier: StaffUser = {
  id: 'usr_cashier', ownerId: NEW_UID, name: 'كاشير', role: 'كاشير',
  pinHash: await hashStaffPin(NEW_UID, '1111'), hasPin: true, active: true,
  isOwnerAdmin: false, permissions: {} as StaffUser['permissions'],
};
ok('cashier selection + manager PIN does not log in as manager',
  (await verifyLoginPin(NEW_UID, PIN, cashier, [cashier, reboundDup])) === null);
ok('cashier own PIN still logs in',
  (await verifyLoginPin(NEW_UID, '1111', cashier, [cashier, reboundDup]))?.user.id === 'usr_cashier');

// --- Lockout / attempts intact ---------------------------------------------
for (let i = 0; i < MAX_PIN_ATTEMPTS - 1; i++) recordPinFailure(NEW_UID);
let lock = getPinLockState(NEW_UID);
ok('attempts counted, not locked before max',
  lock.attempts === MAX_PIN_ATTEMPTS - 1 && lock.lockedUntilMs === 0);
lock = recordPinFailure(NEW_UID);
ok('locked at max attempts', lock.attempts === MAX_PIN_ATTEMPTS && lock.lockedUntilMs > Date.now());

console.log(`${pass} PASS`);
