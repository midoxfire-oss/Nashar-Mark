import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildPdfFromJpegPages, whatsappTextUrl } from '../src/lib/sharePdf';

// WhatsApp PDF share: wa.me text links only (never whatsapp://, which the
// APK WebView cannot load), PDF generated from the print layout, native
// bridge in the wrapper, Web Share file / download fallbacks in browsers.
let passed = 0;
function check(name: string, ok: boolean) {
  assert.ok(ok, name);
  passed += 1;
  console.log(`ok - ${name}`);
}

// wa.me URL building
check('wa.me https link with encoded text',
  whatsappTextUrl('فاتورة ١٢٣') === `https://wa.me/?text=${encodeURIComponent('فاتورة ١٢٣')}`);
check('international phone kept, punctuation stripped',
  whatsappTextUrl('hi', '+966 50-123 4567').startsWith('https://wa.me/966501234567?'));
check('00 prefix normalised',
  whatsappTextUrl('hi', '00966501234567').startsWith('https://wa.me/966501234567?'));
check('local 05 number dropped (would misroute)',
  whatsappTextUrl('hi', '0501234567').startsWith('https://wa.me/?'));

// No whatsapp:// anywhere in app source (comments in sharePdf excluded)
const srcFiles = fs.readdirSync('src', { recursive: true }) as string[];
const offenders = srcFiles
  .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('sharePdf.ts'))
  .filter((f) => fs.readFileSync(`src/${f}`, 'utf8').includes('whatsapp://'));
check('no whatsapp:// links in app source', offenders.length === 0);
const anchorOffenders = srcFiles
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .filter((f) => /href=\{?`?https:\/\/wa\.me/.test(fs.readFileSync(`src/${f}`, 'utf8')));
check('no target=_blank wa.me anchors (wrapper child WebView trap)', anchorOffenders.length === 0);

// PDF writer: valid structure, thermal + A4 page boxes
const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const pdf = buildPdfFromJpegPages([
  { jpeg: fakeJpeg, widthPx: 550, heightPx: 900, widthPt: (58 / 25.4) * 72, heightPt: 269.6 },
  { jpeg: fakeJpeg, widthPx: 1270, heightPx: 1796, widthPt: 595.28, heightPt: 841.89 },
]);
const text = Buffer.from(pdf).toString('latin1');
check('PDF header + EOF', text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'));
check('58mm MediaBox width', text.includes('/MediaBox [0 0 164.41 269.60]'));
check('A4 MediaBox', text.includes('/MediaBox [0 0 595.28 841.89]'));
check('two pages counted', text.includes('/Count 2'));
check('jpeg streams embedded raw', text.includes('/Filter /DCTDecode'));
// xref offsets point at real objects
const xrefAt = Number(text.match(/startxref\n(\d+)/)?.[1]);
check('startxref points at xref table', text.slice(xrefAt, xrefAt + 4) === 'xref');
const firstOffset = Number(text.slice(xrefAt).split('\n')[3].slice(0, 10));
check('xref offset for object 1 is exact', text.slice(firstOffset, firstOffset + 7) === '1 0 obj');

// Wiring: invoice / reports / statement / Z use the PDF share path
const receipt = fs.readFileSync('src/components/PrintReceiptModal.tsx', 'utf8');
check('invoice WhatsApp shares PDF at selected paper size',
  receipt.includes('sharePrintablePdf(receiptPrintRef.current') && receipt.includes('paperMode: paperSize'));
check('invoice keeps text fallback', receipt.includes('openWhatsAppText(whatsappText'));
const reports = fs.readFileSync('src/components/views/ReportsView.tsx', 'utf8');
check('report WhatsApp shares A4 PDF + text fallback',
  reports.includes('sharePrintablePdf(reportPrintRef.current') && reports.includes('openWhatsAppText(reportSummaryText)'));
const parties = fs.readFileSync('src/components/views/PartiesView.tsx', 'utf8');
check('party statement WhatsApp shares PDF',
  parties.includes('sharePrintablePdf(statementPrintRef.current'));
const share = fs.readFileSync('src/lib/sharePdf.ts', 'utf8');
check('native bridge sharePdf preferred in APK',
  share.includes('bridge.sharePdf(') && share.indexOf('bridge.sharePdf(') < share.indexOf('buildPrintablePdfBlob(source'));
check('Web Share file then download fallback',
  share.includes('canShare') && share.includes("return 'downloaded'"));
check('PDF built from standalone print HTML',
  share.includes('buildStandalonePrintableHtml(source, options, false)'));
check('wrapper navigates main frame for external links',
  share.includes('window.location.assign(url)'));

check('raster retry without images + error code surfaced',
  share.includes('buildPrintablePdfBlob(source, options, true)') &&
  share.includes('lastSharePdfError') && receipt.includes('lastSharePdfError'));
check('missing bridge in wrapper is diagnosed',
  share.includes('bridge missing: update the app'));

check('browser PDF uses html2canvas-pro, no SVG foreignObject taint',
  share.includes("import('html2canvas-pro')") && !share.includes('foreignObject'));
check('wrapper PDF bytes go to native share sheet, not blob download',
  share.includes('bridge.sharePdfBase64(fileName, base64') &&
  share.includes('downloadBridge.saveBase64(fileName, base64)'));
check('ArkWeb bridge detection not typeof-function only',
  share.includes('if (bridge && bridge.sharePdf)'));
check('wrapper waits for injected bridge shim before blob fallback',
  share.includes('waited < 3000') && share.includes('APK 1.1.9+ injects a JS bridge shim'));
console.log(`${passed} passed`);
