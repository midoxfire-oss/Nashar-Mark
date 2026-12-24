import { useRef, useState } from 'react';
import { MessageCircle, Printer, X } from 'lucide-react';
import { formatDateTimeLabel, formatMoney, formatSignedMoney } from '../lib/format';
import { downloadPrintableHtml, printReportElement } from '../lib/printReport';
import { sharePrintablePdf } from '../lib/sharePdf';
import type { CashierShift, PrintPaperSize, ShopProfile } from '../types/shop';

interface PrintZReportModalProps {
  shop: ShopProfile;
  shift: CashierShift;
  onClose: () => void;
}

const PAPER_OPTIONS: { value: PrintPaperSize; label: string; widthClass: string }[] = [
  { value: '80mm', label: '80 مم', widthClass: 'max-w-md' },
  { value: '58mm', label: '58 مم', widthClass: 'max-w-[270px]' },
  { value: 'a4', label: 'A4', widthClass: 'max-w-3xl' },
];

export function PrintZReportModal({ shop, shift, onClose }: PrintZReportModalProps) {
  const [paperSize, setPaperSize] = useState<PrintPaperSize>(shop.printPaperSize || '80mm');
  const zPrintRef = useRef<HTMLDivElement | null>(null);
  const paperOpt = PAPER_OPTIONS.find((p) => p.value === paperSize) || PAPER_OPTIONS[0];
  const isNarrow = paperSize === '58mm';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto print-modal-overlay print:bg-white print:p-0"
      dir="rtl"
    >
      <div
        ref={zPrintRef}
        className={`bg-white border border-slate-200 rounded-xl w-full ${paperOpt.widthClass} overflow-hidden my-auto print-only print-paper-${paperSize} print:border-0 print:rounded-none`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 no-print">
          <h3 className="font-display font-bold text-sm text-slate-900">تقرير إقفال الوردية (Z)</h3>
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
              onClick={() =>
                void sharePrintablePdf(zPrintRef.current, {
                  title: `تقرير إقفال الوردية (Z) — ${shop.shopName}`,
                  shopName: shop.shopName,
                  shopPhone: shop.phone,
                  paperMode: paperSize,
                  fileName: `z-report-${shift.id}`,
                  text: `تقرير إقفال الوردية (Z) — ${shop.shopName} · ${shift.shiftDate}`,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
              title="إرسال التقرير ملف PDF بنفس شكل الطباعة عبر واتساب"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>واتساب PDF</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const opts = {
                  title: `تقرير إقفال الوردية (Z) — ${shop.shopName}`,
                  shopName: shop.shopName,
                  shopPhone: shop.phone,
                  paperMode: paperSize,
                  fileName: `z-report-${shift.id}`,
                };
                printReportElement(zPrintRef.current, {
                  ...opts,
                  onPrintFallbackNeeded: () => {
                    downloadPrintableHtml(zPrintRef.current, opts);
                  },
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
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
          className={`receipt-paper bg-white space-y-4 text-slate-800 ${
            isNarrow ? 'p-3 text-[10.5px]' : paperSize === 'a4' ? 'p-8 text-sm' : 'p-5 text-xs'
          }`}
        >
          <div className="text-center space-y-1 border-b border-dashed border-slate-300 pb-3">
            <div className={`font-display font-bold text-slate-900 ${isNarrow ? 'text-sm' : paperSize === 'a4' ? 'text-xl' : 'text-base'}`}>
              {shop.shopName}
            </div>
            {shop.address && <div className="text-[11px] text-slate-600">{shop.address}</div>}
            {shop.phone && <div className="text-[11px] font-mono text-slate-600" dir="ltr">{shop.phone}</div>}
            <div className="font-bold text-slate-700 pt-0.5">تقرير إقفال وردية (Z-Report)</div>
            <div className="text-[11px] text-slate-500">
              {shift.registerName} · {shift.shiftDate}
            </div>
          </div>

          <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-3">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">فُتحت بواسطة:</span>
              <span className="font-semibold">{shift.openedByName}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">وقت الفتح:</span>
              <span className="tabular-nums">{formatDateTimeLabel(shift.openedAtIso)}</span>
            </div>
            {shift.closedAtIso && (
              <>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">أُقفلت بواسطة:</span>
                  <span className="font-semibold">{shift.closedByName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">وقت الإقفال:</span>
                  <span className="tabular-nums">{formatDateTimeLabel(shift.closedAtIso)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">وقت الطباعة:</span>
              <span className="tabular-nums">{formatDateTimeLabel(Date.now())}</span>
            </div>
          </div>

          <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-3 tabular-nums">
            <div className="flex justify-between">
              <span>عدد الفواتير:</span>
              <span className="font-mono font-bold">{shift.salesCount}</span>
            </div>
            <div className="flex justify-between">
              <span>مبيعات نقدي:</span>
              <span className="font-mono">{formatMoney(shift.cashSalesTotal, shop.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span>مبيعات تحويل بنكي / بطاقة:</span>
              <span className="font-mono">{formatMoney(shift.bankSalesTotal, shop.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span>مبيعات آجل:</span>
              <span className="font-mono">{formatMoney(shift.creditSalesTotal, shop.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span>إجمالي الخصومات:</span>
              <span className="font-mono">{formatMoney(shift.totalDiscounts, shop.currency)}</span>
            </div>
            {shift.totalTax > 0 && (
              <div className="flex justify-between">
                <span>إجمالي الضريبة:</span>
                <span className="font-mono">{formatMoney(shift.totalTax, shop.currency)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-slate-900 pt-1 border-t border-slate-200">
              <span>إجمالي المبيعات:</span>
              <span className="font-mono">{formatMoney(shift.totalSales, shop.currency)}</span>
            </div>
          </div>

          <div className="space-y-1.5 tabular-nums">
            <div className="flex justify-between">
              <span>العهدة الافتتاحية:</span>
              <span className="font-mono">{formatMoney(shift.openingFloat, shop.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span>مقبوضات خزينة أخرى:</span>
              <span className="font-mono text-emerald-700">
                {formatSignedMoney(shift.cashInOther, shop.currency, '+')}
              </span>
            </div>
            <div className="flex justify-between">
              <span>مدفوعات / مصروفات أخرى:</span>
              <span className="font-mono text-red-700">
                {formatSignedMoney(shift.cashOutOther, shop.currency, '-')}
              </span>
            </div>
            {shift.bankInOther !== undefined && (
              <div className="flex justify-between">
                <span>مقبوضات بنكية أخرى:</span>
                <span className="font-mono text-emerald-700">
                  {formatSignedMoney(shift.bankInOther, shop.currency, '+')}
                </span>
              </div>
            )}
            {shift.bankOutOther !== undefined && (
              <div className="flex justify-between">
                <span>مدفوعات بنكية أخرى:</span>
                <span className="font-mono text-red-700">
                  {formatSignedMoney(shift.bankOutOther, shop.currency, '-')}
                </span>
              </div>
            )}
            {shift.expectedBank !== undefined && (
              <div className="flex justify-between font-bold text-slate-900">
                <span>البنكي المتوقع:</span>
                <span className="font-mono">{formatMoney(shift.expectedBank, shop.currency)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-slate-900 pt-1 border-t border-slate-200">
              <span>النقدي المتوقع بالدرج:</span>
              <span className="font-mono">{formatMoney(shift.expectedCash, shop.currency)}</span>
            </div>
            <div className="flex justify-between font-bold text-slate-900">
              <span>النقدي المعدود فعلياً:</span>
              <span className="font-mono">{formatMoney(shift.countedCash, shop.currency)}</span>
            </div>
            <div
              className={`flex justify-between font-bold pt-1 ${
                Math.abs(shift.variance) < 0.01
                  ? 'text-emerald-700'
                  : shift.variance < 0
                    ? 'text-red-700'
                    : 'text-amber-700'
              }`}
            >
              <span>
                الفرق (
                {Math.abs(shift.variance) < 0.01 ? 'مطابق' : shift.variance < 0 ? 'عجز' : 'زيادة'}):
              </span>
              <span className="font-mono">
                {formatSignedMoney(shift.variance, shop.currency)}
              </span>
            </div>
            {shift.varianceReason && (
              <div className="p-2 rounded bg-slate-50 border border-slate-200 text-[11px] text-slate-700 mt-1">
                <strong>السبب:</strong> {shift.varianceReason}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
