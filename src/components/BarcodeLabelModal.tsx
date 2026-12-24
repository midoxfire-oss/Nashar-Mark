import { useRef, useState } from 'react';
import { Barcode, Printer, X } from 'lucide-react';
import { formatMoney } from '../lib/format';
import { downloadPrintableHtml, printReportElement } from '../lib/printReport';
import type { FishItem } from '../types/shop';
import { BarcodeSvg } from './BarcodeSvg';

interface BarcodeLabelModalProps {
  item: FishItem;
  shopName: string;
  currency: string;
  onClose: () => void;
}

export function BarcodeLabelModal({
  item,
  shopName,
  currency,
  onClose,
}: BarcodeLabelModalProps) {
  const [count, setCount] = useState(12);
  const [showPrice, setShowPrice] = useState(true);
  const labelsPrintRef = useRef<HTMLDivElement | null>(null);
  const barcodeValue = (item.barcode || item.id).trim();
  const safeCount = Math.max(1, Math.min(100, Math.round(Number(count) || 1)));
  const isWeightPlu = /^\d{5}$/.test(barcodeValue) || /^2\d{6}$/.test(barcodeValue);

  function renderLabelCard(key: number) {
    return (
      <div
        key={key}
        className="print-label-card border border-slate-300 rounded-md p-2 bg-white text-center flex flex-col items-center justify-between gap-1"
      >
        <div className="text-[10px] font-bold text-slate-600 truncate w-full">{shopName}</div>
        <div className="text-xs font-extrabold text-slate-950 truncate w-full">{item.name}</div>
        <BarcodeSvg value={barcodeValue} height={36} className="w-full" />
        {showPrice && (
          <div className="text-xs font-black text-slate-900 tabular-nums">
            {formatMoney(item.sellPrice, currency)} / {item.unit}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4 no-print"
        dir="rtl"
      >
        <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center">
                <Barcode className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900">طباعة ملصقات الباركود</h3>
                <p className="text-[11px] text-slate-500">{item.name}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="max-w-[240px] mx-auto">{renderLabelCard(0)}</div>

            {isWeightPlu && (
              <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-[11px] text-sky-900 leading-relaxed">
                هذا الرمز متوافق مع باركود الميزان (EAN-13 يبدأ بـ 20–29): عند المسح في شاشة البيع سيتم قراءة الوزن بالكيلوجرام تلقائياً.
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  عدد الملصقات (1–100)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 pb-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPrice}
                  onChange={(e) => setShowPrice(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-700"
                />
                <span>إظهار السعر على الملصق</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إغلاق
              </button>
              <button
                type="button"
                onClick={() => {
                  const opts = {
                    title: `ملصقات باركود — ${item.name}`,
                    shopName,
                    paperMode: 'labels' as const,
                    fileName: `labels-${item.name}`,
                  };
                  printReportElement(labelsPrintRef.current, {
                    ...opts,
                    onPrintFallbackNeeded: () => {
                      downloadPrintableHtml(labelsPrintRef.current, opts);
                    },
                  });
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة ({safeCount} ملصق)</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div ref={labelsPrintRef} className="print-only print-labels-grid print-modal-overlay" dir="rtl">
        {Array.from({ length: safeCount }, (_, idx) => renderLabelCard(idx))}
      </div>
    </>
  );
}
