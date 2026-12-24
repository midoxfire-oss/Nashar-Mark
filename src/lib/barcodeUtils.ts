import { roundQty } from './format';

export interface ParsedBarcode {
  raw: string;
  isWeightBarcode: boolean;
  /** Item/PLU barcode to match against FishItem.barcode */
  itemCode: string;
  /** Prefix + PLU (7 digits) for stores that store e.g. 2100123 */
  prefixAndCode?: string;
  /** Weight in kilograms when isWeightBarcode is true */
  weightKg?: number;
}

export function normalizeBarcodeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * Canonical key for barcode uniqueness checks and scanning lookups.
 * Normalizes Arabic/Persian digits, strips whitespace, and lowercases.
 */
export function normalizeBarcodeKey(input?: string | null): string {
  return normalizeBarcodeDigits(String(input ?? ''))
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

export interface BarcodeItemLike {
  id: string;
  name: string;
  barcode?: string | null;
  active?: boolean;
}

export interface DuplicateBarcodeGroup<T extends BarcodeItemLike = BarcodeItemLike> {
  key: string;
  barcode: string;
  items: T[];
}

/** Returns another item already using the same normalized barcode, or null. */
export function findDuplicateBarcodeItem<T extends BarcodeItemLike>(
  items: readonly T[],
  barcode: string | undefined | null,
  excludeItemId?: string,
): T | null {
  const key = normalizeBarcodeKey(barcode);
  if (!key) return null;
  return (
    items.find(
      (it) => it.id !== excludeItemId && normalizeBarcodeKey(it.barcode) === key,
    ) || null
  );
}

/** Returns all items matching any candidate barcode key (to detect ambiguous duplicates on scan). */
export function findBarcodeMatches<T extends BarcodeItemLike>(
  items: readonly T[],
  candidates: ReadonlySet<string>,
  activeOnly = true,
): T[] {
  const normalizedCandidates = new Set<string>();
  for (const c of candidates) {
    const key = normalizeBarcodeKey(c);
    if (key) normalizedCandidates.add(key);
  }
  if (normalizedCandidates.size === 0) return [];
  return items.filter((it) => {
    if (activeOnly && it.active === false) return false;
    const key = normalizeBarcodeKey(it.barcode);
    return key !== '' && normalizedCandidates.has(key);
  });
}

/** Groups items that share the same normalized non-empty barcode (groups of 2+). */
export function findDuplicateBarcodeGroups<T extends BarcodeItemLike>(
  items: readonly T[],
): DuplicateBarcodeGroup<T>[] {
  const map = new Map<string, DuplicateBarcodeGroup<T>>();
  for (const it of items) {
    const raw = String(it.barcode ?? '').trim();
    const key = normalizeBarcodeKey(raw);
    if (!key) continue;
    const existing = map.get(key);
    if (existing) {
      existing.items.push(it);
    } else {
      map.set(key, { key, barcode: raw, items: [it] });
    }
  }
  return Array.from(map.values())
    .filter((g) => g.items.length >= 2)
    .sort((a, b) => a.barcode.localeCompare(b.barcode));
}

export function duplicateBarcodeErrorMessage(barcode: string, existingName: string): string {
  return `لا يمكن حفظ الباركود «${barcode.trim()}» لأنه مسجل بالفعل للصنف «${existingName}». غيّر الباركود أو اتركه فارغاً.`;
}

export interface WeightBreakdownInput {
  grossWeight: number;
  tareWeight?: number;
  cleaningYieldPercent?: number;
}

/**
 * Computes net usable weight from gross weight, tare weight, and optional cleaning yield %.
 */
export function computeNetWeight(input: WeightBreakdownInput): number {
  const gross = Number.isFinite(input.grossWeight) ? Math.max(0, input.grossWeight) : 0;
  const tare = Number.isFinite(input.tareWeight) ? Math.max(0, input.tareWeight ?? 0) : 0;
  const rawYield =
    input.cleaningYieldPercent !== undefined && Number.isFinite(input.cleaningYieldPercent)
      ? Math.max(0, Math.min(100, input.cleaningYieldPercent))
      : 100;
  const afterTare = Math.max(0, gross - tare);
  return roundQty(afterTare * (rawYield / 100));
}

/**
 * Parses standard barcodes as well as EAN-13 in-store weight barcodes
 * (prefixes 20..29: PP IIIII WWWWW C, where WWWWW is grams -> weightKg = grams / 1000).
 * Supports Arabic-Indic and Eastern Arabic-Indic digits from RTL scanner/keyboard input.
 */
export function parseScannedBarcode(rawInput: string): ParsedBarcode {
  const raw = normalizeBarcodeDigits(rawInput).trim();
  if (!raw) {
    return { raw: '', isWeightBarcode: false, itemCode: '' };
  }

  const digitsOnly = raw.replace(/\s+/g, '');
  if (/^2\d{12}$/.test(digitsOnly)) {
    const prefix = digitsOnly.slice(0, 2);
    const plu5 = digitsOnly.slice(2, 7);
    const weightGrams = Number(digitsOnly.slice(7, 12));
    if (Number.isFinite(weightGrams) && weightGrams > 0) {
      return {
        raw: digitsOnly,
        isWeightBarcode: true,
        itemCode: plu5,
        prefixAndCode: `${prefix}${plu5}`,
        weightKg: roundQty(weightGrams / 1000),
      };
    }
  }

  return { raw: digitsOnly, isWeightBarcode: false, itemCode: digitsOnly };
}

/**
 * Standard Code 128-B bar patterns (values 0..106).
 * Each string has 6 digits representing alternating bar/space widths (sum = 11),
 * except STOP (106) which has 7 digits (sum = 13).
 */
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_CODE_B = 104;
const STOP_CODE = 106;

/**
 * Encodes printable ASCII text (codes 32..126) into alternating bar/space module widths
 * using Code 128-B. Non-ASCII characters are stripped cleanly.
 */
export function encodeCode128B(input: string): { widths: number[]; totalModules: number; encoded: string } {
  const clean = input
    .trim()
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code <= 126;
    })
    .join('');

  if (!clean) {
    return { widths: [], totalModules: 0, encoded: '' };
  }

  const values: number[] = [START_CODE_B];
  let checksum = START_CODE_B;
  for (let i = 0; i < clean.length; i++) {
    const val = clean.charCodeAt(i) - 32;
    values.push(val);
    checksum += val * (i + 1);
  }
  values.push(checksum % 103);
  values.push(STOP_CODE);

  const widths: number[] = [];
  let totalModules = 0;
  for (const v of values) {
    const pat = CODE128_PATTERNS[v];
    if (!pat) continue;
    for (let i = 0; i < pat.length; i++) {
      const w = Number(pat[i]);
      widths.push(w);
      totalModules += w;
    }
  }
  return { widths, totalModules, encoded: clean };
}
