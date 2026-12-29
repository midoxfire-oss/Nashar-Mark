import { useEffect, useRef, useState } from 'react';
import { downloadPrintableHtml, printReportElement } from '../lib/printReport';
import { lastSharePdfError, openWhatsAppText, sharePrintablePdf } from '../lib/sharePdf';
import { Download, FileCheck2, Loader2, MessageCircle, Printer, Send, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { MersaaLogo } from './MersaaLogo';
import { getBusinessTypeConfig } from '../lib/businessTypes';
import { commissionLabel } from '../lib/deliveryPlatforms';
import {
  buildEtaInvoiceDocument,
  downloadEtaInvoiceJson,
  getEtaStatusLabel,
  isEgyptianInvoice,
  validateEtaReadiness,
} from '../lib/etaUtils';
import {
  collapseDuplicateTablePrefix,
  formatAmount,
  formatMoney,
  formatQty,
  formatSignedMoney,
  formatTimeLabel,
  isCustomerNameSameAsTable,
  stripBidiIsolates,
  stripTablePrefix,
} from '../lib/format';
import {
  encodeZatcaQr,
  getShopTaxConfig,
  MARKET_PRESETS,
  resolveInvoiceMarket,
  resolveInvoiceSellerTaxNumber,
} from '../lib/taxUtils';
import { submitEtaInvoiceDocument } from '../services/etaService';
import { saveSaleEtaResult } from '../services/shopService';
import { fetchPublicMenu } from '../services/restaurantService';
import { isLocalOfflineUid } from '../services/localOfflineStore';
import { DEFAULT_INVOICE_FOOTER_MESSAGE, sanitizeInvoiceFooterMessage, type MarketCode, type PrintPaperSize, type SaleInvoice, type ShopProfile } from '../types/shop';

interface PrintReceiptModalProps {
  uid?: string;
  sale: SaleInvoice;
  shop: ShopProfile;
  fallbackMarketTaxNumbers?: ReadonlyMap<MarketCode, string>;
  onClose: () => void;
}

export function PrintReceiptModal({
  uid,
  sale,
  shop,
  fallbackMarketTaxNumbers,
  onClose,
}: PrintReceiptModalProps) {
  const [paperSize, setPaperSize] = useState<PrintPaperSize>(shop.printPaperSize || '80mm');
  const receiptPrintRef = useRef<HTMLDivElement | null>(null);
  const [etaSubmitting, setEtaSubmitting] = useState(false);
  const [etaFeedback, setEtaFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [etaOverride, setEtaOverride] = useState<Partial<SaleInvoice> | null>(null);
  const [menuQrUrl, setMenuQrUrl] = useState('');
  const [sharingPdf, setSharingPdf] = useState(false);
  const [shareHint, setShareHint] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setMenuQrUrl('');
    if (!uid || isLocalOfflineUid(uid) || shop.showMenuQrOnInvoice === false) return;
    fetchPublicMenu(uid)
      .then((doc) => {
        if (!cancelled && doc) {
          setMenuQrUrl(`${window.location.origin}/?menu=${encodeURIComponent(uid)}`);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [uid, shop.showMenuQrOnInvoice]);
  const effectiveSale: SaleInvoice = etaOverride ? { ...sale, ...etaOverride } : sale;
  const remaining = Math.max(0, sale.total - sale.paidAmount);
  const taxCfg = getShopTaxConfig(shop);
  const invCurrency = sale.currency || shop.currency;
  const hasTaxSnapshot = typeof sale.taxRate === 'number';
  const taxAmount = typeof sale.taxAmount === 'number' ? sale.taxAmount : 0;
  const taxRate = hasTaxSnapshot ? sale.taxRate! : 0;
  const taxInclusive = sale.taxInclusive !== undefined ? sale.taxInclusive : true;
  const showTax = taxAmount !== 0 || (hasTaxSnapshot && taxRate > 0);
  const subtotalBeforeTax =
    typeof sale.subtotalBeforeTax === 'number'
      ? sale.subtotalBeforeTax
      : Math.max(0, sale.total - taxAmount);
  const deliveryFee = typeof sale.deliveryFee === 'number' ? sale.deliveryFee : 0;
  const deliveryCommission =
    typeof sale.deliveryCommissionAmount === 'number' ? sale.deliveryCommissionAmount : 0;
  const deliveryCommissionLabel = `${paperSize === '58mm' ? 'عمولة التوصيل' : 'خصم شركة التوصيل'}${
    sale.deliveryPlatformName
      ? ` (${sale.deliveryPlatformName}${
          typeof sale.deliveryCommissionPercent === 'number' || sale.deliveryCommissionType === 'fixed'
            ? ` · ${commissionLabel({ commissionType: sale.deliveryCommissionType, commissionPercent: sale.deliveryCommissionPercent, commissionFixedAmount: sale.deliveryCommissionFixedAmount }, sale.currency || '')}`
            : ''
        })`
      : ''
  }`;
  const invMarket: MarketCode = resolveInvoiceMarket(sale, taxCfg.market);
  const invoiceTitle = sale.isReturn ? 'مرتجع مبيعات' : showTax ? MARKET_PRESETS[invMarket].invoiceTitle : 'فاتورة مبيعات';
  // Header shows the shop's current name+logo (renaming in settings must
  // reflect on the invoice); tax number still comes from the sale snapshot.
  const sellerName = (shop.shopName || '').trim() || (sale.sellerName || '').trim();
  // Current shop contact wins like name/logo: old invoices snapshot '' for
  // phone/address, which hid contact added later in settings.
  const sellerAddress = (shop.address || '').trim() || (sale.sellerAddress || '').trim();
  const sellerPhone = (shop.phone || '').trim() || (sale.sellerPhone || '').trim();
  const sellerTaxNumber = resolveInvoiceSellerTaxNumber(sale, shop, fallbackMarketTaxNumbers);

  // ZATCA QR carries the seller snapshot taken at sale time (renaming the
  // shop later must not rewrite issued invoices); current shop is only a
  // fallback for legacy sales without a snapshot. No QR when the sale has no
  // tax snapshot and no VAT — a zero-tax QR would falsely present a plain
  // sale as a simplified tax invoice. All-exempt sales keep their rate
  // snapshot, so their legitimate 0.00 VAT QR still prints.
  const qrSellerName = (sale.sellerName || '').trim() || sellerName;
  const qrValue =
    invMarket === 'SA' && sellerTaxNumber.trim() && (taxAmount !== 0 || (hasTaxSnapshot && taxRate > 0))
      ? encodeZatcaQr({
          sellerName: qrSellerName,
          vatNumber: sellerTaxNumber,
          timestampIso: sale.createdIso || `${sale.invoiceDate}T12:00:00Z`,
          totalWithVat: sale.total,
          vatTotal: taxAmount,
        })
      : '';

  const invoiceTime = formatTimeLabel(sale.createdIso, sale.createdAt as { toDate?: () => Date; seconds?: number } | null | undefined);
  const cleanTable = stripTablePrefix(sale.tableName);
  const customerMatchesTable = isCustomerNameSameAsTable(sale.customerName, sale.tableName);
  const displayCustomerName = customerMatchesTable
    ? 'عميل صالة'
    : collapseDuplicateTablePrefix(sale.customerName);
  const paperClass =
    paperSize === '58mm'
      ? 'print-paper-58mm'
      : paperSize === 'a4'
        ? 'print-paper-a4'
        : 'print-paper-80mm';
  const previewWidthClass =
    paperSize === '58mm' ? 'max-w-[270px]' : paperSize === 'a4' ? 'max-w-[680px]' : 'max-w-[360px]';
  // Logo+menu QR, commission, or a long footer overflow one thermal sheet.
  const footerMessage = sanitizeInvoiceFooterMessage(shop.invoiceFooterMessage) || DEFAULT_INVOICE_FOOTER_MESSAGE;
  const compactBoth = paperSize === '58mm' && ((!!shop.logoUrl && !!menuQrUrl) || deliveryCommission > 0 || footerMessage.length > 60);
  const compact80 = paperSize === '80mm' && ((!!shop.logoUrl && !!menuQrUrl) || deliveryCommission > 0 || footerMessage.length > 60);
  // Instinct retest: commission on 80 / long unspaced footer on 58 still
  // orphaned notes+QR+footer onto sheet 2 at 220mm, so those combos get a
  // tighter layout (smaller logo/QRs, info box, table rows) on top.
  const tight80 = paperSize === '80mm' && deliveryCommission > 0;
  const tight58 = paperSize === '58mm' && footerMessage.length > 60;

  const whatsappText = stripBidiIsolates(
    [
      `${sellerName} - ${invoiceTitle} ${sale.invoiceNumber}`,
      sellerTaxNumber ? `الرقم الضريبي للمنشأة: ${sellerTaxNumber}` : '',
      `${sale.invoiceDate ? `التاريخ: ${sale.invoiceDate}${invoiceTime ? ` ${invoiceTime}` : ''} · ` : ''}العميل: ${displayCustomerName}`,
      sale.cashierName ? `الكاشير: ${sale.cashierName}` : '',
      sale.orderType
        ? `نوع الطلب: ${sale.orderType}${cleanTable ? ` (${cleanTable})` : ''}`
        : cleanTable
          ? `مرجع: ${cleanTable}`
          : '',
      ...sale.items.map(
        (l) =>
          `• ${l.itemName}${l.sizeName ? ` (${l.sizeName})` : ''}: ${formatQty(l.qty)} ${l.unit} = ${formatMoney(l.lineTotal, invCurrency)}`,
      ),
      deliveryFee > 0 ? `رسوم التوصيل: ${formatMoney(deliveryFee, invCurrency)}` : '',
      showTax
        ? `ضريبة القيمة المضافة (${taxRate}%): ${formatMoney(taxAmount, invCurrency)}`
        : '',
      `الإجمالي: ${formatMoney(sale.total, invCurrency)}`,
      `المدفوع: ${formatMoney(sale.paidAmount, invCurrency)}${remaining > 0 ? ` · المتبقي: ${formatMoney(remaining, invCurrency)}` : ''}`,
      deliveryCommission > 0
        ? `${deliveryCommissionLabel}: -${formatMoney(deliveryCommission, invCurrency)}`
        : '',
      deliveryCommission > 0
        ? `صافي بعد عمولة التوصيل: ${formatMoney(sale.total - deliveryCommission, invCurrency)}`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto print-modal-overlay"
      dir="rtl"
    >
      <div ref={receiptPrintRef} className={`bg-white border border-slate-200 rounded-xl w-full ${paperSize === 'a4' ? 'max-w-3xl' : 'max-w-lg'} overflow-hidden print-only my-auto`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 no-print">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="font-display font-bold text-slate-900">معاينة وطباعة الفاتورة</h3>
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
              {(
                [
                  { id: '80mm', label: '80 مم' },
                  { id: '58mm', label: '58 مم' },
                  { id: 'a4', label: 'A4' },
                ] as { id: PrintPaperSize; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPaperSize(opt.id)}
                  className={`px-2 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    paperSize === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sharingPdf}
              onClick={async () => {
                setSharingPdf(true);
                setShareHint(null);
                const outcome = await sharePrintablePdf(receiptPrintRef.current, {
                  title: `فاتورة مبيعات ${sale.invoiceNumber}`,
                  shopName: shop.shopName,
                  shopPhone: shop.phone,
                  shopAddress: shop.address,
                  paperMode: paperSize,
                  fileName: `invoice-${sale.invoiceNumber}`,
                  text: whatsappText,
                });
                setSharingPdf(false);
                if (outcome === 'downloaded') {
                  setShareHint('تم تنزيل الفاتورة PDF بنفس شكل الطباعة. افتح واتساب وأرفق الملف من التنزيلات، أو استخدم «نص فقط» بالأسفل.');
                } else if (outcome === 'failed') {
                  setShareHint(`تعذّر تجهيز ملف PDF (${lastSharePdfError || 'PDF_FAILED'}). جرّب «نص فقط» لإرسال الفاتورة كنص عبر واتساب.`);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              title="إرسال الفاتورة ملف PDF بنفس شكل الطباعة عبر واتساب"
            >
              {sharingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />}
              <span>واتساب PDF</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const opts = {
                  title: `فاتورة مبيعات ${sale.invoiceNumber}`,
                  shopName: shop.shopName,
                  shopPhone: shop.phone,
                  shopAddress: shop.address,
                  paperMode: paperSize,
                  fileName: `invoice-${sale.invoiceNumber}`,
                };
                printReportElement(receiptPrintRef.current, {
                  ...opts,
                  onPrintFallbackNeeded: () => {
                    downloadPrintableHtml(receiptPrintRef.current, opts);
                  },
                });
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {shareHint && (
          <div className="px-5 py-2.5 bg-emerald-50 border-b border-emerald-200 text-[11px] text-emerald-900 flex items-center justify-between gap-2 flex-wrap no-print">
            <span>{shareHint}</span>
            <button
              type="button"
              onClick={() => openWhatsAppText(whatsappText, sale.customerPhone)}
              className="font-bold underline cursor-pointer whitespace-nowrap"
            >
              إرسال نص فقط عبر واتساب
            </button>
          </div>
        )}

        {shop.etaEnabled && !effectiveSale.isReturn && isEgyptianInvoice(effectiveSale, shop) && (
          (() => {
            const etaBadge = getEtaStatusLabel(effectiveSale.etaStatus);
            const badgeClass =
              etaBadge.tone === 'emerald'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : etaBadge.tone === 'sky'
                  ? 'bg-sky-50 border-sky-200 text-sky-800'
                  : etaBadge.tone === 'amber'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : etaBadge.tone === 'rose'
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-slate-100 border-slate-200 text-slate-700';

            async function handleSubmitEta() {
              setEtaFeedback(null);
              const check = validateEtaReadiness(shop, effectiveSale);
              if (!check.ready) {
                setEtaFeedback({ type: 'err', text: check.errors[0] });
                return;
              }
              setEtaSubmitting(true);
              try {
                const doc = buildEtaInvoiceDocument(effectiveSale, shop);
                const env = shop.etaEnvironment === 'prod' ? 'prod' : 'preprod';
                const result = await submitEtaInvoiceDocument(doc, env);
                const submittedAt = new Date().toISOString();
                const etaPatch: Partial<SaleInvoice> = {
                  etaStatus: result.status,
                  etaUuid: result.uuid || effectiveSale.etaUuid,
                  etaSubmissionId: result.submissionId || effectiveSale.etaSubmissionId,
                  etaLongId: result.longId || effectiveSale.etaLongId,
                  etaSubmittedAt: submittedAt,
                  etaResponseMessage: result.message,
                };
                setEtaOverride(etaPatch);
                if (uid) {
                  await saveSaleEtaResult(uid, effectiveSale.id, {
                    etaStatus: result.status,
                    etaUuid: etaPatch.etaUuid,
                    etaSubmissionId: etaPatch.etaSubmissionId,
                    etaLongId: etaPatch.etaLongId,
                    etaSubmittedAt: submittedAt,
                    etaResponseMessage: result.message,
                  });
                }
                setEtaFeedback({ type: result.ok ? 'ok' : 'err', text: result.message });
              } catch (err) {
                setEtaFeedback({
                  type: 'err',
                  text: err instanceof Error ? err.message : 'تعذر الإرسال إلى منظومة ETA.',
                });
              } finally {
                setEtaSubmitting(false);
              }
            }

            return (
              <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 space-y-2 text-xs no-print">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <FileCheck2 className="w-4 h-4 text-sky-700 shrink-0" />
                    <span className="font-bold text-slate-900">الفاتورة الإلكترونية (ETA)</span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeClass}`}>
                      {etaBadge.label}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      ({shop.etaEnvironment === 'prod' ? 'إنتاج' : 'تجريبي Preprod'})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => downloadEtaInvoiceJson(effectiveSale, shop)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير JSON للمنظومة</span>
                    </button>
                    <button
                      type="button"
                      disabled={etaSubmitting || effectiveSale.status === 'ملغاة'}
                      onClick={() => void handleSubmitEta()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      {etaSubmitting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>{etaSubmitting ? 'جارٍ الإرسال...' : 'إرسال لمنظومة ETA'}</span>
                    </button>
                  </div>
                </div>
                {effectiveSale.etaUuid && (
                  <div className="text-[11px] text-slate-600 flex items-center gap-1.5 flex-wrap">
                    <span>UUID:</span>
                    <span className="font-mono font-semibold text-slate-900 break-all" dir="ltr">
                      {effectiveSale.etaUuid}
                    </span>
                  </div>
                )}
                {etaFeedback && (
                  <div
                    className={`p-2 rounded-lg border text-[11px] ${
                      etaFeedback.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {etaFeedback.text}
                  </div>
                )}
              </div>
            );
          })()
        )}

        <div className="p-4 sm:p-5 bg-slate-100/70 print:p-0 print:bg-white">
          <div className={`receipt-paper receipt-frame ${compactBoth ? 'receipt-compact-both' : ''} ${compact80 ? 'receipt-compact-80' : ''} ${tight80 ? 'receipt-tight-80' : ''} ${tight58 ? 'receipt-tight-58' : ''} ${paperClass} ${previewWidthClass} mx-auto bg-white border-2 border-slate-300 rounded-lg ${paperSize === '58mm' ? 'p-2 space-y-2 text-[11px]' : 'p-5 sm:p-6 space-y-5'} text-slate-900 shadow-xs print:shadow-none print:max-w-none print:border-0`}>
            <div className={`receipt-header text-center border-b-[3px] border-double border-slate-300 ${paperSize === '58mm' ? 'pb-2 space-y-0.5' : 'pb-4 space-y-1'}`}>
              {shop.logoUrl && (
                <img
                  src={shop.logoUrl}
                  alt={sellerName}
                  className={`receipt-logo mx-auto mb-1 object-contain ${compactBoth ? 'max-h-6 max-w-[80px]' : paperSize === '58mm' ? 'max-h-8 max-w-[100px]' : compact80 ? 'max-h-12 max-w-[160px]' : 'max-h-20 max-w-[220px]'}`}
                />
              )}
              <div className="text-[11px] font-semibold text-slate-500">{invoiceTitle}</div>
              <h2 className="font-display text-xl font-bold">{sellerName}</h2>
            {(sellerAddress || sellerPhone) && (
              <div className="text-xs text-slate-600 flex items-center justify-center gap-2 flex-wrap">
                {sellerAddress && <span>{sellerAddress}</span>}
                {sellerAddress && sellerPhone && <span aria-hidden="true">·</span>}
                {sellerPhone && (
                  <span className="tabular-nums" dir="ltr">
                    {sellerPhone}
                  </span>
                )}
              </div>
            )}
            {sellerTaxNumber ? (
              <div className="text-[11px] text-slate-600">
                الرقم الضريبي للمنشأة:{' '}
                <span className="font-mono font-semibold tabular-nums" dir="ltr">
                  {sellerTaxNumber}
                </span>
              </div>
            ) : showTax && invMarket === 'SA' ? (
              <div className="text-[11px] text-slate-500">
                الرقم الضريبي للمنشأة: <span className="text-slate-400">غير مسجل</span>
              </div>
            ) : null}
            <div className="text-xs text-slate-500 pt-1">
              رقم{' '}
              <span className="font-mono font-semibold text-slate-900">{sale.invoiceNumber}</span>
              {sale.invoiceDate && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="tabular-nums">{sale.invoiceDate}</span>
                </>
              )}
              {invoiceTime && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="tabular-nums">{invoiceTime}</span>
                </>
              )}
            </div>
          </div>

          <div className={`receipt-info grid ${paperSize === '58mm' ? 'grid-cols-1 gap-1.5 text-[11px]' : 'grid-cols-2 gap-3 text-xs'} bg-slate-50 border border-slate-200 rounded-lg p-3`}>
            <div>
              <span className="text-slate-500">العميل: </span>
              <span className="font-semibold text-slate-900">{displayCustomerName}</span>
            </div>
            <div>
              <span className="text-slate-500">الدفع: </span>
              <span className="font-semibold text-slate-900">{sale.paymentMethod}</span>
            </div>
            {sale.orderType && (
              <div>
                <span className="text-slate-500">نوع الفاتورة: </span>
                <span className="font-semibold text-slate-900">
                  {sale.orderType}
                  {cleanTable ? ` · ${cleanTable}` : ''}
                </span>
              </div>
            )}
            {!sale.orderType && cleanTable && (
              <div>
                <span className="text-slate-500">المرجع: </span>
                <span className="font-semibold text-slate-900">{cleanTable}</span>
              </div>
            )}
            {sale.cashierName && (
              <div>
                <span className="text-slate-500">الكاشير: </span>
                <span className="font-semibold text-slate-900">{sale.cashierName}</span>
              </div>
            )}
            {sale.customerPhone && (
              <div>
                <span className="text-slate-500">الهاتف: </span>
                <span className="font-mono tabular-nums text-slate-900" dir="ltr">
                  {sale.customerPhone}
                </span>
              </div>
            )}
            <div>
              <span className="text-slate-500">الحالة: </span>
              <span className="font-semibold text-slate-900">{sale.status}</span>
            </div>
          </div>

          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-300 text-slate-600">
                <th className="py-2 pl-2 text-right font-semibold">الصنف</th>
                <th className="py-2 px-1 text-center font-semibold">الكمية</th>
                <th className="py-2 px-1 text-left font-semibold">السعر</th>
                <th className="py-2 pr-1 text-left font-semibold">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sale.items.map((line, idx) => (
                <tr key={`${line.itemId}-${idx}`}>
                  <td className="py-2 pl-2 font-medium text-slate-900">
                    <span>{line.itemName}</span>
                    {line.sizeName && (
                      <span className="text-[11px] text-slate-500 mr-1">({line.sizeName})</span>
                    )}
                  </td>
                  <td className="py-2 px-1 text-center tabular-nums whitespace-nowrap">
                    {formatQty(line.qty)} {line.unit}
                  </td>
                  <td className="py-2 px-1 text-left tabular-nums font-mono whitespace-nowrap" dir="ltr">
                    {formatAmount(line.unitPrice)}
                  </td>
                  <td className="py-2 pr-1 text-left tabular-nums font-mono font-semibold whitespace-nowrap" dir="ltr">
                    {formatAmount(line.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="receipt-totals border-t border-slate-200 pt-3 space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-600">
              <span>إجمالي الأصناف</span>
              <span className="tabular-nums font-mono">
                {formatMoney(sale.subtotal, invCurrency)}
              </span>
            </div>
            {sale.serviceFee > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>{getBusinessTypeConfig(shop.businessType).serviceFeeReceiptLabel}</span>
                <span className="tabular-nums font-mono">
                  {formatMoney(sale.serviceFee, invCurrency)}
                </span>
              </div>
            )}
            {deliveryFee > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>رسوم التوصيل</span>
                <span className="tabular-nums font-mono">
                  {formatMoney(deliveryFee, invCurrency)}
                </span>
              </div>
            )}
            {sale.discount > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>الخصم</span>
                <span className="tabular-nums font-mono">
                  {formatSignedMoney(sale.discount, invCurrency, '-')}
                </span>
              </div>
            )}
            {showTax && (
              <>
                <div className="flex justify-between text-slate-600">
                  <span>المجموع قبل الضريبة</span>
                  <span className="tabular-nums font-mono">
                    {formatMoney(subtotalBeforeTax, invCurrency)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>
                    ضريبة القيمة المضافة ({taxRate}%{taxInclusive ? ' · شاملة' : ''})
                  </span>
                  <span className="tabular-nums font-mono">
                    {formatMoney(taxAmount, invCurrency)}
                  </span>
                </div>
              </>
            )}
            <div className="flex justify-between text-base font-bold text-slate-900 border-t border-slate-200 pt-2">
              <span>{showTax ? 'الإجمالي شامل الضريبة' : 'الصافي المطلوب'}</span>
              <span className="tabular-nums font-mono">
                {formatMoney(sale.total, invCurrency)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>المدفوع</span>
              <span className="tabular-nums font-mono">
                {formatMoney(sale.paidAmount, invCurrency)}
              </span>
            </div>
            {remaining > 0 && (
              <div className="flex justify-between text-amber-700 font-semibold">
                <span>المتبقي (آجل)</span>
                <span className="tabular-nums font-mono">
                  {formatMoney(remaining, invCurrency)}
                </span>
              </div>
            )}
            {deliveryCommission > 0 && (
              <div className={`receipt-commission border-t border-dashed border-slate-300 ${paperSize === '58mm' ? 'pt-1 mt-0.5 space-y-0 text-[10px] leading-tight' : 'pt-1.5 mt-1 space-y-1'}`}>
                <div className="flex justify-between text-red-700 font-semibold">
                  <span>{deliveryCommissionLabel}</span>
                  <span className="tabular-nums font-mono whitespace-nowrap">
                    -{formatMoney(deliveryCommission, invCurrency)}
                  </span>
                </div>
                <div className="flex justify-between text-emerald-700 font-bold">
                  <span>{paperSize === '58mm' ? 'الصافي بعد العمولة' : 'صافي بعد عمولة التوصيل'}</span>
                  <span className="tabular-nums font-mono whitespace-nowrap">
                    {formatMoney(sale.total - deliveryCommission, invCurrency)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {sale.notes && (
            <div className={`receipt-notes [overflow-wrap:anywhere] [word-break:break-word] text-slate-600 border-t border-slate-100 ${paperSize === '58mm' ? 'text-[10px] leading-snug pt-1' : 'text-xs pt-2'}`}>
              ملاحظات: {sale.notes}
            </div>
          )}

          {qrValue && (
            <div className="receipt-qr pt-3 border-t border-slate-200 flex flex-col items-center gap-1.5">
              <div className="p-2 bg-white border border-slate-200 rounded-lg">
                <QRCodeSVG value={qrValue} size={116} level="M" />
              </div>
              <div className="text-[11px] text-slate-500">
                رمز التحقق الضريبي (QR)
              </div>
              {showTax && !sellerTaxNumber && (
                <div className="text-[10px] text-amber-700 text-center no-print">
                  {invMarket === taxCfg.market
                    ? 'يمكنك إضافة «الرقم الضريبي للمنشأة» من الإعدادات لتضمينه في الفاتورة والـ QR.'
                    : 'لا يوجد رقم ضريبي محفوظ لهذا السوق بعد؛ اختر السوق من الإعدادات وأدخل رقمه الضريبي ليظهر على فواتيره دون تغيير فواتير السوق الحالي.'}
                </div>
              )}
            </div>
          )}

            <div className={`receipt-footer text-center text-xs text-slate-500 pt-3 border-t-[3px] border-double border-slate-300 ${compactBoth || compact80 ? 'flex items-center justify-between gap-2 text-right' : ''}`}>
              {menuQrUrl && (
                <div className={`receipt-menu-qr flex items-center justify-center gap-2 ${compactBoth || compact80 ? 'flex-col gap-0 shrink-0' : 'mb-1'}`}>
                  <QRCodeSVG value={menuQrUrl} size={compactBoth ? 40 : paperSize === '58mm' ? 52 : compact80 ? 48 : 64} level="M" />
                  <span className="font-semibold text-slate-700">امسح لعرض القائمة</span>
                </div>
              )}
              <div className={compactBoth || compact80 ? 'flex-1' : ''}>
                <span className="receipt-footer-message break-words [overflow-wrap:anywhere] [word-break:break-word]">{footerMessage}</span>
                <div dir="ltr" className="flex items-center justify-center gap-1 text-[9px] text-slate-400 mt-1">
                  <MersaaLogo size={12} variant="mark" monochrome className="text-slate-400" />
                  <span>Powered by Nashar Group</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
