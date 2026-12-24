import { readFileSync } from 'node:fs';
import { canRestoreFromSetup } from '../src/lib/setupRestore';

let pass = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++;
  else process.exitCode = 1;
};

const fresh = { isWorkspaceEmpty: true, onboardingCompleted: false, managerHasPin: false, licenseValid: true };
ok('fresh empty device can restore from setup', canRestoreFromSetup(fresh));
ok('aborted-setup PIN does not block setup restore', canRestoreFromSetup({ ...fresh, managerHasPin: true, licenseValid: true }));
ok('completed onboarding blocks setup restore', !canRestoreFromSetup({ ...fresh, onboardingCompleted: true }));
ok('non-empty workspace blocks setup restore', !canRestoreFromSetup({ ...fresh, isWorkspaceEmpty: false }));
ok('read-only license blocks setup restore', !canRestoreFromSetup({ ...fresh, isReadOnlyLicense: true }));

const wizard = readFileSync('src/components/OnboardingWizardModal.tsx', 'utf8');
ok('wizard shows restore button when handler provided', wizard.includes('استعادة نسخة احتياطية') && wizard.includes('onRestoreBackup'));
const app = readFileSync('src/App.tsx', 'utf8');
ok('app gates handler with canRestoreFromSetup', app.includes('canRestoreFromSetup({'));
ok('backup modal reachable during setup restore', app.includes('permissions.canBackupRestore || restoreFromSetup'));
ok('cancel returns to wizard, success does not', app.includes('if (!setupRestoreDoneRef.current && isUninitialized) setOnboardingOpen(true)'));
ok('staff switch suppressed during setup restore', app.includes('!onboardingOpen && !restoreFromSetup'));
const modal = readFileSync('src/components/BackupAndShareModal.tsx', 'utf8');
ok('existing restore flow reused with onRestored callback', modal.includes('restoreShopBackup(') && modal.includes('onRestored?.()'));

console.log(`${pass} PASS`);

// --- Fresh-device owner-gate spec ---
import { isTrulyNewWorkspace, backupHasManagerProof } from '../src/lib/setupRestore';
const zero = { items:0, parties:0, sales:0, purchases:0, treasury:0, recipes:0, tables:0, orders:0 };
ok('truly new: all zero, no PIN, onboarding incomplete', isTrulyNewWorkspace({counts:zero, managerHasPin:false}));
ok('existing: records in any section blocks first-manager setup', !isTrulyNewWorkspace({counts:{...zero, tables:1}, managerHasPin:false}));
ok('existing: manager PIN blocks first-manager setup even if empty', !isTrulyNewWorkspace({counts:zero, managerHasPin:true}));
ok('staff PIN alone does not block uninitialized restore', canRestoreFromSetup({...fresh, staffWithPinCount:1, licenseValid:true}));
ok('unauthorized: invalid license blocks setup restore', !canRestoreFromSetup({...fresh, licenseValid:false}));
ok('backup without manager PIN has no proof', !backupHasManagerProof([{isOwnerAdmin:true, hasPin:false}]));
ok('backup with manager PIN hash has proof path', backupHasManagerProof([{role:'مدير', hasPin:true, pinHash:'p2:x:y'}]));
ok('cashier PIN is not manager proof', !backupHasManagerProof([{role:'كاشير', hasPin:true, pinHash:'p2:x:y'}]));
const modal2 = readFileSync('src/components/BackupAndShareModal.tsx','utf8');
ok('setup restore requires backup manager PIN before confirm', modal2.includes('requireBackupManagerPin && !backupPinVerified'));
ok('preview hidden until PIN verified', modal2.includes('requireBackupManagerPin && !backupPinVerified ?'));
ok('invalid/no-proof file rejected before write', modal2.includes('SETUP_RESTORE_NO_PROOF_MESSAGE'));
const wiz2 = readFileSync('src/components/OnboardingWizardModal.tsx','utf8');
ok('two clear options shown', wiz2.includes('إعداد المدير لأول مرة') && wiz2.includes('استعادة نسخة احتياطية'));
const app2 = readFileSync('src/App.tsx','utf8');
ok('onboarding only on confirmed-uninitialized workspace', app2.includes('shouldShowFreshSetup({') && app2.includes('isTrulyNew: isUninitialized'));
console.log('owner-gate checks done');

// --- Fresh init exactly as app seeds it (defaultState + default owner) ---
import { shouldShowFreshSetup } from '../src/lib/setupRestore';
const freshCounts = { items:0, parties:0, sales:0, purchases:0, treasury:0, stocktakes:0, closings:0, recipes:0, batches:0, stockMovements:0, shifts:0, tables:0, orders:0, deliveryOrders:0, auditLogs:0 };
const freshTrulyNew = isTrulyNewWorkspace({ counts: freshCounts, onboardingCompleted: false, managerHasPin: false, staffWithPinCount: 0 });
ok('fresh seeded state (default manager, no PIN, all empty) is truly new', freshTrulyNew);
ok('fresh device after owner login shows two-options setup', shouldShowFreshSetup({ dataLoaded: true, isTrulyNew: freshTrulyNew, licenseValid: true }));
ok('setup not decided before collections load', !shouldShowFreshSetup({ dataLoaded: false, isTrulyNew: freshTrulyNew, licenseValid: true }));
ok('transient invalid license does not consume setup (reactive)', !shouldShowFreshSetup({ dataLoaded: true, isTrulyNew: freshTrulyNew, licenseValid: false }) && shouldShowFreshSetup({ dataLoaded: true, isTrulyNew: freshTrulyNew, licenseValid: true }));
const existingTrulyNew = isTrulyNewWorkspace({ counts: freshCounts, onboardingCompleted: false, managerHasPin: true, staffWithPinCount: 1 });
ok('existing workspace with real manager PIN: no setup, PIN asked', !existingTrulyNew && !shouldShowFreshSetup({ dataLoaded: true, isTrulyNew: existingTrulyNew, licenseValid: true }));
const app3 = readFileSync('src/App.tsx','utf8');
ok('no one-shot onboarding check remains', !app3.includes('onboardingCheckedRef'));
ok('operator PIN suppressed while fresh setup eligible', app3.includes('restoreFromSetup || freshSetupEligible'));
ok('all collections tracked before fresh decision', app3.includes('loadedCollections.size >= expectedCollectionsCount'));
console.log('fresh-device PIN-block checks done');

// --- Aborted-setup dead end (live regression) ---
import { isUninitializedWorkspace } from '../src/lib/setupRestore';
const aborted = { counts: freshCounts, onboardingCompleted: false };
ok('aborted setup (PIN set, zero data, onboarding incomplete) is uninitialized', isUninitializedWorkspace(aborted));
ok('aborted setup shows fresh setup after owner login', shouldShowFreshSetup({ dataLoaded: true, isTrulyNew: isUninitializedWorkspace(aborted), licenseValid: true }));
ok('aborted setup can restore (backup PIN proof still required in modal)', canRestoreFromSetup({ isWorkspaceEmpty: true, onboardingCompleted: false, managerHasPin: true, staffWithPinCount: 1, licenseValid: true }));
ok('existing zero-invoice shop (onboarding completed) gets no first setup', !isUninitializedWorkspace({ counts: freshCounts, onboardingCompleted: true }) && !shouldShowFreshSetup({ dataLoaded: true, isTrulyNew: false, licenseValid: true }));
ok('unconfirmed state (collections not loaded) does not auto-open setup', !shouldShowFreshSetup({ dataLoaded: false, isTrulyNew: true, licenseValid: true }));
ok('unauthorized (invalid license) cannot setup/restore even with file', !shouldShowFreshSetup({ dataLoaded: true, isTrulyNew: true, licenseValid: false }) && !canRestoreFromSetup({ isWorkspaceEmpty: true, managerHasPin: false, licenseValid: false }));
ok('any record blocks uninitialized (zero invoices alone not proof)', !isUninitializedWorkspace({ counts: { ...freshCounts, tables: 1 }, onboardingCompleted: false }));
const staffModal = readFileSync('src/components/StaffSwitchModal.tsx', 'utf8');
ok('PIN screen has setup/restore fallback buttons', staffModal.includes('إعداد المدير لأول مرة') && staffModal.includes('استعادة نسخة احتياطية') && staffModal.includes('onRestoreBackup'));
const app4 = readFileSync('src/App.tsx', 'utf8');
ok('app eligibility uses uninitialized, not PIN-blocked truly-new', app4.includes('isTrulyNew: isUninitialized'));
console.log('aborted-setup regression checks done');

// --- Onboarded zero-data dead end (live reproduction 2026-12-18) ---
// Puppeteer fresh profile: wizard completed (PIN set, onboardingCompleted
// true, zero records) -> reload -> PIN screen only, no restore. That is
// the state a profile lands in after setup was finished once during
// testing. First setup must stay closed, owner restore must open.
import { canOwnerRestoreOnEmptyWorkspace } from '../src/lib/setupRestore';
ok('onboarded zero-data: owner restore eligible', canOwnerRestoreOnEmptyWorkspace({ dataLoaded: true, counts: freshCounts, licenseValid: true }));
ok('onboarded zero-data: still no first-manager setup', !isUninitializedWorkspace({ counts: freshCounts, onboardingCompleted: true }));
ok('any record closes empty-workspace restore', !canOwnerRestoreOnEmptyWorkspace({ dataLoaded: true, counts: { ...freshCounts, sales: 1 }, licenseValid: true }));
ok('unloaded state closes empty-workspace restore', !canOwnerRestoreOnEmptyWorkspace({ dataLoaded: false, counts: freshCounts, licenseValid: true }));
ok('unauthorized license closes empty-workspace restore', !canOwnerRestoreOnEmptyWorkspace({ dataLoaded: true, counts: freshCounts, licenseValid: false }));
ok('read-only license closes empty-workspace restore', !canOwnerRestoreOnEmptyWorkspace({ dataLoaded: true, counts: freshCounts, licenseValid: true, isReadOnlyLicense: true }));
const app5 = readFileSync('src/App.tsx','utf8');
ok('PIN screen restore wired to empty-workspace eligibility', app5.includes('freshSetupEligible || emptyWorkspaceRestoreEligible'));
ok('diagnostic line passed to PIN screen', app5.includes('diagnostic={'));
ok('cancel restore does not reopen wizard on onboarded workspace', app5.includes('!setupRestoreDoneRef.current && isUninitialized'));
console.log('onboarded zero-data regression checks done');

// --- Diagnostic line must never hide (PR #13 live: no button, no line) ---
import { workspaceDiagnosticLine } from '../src/lib/setupRestore';
const diagBase = { counts: freshCounts, onboardingCompleted: true, staffLoaded: true, loadedCollections: 15, totalCollections: 15, buildId: '123' };
ok('diag shows zero records + build id', workspaceDiagnosticLine({ ...diagBase, licenseValid: true }).includes('سجلات المساحة: 0') && workspaceDiagnosticLine({ ...diagBase, licenseValid: true }).includes('البناء: 123'));
ok('diag still shows when license invalid, with reason', workspaceDiagnosticLine({ ...diagBase, licenseValid: false }).includes('الترخيص: غير صالح'));
ok('diag still shows when collections unloaded, with count', workspaceDiagnosticLine({ ...diagBase, licenseValid: true, loadedCollections: 7 }).includes('التحميل: 7/15'));
ok('diag still shows when staff unloaded', workspaceDiagnosticLine({ ...diagBase, licenseValid: true, staffLoaded: false }).includes('الموظفون'));
ok('diag counts records', workspaceDiagnosticLine({ ...diagBase, licenseValid: true, counts: { ...freshCounts, sales: 21 } }).includes('سجلات المساحة: 21'));
const app6 = readFileSync('src/App.tsx','utf8');
ok('diagnostic no longer gated on licenseValid/dataLoaded', !app6.includes('licenseStatus.license.valid && workspaceDataLoaded'));
console.log('diagnostic-line regression checks done');
