import { isManagerStaff, isValidPinFormat, normalizePin } from './staffAuth';
import type { StaffUser } from '../types/shop';

/** Manager whose PIN an owner-verified reset replaces: owner admin first. */
export function pickResetManager(staff: StaffUser[]): StaffUser | null {
  const managers = staff.filter((u) => isManagerStaff(u));
  return managers.find((u) => u.isOwnerAdmin) ?? managers[0] ?? null;
}

export function validateNewManagerPin(pin: string, confirm: string): string | null {
  if (!isValidPinFormat(pin)) return 'رمز المدير الجديد يجب أن يتكون من 4 إلى 12 رقماً فقط.';
  if (normalizePin(pin) !== normalizePin(confirm)) return 'رمز المدير الجديد وتأكيده غير متطابقين.';
  return null;
}

/** Apply a reset hash to the manager record only; all other data untouched. */
export function applyManagerPinReset(
  staff: StaffUser[],
  managerId: string,
  pinHash: string,
): StaffUser[] {
  return staff.map((u) =>
    u.id === managerId ? { ...u, pinHash, hasPin: true } : u,
  );
}

/** Owner proof must be a valid full owner license, never a customer code. */
export function isOwnerLicenseProof(license: {
  valid?: boolean; mode?: string | null; isOwner?: boolean;
} | null | undefined): boolean {
  return Boolean(license?.valid && license.mode === 'full' && license.isOwner);
}
