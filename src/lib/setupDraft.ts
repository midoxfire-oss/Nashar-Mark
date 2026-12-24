// Incomplete first-time setup must survive closing the tab: the wizard
// fields (never the PIN) are drafted to localStorage on every change and
// restored on reopen, then cleared when setup completes.
export const SETUP_DRAFT_KEY = 'mersaa_setup_draft_v1';

export interface SetupDraft {
  step: number;
  shopName?: string;
  market?: string;
  currency?: string;
  businessType?: string;
  taxEnabled?: boolean;
  taxRate?: number;
  taxInclusive?: boolean;
  taxRegistrationNumber?: string;
  phone?: string;
  address?: string;
  adminName?: string;
}

export function loadSetupDraft(): SetupDraft | null {
  try {
    const raw = localStorage.getItem(SETUP_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SetupDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    const step = Math.min(4, Math.max(1, Math.round(Number(parsed.step) || 1)));
    return { ...parsed, step };
  } catch {
    return null;
  }
}

export function saveSetupDraft(draft: SetupDraft): void {
  try {
    localStorage.setItem(SETUP_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage full/blocked: setup still works in-session; the wizard
    // warning tells the user to finish without closing the tab.
  }
}

export function clearSetupDraft(): void {
  try {
    localStorage.removeItem(SETUP_DRAFT_KEY);
  } catch {
    // ignore
  }
}
