import type { PaymentMethod } from '../types/shop';

export const CASH_SUPPLIER_NAME = 'مورد نقدي';
export const SUPPLIER_REQUIRED_ERROR =
  'اختر المورد أو أضف مورداً جديداً قبل اعتماد الفاتورة.';

export interface ResolvedPurchaseSupplier {
  ok: boolean;
  supplierName: string;
  isCashDefault: boolean;
  error: string | null;
}

/**
 * A cash purchase with no named supplier is recorded against the default
 * cash supplier, so the approve button never silently does nothing.
 * Credit / bank-transfer purchases still need a real named supplier:
 * a debt or a transfer must belong to somebody.
 */
export function resolvePurchaseSupplier(
  supplierName: string,
  paymentMethod: PaymentMethod,
): ResolvedPurchaseSupplier {
  const name = (supplierName || '').trim();
  if (name) return { ok: true, supplierName: name, isCashDefault: false, error: null };
  if (paymentMethod === 'نقدي') {
    return { ok: true, supplierName: CASH_SUPPLIER_NAME, isCashDefault: true, error: null };
  }
  return { ok: false, supplierName: '', isCashDefault: false, error: SUPPLIER_REQUIRED_ERROR };
}
