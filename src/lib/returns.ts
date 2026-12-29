import { formatQty, roundMoney, roundQty } from './format';
import { assertUnitQty } from './qtyRules';
import type {
  PurchaseInvoice,
  PurchaseLineItem,
  SaleInvoice,
  SaleLineItem,
} from '../types/shop';

/**
 * Sales / purchase returns (مرتجع مبيعات ومشتريات).
 *
 * A return is a document in the SAME collection as its original invoice
 * (sales / purchases) with `isReturn: true`, linked via
 * `originalInvoiceId`, numbered SR-#### / PR-####, and NEGATIVE amounts
 * (total, tax, paidAmount = -refund, line totals). Every existing sum —
 * dashboard, reports, closing, party balances, shift totals, backup and
 * local↔cloud sync — therefore nets returns against the original with no
 * parallel collection, subscription or backup format. Line quantities stay
 * positive (the returned qty); only money is negative.
 */

export interface ReturnLineRequest {
  lineIndex: number;
  qty: number;
}

type AnyInvoice = SaleInvoice | PurchaseInvoice;

export function isReturnDoc(doc: { isReturn?: boolean } | null | undefined): boolean {
  return doc?.isReturn === true;
}

/** Non-cancelled return documents linked to an original invoice. */
export function returnsFor<T extends AnyInvoice>(originalId: string, docs: readonly T[]): T[] {
  return docs.filter(
    (d) => d.isReturn && d.originalInvoiceId === originalId && d.status !== 'ملغاة',
  );
}

/** Total already returned (positive) against an original invoice. */
export function returnedTotalAbs(originalId: string, docs: readonly AnyInvoice[]): number {
  return roundMoney(returnsFor(originalId, docs).reduce((acc, d) => acc + Math.abs(d.total), 0));
}

/** Already-returned qty per original line index. */
export function returnedQtyByLineIndex(
  original: AnyInvoice,
  existingReturns: readonly AnyInvoice[],
): number[] {
  const out = original.items.map(() => 0);
  for (const ret of existingReturns) {
    for (const line of ret.items) {
      let idx = line.originalLineIndex;
      if (idx === undefined || idx < 0 || idx >= original.items.length) {
        idx = original.items.findIndex((l) => l.itemId === line.itemId);
      }
      if (idx >= 0) out[idx] = roundQty(out[idx] + Math.abs(line.qty));
    }
  }
  return out;
}

/** Qty still returnable per original line index. */
export function remainingReturnQty(
  original: AnyInvoice,
  existingReturns: readonly AnyInvoice[],
): number[] {
  const returned = returnedQtyByLineIndex(original, existingReturns);
  return original.items.map((line, i) => roundQty(Math.max(0, line.qty - returned[i])));
}

/** Next SR-#### / PR-#### number after the highest existing one. */
export function nextReturnNumber(
  prefix: 'SR' | 'PR',
  docs: readonly { invoiceNumber?: string }[],
): string {
  let max = 0;
  const re = new RegExp(`^${prefix}-(\\d{1,7})$`, 'i');
  for (const d of docs) {
    const m = re.exec(String(d.invoiceNumber || '').trim());
    if (m) max = Math.max(max, Number(m[1]) || 0);
  }
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

function validateRequests(
  original: AnyInvoice,
  existingReturns: readonly AnyInvoice[],
  requests: readonly ReturnLineRequest[],
  kindLabel: string,
): { lineIndex: number; qty: number }[] {
  if (original.isReturn) {
    throw new Error('هذا المستند مرتجع بالفعل؛ لا يمكن عمل مرتجع من مرتجع. اختر الفاتورة الأصلية.');
  }
  if (original.status === 'ملغاة') {
    throw new Error(`لا يمكن عمل مرتجع لفاتورة ${kindLabel} ملغاة.`);
  }
  const merged = new Map<number, number>();
  for (const r of requests) {
    if (!Number.isInteger(r.lineIndex) || r.lineIndex < 0 || r.lineIndex >= original.items.length) {
      throw new Error('أحد أصناف المرتجع غير موجود في الفاتورة الأصلية.');
    }
    if (!Number.isFinite(r.qty) || r.qty < 0) {
      throw new Error('كمية المرتجع لا يمكن أن تكون سالبة.');
    }
    if (r.qty > 0) merged.set(r.lineIndex, roundQty((merged.get(r.lineIndex) || 0) + r.qty));
  }
  const clean = [...merged.entries()].map(([lineIndex, qty]) => ({ lineIndex, qty }));
  if (clean.length === 0) {
    throw new Error('اختر كمية مرتجع أكبر من صفر لصنف واحد على الأقل.');
  }
  const remaining = remainingReturnQty(original, existingReturns);
  for (const { lineIndex, qty } of clean) {
    const line = original.items[lineIndex];
    assertUnitQty(qty, line.unit, `كمية مرتجع الصنف «${line.itemName}»`);
    if (qty > remaining[lineIndex] + 0.0005) {
      throw new Error(
        `كمية مرتجع الصنف «${line.itemName}» (${formatQty(qty)} ${line.unit}) أكبر من المتبقي القابل للإرجاع (${formatQty(remaining[lineIndex])} ${line.unit}) بعد المرتجعات السابقة. لم يتم حفظ أي شيء.`,
      );
    }
  }
  return clean;
}

/**
 * Cumulative-proportional share: returning the last piece reverses the
 * original field exactly (no rounding residue), and each partial return
 * reverses its proportional slice of discount/fees/tax/total.
 */
function proportionalSlice(
  originalField: number,
  prevReturnedAbs: number,
  shareCum: number,
): number {
  const cumTarget = roundMoney(Math.abs(originalField) * Math.min(1, shareCum));
  return roundMoney(Math.max(0, cumTarget - prevReturnedAbs));
}

function prevAbsSum<T extends AnyInvoice>(
  existingReturns: readonly T[],
  pick: (d: T) => number | undefined,
): number {
  return roundMoney(existingReturns.reduce((acc, d) => acc + Math.abs(pick(d) || 0), 0));
}

/**
 * Money split for a return: cash/bank refund only for the part already paid
 * beyond the net amount still owed after all returns; the rest reduces the
 * receivable/payable. Cumulative, so partial returns + later collections
 * stay exact.
 */
function refundSplit(
  original: AnyInvoice,
  existingReturns: readonly AnyInvoice[],
  thisReturnTotalAbs: number,
): { refund: number; balanceReduction: number } {
  const prevReturnTotal = prevAbsSum(existingReturns, (d) => d.total);
  const cumReturnTotal = roundMoney(prevReturnTotal + thisReturnTotalAbs);
  const netOwedAfter = roundMoney(original.total - cumReturnTotal);
  const refundCum = roundMoney(
    Math.min(cumReturnTotal, Math.max(0, original.paidAmount - netOwedAfter)),
  );
  const prevRefund = prevAbsSum(existingReturns, (d) => d.paidAmount);
  const refund = roundMoney(Math.max(0, Math.min(thisReturnTotalAbs, refundCum - prevRefund)));
  return { refund, balanceReduction: roundMoney(thisReturnTotalAbs - refund) };
}

export interface SaleReturnComputation {
  lines: SaleLineItem[];
  /** Negative amounts, ready to store on the return document. */
  subtotal: number;
  serviceFee: number;
  discount: number;
  deliveryFee: number;
  total: number;
  totalCost: number;
  taxAmount: number;
  subtotalBeforeTax: number;
  paidAmount: number;
  /** Positive: cash/bank refunded to the customer now. */
  refund: number;
  /** Positive: part that reduces the customer's receivable instead. */
  receivableReduction: number;
  /** Cumulative returned share of the original (0..1), for batch/ingredient restore. */
  shareCum: number;
  /** Returned qty per itemId (direct stock restore). */
  qtyByItem: Map<string, number>;
}

export function computeSaleReturn(
  original: SaleInvoice,
  existingReturns: readonly SaleInvoice[],
  requests: readonly ReturnLineRequest[],
): SaleReturnComputation {
  const clean = validateRequests(original, existingReturns, requests, 'مبيعات');
  const lines: SaleLineItem[] = clean.map(({ lineIndex, qty }) => {
    const line = original.items[lineIndex];
    return {
      ...line,
      qty,
      lineTotal: -roundMoney(qty * line.unitPrice) || 0,
      originalLineIndex: lineIndex,
    };
  });
  const grossThis = roundMoney(lines.reduce((acc, l) => acc + Math.abs(l.lineTotal), 0));
  const grossPrev = roundMoney(
    existingReturns.reduce(
      (acc, d) => acc + d.items.reduce((a, l) => a + Math.abs(l.lineTotal), 0),
      0,
    ),
  );
  const denom =
    original.subtotal > 0
      ? original.subtotal
      : roundMoney(original.items.reduce((acc, l) => acc + Math.abs(l.lineTotal), 0));
  const shareCum = denom > 0 ? Math.min(1, (grossPrev + grossThis) / denom) : 1;
  const slice = (field: number | undefined, pick: (d: SaleInvoice) => number | undefined) =>
    proportionalSlice(field || 0, prevAbsSum(existingReturns, pick), shareCum);

  const totalAbs = slice(original.total, (d) => d.total);
  const { refund, balanceReduction } = refundSplit(original, existingReturns, totalAbs);
  const qtyByItem = new Map<string, number>();
  for (const l of lines) qtyByItem.set(l.itemId, roundQty((qtyByItem.get(l.itemId) || 0) + l.qty));

  return {
    lines,
    subtotal: -grossThis || 0,
    serviceFee: -slice(original.serviceFee, (d) => d.serviceFee) || 0,
    discount: -slice(original.discount, (d) => d.discount) || 0,
    deliveryFee: -slice(original.deliveryFee, (d) => d.deliveryFee) || 0,
    total: -totalAbs || 0,
    totalCost: -roundMoney(lines.reduce((acc, l) => acc + l.qty * (l.costPrice || 0), 0)) || 0,
    taxAmount: -slice(original.taxAmount, (d) => d.taxAmount) || 0,
    subtotalBeforeTax: -slice(original.subtotalBeforeTax, (d) => d.subtotalBeforeTax) || 0,
    paidAmount: -refund || 0,
    refund,
    receivableReduction: balanceReduction,
    shareCum,
    qtyByItem,
  };
}

export interface PurchaseReturnComputation {
  lines: PurchaseLineItem[];
  total: number;
  taxAmount: number;
  subtotalBeforeTax: number;
  paidAmount: number;
  /** Positive: refund received back from the supplier now. */
  refund: number;
  /** Positive: part that reduces the supplier payable instead. */
  payableReduction: number;
  qtyByItem: Map<string, number>;
}

export function computePurchaseReturn(
  original: PurchaseInvoice,
  existingReturns: readonly PurchaseInvoice[],
  requests: readonly ReturnLineRequest[],
): PurchaseReturnComputation {
  const clean = validateRequests(original, existingReturns, requests, 'مشتريات');
  const lines: PurchaseLineItem[] = clean.map(({ lineIndex, qty }) => {
    const line = original.items[lineIndex];
    return {
      ...line,
      qty,
      lineTotal: -roundMoney(qty * line.unitCost) || 0,
      originalLineIndex: lineIndex,
    };
  });
  const grossThis = roundMoney(lines.reduce((acc, l) => acc + Math.abs(l.lineTotal), 0));
  const grossPrev = roundMoney(
    existingReturns.reduce(
      (acc, d) => acc + d.items.reduce((a, l) => a + Math.abs(l.lineTotal), 0),
      0,
    ),
  );
  const denom = roundMoney(original.items.reduce((acc, l) => acc + Math.abs(l.lineTotal), 0));
  const shareCum = denom > 0 ? Math.min(1, (grossPrev + grossThis) / denom) : 1;
  const slice = (field: number | undefined, pick: (d: PurchaseInvoice) => number | undefined) =>
    proportionalSlice(field || 0, prevAbsSum(existingReturns, pick), shareCum);

  const totalAbs = slice(original.total, (d) => d.total);
  const { refund, balanceReduction } = refundSplit(original, existingReturns, totalAbs);
  const qtyByItem = new Map<string, number>();
  for (const l of lines) qtyByItem.set(l.itemId, roundQty((qtyByItem.get(l.itemId) || 0) + l.qty));

  return {
    lines,
    total: -totalAbs || 0,
    taxAmount: -slice(original.taxAmount, (d) => d.taxAmount) || 0,
    subtotalBeforeTax: -slice(original.subtotalBeforeTax, (d) => d.subtotalBeforeTax) || 0,
    paidAmount: -refund || 0,
    refund,
    payableReduction: balanceReduction,
    qtyByItem,
  };
}
