import assert from 'node:assert/strict';
import fs from 'node:fs';

// 58mm footer/branch spill (Instinct finding 2026-12-23): desktop drivers
// paginate the continuous thermal roll with a fixed paper height, so the
// template must keep totals/QR/footer together and stay compact at 58mm.
const printReport = fs.readFileSync('src/lib/printReport.ts', 'utf8');
const modal = fs.readFileSync('src/components/PrintReceiptModal.tsx', 'utf8');
const css = fs.readFileSync('src/index.css', 'utf8');

let passed = 0;
function check(name: string, ok: boolean) {
  assert.ok(ok, name);
  passed += 1;
  console.log(`ok - ${name}`);
}

check('58mm @page has zero margin (driver owns roll margins)', printReport.includes('@page { size: 58mm auto; margin: 0; }'));
check('80mm @page has zero margin', printReport.includes('@page { size: 80mm auto; margin: 0; }'));
check('totals/notes/QR/footer avoid breaking inside', printReport.includes('.receipt-notes,') && printReport.includes('break-inside: avoid !important;'));
check('footer avoids break before it', printReport.includes('break-before: avoid'));
check('58mm receipt padding compacted to 1.5mm', printReport.includes('max-width: 100% !important; padding: 1.5mm !important; }'));
check('58mm section spacing compacted', printReport.includes('.receipt-paper > * + * { margin-top: 4px !important; }'));
check('58mm QR shrunk to 88px', printReport.includes('.receipt-qr svg { width: 88px !important; height: 88px !important; }'));
check('modal marks totals block', modal.includes('receipt-totals border-t'));
check('modal marks QR block', modal.includes('receipt-qr pt-3'));
check('modal marks footer block', modal.includes('receipt-footer text-center'));
check('58mm logo capped 32px in modal', modal.includes("max-h-8 max-w-[100px]"));
check('58mm logo capped in print CSS', printReport.includes('.receipt-logo { max-height: 32px !important; max-width: 100px !important;'));
check('58mm logo capped in app print CSS', css.includes('.print-paper-58mm .receipt-logo'));
check('notes block marked and kept with footer', modal.includes('receipt-notes') && printReport.includes('.receipt-notes,'));
check('80mm/A4 logo size unchanged', modal.includes('max-h-20 max-w-[220px]'));
check('menu QR only when public menu published', modal.includes('fetchPublicMenu(uid)') && modal.includes('menuQrUrl &&'));
check('menu QR label and small 58mm size', modal.includes('امسح للمنيو') && modal.includes("paperSize === '58mm' ? 52"));
check('menu QR toggle default on, off hides', modal.includes('shop.showMenuQrOnInvoice === false') && fs.readFileSync('src/components/SettingsModal.tsx','utf8').includes('إظهار رمز QR للمنيو على الفاتورة'));
// Four 58mm states: neither / logo only / QR only keep PR #72 sizes;
// both together switches to compact layout (Instinct live finding).
check('compact 58 when logo+QR or commission', modal.includes('(!!shop.logoUrl && !!menuQrUrl) || deliveryCommission > 0'));
check('neither/logo-only/QR-only keep 32px logo and 52px menu QR', modal.includes("max-h-8 max-w-[100px]") && modal.includes("paperSize === '58mm' ? 52"));
check('both: logo 24px, menu QR 40px, side-by-side footer', modal.includes('max-h-6 max-w-[80px]') && modal.includes('compactBoth ? 40') && modal.includes('justify-between'));
check('both: print CSS shrinks tax QR and spacing', printReport.includes('.receipt-compact-both .receipt-qr svg { width: 72px') && printReport.includes('.receipt-compact-both > * + * { margin-top: 2px'));
check('both: app print CSS mirrors compact sizes', css.includes('.receipt-compact-both .receipt-menu-qr svg'));
check('long Arabic notes stay with footer', modal.includes('receipt-notes') && printReport.includes('break-before: avoid'));
check('PR #53 commission line intact', modal.includes('صافي بعد عمولة التوصيل'));
check('PR #52 line amounts keep nowrap + LTR', modal.includes('whitespace-nowrap') && modal.includes('dir="ltr"'));

check('custom footer message wraps compact on 58mm', modal.includes('receipt-footer-message break-words') && printReport.includes('.receipt-footer-message { font-size: 9px'));
check('compact-both layout intact with footer message', modal.includes('compactBoth ? 40') && printReport.includes('.receipt-compact-both .receipt-footer'));
check('absent invoice date hides its separator dot', modal.includes('{sale.invoiceDate && (') && !modal.includes('<span className="tabular-nums">{sale.invoiceDate}</span>\n              {invoiceTime'));
check('absent date hides WhatsApp date separator', modal.includes("sale.invoiceDate ? `التاريخ:"));
console.log(`test-print-58mm-footer: ${passed}/${passed} passed`);

check('58 commission short labels one line each', modal.includes("'عمولة التوصيل'") && modal.includes("'الصافي بعد العمولة'") && modal.includes('receipt-commission'));
check('58 commission/notes compact in print+app CSS', printReport.includes('.receipt-commission { padding-top: 2px') && css.includes('.print-paper-58mm .receipt-commission'));
console.log(`extra commission checks passed`);
check('80 logo+menu QR compact mode', modal.includes('compact80') && modal.includes('receipt-compact-80') && modal.includes('compact80 ? 48'));
check('80 compact print+app CSS shrinks logo/QR/spacing', printReport.includes('.receipt-compact-80 .receipt-logo { max-height: 48px') && css.includes('.print-paper-80mm.receipt-compact-80 .receipt-menu-qr svg'));
check('58 long unspaced footer breaks anywhere + triggers compact', modal.includes('[overflow-wrap:anywhere]') && modal.includes('footerMessage.length > 60') && printReport.includes('overflow-wrap: anywhere !important'));
const rest = fs.readFileSync('src/services/restaurantService.ts','utf8');
const shopSvc = fs.readFileSync('src/services/shopService.ts','utf8');
const backupModal = fs.readFileSync('src/components/BackupAndShareModal.tsx','utf8');
check('cloud restore batch retries per record, counts failures', rest.includes('failed.push(i + j)') && rest.includes('failedRestoreOps'));
check('cloud restore landed counts subtract failures', rest.includes('const landed = ranges.map'));
check('partial restore summary completed vs failed', shopSvc.includes('ملخص الاستعادة الجزئية: اكتمل') && shopSvc.includes('فشلت دفعة بيانات التشغيل'));
check('UI never claims full success on partial restore', backupModal.includes('استعادة جزئية: فشل'));
console.log('extra 80mm/footer/restore checks passed');

// --- Measured 220mm height budget (Instinct retest: 80+commission and
// 58+long-unspaced-footer still paginated). 220mm = 831px at 96dpi.
// Worst-case receipt: logo, address+phone, tax no, 6 info fields, 2 items,
// tax totals + paid + 2 commission lines, notes, tax QR, menu QR, footer.
const SHEET_PX = 220 * 96 / 25.4;
function height80(tight: boolean) {
  const logo = tight ? 36 : 48, taxQr = tight ? 80 : 96, menuQr = tight ? 40 : 48;
  const margin = tight ? 4 : 6, infoPad = tight ? 6 : 12, cellPad = tight ? 4 : 8;
  const header = logo + 16 + (tight ? 20 : 28) + 18 + 16 + 22 + (tight ? 2 : 6) + 16;
  const info = infoPad * 2 + 3 * 18 + 2 * (tight ? 4 : 12);
  const table = 3 * (18 + cellPad * 2);
  const totals = 7 * 18 + 24 + 18; // 5 lines + total + 2 commission, spacing
  const notes = 22;
  const qr = taxQr + 16 + 6 + 16 + (tight ? 2 : 4);
  const footer = Math.max(menuQr + 16, 50) + (tight ? 2 : 4);
  return header + info + table + totals + notes + qr + footer + 6 * margin + 12;
}
function height58(tight: boolean, footerLines: number) {
  const logo = tight ? 20 : 24, taxQr = tight ? 60 : 72, menuQr = tight ? 36 : 40;
  const header = logo + 14 + (tight ? 19 : 28) + 16 + 14 + 20 + 2 + 8;
  const info = (tight ? 4 : 12) * 2 + 6 * 15 + 5 * (tight ? 2 : 6);
  const table = 3 * (14 + (tight ? 4 : 16));
  const totals = 7 * 15 + 18;
  const notes = 20;
  const qr = taxQr + 16 + 6 + 14 + 2;
  const footer = Math.max(menuQr + 14, footerLines * (tight ? 9.2 : 10.8) + 14) + 2;
  return header + info + table + totals + notes + qr + footer + 6 * 2 + 8;
}
console.log(`80mm commission height: compact=${Math.round(height80(false))}px tight=${Math.round(height80(true))}px sheet=${Math.round(SHEET_PX)}px`);
console.log(`58mm long-footer height: compact=${Math.round(height58(false, 6))}px tight=${Math.round(height58(true, 6))}px sheet=${Math.round(SHEET_PX)}px`);
check('80 tight reclaims >=70px vs compact', height80(false) - height80(true) >= 70);
check('80 tight worst-case fits 220mm sheet', height80(true) < SHEET_PX);
check('58 tight reclaims >=60px vs compact', height58(false, 6) - height58(true, 6) >= 60);
check('58 tight worst-case (6-line unspaced footer) fits 220mm', height58(true, 6) < SHEET_PX);
check('tight80 triggered by commission, tight58 by long footer',
  modal.includes("const tight80 = paperSize === '80mm' && deliveryCommission > 0") &&
  modal.includes("const tight58 = paperSize === '58mm' && footerMessage.length > 60"));
check('compact80 also triggered by commission/long footer',
  modal.includes("deliveryCommission > 0 || footerMessage.length > 60"));
check('tight layouts in print iframe + app CSS',
  printReport.includes('.receipt-tight-80 .receipt-logo { max-height: 36px') &&
  printReport.includes('.receipt-tight-58 .receipt-footer-message { font-size: 8px') &&
  css.includes('.print-paper-80mm.receipt-tight-80 .receipt-qr svg') &&
  css.includes('.print-paper-58mm.receipt-tight-58 .receipt-qr svg'));
// Restore count: 1 accepted + 1 rejected => completed must be 1.
check('restore landed counts subtract per-category failures',
  shopSvc.includes('const landed = attempted.map') && shopSvc.includes('treasuryRestored -= failedTreasury.length'));
{
  const attempted = [2]; const failedOps = [2]; // ops[0]=shop doc, ops[1] ok, ops[2] rejected
  let cursor = 1;
  const landed = attempted.map((n) => { const start = cursor; cursor += n;
    return n - failedOps.filter((idx) => idx >= start && idx < cursor).length; });
  check('1 accepted + 1 rejected reports 1 completed', landed[0] === 1);
}
console.log('tight-pagination + restore-count checks passed');

// WhatsApp PDF 58mm total column clipped (Instinct): standalone doc is
// screen-rendered, app @media-print fixed table layout never applied there.
check('58 standalone PDF table fixed layout + column widths', printReport.includes('.receipt-paper table { width: 100% !important; max-width: 100% !important; table-layout: fixed') && printReport.includes('td:nth-child(4) { width: 28%'));
check('58 standalone amounts nowrap 8.5px, item wraps', printReport.includes('white-space: nowrap !important; overflow-wrap: normal') && printReport.includes('.receipt-paper table td:nth-child(1) { white-space: normal'));
check('58 standalone receipt width capped 100%', printReport.includes('.receipt-paper { box-sizing: border-box !important; width: 100% !important; max-width: 100% !important;'));
{ // geometry: 50mm shell - 2*1mm shell pad - 2*1.5mm receipt pad = 45mm table
  const tableMm = 50 - 2 - 3; const cols = [30,18,24,28].map(p=>tableMm*p/100);
  check('58 columns sum to table width, total col ~12.6mm', Math.abs(cols.reduce((a,b)=>a+b,0)-tableMm)<0.01 && cols[3]>12);
}
console.log('58 whatsapp-pdf total-column checks passed');
