import type { LicenseStatusResponse } from '../services/licenseService';

export const MAIN_BRANCH_ID = 'main';
export const ALL_BRANCHES_ID = 'all';
export const MAIN_BRANCH_DEFAULT_NAME = 'الفرع الرئيسي';
export const MIN_BRANCH_LIMIT = 1;
export const MAX_BRANCH_LIMIT = 50;

const EMAIL_DOC_ID_RE = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/;

export const INVALID_BRANCH_ERROR_MESSAGE =
  'لا يوجد فرع صالح محدد لتنفيذ هذه العملية. يرجى اختيار فرع نشط محدد قبل الحفظ.';
export const ALL_BRANCHES_WRITE_ERROR_MESSAGE =
  'لا يمكن تنفيذ الحفظ أثناء عرض «كل الفروع». يرجى اختيار فرع محدد أولاً ثم إعادة المحاولة.';
export const BRANCH_CHANGED_ERROR_MESSAGE =
  'تغيّر الفرع المحدد أثناء فتح النموذج. يرجى تأكيد الفرع المستهدف قبل الحفظ.';

let activeWriteBranchId: string = MAIN_BRANCH_ID;

export function isConcreteBranchId(branchId?: string | null): boolean {
  const clean = (branchId || '').trim();
  return Boolean(clean) && clean !== ALL_BRANCHES_ID && isValidBranchDocId(clean);
}

/**
 * Returns the exact active branch selection without silently coercing `'all'` to `'main'`.
 */
export function getActiveWriteBranchSelection(): string {
  return activeWriteBranchId;
}

/**
 * Resolves the concrete branch ID for a write operation.
 * Never silently falls back from `'all'` or invalid IDs to `'main'`.
 */
export function resolveWriteBranchId(explicitBranchId?: string | null): string {
  const raw = explicitBranchId !== undefined ? (explicitBranchId || '').trim() : activeWriteBranchId.trim();
  if (raw === ALL_BRANCHES_ID) {
    throw new Error(ALL_BRANCHES_WRITE_ERROR_MESSAGE);
  }
  if (!raw || !isValidBranchDocId(raw)) {
    throw new Error(INVALID_BRANCH_ERROR_MESSAGE);
  }
  return raw;
}

export function getActiveWriteBranchId(): string {
  return resolveWriteBranchId();
}

export function setActiveWriteBranchId(branchId?: string | null): void {
  const clean = (branchId || '').trim();
  if (!clean) {
    activeWriteBranchId = '';
    return;
  }
  activeWriteBranchId = clean;
}

export function normalizeBranchId(branchId?: string | null): string {
  const clean = (branchId || '').trim();
  if (!clean) return MAIN_BRANCH_ID;
  return clean;
}

export function normalizeBranchEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function isValidBranchEmail(email?: string | null): boolean {
  const normalized = normalizeBranchEmail(email);
  if (!normalized || normalized.length > 120) return false;
  return EMAIL_DOC_ID_RE.test(normalized);
}

export function isValidBranchDocId(id: string): boolean {
  return /^[a-zA-Z0-9_\-]{1,64}$/.test(id);
}

export function makeBranchStockDocId(branchId: string, itemId: string): string {
  const b = normalizeBranchId(branchId);
  return `${b}__${itemId}`;
}

export function matchesSelectedBranch(
  docBranchId: string | undefined | null,
  selectedBranchId: string,
): boolean {
  if (!selectedBranchId || selectedBranchId === ALL_BRANCHES_ID) return true;
  return normalizeBranchId(docBranchId) === normalizeBranchId(selectedBranchId);
}

export function filterByBranch<T extends { branchId?: string }>(
  items: T[],
  selectedBranchId: string,
): T[] {
  if (!selectedBranchId || selectedBranchId === ALL_BRANCHES_ID) return items;
  const target = normalizeBranchId(selectedBranchId);
  return items.filter((item) => normalizeBranchId(item.branchId) === target);
}

/**
 * Returns the maximum number of branches allowed by the active license:
 * - `null` means unlimited (owner full license).
 * - positive integer `1..50` for code-bound licenses (defaults to `1` if missing).
 */
export function getMaxBranchesLimit(status?: LicenseStatusResponse | null): number | null {
  if (!status) return 1;
  if (status.license?.isOwner && status.license?.mode === 'full' && status.license?.valid) {
    return null;
  }
  const raw = status.license?.maxBranches;
  if (raw === null) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < MIN_BRANCH_LIMIT) return 1;
  return Math.min(MAX_BRANCH_LIMIT, Math.floor(num));
}

export function canCreateAnotherBranch(
  currentBranchCount: number,
  maxBranches: number | null,
): boolean {
  if (maxBranches === null) return true;
  return currentBranchCount < maxBranches;
}

export function formatBranchLimitLabel(maxBranches: number | null): string {
  if (maxBranches === null) return 'غير محدود';
  if (maxBranches === 1) return 'فرع واحد';
  if (maxBranches === 2) return 'فرعان';
  if (maxBranches >= 3 && maxBranches <= 10) return `${maxBranches} فروع`;
  return `${maxBranches} فرعاً`;
}

export function getBranchDisplayName(
  branchId: string | undefined | null,
  branches: Array<{ id: string; name: string }>,
): string {
  const id = normalizeBranchId(branchId);
  const found = branches.find((b) => b.id === id);
  if (found) return found.name;
  if (id === MAIN_BRANCH_ID) return MAIN_BRANCH_DEFAULT_NAME;
  return id;
}

export function getItemStockForBranch(
  itemId: string,
  branchId: string,
  fallbackMainQty: number,
  branchStock: Array<{ branchId: string; itemId: string; stockQty: number }>,
): number {
  const target = normalizeBranchId(branchId);
  const match = branchStock.find(
    (entry) => normalizeBranchId(entry.branchId) === target && entry.itemId === itemId,
  );
  if (match && Number.isFinite(match.stockQty)) return match.stockQty;
  if (target === MAIN_BRANCH_ID) return fallbackMainQty;
  return 0;
}

export function sanitizeBranchCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-_]/g, '')
    .slice(0, 20);
}
