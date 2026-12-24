import { formatQty } from './format';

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
