// Editable support contact («تواصل / دعم»): the owner/manager types the
// number in shop settings — it is never hard-coded. Stored on the shop
// profile as `supportPhone` (local + cloud with the other settings).
import type { MarketCode } from '../types/shop';

export const SUPPORT_NOT_SET_MESSAGE =
  'رقم التواصل / الدعم غير مضبوط بعد. اطلب من المدير ضبطه من الإعدادات (حقل «رقم التواصل / الدعم»).';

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
