/**
 * Fresh-device setup gate.
 *
 * A workspace is "truly new" only when it has no business records in ANY
 * section, onboarding never completed, and no manager PIN was ever set
 * (the auto-created default owner admin without a PIN does not count).
 * Anything else is an existing workspace: first-manager setup and
 * setup-restore must never open there, even if login fails; restore stays
 * behind the normal canBackupRestore permission.
 */
export interface WorkspaceCounts {
  items: number; parties: number; sales: number; purchases: number;
  treasury: number; stocktakes?: number; closings?: number;
  recipes?: number; batches?: number; stockMovements?: number;
  shifts?: number; tables?: number; orders?: number; deliveryOrders?: number;
  auditLogs?: number;
}

export function isTrulyNewWorkspace(input: {
  counts: WorkspaceCounts;
  onboardingCompleted?: boolean;
  managerHasPin: boolean;
  staffWithPinCount?: number;
}): boolean {
  const total = Object.values(input.counts).reduce((a, b) => a + (b || 0), 0);
  return (
    total === 0 &&
    !input.onboardingCompleted &&
    !input.managerHasPin &&
    (input.staffWithPinCount ?? 0) === 0
  );
}

/**
 * Reactive fresh-setup gate. Must be re-evaluated as collections and the
 * license session arrive: a one-shot check consumed while data/license
 * state is still transient leaves a fresh device stuck on the manager
 * PIN screen with no setup/restore choice. Conversely, never decide
 * "truly new" before every collection has loaded at least once, or an
 * existing cloud workspace would flash first-manager setup.
 */
/**
 * Confirmed-uninitialized workspace: every section loaded and empty and
 * onboarding never completed. A manager PIN set during an ABORTED setup
 * (wizard step 2 saved, then the device/profile was abandoned before any
 * data or onboarding completion) must not reclassify the workspace as an
 * existing shop: that dead-ended fresh devices on the existing-manager
 * PIN screen («دخول» / «تغيير المستخدم») with no setup/restore entry.
 * Zero invoices alone is not proof: an existing shop that completed
 * onboarding is never uninitialized, and callers must only pass counts
 * after every collection has loaded (unconfirmed state => no setup).
 */
export function isUninitializedWorkspace(input: {
  counts: WorkspaceCounts;
  onboardingCompleted?: boolean;
}): boolean {
  const total = Object.values(input.counts).reduce((a, b) => a + (b || 0), 0);
  return total === 0 && !input.onboardingCompleted;
}

export function shouldShowFreshSetup(input: {
  dataLoaded: boolean;
  isTrulyNew: boolean;
  isReadOnlyLicense?: boolean;
  licenseValid?: boolean;
  restoreFromSetup?: boolean;
}): boolean {
  return (
    input.dataLoaded &&
    input.isTrulyNew &&
    !input.isReadOnlyLicense &&
    input.licenseValid === true &&
    !input.restoreFromSetup
  );
}

export function canRestoreFromSetup(input: {
  isWorkspaceEmpty: boolean;
  onboardingCompleted?: boolean;
  managerHasPin: boolean;
  isReadOnlyLicense?: boolean;
  /** Owner identity already verified by the approved license flow. */
  licenseValid?: boolean;
  staffWithPinCount?: number;
}): boolean {
  // managerHasPin/staffWithPinCount are intentionally not blockers: a PIN
  // saved by an aborted first setup on an otherwise empty, never-onboarded
  // workspace is exactly the dead end this path exists for. Proof is the
  // valid license session plus the backup's own manager PIN (checked in
  // the restore modal before any write); the file alone is not proof.
  void input.managerHasPin;
  void input.staffWithPinCount;
  return (
    input.isWorkspaceEmpty &&
    !input.onboardingCompleted &&
    !input.isReadOnlyLicense &&
    input.licenseValid === true
  );
}

/**
 * Proof of right to restore a backup on a fresh device: the file alone is
 * not proof. The backup must contain a manager/owner with a PIN hash, and
 * the person restoring must enter that manager PIN (verified against the
 * hash, never exposed). Backups without a manager PIN cannot be restored
 * from setup; they need the already-authorized same-workspace path.
 */
export function backupHasManagerProof(
  staff: { isOwnerAdmin?: boolean; role?: string; hasPin?: boolean; pinHash?: string }[] | undefined,
): boolean {
  if (!Array.isArray(staff)) return false;
  return staff.some(
    (u) => (u.isOwnerAdmin || u.role === 'مدير') && u.hasPin && Boolean(u.pinHash),
  );
}

export const SETUP_RESTORE_NO_PROOF_MESSAGE =
  'لا يمكن استعادة هذه النسخة على جهاز جديد: الملف لا يحتوي على رمز مدير يمكن التحقق منه، ووجود الملف وحده ليس إثبات صلاحية. استعدها من داخل المساحة الأصلية بصلاحية النسخ الاحتياطي، أو صدّر نسخة جديدة بعد تعيين رمز المدير.';
export const SETUP_RESTORE_WRONG_PIN_MESSAGE =
  'رمز مدير النسخة الاحتياطية غير صحيح. لم تُكتب أي بيانات ولم تتغير الصلاحيات.';

/**
 * Owner restore on a zero-data workspace, even if onboarding was already
 * completed there (e.g. setup was finished once on a test profile, then
 * the owner returns to restore the real backup). Live dead end: such a
 * workspace is "existing" for first-manager setup (correctly), but it
 * holds no records, so offering the license-verified owner a restore —
 * still gated by the backup's own manager PIN before any write — loses
 * nothing and unblocks the new-device path. Any record at all, an
 * unloaded/unconfirmed state, or an invalid license closes this path;
 * first-manager setup stays uninitialized-only.
 */
export function canOwnerRestoreOnEmptyWorkspace(input: {
  dataLoaded: boolean;
  counts: WorkspaceCounts;
  isReadOnlyLicense?: boolean;
  licenseValid?: boolean;
}): boolean {
  const total = Object.values(input.counts).reduce((a, b) => a + (b || 0), 0);
  return (
    input.dataLoaded &&
    total === 0 &&
    !input.isReadOnlyLicense &&
    input.licenseValid === true
  );
}

/**
 * Always-visible one-line status shown on the PIN screen so an empty/blocked
 * device clearly states why setup or restore buttons are shown or withheld.
 */
export function workspaceDiagnosticLine(input: {
  counts: WorkspaceCounts;
  onboardingCompleted?: boolean;
  licenseValid?: boolean;
  isReadOnlyLicense?: boolean;
  staffLoaded: boolean;
  loadedCollections: number;
  totalCollections: number;
  buildId?: string;
}): string {
  const total = Object.values(input.counts).reduce((a, b) => a + (b || 0), 0);
  const parts: string[] = [
    `سجلات المساحة: ${total}`,
    `الإعداد: ${input.onboardingCompleted ? 'مكتمل' : 'غير مكتمل'}`,
    `الترخيص: ${input.licenseValid === true ? (input.isReadOnlyLicense ? 'قراءة فقط' : 'صالح') : 'غير صالح'}`,
    `التحميل: ${input.loadedCollections}/${input.totalCollections}`,
  ];
  if (!input.staffLoaded) {
    parts.push('الموظفون: قيد التحميل');
  }
  if (input.buildId) {
    parts.push(`البناء: ${input.buildId}`);
  }
  return parts.join(' · ');
}

