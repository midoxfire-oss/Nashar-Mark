import { roundMoney, roundQty } from './format';
import { classifyTreasuryChannel, type TreasuryChannel } from './taxUtils';
import type { PaymentMethod, PurchaseInvoice, TreasuryTransaction } from '../types/shop';

export interface PurchaseStockCheckInput {
  itemId: string;
  itemName: string;
  requiredQty: number;
  availableQty: number;
}

export interface PurchaseStockShortage {
  itemId: string;
  itemName: string;
  requiredQty: number;
  availableQty: number;
  shortage: number;
}

export type PurchaseStockCheckResult =
  | { ok: true }
  | { ok: false; shortages: PurchaseStockShortage[]; message: string };

const QTY_EPSILON = 0.0001;
const MONEY_EPSILON = 0.001;

/**
 * Verifies that cancelling a purchase will not drive any item's branch stock
 * negative (e.g. after part of the purchased quantity was already sold or
 * consumed). Never silently clamps stock to zero.
 */
export function validatePurchaseCancelStock(
  items: ReadonlyArray<PurchaseStockCheckInput>,
): PurchaseStockCheckResult {
  const shortages: PurchaseStockShortage[] = [];
  for (const item of items) {
    const requiredQty = roundQty(Math.max(0, Number(item.requiredQty) || 0));
    const availableQty = roundQty(Math.max(0, Number(item.availableQty) || 0));
    if (requiredQty <= 0) continue;
    if (availableQty + QTY_EPSILON < requiredQty) {
      shortages.push({
        itemId: item.itemId,
        itemName: item.itemName || item.itemId,
        requiredQty,
        availableQty,
        shortage: roundQty(requiredQty - availableQty),
      });
    }
  }
  if (shortages.length === 0) return { ok: true };

  const details = shortages
    .map(
      (s) =>
        `«${s.itemName}» (المطلوب خصمه: ${s.requiredQty}، المتاح حالياً: ${s.availableQty}، العجز: ${s.shortage})`,
    )
    .join('، ');

  return {
    ok: false,
    shortages,
    message: `لا يمكن إلغاء فاتورة الشراء لأن المخزون المتاح غير كافٍ بعد بيع أو استهلاك جزء من الكمية: ${details}. لم يتم تعديل الفاتورة أو المخزون أو الخزينة.`,
  };
}

export interface PurchaseRefundEntry {
  amount: number;
  paymentMethod: PaymentMethod;
  channel: TreasuryChannel;
}

function normalizeRefundMethod(
  rawMethod: string | undefined,
  description: string | undefined,
  fallbackMethod?: string,
  purchaseId?: string,
): { paymentMethod: PaymentMethod; channel: TreasuryChannel } {
  const cleaned = (rawMethod || '').trim();
  const fallbackMap =
    purchaseId && fallbackMethod ? new Map([[purchaseId, fallbackMethod]]) : undefined;
  const channel = classifyTreasuryChannel(
    {
      paymentMethod: cleaned,
      referenceType: 'purchase',
      referenceId: purchaseId,
      description,
    },
    undefined,
    fallbackMap,
  );
  if (channel === 'bank') {
    return { paymentMethod: 'تحويل بنكي', channel: 'bank' };
  }
  // Credit invoices record their initial down-payment treasury outflow with
  // paymentMethod = 'آجل', which reports classify as cash drawer money.
  // Refunding on 'نقدي' reconciles the cash channel cleanly to zero.
  return { paymentMethod: 'نقدي', channel: 'cash' };
}

/**
 * Computes per-channel refund entries for cancelling a purchase invoice based
 * on its actual treasury movements (outflows minus any prior refunds).
 *
 * - Mixed payments (e.g. 30 cash on credit invoice + 90 bank transfer) refund
 *   each channel separately with its exact paymentMethod.
 * - Retrying cancellation after refunds already posted produces net zero per
 *   channel and returns an empty array (idempotent, zero duplicate refunds).
 * - Legacy purchases with no linked treasury entries fall back to paidAmount
 *   on the invoice's payment channel.
 */
export function computePurchaseReversal(
  purchase: Pick<PurchaseInvoice, 'id' | 'paidAmount' | 'paymentMethod'>,
  treasury: ReadonlyArray<
    Pick<
      TreasuryTransaction,
      'referenceType' | 'referenceId' | 'type' | 'amount' | 'paymentMethod' | 'description'
    >
  >,
): PurchaseRefundEntry[] {
  const netByMethod = new Map<PaymentMethod, { amount: number; channel: TreasuryChannel }>();
  let matched = false;

  for (const tx of treasury) {
    if (tx.referenceType !== 'purchase' || tx.referenceId !== purchase.id) continue;
    matched = true;
    const { paymentMethod, channel } = normalizeRefundMethod(
      tx.paymentMethod,
      tx.description,
      purchase.paymentMethod,
      purchase.id,
    );
    const delta = tx.type === 'منصرف' ? tx.amount : -tx.amount;
    const prev = netByMethod.get(paymentMethod);
    netByMethod.set(paymentMethod, {
      amount: roundMoney((prev?.amount || 0) + delta),
      channel,
    });
  }

  const entries: PurchaseRefundEntry[] = [];
  for (const [paymentMethod, entry] of netByMethod.entries()) {
    if (entry.amount > MONEY_EPSILON) {
      entries.push({
        amount: roundMoney(entry.amount),
        paymentMethod,
        channel: entry.channel,
      });
    }
  }

  if (matched) return entries;

  const paid = roundMoney(Math.max(0, Number(purchase.paidAmount) || 0));
  if (paid <= MONEY_EPSILON) return [];

  const { paymentMethod, channel } = normalizeRefundMethod(
    purchase.paymentMethod,
    undefined,
    undefined,
    purchase.id,
  );
  return [{ amount: paid, paymentMethod, channel }];
}

export interface PurchaseEditLine {
  itemId: string;
  itemName?: string;
  unit?: string;
  qty: number;
  /** Unit cost excluding recoverable VAT (batch cost). */
  unitCost: number;
  expiryDate?: string;
}

export interface PurchaseBatchLike {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  qtyInitial: number;
  qtyRemaining: number;
  unitCost: number;
  expiryDate: string;
  purchaseId: string;
  branchId?: string;
}

export type PurchaseBatchPlan =
  | {
      ok: true;
      updates: { batchId: string; qtyInitial: number; qtyRemaining: number; unitCost: number }[];
      creates: PurchaseEditLine[];
    }
  | { ok: false; message: string };

const fefoOrder = <T extends { expiryDate: string }>(a: T, b: T) =>
  (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31');

/**
 * Plans FEFO batch adjustment for editing a purchase: quantity decreases are
 * taken from this purchase's batches earliest-expiry first and rejected when
 * the remaining batch qty is insufficient (already sold/consumed) instead of
 * clamping; increases top up the latest-expiry batch (or create one when the
 * purchase has none); cost-only edits refresh batch unit cost.
 */
export function planPurchaseBatchAdjustment(
  batches: ReadonlyArray<PurchaseBatchLike>,
  oldLines: ReadonlyArray<{ itemId: string; itemName?: string; qty: number }>,
  newLines: ReadonlyArray<PurchaseEditLine>,
): PurchaseBatchPlan {
  const sumByItem = (lines: ReadonlyArray<{ itemId: string; qty: number }>) => {
    const map = new Map<string, number>();
    for (const l of lines) {
      map.set(l.itemId, roundQty((map.get(l.itemId) || 0) + Math.max(0, Number(l.qty) || 0)));
    }
    return map;
  };
  const oldQty = sumByItem(oldLines);
  const newQty = sumByItem(newLines);
  const newLineByItem = new Map<string, PurchaseEditLine>();
  for (const l of newLines) if (!newLineByItem.has(l.itemId)) newLineByItem.set(l.itemId, l);
  const updates: { batchId: string; qtyInitial: number; qtyRemaining: number; unitCost: number }[] = [];
  const creates: PurchaseEditLine[] = [];

  for (const itemId of new Set([...oldQty.keys(), ...newQty.keys()])) {
    const delta = roundQty((newQty.get(itemId) || 0) - (oldQty.get(itemId) || 0));
    const itemBatches = batches.filter((b) => b.itemId === itemId).sort(fefoOrder);
    const newLine = newLineByItem.get(itemId);
    const name = newLine?.itemName || itemBatches[0]?.itemName || itemId;
    if (delta < 0) {
      let remaining = roundQty(-delta);
      const available = roundQty(itemBatches.reduce((acc, b) => acc + Math.max(0, b.qtyRemaining), 0));
      if (itemBatches.length > 0 && available + QTY_EPSILON < remaining) {
        return {
          ok: false,
          message: `لا يمكن تقليل كمية «${name}» في فاتورة الشراء بمقدار ${remaining} لأن المتبقي في دفعاتها ${available} فقط بعد البيع أو الاستهلاك. لم يتم تعديل الفاتورة أو المخزون أو الدفعات.`,
        };
      }
      for (const b of itemBatches) {
        if (remaining <= QTY_EPSILON) break;
        const take = roundQty(Math.min(Math.max(0, b.qtyRemaining), remaining));
        if (take <= 0) continue;
        remaining = roundQty(remaining - take);
        updates.push({
          batchId: b.id,
          qtyInitial: roundQty(Math.max(0, b.qtyInitial - take)),
          qtyRemaining: roundQty(b.qtyRemaining - take),
          unitCost: newLine ? roundMoney(newLine.unitCost) : b.unitCost,
        });
      }
    } else if (delta > 0) {
      if (itemBatches.length === 0) {
        if (newLine) creates.push({ ...newLine, qty: delta });
      } else {
        const target = itemBatches[itemBatches.length - 1];
        updates.push({
          batchId: target.id,
          qtyInitial: roundQty(target.qtyInitial + delta),
          qtyRemaining: roundQty(target.qtyRemaining + delta),
          unitCost: newLine ? roundMoney(newLine.unitCost) : target.unitCost,
        });
      }
    } else if (newLine && itemBatches.length > 0) {
      for (const b of itemBatches) {
        if (roundMoney(b.unitCost) !== roundMoney(newLine.unitCost)) {
          updates.push({
            batchId: b.id,
            qtyInitial: b.qtyInitial,
            qtyRemaining: b.qtyRemaining,
            unitCost: roundMoney(newLine.unitCost),
          });
        }
      }
    }
  }
  return { ok: true, updates, creates };
}

/** Edit-stock guard: reducing a purchase below what stock still holds rejects. */
export function validatePurchaseEditStock(
  items: ReadonlyArray<PurchaseStockCheckInput>,
): PurchaseStockCheckResult {
  const result = validatePurchaseCancelStock(items);
  if (result.ok) return result;
  const details = result.shortages
    .map(
      (s) =>
        `«${s.itemName}» (المطلوب خصمه: ${s.requiredQty}، المتاح حالياً: ${s.availableQty}، العجز: ${s.shortage})`,
    )
    .join('، ');
  return {
    ok: false,
    shortages: result.shortages,
    message: `لا يمكن تعديل فاتورة الشراء لأن المخزون المتاح غير كافٍ بعد بيع أو استهلاك جزء من الكمية: ${details}. لم يتم تعديل الفاتورة أو المخزون أو الخزينة.`,
  };
}
