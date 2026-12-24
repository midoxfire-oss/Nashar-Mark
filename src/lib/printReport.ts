/**
 * Standalone RTL Arabic report printing & downloadable print-ready HTML utility.
 *
 * Why this exists:
 * 1. Direct `window.print()` on the main app SPA often prints blank pages,
 *    clips scroll containers, keeps sidebar padding, or fails silently on
 *    mobile browsers / older WebViews / complex CSS `:has()` selectors.
 * 2. Printing a self-contained HTML snapshot inside a hidden same-origin iframe
 *    synchronously inside the click handler preserves mobile user-gesture
 *    activation and completely isolates the report from the app shell.
 * 3. When running inside a sandboxed preview iframe (like an editor preview on
 *    mobile Chrome) or a WebView where `print()` is silently blocked, users
 *    can still download a self-contained offline-ready `.html` report with a
 *    built-in Print / Save-as-PDF button (no `window.open` / `window.alert`).
 */

export type PrintPaperMode = 'a4' | '80mm' | '58mm' | 'labels';

export interface PrintDocumentOptions {
  title: string;
  subtitle?: string;
  shopName?: string;
  shopPhone?: string;
  shopAddress?: string;
  paperMode?: PrintPaperMode;
  fileName?: string;
  /** Called if `print()` throws or does not trigger `beforeprint` (e.g. blocked iframe). */
  onPrintFallbackNeeded?: (reason: 'blocked' | 'empty' | 'error') => void;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return cleaned || 'report';
}

/** Collects same-origin stylesheet CSS text without throwing on cross-origin sheets. */
function collectSameOriginCss(): string {
  if (typeof document === 'undefined') return '';
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        chunks.push(rule.cssText);
      }
    } catch {
      // Cross-origin stylesheet (e.g. Google Fonts) — safe to skip.
    }
  }
  return chunks.join('\n');
}

/**
 * Clones a printable DOM element and strips interactive / non-print controls,
 * expands scroll containers, removes dark-mode traps, and reveals `print:block`
 * headers so the snapshot renders cleanly on paper or in a standalone file.
 */
function clonePrintableMarkup(source: HTMLElement): string {
  const clone = source.cloneNode(true) as HTMLElement;

  // Strip non-print controls and active scripts/form inputs
  clone
    .querySelectorAll(
      '.no-print, .print\\:hidden, script, button, iframe, noscript',
    )
    .forEach((node) => node.remove());

  // Reveal elements explicitly intended for print (e.g. `hidden print:block`)
  clone.querySelectorAll('.hidden.print\\:block').forEach((el) => {
    el.classList.remove('hidden');
    el.classList.add('mersaa-force-block');
  });

  // Ensure scrollable table wrappers never clip columns/rows
  clone
    .querySelectorAll('.overflow-x-auto, .overflow-y-auto, .overflow-hidden, .max-h-72, .max-h-\\[85vh\\]')
    .forEach((el) => {
      if (el instanceof HTMLElement) {
        el.style.overflow = 'visible';
        el.style.maxHeight = 'none';
      }
    });

  // Clean outer wrapper spacing/shadows
  clone.classList.remove('print-only', 'my-auto', 'shadow-2xl', 'shadow-sm', 'rounded-xl', 'border');
  clone.style.margin = '0';
  clone.style.width = '100%';
  clone.style.maxWidth = '100%';
  clone.style.maxHeight = 'none';
  clone.style.overflow = 'visible';
  clone.style.boxShadow = 'none';
  clone.style.borderRadius = '0';
  clone.style.background = '#ffffff';

  return clone.outerHTML;
}

function buildPaperCss(paperMode: PrintPaperMode): string {
  const pageSizeRule =
    paperMode === '80mm'
      ? '@page { size: 80mm auto; margin: 0; }'
      : paperMode === '58mm'
        ? '@page { size: 58mm auto; margin: 0; }'
        : '@page { size: A4 portrait; margin: 8mm; }';

  const bodyWidthCss =
    paperMode === '80mm'
      ? 'max-width: 74mm; margin: 0 auto; font-size: 11px; padding: 2mm;'
      : paperMode === '58mm'
        ? 'max-width: 50mm; margin: 0 auto; font-size: 9.5px; padding: 1mm;'
        : 'max-width: 210mm; margin: 0 auto; font-size: 12px; padding: 6mm;';

  return `
    ${pageSizeRule}
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #0f172a !important;
      direction: rtl;
      font-family: 'Cairo', 'Tajawal', 'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif;
      color-scheme: light !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      height: auto !important;
      overflow: visible !important;
    }
    .mersaa-doc-shell {
      ${bodyWidthCss}
      background: #ffffff !important;
      color: #0f172a !important;
    }
    .mersaa-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 16px;
      background: #0f172a;
      color: #ffffff;
      border-bottom: 1px solid #334155;
      font-size: 13px;
    }
    .mersaa-toolbar-btn {
      background: #0284c7;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 8px 16px;
      font-family: inherit;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }
    .mersaa-force-block {
      display: block !important;
    }
    .mersaa-doc-shell .no-print,
    .mersaa-doc-shell .print\\:hidden {
      display: none !important;
    }
    .mersaa-doc-shell .overflow-x-auto,
    .mersaa-doc-shell .overflow-y-auto,
    .mersaa-doc-shell .overflow-hidden {
      overflow: visible !important;
      max-height: none !important;
    }
    .mersaa-doc-shell .bg-white,
    .mersaa-doc-shell .bg-slate-50 {
      background-color: #ffffff !important;
    }
    .mersaa-doc-shell .text-slate-900,
    .mersaa-doc-shell .text-slate-800,
    .mersaa-doc-shell .text-slate-700,
    .mersaa-doc-shell .text-slate-600 {
      color: #0f172a !important;
    }
    .mersaa-doc-shell .text-slate-500 {
      color: #475569 !important;
    }
    /* Crisp fallback table styling (always works even offline without app CSS) */
    .mersaa-doc-shell table {
      width: 100% !important;
      border-collapse: collapse !important;
      margin-top: 4px;
    }
    .mersaa-doc-shell thead { display: table-header-group; }
    .mersaa-doc-shell tfoot { display: table-row-group; }
    .mersaa-doc-shell tr { break-inside: avoid; page-break-inside: avoid; }
    ${
      paperMode === 'a4'
        ? `
    .mersaa-doc-shell table th,
    .mersaa-doc-shell table td {
      padding: 5px 6px !important;
      font-size: 10px !important;
      white-space: normal !important;
      word-break: break-word !important;
      border-bottom: 1px solid #cbd5e1 !important;
    }
    .mersaa-doc-shell table thead th {
      background-color: #f1f5f9 !important;
      font-weight: 700 !important;
      border-top: 1px solid #94a3b8 !important;
      border-bottom: 1.5px solid #64748b !important;
    }
    .mersaa-doc-shell .grid {
      display: grid;
      gap: 8px;
    }
    .mersaa-doc-shell .print\\:grid-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
    .mersaa-doc-shell .print\\:grid-cols-5 { grid-template-columns: repeat(5, minmax(0, 1fr)) !important; }
        `
        : ''
    }
    ${
      paperMode === 'labels'
        ? `
    .mersaa-doc-shell .print-labels-grid {
      display: grid !important;
      grid-template-columns: repeat(3, 1fr) !important;
      gap: 4mm !important;
      width: 100% !important;
    }
    .mersaa-doc-shell .print-label-card {
      border: 1px dashed #64748b !important;
      padding: 3mm !important;
      break-inside: avoid !important;
      text-align: center !important;
    }
        `
        : ''
    }

    ${
      paperMode === '80mm'
        ? `
    /* 80mm logo+menu QR: compact like 58 so notes/footer stay on sheet 1. */
    .mersaa-doc-shell .receipt-compact-80 { padding: 2mm !important; }
    .mersaa-doc-shell .receipt-compact-80 > * + * { margin-top: 6px !important; }
    .mersaa-doc-shell .receipt-compact-80 .receipt-header { padding-bottom: 6px !important; }
    .mersaa-doc-shell .receipt-compact-80 .receipt-logo { max-height: 48px !important; max-width: 160px !important; margin-bottom: 2px !important; }
    .mersaa-doc-shell .receipt-compact-80 .receipt-qr { padding-top: 4px !important; }
    .mersaa-doc-shell .receipt-compact-80 .receipt-qr svg { width: 96px !important; height: 96px !important; }
    .mersaa-doc-shell .receipt-compact-80 .receipt-menu-qr svg { width: 48px !important; height: 48px !important; }
    .mersaa-doc-shell .receipt-compact-80 .receipt-notes,
    .mersaa-doc-shell .receipt-compact-80 .receipt-totals { padding-top: 4px !important; }
    .mersaa-doc-shell .receipt-compact-80 .receipt-footer { padding-top: 4px !important; line-height: 1.3 !important; }
    .mersaa-doc-shell .receipt-footer-message,
    .mersaa-doc-shell .receipt-notes { overflow-wrap: anywhere !important; word-break: break-word !important; }
    /* Commission adds two totals lines: tighten further so notes/QR/footer
       stay on sheet 1 at 80x220 (Instinct retest still paginated). */
    .mersaa-doc-shell .receipt-tight-80 { padding: 1.5mm !important; }
    .mersaa-doc-shell .receipt-tight-80 > * + * { margin-top: 4px !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-header { padding-bottom: 2px !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-header h2 { font-size: 16px !important; line-height: 1.25 !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-logo { max-height: 36px !important; max-width: 130px !important; margin-bottom: 0 !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-info { padding: 6px !important; gap: 4px !important; }
    .mersaa-doc-shell .receipt-tight-80 table th,
    .mersaa-doc-shell .receipt-tight-80 table td { padding-top: 4px !important; padding-bottom: 4px !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-totals { padding-top: 2px !important; line-height: 1.3 !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-commission { padding-top: 2px !important; margin-top: 2px !important; line-height: 1.3 !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-commission > * + * { margin-top: 0 !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-notes { padding-top: 2px !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-qr { padding-top: 2px !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-qr svg { width: 80px !important; height: 80px !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-menu-qr svg { width: 40px !important; height: 40px !important; }
    .mersaa-doc-shell .receipt-tight-80 .receipt-footer { padding-top: 2px !important; line-height: 1.25 !important; }
        `
        : ''
    }
    ${
      paperMode === '58mm' || paperMode === '80mm'
        ? `
    /* Thermal roll is continuous: keep totals/QR/footer from orphaning onto a
       second sheet when a desktop driver paginates with a fixed paper height. */
    .mersaa-doc-shell .receipt-totals,
    .mersaa-doc-shell .receipt-notes,
    .mersaa-doc-shell .receipt-qr,
    .mersaa-doc-shell .receipt-footer {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    .mersaa-doc-shell .receipt-footer {
      break-before: avoid !important;
      page-break-before: avoid !important;
    }
    ${
      paperMode === '58mm'
        ? `
    /* Standalone PDF/print doc is screen-rendered (html2canvas/native), so
       app @media-print table rules do not apply here: without fixed layout
       nowrap amounts push the RTL total column off the left edge at 58mm. */
    .mersaa-doc-shell .receipt-paper { box-sizing: border-box !important; width: 100% !important; max-width: 100% !important; padding: 1.5mm !important; }
    .mersaa-doc-shell .receipt-paper table { width: 100% !important; max-width: 100% !important; table-layout: fixed !important; border-collapse: collapse !important; }
    .mersaa-doc-shell .receipt-paper table th:nth-child(1), .mersaa-doc-shell .receipt-paper table td:nth-child(1) { width: 30% !important; }
    .mersaa-doc-shell .receipt-paper table th:nth-child(2), .mersaa-doc-shell .receipt-paper table td:nth-child(2) { width: 18% !important; }
    .mersaa-doc-shell .receipt-paper table th:nth-child(3), .mersaa-doc-shell .receipt-paper table td:nth-child(3) { width: 24% !important; }
    .mersaa-doc-shell .receipt-paper table th:nth-child(4), .mersaa-doc-shell .receipt-paper table td:nth-child(4) { width: 28% !important; }
    .mersaa-doc-shell .receipt-paper table th, .mersaa-doc-shell .receipt-paper table td { padding: 2px 1px !important; font-size: 9px !important; overflow-wrap: break-word !important; word-break: break-word !important; }
    .mersaa-doc-shell .receipt-paper table td:nth-child(1) { white-space: normal !important; }
    .mersaa-doc-shell .receipt-paper table th:nth-child(2), .mersaa-doc-shell .receipt-paper table th:nth-child(3), .mersaa-doc-shell .receipt-paper table th:nth-child(4),
    .mersaa-doc-shell .receipt-paper table td:nth-child(2), .mersaa-doc-shell .receipt-paper table td:nth-child(3), .mersaa-doc-shell .receipt-paper table td:nth-child(4) { white-space: nowrap !important; overflow-wrap: normal !important; word-break: normal !important; font-size: 8.5px !important; }
    .mersaa-doc-shell .receipt-paper > * + * { margin-top: 4px !important; }
    .mersaa-doc-shell .receipt-header { padding-bottom: 4px !important; }
    .mersaa-doc-shell .receipt-logo { max-height: 32px !important; max-width: 100px !important; margin-bottom: 2px !important; }
    .mersaa-doc-shell .receipt-totals { padding-top: 4px !important; }
    .mersaa-doc-shell .receipt-notes { padding-top: 4px !important; }
    .mersaa-doc-shell .receipt-qr { padding-top: 4px !important; }
    .mersaa-doc-shell .receipt-qr svg { width: 88px !important; height: 88px !important; }
    .mersaa-doc-shell .receipt-footer {
      padding-top: 4px !important;
      font-size: 10px !important;
      line-height: 1.4 !important;
    }
    /* Logo + menu QR together: reclaim the extra sheet height. */
    .mersaa-doc-shell .receipt-compact-both { padding: 1mm !important; }
    .mersaa-doc-shell .receipt-compact-both > * + * { margin-top: 2px !important; }
    .mersaa-doc-shell .receipt-compact-both .receipt-logo { max-height: 24px !important; max-width: 80px !important; margin-bottom: 0 !important; }
    .mersaa-doc-shell .receipt-compact-both .receipt-header { padding-bottom: 2px !important; }
    .mersaa-doc-shell .receipt-compact-both .receipt-qr { padding-top: 2px !important; }
    .mersaa-doc-shell .receipt-compact-both .receipt-qr svg { width: 72px !important; height: 72px !important; }
    .mersaa-doc-shell .receipt-compact-both .receipt-menu-qr svg { width: 40px !important; height: 40px !important; }
    .mersaa-doc-shell .receipt-compact-both .receipt-notes,
    .mersaa-doc-shell .receipt-compact-both .receipt-totals { padding-top: 2px !important; }
    .mersaa-doc-shell .receipt-compact-both .receipt-footer { padding-top: 2px !important; line-height: 1.25 !important; }
    .mersaa-doc-shell .receipt-footer-message { font-size: 9px !important; line-height: 1.2 !important; overflow-wrap: anywhere !important; word-break: break-word !important; }
    .mersaa-doc-shell .receipt-notes { overflow-wrap: anywhere !important; word-break: break-word !important; }
    .mersaa-doc-shell .receipt-commission { padding-top: 2px !important; margin-top: 2px !important; font-size: 9.5px !important; line-height: 1.25 !important; }
    .mersaa-doc-shell .receipt-commission > * + * { margin-top: 0 !important; }
    .mersaa-doc-shell .receipt-notes { font-size: 10px !important; line-height: 1.3 !important; }
    /* Long (esp. unspaced) footer wraps to extra lines: reclaim height from
       logo/QRs/info box/table so all four logo/QR states stay one sheet. */
    .mersaa-doc-shell .receipt-tight-58 > * + * { margin-top: 2px !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-header { padding-bottom: 2px !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-header h2 { font-size: 15px !important; line-height: 1.25 !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-logo { max-height: 20px !important; max-width: 80px !important; margin-bottom: 0 !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-info { padding: 4px !important; gap: 2px !important; }
    .mersaa-doc-shell .receipt-tight-58 table th,
    .mersaa-doc-shell .receipt-tight-58 table td { padding-top: 2px !important; padding-bottom: 2px !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-totals { padding-top: 2px !important; line-height: 1.25 !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-notes { font-size: 9px !important; line-height: 1.25 !important; padding-top: 2px !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-qr { padding-top: 2px !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-qr svg { width: 60px !important; height: 60px !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-menu-qr svg { width: 36px !important; height: 36px !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-footer { padding-top: 2px !important; line-height: 1.2 !important; }
    .mersaa-doc-shell .receipt-tight-58 .receipt-footer-message { font-size: 8px !important; line-height: 1.15 !important; }
        `
        : ''
    }
        `
        : ''
    }
    .mersaa-fallback-header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    @media print {
      .mersaa-toolbar { display: none !important; }
      .mersaa-doc-shell { padding: 0 !important; max-width: 100% !important; }
    }
  `;
}

/**
 * Generates a complete self-contained RTL Arabic HTML document suitable for
 * either hidden-iframe printing or downloading as a standalone printable file.
 */
export function buildStandalonePrintableHtml(
  source: HTMLElement,
  options: PrintDocumentOptions,
  includeToolbar = false,
): string {
  const paperMode = options.paperMode || 'a4';
  const appCss = collectSameOriginCss();
  const bodyHtml = clonePrintableMarkup(source);
  const safeTitle = escapeHtml(options.title || 'تقرير للطباعة');
  const hasExistingHeader = bodyHtml.includes('mersaa-force-block');

  const headerHtml =
    paperMode === 'a4' && !hasExistingHeader && (options.shopName || options.title)
      ? `<div class="mersaa-fallback-header">
          <div>
            <div style="font-size:16px;font-weight:700;">${escapeHtml(options.shopName ? `${options.shopName} — ${options.title}` : options.title)}</div>
            ${options.subtitle ? `<div style="font-size:11px;color:#475569;margin-top:2px;">${escapeHtml(options.subtitle)}</div>` : ''}
          </div>
          <div style="font-size:11px;color:#475569;text-align:left;">
            ${options.shopPhone ? `<div>${escapeHtml(options.shopPhone)}</div>` : ''}
            ${options.shopAddress ? `<div>${escapeHtml(options.shopAddress)}</div>` : ''}
          </div>
        </div>`
      : '';

  const toolbarHtml = includeToolbar
    ? `<div class="mersaa-toolbar">
        <div>
          <strong>${safeTitle}</strong>
          <div style="font-size:11px;color:#cbd5e1;margin-top:2px;">اضغط الزر لطباعة التقرير أو اختيار «حفظ كـ PDF» من نافذة الطباعة</div>
        </div>
        <button type="button" class="mersaa-toolbar-btn" onclick="window.print()">طباعة / حفظ كـ PDF</button>
      </div>`
    : '';

  return `<!doctype html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
    <style>${appCss}</style>
    <style>${buildPaperCss(paperMode)}</style>
  </head>
  <body class="mersaa-print-doc">
    ${toolbarHtml}
    <div class="mersaa-doc-shell">
      ${headerHtml}
      ${bodyHtml}
    </div>
  </body>
</html>`;
}

/**
 * Checks whether the current page is running inside an iframe (e.g. preview pane).
 */
export function isRunningInIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Prints an element cleanly via a hidden same-origin iframe, invoked
 * synchronously inside the user's click gesture so mobile browsers allow it.
 * If printing fails or appears blocked by an iframe sandbox, calls
 * `onPrintFallbackNeeded` so the UI can guide the user to the HTML/PDF download.
 */
export function printReportElement(
  source: HTMLElement | null | undefined,
  options: PrintDocumentOptions,
): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  if (!source) {
    options.onPrintFallbackNeeded?.('empty');
    return false;
  }

  // Marsaa Android wrapper (APK 1.1.5+): a hidden iframe's win.print() is a
  // no-op in Android WebView, and the wrapper's whole-page print would print
  // the app shell, not this document. Hand the standalone HTML to the native
  // bridge, which renders it in its own WebView for the print framework.
  const bridge = (
    window as Window & {
      MarsaaAndroid?: { printHtml?: (html: string, title: string) => void };
    }
  ).MarsaaAndroid;
  if (bridge && typeof bridge.printHtml === 'function') {
    try {
      bridge.printHtml(
        buildStandalonePrintableHtml(source, options, false),
        options.title || 'Marsaa',
      );
      return true;
    } catch {
      options.onPrintFallbackNeeded?.('error');
      return false;
    }
  }
  if (/MarsaaAndroid\//.test(navigator.userAgent)) {
    // Older wrapper without printHtml: iframe print silently does nothing,
    // so go straight to the caller's download fallback instead.
    options.onPrintFallbackNeeded?.('blocked');
    return false;
  }

  let iframe: HTMLIFrameElement | null = null;
  let printEventFired = false;

  try {
    const html = buildStandalonePrintableHtml(source, options, false);

    // Reuse clean off-screen iframe (never display:none — Safari/Firefox print blank)
    iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('title', options.title || 'طباعة');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    const doc = iframe.contentDocument || win?.document;
    if (!win || !doc) {
      throw new Error('PRINT_IFRAME_UNAVAILABLE');
    }

    doc.open();
    doc.write(html);
    doc.close();

    win.addEventListener('beforeprint', () => {
      printEventFired = true;
    });

    // Call synchronously inside the user click gesture!
    win.focus();
    win.print();

    const frameToClean = iframe;
    // Detect silently blocked print inside preview iframes / restricted WebViews
    window.setTimeout(() => {
      if (!printEventFired && isRunningInIframe()) {
        options.onPrintFallbackNeeded?.('blocked');
      }
      // Clean up after the print dialog has been given time to snapshot
      window.setTimeout(() => {
        try {
          frameToClean.remove();
        } catch {
          // ignore
        }
      }, 60000);
    }, 550);

    return true;
  } catch {
    try {
      iframe?.remove();
    } catch {
      // ignore
    }
    options.onPrintFallbackNeeded?.('error');
    return false;
  }
}

/**
 * Downloads a self-contained printable `.html` file (works offline & inside
 * sandboxed preview iframes where `window.print()` is blocked).
 */
export function downloadPrintableHtml(
  source: HTMLElement | null | undefined,
  options: PrintDocumentOptions,
): boolean {
  if (typeof document === 'undefined' || !source) return false;
  try {
    const html = buildStandalonePrintableHtml(source, options, true);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = sanitizeFileName(options.fileName || options.title || 'report');
    a.download = baseName.endsWith('.html') ? baseName : `${baseName}.html`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  } catch {
    return false;
  }
}
