// Central owner-controlled support contact («تواصل / دعم»): Ahmed sets the
// number once in the owner/licence panel; the server stores it centrally
// (GET /api/support-contact) so every customer sees the same number and no
// customer can change it. Never hard-coded. The legacy per-shop
// `shop.supportPhone` value is ignored — it must not override the central
// number. Last known central value is cached in localStorage for offline.
import type { MarketCode } from '../types/shop';

export const SUPPORT_NOT_SET_MESSAGE = 'رقم الدعم لسه ما اتضبطش.';

export const SUPPORT_INVALID_MESSAGE =
  'رقم التواصل / الدعم غير صحيح. اكتبه بكود الدولة، مثال: ‎+20xxxxxxxxxx‎ أو ‎+966xxxxxxxxx‎، أو اتركه فارغًا.';

export const SUPPORT_WHATSAPP_MESSAGE =
  'السلام عليكم، أحتاج مساعدة في برنامج نشار-مارك (Nashar-Mark).';

/** Arabic-Indic / Extended Arabic-Indic digits from some phone keyboards. */
function toLatinDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/**
 * Normalize a support number to international digits (no +, no leading 00),
 * or null when empty/invalid. Accepts spaces, dashes, parentheses and dots;
 * a local Egyptian 01… / Saudi 05… mobile is completed with the shop
 * market's country code so WhatsApp (wa.me) never misroutes.
 */
export function normalizeSupportPhone(
  raw: string | null | undefined,
  market?: MarketCode,
): string | null {
  if (!raw) return null;
  const cleaned = toLatinDigits(String(raw)).trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return null;
  let digits: string;
  if (cleaned.startsWith('+')) digits = cleaned.slice(1);
  else if (cleaned.startsWith('00')) digits = cleaned.slice(2);
  else if (market === 'EG' && /^01\d{9}$/.test(cleaned)) digits = `20${cleaned.slice(1)}`;
  else if (market === 'SA' && /^05\d{8}$/.test(cleaned)) digits = `966${cleaned.slice(1)}`;
  else digits = cleaned;
  if (!/^\d{7,15}$/.test(digits) || digits.startsWith('0')) return null;
  return digits;
}

/** Value kept in settings storage: '' when cleared, else +<digits> when
 *  valid, else the trimmed raw text (so a legacy/invalid entry stays
 *  visible for the manager to fix instead of silently vanishing). */
export function sanitizeSupportPhone(
  raw: string | null | undefined,
  market?: MarketCode,
): string {
  const trimmed = String(raw || '').trim().slice(0, 30);
  if (!trimmed) return '';
  const digits = normalizeSupportPhone(trimmed, market);
  return digits ? `+${digits}` : trimmed;
}

export function supportWhatsAppUrl(digits: string): string {
  return `https://wa.me/${digits}?text=${encodeURIComponent(SUPPORT_WHATSAPP_MESSAGE)}`;
}

export function supportTelUrl(digits: string): string {
  return `tel:+${digits}`;
}

export interface CentralSupportContact {
  phone: string | null;
  updatedAt: string | null;
}

const CENTRAL_CACHE_KEY = 'nashar-mark-central-support-contact';

export function readCachedCentralSupportContact(): CentralSupportContact | null {
  try {
    const raw = localStorage.getItem(CENTRAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CentralSupportContact>;
    const digits = normalizeSupportPhone(parsed.phone ?? undefined);
    return {
      phone: digits ? `+${digits}` : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return null;
  }
}

function cacheCentralSupportContact(contact: CentralSupportContact): void {
  try {
    localStorage.setItem(CENTRAL_CACHE_KEY, JSON.stringify(contact));
  } catch {
    // Cache is best-effort (private mode / storage full).
  }
}

/** Fetch the central number and cache it; on network failure fall back to
 *  the last cached value (offline), or null when never fetched. */
export async function fetchCentralSupportContact(): Promise<CentralSupportContact | null> {
  try {
    const res = await fetch('/api/support-contact', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!res.ok) throw new Error('support-contact fetch failed');
    const data = (await res.json()) as Partial<CentralSupportContact>;
    const digits = normalizeSupportPhone(data.phone ?? undefined);
    const contact: CentralSupportContact = {
      phone: digits ? `+${digits}` : null,
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
    };
    cacheCentralSupportContact(contact);
    return contact;
  } catch {
    return readCachedCentralSupportContact();
  }
}

/** Owner-only: set (or clear with '') the central number. Server re-checks
 *  the owner session + owner password exactly like licence generation. */
export async function saveCentralSupportContact(payload: {
  adminPassword: string;
  phone: string;
}): Promise<CentralSupportContact> {
  const res = await fetch('/api/support-contact', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<CentralSupportContact> & {
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'تعذر حفظ رقم الدعم المركزي.');
  const contact: CentralSupportContact = {
    phone: typeof data.phone === 'string' ? data.phone : null,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
  };
  cacheCentralSupportContact(contact);
  return contact;
}
