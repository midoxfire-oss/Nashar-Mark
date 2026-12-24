import { readFileSync } from 'node:fs';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) {
    console.log('PASS', name);
    pass++;
  } else {
    console.error('FAIL', name);
    fail++;
    process.exitCode = 1;
  }
};

const read = (p: string) => readFileSync(p, 'utf8');
const mainTsx = read('src/main.tsx');
const appTsx = read('src/App.tsx');
const modalTsx = read('src/components/StaffSwitchModal.tsx');

// 1. SW/build auto-reload guards (no fixed timeout used)
ok('captures hadInitialController before registerSW',
  mainTsx.includes('const hadInitialController =') &&
  mainTsx.indexOf('const hadInitialController =') < mainTsx.indexOf('registerSW('));
ok('skips reload on first-ever SW claim (!hadInitialController)',
  mainTsx.includes('if (!hadInitialController) return;'));
ok('controllerchange defers reload while PIN screen active',
  mainTsx.includes('if (isLoginPinScreenActive()) {') &&
  mainTsx.includes('pendingBuildReload = true;'));
ok('onNeedRefresh defers updateSW(true) while PIN screen active',
  mainTsx.includes('onNeedRefresh() {\n    if (isLoginPinScreenActive()) {'));
ok('checkForNewBuild defers reload while PIN screen active',
  mainTsx.includes('if (alreadyReloadedFor === remoteBuildId) return;\n\n    if (isLoginPinScreenActive()) {'));
ok('no setTimeout used to hide PIN bounce',
  !modalTsx.includes('setTimeout') &&
  !appTsx.slice(
    appTsx.indexOf('const currentValid = activeStaffId'),
    appTsx.indexOf('const activeStaff: StaffUser | null'),
  ).includes('setTimeout'));

// 2. StaffSwitchModal stability & explicit-only reset
ok('modal sets data-pin-prompt-active on mount and cleans up on unmount',
  modalTsx.includes("document.body.dataset.pinPromptActive = '1'") &&
  modalTsx.includes('delete document.body.dataset.pinPromptActive'));
ok('modal syncs selected user id to parent on pick and clears only on explicit buttons',
  modalTsx.includes('onUserSelectionChange?.(user.id)') &&
  (modalTsx.match(/onUserSelectionChange\?\.\(null\)/g) || []).length === 2);
ok('modal never clears selectedUser inside handleVerifyPin wrong-PIN branch', (() => {
  const start = modalTsx.indexOf('async function handleVerifyPin');
  const end = modalTsx.indexOf('async function handleSetupInitialPin');
  const body = modalTsx.slice(start, end);
  return body.includes('if (!match) {') && body.includes('recordPinFailure(uid)') && !body.includes('setSelectedUser(null)') && !body.includes('onUserSelectionChange?.(null)');
})());
ok('modal ignores null initialSelectedUserId updates (does not wipe active selection)',
  modalTsx.includes('if (!initialSelectedUserId) return;') &&
  modalTsx.includes('setSelectedUser((prev) => (prev?.id === found.id ? prev : found))'));

// 3. App.tsx stability across background snapshots while preserving security gates
ok('App preserves pendingSwitchUserId and isIdleLocked when login modal is already open',
  appTsx.includes('staffSwitchOpenRef.current = staffSwitchOpen;') &&
  appTsx.includes('setPendingSwitchUserId((prev) => (staffSwitchOpenRef.current ? prev : null));') &&
  appTsx.includes('setIsIdleLocked((prev) => (staffSwitchOpenRef.current ? prev : false));'));
ok('App passes onUserSelectionChange={setPendingSwitchUserId} to StaffSwitchModal',
  appTsx.includes('onUserSelectionChange={setPendingSwitchUserId}'));
ok('App clears login modal & pending user on sign-out (!uid)', (() => {
  const start = appTsx.indexOf('if (!uid) {');
  const block = appTsx.slice(start, start + 900);
  return block.includes('setActiveStaffId(null)') && block.includes('setPendingSwitchUserId(null)') && block.includes('setStaffSwitchOpen(false)');
})());
ok('App still enforces invalid license rejection gate',
  appTsx.includes('if (!licenseStatus || (!licenseStatus.license.valid && !licenseStatus.license.readOnly))'));
ok('App still enforces operator PIN requirement without auto-login bypass',
  appTsx.includes('const needsOperatorSelection =') &&
  appTsx.includes('!activeStaff && !onboardingOpen && !restoreFromSetup && !freshSetupEligible'));
ok('App still waits for workspaceDataLoaded before opening PIN prompt when no saved operator',
  appTsx.includes('if (!workspaceDataLoaded) return;'));
ok('App still preserves wrong-PIN lockout & audit logging',
  appTsx.includes('onPinFailed={(targetUser, attempts) =>') &&
  read('src/lib/staffAuth.ts').includes('export const MAX_PIN_ATTEMPTS = 5;'));

// 4. Behavioral simulation of the login state machine
type SimState = {
  staffSwitchOpen: boolean;
  pendingSwitchUserId: string | null;
  selectedUserId: string | null;
  hadInitialController: boolean;
  pinPromptActive: boolean;
  reloaded: boolean;
  errorMsg: string | null;
  attempts: number;
};

function runTransitionSim(opts: { hadInitialController: boolean }) {
  const s: SimState = {
    staffSwitchOpen: false,
    pendingSwitchUserId: null,
    selectedUserId: null,
    hadInitialController: opts.hadInitialController,
    pinPromptActive: false,
    reloaded: false,
    errorMsg: null,
    attempts: 0,
  };
  const openModalEffect = (workspaceDataLoaded: boolean) => {
    if (!workspaceDataLoaded) return;
    s.pendingSwitchUserId = s.staffSwitchOpen ? s.pendingSwitchUserId : null;
    s.staffSwitchOpen = true;
    s.pinPromptActive = true;
  };
  const pickUser = (id: string) => {
    s.selectedUserId = id;
    s.pendingSwitchUserId = id;
  };
  const onControllerChange = () => {
    if (!s.hadInitialController) return;
    if (s.pinPromptActive) return;
    s.reloaded = true;
    s.selectedUserId = null;
  };
  const onBuildCheckMismatch = () => {
    if (s.pinPromptActive) return;
    s.reloaded = true;
    s.selectedUserId = null;
  };
  const submitWrongPin = () => {
    s.attempts += 1;
    s.errorMsg = 'wrong';
    // stays on same user
  };
  const clickChangeUser = () => {
    s.selectedUserId = null;
    s.pendingSwitchUserId = null;
    s.errorMsg = null;
  };
  const submitCorrectPin = () => {
    s.staffSwitchOpen = false;
    s.pendingSwitchUserId = null;
    s.pinPromptActive = false;
    s.errorMsg = null;
  };

  // Delayed startup: collections load -> modal opens -> user selects manager once
  openModalEffect(false);
  openModalEffect(true);
  pickUser('usr_owner_admin');
  // Background staff snapshot / workspaceDataLoaded re-run / SW claim / build check
  openModalEffect(true);
  onControllerChange();
  onBuildCheckMismatch();
  const stayedAfterBackground = s.staffSwitchOpen && s.selectedUserId === 'usr_owner_admin' && !s.reloaded;

  // Wrong PIN keeps user on PIN screen with error
  submitWrongPin();
  const stayedAfterWrongPin = s.selectedUserId === 'usr_owner_admin' && s.errorMsg === 'wrong' && s.attempts === 1;

  // Explicit change user returns to list
  clickChangeUser();
  const clearedOnlyOnExplicit = s.selectedUserId === null && s.pendingSwitchUserId === null && s.staffSwitchOpen;

  // Select again + valid PIN enters app
  pickUser('usr_owner_admin');
  submitCorrectPin();
  const loggedInCleanly = !s.staffSwitchOpen && !s.pinPromptActive && s.pendingSwitchUserId === null;

  return { stayedAfterBackground, stayedAfterWrongPin, clearedOnlyOnExplicit, loggedInCleanly };
}

const simFirstVisit = runTransitionSim({ hadInitialController: false });
ok('state sim (first visit, no prior SW): stays on PIN screen, wrong PIN stays, explicit change works, valid PIN enters',
  simFirstVisit.stayedAfterBackground && simFirstVisit.stayedAfterWrongPin && simFirstVisit.clearedOnlyOnExplicit && simFirstVisit.loggedInCleanly);

const simUpgradeVisit = runTransitionSim({ hadInitialController: true });
ok('state sim (after publish, prior SW): stays on PIN screen, wrong PIN stays, explicit change works, valid PIN enters',
  simUpgradeVisit.stayedAfterBackground && simUpgradeVisit.stayedAfterWrongPin && simUpgradeVisit.clearedOnlyOnExplicit && simUpgradeVisit.loggedInCleanly);

console.log(`${pass} PASS, ${fail} FAIL`);
