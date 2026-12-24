export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function roundQty(val: number): number {
  return Math.round((val + Number.EPSILON) * 1000) / 1000;
}

const BIDI_ISOLATES_RE = /[\u2066\u2067\u2068\u2069]/g;

/**
 * Formats a monetary value so that in RTL reading order the number appears first
 * (with its minus sign attached to the left of the digits inside an LRI isolate)
 * and the currency symbol appears cleanly after it with a non-breaking space.
 */
export function formatMoney(val: number, currency: string): string {
  const safe = Number.isFinite(val) ? val : 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
  return `\u2067\u2066${formatted}\u2069\u00A0${currency}\u2069`;
}

/** Thousands-separated amount without currency, for receipt line cells. */
export function formatAmount(val: number): string {
  const safe = Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatSignedMoney(val: number, currency: string, sign?: '+' | '-'): string {
  const safe = Number.isFinite(val) ? val : 0;
  const abs = Math.abs(safe);
  const resolvedSign = sign ?? (safe < 0 ? '-' : safe > 0 ? '+' : '');
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return `\u2067\u2066${resolvedSign}${formatted}\u2069\u00A0${currency}\u2069`;
}

export function stripBidiIsolates(str: string): string {
  return str.replace(BIDI_ISOLATES_RE, '').replace(/\u00A0/g, ' ');
}

export function formatQty(val: number): string {
  const safe = Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(safe);
}

export function todayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysAgoDateStr(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function monthStartDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function formatInvoiceSeq(prefix: string, seq: number): string {
  return `${prefix}-${String(seq).padStart(4, '0')}`;
}

export function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function exportCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (cell: string | number): string => {
    const str = stripBidiIsolates(String(cell ?? ''));
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvLines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  const blob = new Blob(['\uFEFF' + csvLines.join('\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatTimeLabel(iso?: string, ts?: { toDate?: () => Date; seconds?: number } | null): string {
  let d: Date | null = null;
  if (iso) {
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d && ts) {
    if (typeof ts.toDate === 'function') {
      d = ts.toDate();
    } else if (typeof ts.seconds === 'number') {
      d = new Date(ts.seconds * 1000);
    }
  }
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTimeLabel(msOrIso?: number | string | null): string {
  if (msOrIso === null || msOrIso === undefined || msOrIso === '') return '';
  const d = new Date(msOrIso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ar-EG', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Strips any leading "طاولة" / "طاوله" prefix(es) so rendering "طاولة {name}" never duplicates it.
 */
export function stripTablePrefix(raw?: string): string {
  return (raw || '')
    .trim()
    .replace(/^(?:طاول[ةه]\s*[:：\-]?\s*)+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Collapses repeated leading "طاولة" prefixes (e.g. "طاولة طاولة 1" -> "طاولة 1")
 * while leaving unrelated names untouched.
 */
export function collapseDuplicateTablePrefix(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  if (/^(?:طاول[ةه]\s*[:：\-]?\s*){2,}/u.test(trimmed)) {
    const rest = stripTablePrefix(trimmed);
    return rest ? `طاولة ${rest}` : 'طاولة';
  }
  return trimmed;
}

/**
 * Returns a display label with a single "طاولة " prefix, never adding one if already present.
 */
export function formatTableLabel(raw?: string | null): string {
  const trimmed = (raw || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  const clean = stripTablePrefix(trimmed);
  return clean ? `طاولة ${clean}` : 'طاولة';
}

/**
 * Canonical comparison key for preventing duplicate table names
 * (ignores repeated "طاولة" prefix, whitespace, letter case, and Arabic/Persian digits).
 */
export function normalizeTableNameKey(raw?: string): string {
  const base = stripTablePrefix(raw) || (raw || '').trim();
  return base
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Returns true if customerName simply repeats the tableName (e.g. "طاولة 1" === "1" === "طاولة ١").
 */
export function isCustomerNameSameAsTable(customerName?: string, tableName?: string): boolean {
  const t = normalizeTableNameKey(tableName);
  const c = normalizeTableNameKey(customerName);
  if (!t || !c) return false;
  return t === c;
}

