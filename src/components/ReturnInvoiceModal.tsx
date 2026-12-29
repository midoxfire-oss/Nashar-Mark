import { useMemo, useState } from 'react';
import { Undo2, X } from 'lucide-react';
import { formatMoney, formatQty } from '../lib/format';
import {
  computePurchaseReturn,
  computeSaleReturn,
  remainingReturnQty,
  type ReturnLineRequest,
} from '../lib/returns';
import type { PaymentMethod, PurchaseInvoice, SaleInvoice } from '../types/shop';

interface Props {
  kind: 'sale' | 'purchase';
  original: SaleInvoice | PurchaseInvoice;
  existingReturns: (SaleInvoice | PurchaseInvoice)[];
  currency: string;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (lines: ReturnLineRequest[], reason: string, refundMethod: PaymentMethod) => void;
}

/** مرتجع مبيعات / مشتريات: كميات جزئية أو كاملة من فاتورة أصلية. */
export function ReturnInvoiceModal({
  kind,
  original,
  existingReturns,
  currency,
  submitting,
  error,
  onClose,
  onSubmit,
}: Props) {
  const remaining = useMemo(
    () => remainingReturnQty(original, existingReturns),
    [original, existingReturns],
  );
  const [qtyInputs, setQtyInputs] = useState<string[]>(() => original.items.map(() => ''));
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('نقدي');
  const [localError, setLocalError] = useState<string | null>(null);

  const isSale = kind === 'sale';
  const title = isSale ? 'مرتجع مبيعات' : 'مرتجع مشتريات';
  const partyName = isSale
    ? (original as SaleInvoice).customerName
    : (original as PurchaseInvoice).supplierName;

  const requests: ReturnLineRequest[] = qtyInputs
    .map((raw, lineIndex) => ({ lineIndex, qty: Number(raw.replace(',', '.')) || 0 }))
    .filter((r) => r.qty > 0);

  const preview = useMemo(() => {
    if (requests.length === 0) return null;
    try {
      return isSale
        ? computeSaleReturn(original as SaleInvoice, existingReturns as SaleInvoice[], requests)
        : computePurchaseReturn(
            original as PurchaseInvoice,
            existingReturns as PurchaseInvoice[],
            requests,
          );
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qtyInputs, original, existingReturns, isSale]);

  const previewRefund = preview?.refund ?? 0;
  const previewBalanceReduction = preview
    ? 'receivableReduction' in preview
      ? preview.receivableReduction
      : preview.payableReduction
    : 0;

  function handleSubmit() {
    setLocalError(null);
    if (requests.length === 0) {
      setLocalError('اختر كمية مرتجع أكبر من صفر لصنف واحد على الأقل.');
      return;
    }
    try {
      // Validate (over-return / piece units) before calling the service.
      if (isSale) {
        computeSaleReturn(original as SaleInvoice, existingReturns as SaleInvoice[], requests);
      } else {
        computePurchaseReturn(original as PurchaseInvoice, existingReturns as PurchaseInvoice[], requests);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'تعذر التحقق من كميات المرتجع.');
      return;
    }
    onSubmit(requests, reason.trim(), refundMethod);
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" dir="rtl">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 sticky top-0 bg-white">
          <h3 className="font-display font-bold text-slate-900 text-sm flex items-center gap-2">
            <Undo2 className="w-4 h-4 text-rose-600" />
            {title} من فاتورة {original.invoiceNumber} — {partyName}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-slate-600">
              أدخل كمية المرتجع لكل صنف (جزئي أو كامل). لا يمكن تجاوز المتبقي بعد المرتجعات السابقة.
            </p>
            <button
              type="button"
              onClick={() => setQtyInputs(remaining.map((q) => (q > 0 ? String(q) : '')))}
              className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold whitespace-nowrap cursor-pointer hover:bg-rose-100"
            >
              إرجاع الكل
            </button>
          </div>

          <div className="space-y-2">
            {original.items.map((line, i) => {
              const unitPrice = isSale
                ? (line as SaleInvoice['items'][number]).unitPrice
                : (line as PurchaseInvoice['items'][number]).unitCost;
              return (
                <div
                  key={i}
                  className="flex items-center gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
                >
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{line.itemName}</div>
                    <div className="text-slate-500">
                      المباع/المشترى: {formatQty(line.qty)} {line.unit} · المتبقي للإرجاع:{' '}
                      <strong className="text-rose-700">
                        {formatQty(remaining[i])} {line.unit}
                      </strong>{' '}
                      · السعر: {formatMoney(unitPrice, currency)}
                    </div>
                  </div>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={remaining[i]}
                    step="any"
                    disabled={remaining[i] <= 0}
                    value={qtyInputs[i]}
                    onChange={(e) =>
                      setQtyInputs((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))
                    }
                    placeholder="0"
                    aria-label={`كمية مرتجع ${line.itemName}`}
                    className="w-24 px-2 py-2 rounded-lg border border-slate-300 text-center font-mono tabular-nums disabled:opacity-40"
                  />
                </div>
              );
            })}
          </div>

          {preview && (
            <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 space-y-1 text-rose-950">
              <div>
                قيمة المرتجع:{' '}
                <strong className="font-mono">{formatMoney(Math.abs(preview.total), currency)}</strong>
                {preview.taxAmount !== 0 && (
                  <> · ضريبة معكوسة: <strong className="font-mono">{formatMoney(Math.abs(preview.taxAmount), currency)}</strong></>
                )}
              </div>
              {previewRefund > 0 && (
                <div>
                  {isSale ? 'يُرد للعميل من الخزينة/البنك: ' : 'يُسترد من المورد إلى الخزينة/البنك: '}
                  <strong className="font-mono">{formatMoney(previewRefund, currency)}</strong>
                </div>
              )}
              {previewBalanceReduction > 0 && (
                <div>
                  {isSale ? 'يُخصم من مستحق العميل الآجل: ' : 'يُخصم من مستحق المورد: '}
                  <strong className="font-mono">{formatMoney(previewBalanceReduction, currency)}</strong>
                </div>
              )}
              <div className="text-rose-800">
                {isSale
                  ? 'الكميات المرتجعة ترجع للمخزون (والدفعات/الصلاحية إن وجدت).'
                  : 'الكميات المرتجعة تُخصم من المخزون والدفعات الأصلية.'}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-slate-600 font-semibold">
                {isSale ? 'طريقة رد المبلغ' : 'طريقة استرداد المبلغ'}
              </span>
              <select
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300 bg-white cursor-pointer"
              >
                <option value="نقدي">نقدي</option>
                <option value="تحويل بنكي">تحويل بنكي</option>
              </select>
            </label>
            <label className="block">
              <span className="text-slate-600 font-semibold">سبب المرتجع (اختياري)</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="مثال: تالف / خطأ في الطلب"
                className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300"
              />
            </label>
          </div>

          {(localError || error) && (
            <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 font-semibold">
              {localError || error}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="flex-1 px-4 py-2.5 rounded-lg bg-rose-600 text-white font-bold cursor-pointer hover:bg-rose-700 disabled:opacity-50"
            >
              {submitting ? 'جارٍ الحفظ…' : `تأكيد ${title}`}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2.5 rounded-lg bg-slate-100 text-slate-700 font-semibold cursor-pointer hover:bg-slate-200 disabled:opacity-50"
            >
              إلغاء
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
