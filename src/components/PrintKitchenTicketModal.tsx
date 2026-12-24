import { useEffect, useRef, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { formatQty, formatTimeLabel, stripTablePrefix } from '../lib/format';
import { downloadPrintableHtml, printReportElement } from '../lib/printReport';
import type { OrderLineItem, PrintPaperSize, RestaurantOrder } from '../types/shop';

interface PrintKitchenTicketModalProps {
  shopName: string;
  shopPhone?: string;
  order: RestaurantOrder;
  onlyLines?: OrderLineItem[];
  cashierName?: string;
  defaultPaperSize?: PrintPaperSize;
  onClose: () => void;
}

const PAPER_OPTIONS: { value: PrintPaperSize; label: string; widthClass: string }[] = [
  { value: '80mm', label: '80 مم', widthClass: 'max-w-xs' },
  { value: '58mm', label: '58 مم', widthClass: 'max-w-[260px]' },
  { value: 'a4', label: 'A4', widthClass: 'max-w-2xl' },
];

export function PrintKitchenTicketModal({
  shopName,
  shopPhone,
  order,
  onlyLines,
  cashierName,
  defaultPaperSize = '80mm',
  onClose,
}: PrintKitchenTicketModalProps) {
  const [paperSize, setPaperSize] = useState<PrintPaperSize>(defaultPaperSize);
  const ticketPrintRef = useRef<HTMLDivElement | null>(null);
  const lines = onlyLines && onlyLines.length > 0 ? onlyLines : order.lines;
  const cleanTable = stripTablePrefix(order.tableName);
  const timeLabel = formatTimeLabel(order.updatedAtIso || order.openedAtIso);
  const paperOpt = PAPER_OPTIONS.find((p) => p.value === paperSize) || PAPER_OPTIONS[0];
  const isNarrow = paperSize === '58mm';

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 pointer-events-none flex items-end justify-end p-3 sm:p-5 print-modal-overlay print:static print:inset-auto print:block print:bg-white print:p-0"
      dir="rtl"
    >
      <div
        ref={ticketPrintRef}
        role="region"
        aria-label="معاينة تذكرة المطبخ"
        className={`pointer-events-auto bg-white border border-slate-300 shadow-2xl rounded-xl w-full ${paperOpt.widthClass} max-h-[85vh] flex flex-col overflow-hidden print-only print-paper-${paperSize} print:max-h-none print:shadow-none print:border-0 print:rounded-none`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 no-print">
          <h3 className="font-display font-bold text-sm text-slate-900">تذكرة المطبخ</h3>
          <div className="flex items-center gap-1.5">
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px]">
              {PAPER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPaperSize(opt.value)}
                  className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                    paperSize === opt.value
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const opts = {
                  title: `تذكرة المطبخ — ${cleanTable}`,
                  shopName,
                  shopPhone,
                  paperMode: paperSize,
                  fileName: `kitchen-${cleanTable}`,
                };
                printReportElement(ticketPrintRef.current, {
                  ...opts,
                  onPrintFallbackNeeded: () => {
                    downloadPrintableHtml(ticketPrintRef.current, opts);
                  },
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          className={`receipt-paper bg-white space-y-3 text-slate-900 overflow-y-auto print:overflow-visible ${
            isNarrow ? 'p-2.5 text-[11px]' : paperSize === 'a4' ? 'p-7 text-sm' : 'p-4 text-xs'
          }`}
        >
          <div className="text-center border-b-2 border-dashed border-slate-400 pb-2.5 space-y-1">
            <div className="text-[11px] font-semibold text-slate-600">{shopName}</div>
            {shopPhone && <div className="text-[10px] font-mono text-slate-500">{shopPhone}</div>}
            <div className={`font-display font-bold ${isNarrow ? 'text-base' : paperSize === 'a4' ? 'text-2xl' : 'text-lg'}`}>
              طلب مطبخ #{order.orderNumber}
            </div>
            <div className={`flex items-center justify-center gap-1.5 font-bold flex-wrap ${isNarrow ? 'text-xs' : 'text-sm'}`}>
              <span>{order.orderType}</span>
              {cleanTable && <span>· طاولة: {cleanTable}</span>}
            </div>
            <div className="text-[11px] text-slate-600 tabular-nums">
              {timeLabel} · الدفعة #{order.currentRound}
              {cashierName ? ` · الكاشير: ${cashierName}` : ''}
            </div>
          </div>

          <div className="divide-y divide-dashed divide-slate-300">
            {lines.map((line) => (
              <div key={line.lineId} className="py-2 space-y-0.5">
                <div className={`flex items-start justify-between gap-2 font-bold ${isNarrow ? 'text-xs' : paperSize === 'a4' ? 'text-base' : 'text-sm'}`}>
                  <span>
                    {line.itemName}
                    {line.sizeName ? ` (${line.sizeName})` : ''}
                  </span>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    × {formatQty(line.qty)}
                  </span>
                </div>
                {line.kitchenNote && (
                  <div className="text-xs font-semibold bg-slate-100 px-2 py-1 rounded">
                    ملاحظة: {line.kitchenNote}
                  </div>
                )}
              </div>
            ))}
          </div>

          {order.notes && (
            <div className="border-t border-dashed border-slate-400 pt-2 text-xs">
              <strong>ملاحظات عامة:</strong> {order.notes}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
