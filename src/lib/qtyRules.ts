import { formatQty, roundQty } from './format';

/**
 * Units that only accept whole integer quantities (no fractions like 0.5 or 1.25).
 */
export function isWholeNumberUnit(unit?: string | null): boolean {
  return unit === 'قطعة';
}

export function isWholeNumber(val: number): boolean {
  return Number.isFinite(val) && Math.abs(val - Math.round(val)) <= 1e-6;
}

export function defaultQtyForUnit(_unit?: string | null): number {
  return 1;
}

export function quickQuantitiesForUnit(unit?: string | null): number[] {
  return isWholeNumberUnit(unit) ? [1, 2, 3, 5, 10] : [0.25, 0.5, 1, 2, 5];
}

/**
 * Validates a quantity value against its unit rules.
 * Returns an Arabic error string if invalid, or null if valid.
 */
export function validateUnitQty(
  value: number,
  unit: string | undefined | null,
  label: string,
  options?: { allowZero?: boolean },
): string | null {
  const allowZero = options?.allowZero === true;
  if (!Number.isFinite(value)) {
    return `${label} يجب أن يكون رقماً صالحاً.`;
  }
  if (allowZero ? value < 0 : value <= 0) {
    return allowZero
      ? `${label} لا يمكن أن تكون سالبة.`
      : `${label} يجب أن تكون أكبر من صفر.`;
  }
  if (isWholeNumberUnit(unit) && !isWholeNumber(value)) {
    return `لا يمكن إدخال كمية كسرية (${formatQty(value)}) لـ${label} لأن الوحدة «قطعة» تقبل أرقاماً صحيحة فقط.`;
  }
  return null;
}

export function assertUnitQty(
  value: number,
  unit: string | undefined | null,
  label: string,
  options?: { allowZero?: boolean },
): void {
  const err = validateUnitQty(value, unit, label, options);
  if (err) {
    throw new Error(err);
  }
}

/**
 * Validates the stock balance that would result from adding `deltaQty`
 * BEFORE any write happens, so a rejected receipt leaves no trace.
 * Returns the resulting balance.
 */
export function assertResultingStockQty(
  currentQty: number,
  deltaQty: number,
  unit: string | undefined | null,
  label: string,
): number {
  const nextQty = roundQty((Number(currentQty) || 0) + deltaQty);
  assertUnitQty(nextQty, unit, label, { allowZero: true });
  return nextQty;
}

export interface CancelStockChangeInput {
  itemName: string;
  unit?: string | null;
  prevQty: number;
  deltaQty: number;
}

/**
 * Blocks cancelling a historical invoice when a 'قطعة' item has a fractional
 * stock delta or would result in a fractional stock balance.
 * Never rounds quantities or monetary totals silently.
 */
export function assertCancelDoesNotCreateFractionalStock(
  changes: readonly CancelStockChangeInput[],
  docLabel: 'فاتورة البيع' | 'فاتورة الشراء' | 'مرتجع المبيعات' | 'مرتجع المشتريات',
): void {
  for (const ch of changes) {
    if (!isWholeNumberUnit(ch.unit) || !ch.deltaQty) continue;
    const nextQty = roundQty(ch.prevQty + ch.deltaQty);
    if (!isWholeNumber(ch.deltaQty) || !isWholeNumber(nextQty)) {
      throw new Error(
        `لا يمكن إلغاء ${docLabel} تلقائياً لأن الصنف «${ch.itemName}» وحدته «قطعة» والكمية في الفاتورة (${formatQty(Math.abs(ch.deltaQty))}) كسرية — سيجعل الإلغاء رصيد المخزون كسرياً (${formatQty(nextQty)}). المبالغ المالية والبنود الأصلية لم تُعدَّل ولم يُقرَّب أي رقم؛ نفّذ تسوية مخزون مقصودة بالأرقام الصحيحة أولاً من شاشة الأصناف/الجرد.`,
      );
    }
  }
}
