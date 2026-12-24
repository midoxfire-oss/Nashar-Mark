import { roundMoney } from './format';
import type { EffectiveStaffPermissions } from './staffAuth';

export interface PricingCheckLine {
  itemId: string;
  itemName: string;
  qty: number;
  unitPrice: number;
  costPrice?: number;
  catalogPrice?: number;
}

export interface SalePricingValidationInput {
  lines: PricingCheckLine[];
  serviceFee: number;
  discount: number;
  deliveryFee?: number;
  perms: EffectiveStaffPermissions;
  maxDiscountWithoutPin?: number;
}

export interface SalePricingValidationResult {
  blockingError: string | null;
  requiresManagerOverride: boolean;
  reasons: string[];
  subtotal: number;
  baseTotal: number;
  finalTotalBeforeTax: number;
  discountPercent: number;
  isZeroInvoice: boolean;
}

export function validateSalePricing(
  input: SalePricingValidationInput,
): SalePricingValidationResult {
  const { lines, perms } = input;
  const serviceFee = Number(input.serviceFee);
  const discount = Number(input.discount);
  const deliveryFee = Number(input.deliveryFee ?? 0);
  const shopThreshold = Math.max(
    0,
    Math.min(100, Number(input.maxDiscountWithoutPin ?? 10) || 0),
  );
  const userMaxDiscount = Math.max(0, Math.min(100, Number(perms.maxDiscountPercent ?? 0)));

  const emptyResult = (blockingError: string): SalePricingValidationResult => ({
    blockingError,
    requiresManagerOverride: false,
    reasons: [],
    subtotal: 0,
    baseTotal: 0,
    finalTotalBeforeTax: 0,
    discountPercent: 0,
    isZeroInvoice: false,
  });

  if (!Array.isArray(lines) || lines.length === 0) {
    return emptyResult('يجب إضافة صنف واحد على الأقل إلى الفاتورة.');
  }

  if (!Number.isFinite(serviceFee) || serviceFee < 0) {
    return emptyResult('رسوم الخدمة لا يمكن أن تكون قيمة سالبة.');
  }
  if (!Number.isFinite(discount) || discount < 0) {
    return emptyResult('قيمة الخصم لا يمكن أن تكون سالبة.');
  }
  if (!Number.isFinite(deliveryFee) || deliveryFee < 0) {
    return emptyResult('رسوم التوصيل لا يمكن أن تكون قيمة سالبة.');
  }

  let subtotal = 0;
  const reasons: string[] = [];

  for (const line of lines) {
    const qty = Number(line.qty);
    const unitPrice = Number(line.unitPrice);
    if (!Number.isFinite(qty) || qty <= 0) {
      return emptyResult(`كمية الصنف "${line.itemName || 'غير محدد'}" يجب أن تكون أكبر من صفر.`);
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return emptyResult(`سعر الصنف "${line.itemName || 'غير محدد'}" لا يمكن أن يكون سالباً.`);
    }
    subtotal = roundMoney(subtotal + roundMoney(qty * unitPrice));

    if (unitPrice === 0) {
      reasons.push(`صنف بسعر صفر: ${line.itemName}`);
    } else if (
      typeof line.costPrice === 'number' &&
      Number.isFinite(line.costPrice) &&
      line.costPrice > 0 &&
      unitPrice < line.costPrice
    ) {
      reasons.push(`سعر "${line.itemName}" أقل من التكلفة`);
    }

    if (
      !perms.canEditPrices &&
      typeof line.catalogPrice === 'number' &&
      Number.isFinite(line.catalogPrice) &&
      Math.abs(roundMoney(unitPrice) - roundMoney(line.catalogPrice)) > 0.009
    ) {
      reasons.push(`تعديل سعر "${line.itemName}" عن سعر القائمة`);
    }
  }

  const baseTotal = roundMoney(subtotal + serviceFee + deliveryFee);
  if (discount > baseTotal + 0.001) {
    return emptyResult('قيمة الخصم لا يمكن أن تتجاوز إجمالي الفاتورة.');
  }

  const discountPercent =
    baseTotal > 0 ? roundMoney((discount / baseTotal) * 100) : discount > 0 ? 100 : 0;
  const finalTotalBeforeTax = roundMoney(Math.max(0, baseTotal - discount));
  const isZeroInvoice = finalTotalBeforeTax <= 0.001;

  if (discount > 0) {
    if (discountPercent > userMaxDiscount + 0.001) {
      reasons.push(
        `نسبة الخصم (${discountPercent}%) تتجاوز الحد المسموح لدورك (${userMaxDiscount}%)`,
      );
    } else if (discountPercent > shopThreshold + 0.001) {
      reasons.push(
        `نسبة الخصم (${discountPercent}%) تتجاوز الحد الأقصى بدون موافقة المدير (${shopThreshold}%)`,
      );
    }
  }

  if (isZeroInvoice) {
    reasons.push('إجمالي الفاتورة يساوي صفراً');
  }

  const uniqueReasons = Array.from(new Set(reasons));
  return {
    blockingError: null,
    requiresManagerOverride: uniqueReasons.length > 0,
    reasons: uniqueReasons,
    subtotal,
    baseTotal,
    finalTotalBeforeTax,
    discountPercent,
    isZeroInvoice,
  };
}
