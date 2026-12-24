/**
 * Share an invoice/report as a PDF that looks like the print layout.
 *
 * WhatsApp cannot receive an attachment through a wa.me link (text only),
 * and inside the Android wrapper wa.me redirects to whatsapp:// which the
 * WebView cannot load (ERR_UNKNOWN_URL_SCHEME). So the WhatsApp buttons
 * share a real PDF file instead:
 *  - APK 1.1.6+: MarsaaAndroid.sharePdf renders the standalone print HTML
 *    with the Android print framework (identical to printHtml) and opens
 *    the system share sheet, where WhatsApp receives the PDF.
 *  - Phone/desktop browser: the print HTML is rasterised at the selected
 *    paper width (58/80/A4) and wrapped in a PDF, then sent through the
 *    Web Share API (WhatsApp appears there) when file sharing is allowed.
 *  - Fallback: download the PDF (the wrapper's download listener saves it
 *    to Downloads) so it can be attached in WhatsApp manually; the wa.me
 *    text link stays as a last-resort text-only route.
 */
import {
  buildStandalonePrintableHtml,
  type PrintDocumentOptions,
  type PrintPaperMode,
} from './printReport';

export interface SharePdfOptions extends PrintDocumentOptions {
  /** Short caption sent alongside the PDF / used by the text fallback. */
  text?: string;
}

export type SharePdfOutcome = 'native' | 'shared' | 'downloaded' | 'cancelled' | 'failed';

/** Last failure code, shown in the hint so a screenshot diagnoses it. */
export let lastSharePdfError = '';

const PAPER_WIDTH_MM: Record<PrintPaperMode, number> = {
  '58mm': 58,
  '80mm': 80,
  a4: 210,
  labels: 210,
};

/** https wa.me link only — never whatsapp:// (WebViews cannot load it). */
export function whatsappTextUrl(text: string, phone?: string): string {
  // wa.me needs an international number; a local 05… number would misroute,
  // so drop it and let WhatsApp ask for the recipient.
  const raw = (phone || '').replace(/\D/g, '');
  const digits = raw.startsWith('00') ? raw.slice(2) : raw.startsWith('0') ? '' : raw;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * Open the wa.me text fallback. Inside the wrapper navigate the main frame
 * so shouldOverrideUrlLoading hands it to WhatsApp; target=_blank would
 * load wa.me in a child WebView whose whatsapp:// redirect errors out on
 * older wrappers.
 */
export function openWhatsAppText(text: string, phone?: string): void {
  openExternalUrl(whatsappTextUrl(text, phone));
}

/** External links (wa.me, mailto:) must not load in a wrapper child WebView. */
export function openExternalUrl(url: string): void {
  if (/MarsaaAndroid\//.test(navigator.userAgent)) {
    window.location.assign(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function pdfFileName(options: PrintDocumentOptions): string {
  const base = (options.fileName || options.title || 'marsaa')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return `${base || 'marsaa'}.pdf`;
}

export interface PdfJpegPage {
  jpeg: Uint8Array;
  widthPx: number;
  heightPx: number;
  widthPt: number;
  heightPt: number;
}

/** Minimal PDF writer: one full-page JPEG per page (DCTDecode). */
export function buildPdfFromJpegPages(pages: PdfJpegPage[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: () => void) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    body();
    push('\nendobj\n');
  };

  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const pageIds = pages.map((_, i) => 3 + i * 3);
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2, () =>
    push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`),
  );
  pages.forEach((page, i) => {
    const pageId = pageIds[i];
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const w = page.widthPt.toFixed(2);
    const h = page.heightPt.toFixed(2);
    object(pageId, () =>
      push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
          `/Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
      ),
    );
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im${i} Do Q`;
    object(contentId, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    object(imageId, () => {
      push(
        `<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
      );
      push(page.jpeg);
      push('\nendstream');
    });
  });
  const xrefAt = length;
  const count = 3 + pages.length * 3;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) {
    push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

async function inlineImages(doc: Document, strip = false): Promise<void> {
  if (strip) { doc.querySelectorAll('img').forEach((i) => i.removeAttribute('src')); return; }
  // SVG-as-image cannot load external resources, so inline <img> sources
  // (shop logo) as data URLs when fetchable; failures keep the original.
  await Promise.all(
    Array.from(doc.images).map(async (img) => {
      const src = img.getAttribute('src') || '';
      if (!src || src.startsWith('data:')) return;
      try {
        const blob = await (await fetch(src)).blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        img.setAttribute('src', dataUrl);
      } catch {
        // keep original src; the logo may be omitted from the raster
      }
    }),
  );
}

/**
 * Rasterise the standalone print document at the selected paper width.
 * Browser text shaping (Arabic ligatures/RTL) is preserved because the
 * browser itself renders the exact print HTML into the image.
 */
export async function buildPrintablePdfBlob(
  source: HTMLElement,
  options: PrintDocumentOptions,
  stripImages = false,
): Promise<Blob> {
  const paperMode = options.paperMode || 'a4';
  const widthMm = PAPER_WIDTH_MM[paperMode];
  const widthPx = Math.round((widthMm / 25.4) * 96);
  const html = buildStandalonePrintableHtml(source, options, false);

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText =
    `position:fixed;left:-10000px;top:0;width:${widthPx}px;height:100px;border:0;opacity:0;pointer-events:none;`;
  document.body.appendChild(iframe);
  try {
    const loaded = new Promise<void>((resolve) => {
      iframe.onload = () => resolve();
      window.setTimeout(resolve, 4000);
    });
    iframe.srcdoc = html;
    await loaded;
    const doc = iframe.contentDocument;
    if (!doc?.documentElement) throw new Error('PDF_RENDER_UNAVAILABLE');
    await Promise.race([
      doc.fonts?.ready ?? Promise.resolve(),
      new Promise((resolve) => window.setTimeout(resolve, 1500)),
    ]);
    await inlineImages(doc, stripImages);
    const shell = doc.querySelector('.mersaa-doc-shell') as HTMLElement | null;
    const heightPx = Math.max(
      200,
      Math.ceil(shell?.scrollHeight || doc.documentElement.scrollHeight),
    );

    // html2canvas-pro renders the print DOM directly. The previous
    // SVG raster taints the canvas in browsers/ArkWeb
    // (external fonts/images), so toBlob threw at every paper size.
    const target = (shell || doc.body) as HTMLElement;
    const { default: html2canvas } = await import('html2canvas-pro');
    const scale = paperMode === 'a4' ? 1.6 : 2.5;
    const canvas = await html2canvas(target, {
      scale,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      width: widthPx,
      windowWidth: widthPx,
    });
    const pageHeightPx =
      paperMode === 'a4' || paperMode === 'labels'
        ? Math.round(canvas.width * (297 / 210))
        : Math.min(canvas.height, 6000);
    const widthPt = (widthMm / 25.4) * 72;
    const pages: PdfJpegPage[] = [];
    for (let y = 0; y < canvas.height; y += pageHeightPx) {
      const sliceH = Math.min(pageHeightPx, canvas.height - y);
      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = sliceH;
      const sctx = slice.getContext('2d');
      if (!sctx) throw new Error('PDF_CANVAS_UNAVAILABLE');
      sctx.fillStyle = '#ffffff';
      sctx.fillRect(0, 0, slice.width, sliceH);
      sctx.drawImage(canvas, 0, y, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
      const jpegBlob = await new Promise<Blob | null>((resolve) =>
        slice.toBlob(resolve, 'image/jpeg', 0.92),
      );
      if (!jpegBlob) throw new Error('PDF_ENCODE_FAILED');
      pages.push({
        jpeg: new Uint8Array(await jpegBlob.arrayBuffer()),
        widthPx: slice.width,
        heightPx: sliceH,
        widthPt,
        heightPt: (sliceH / canvas.width) * widthPt,
      });
    }
    return new Blob([buildPdfFromJpegPages(pages) as BlobPart], { type: 'application/pdf' });
  } finally {
    iframe.remove();
  }
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return dataUrl.split(',')[1] || '';
}

/**
 * Share the printable element as PDF: native bridge in the APK, Web Share
 * file in browsers, PDF download as fallback. Never throws.
 */
export async function sharePrintablePdf(
  source: HTMLElement | null | undefined,
  options: SharePdfOptions,
): Promise<SharePdfOutcome> {
  if (!source || typeof document === 'undefined') return 'failed';
  const fileName = pdfFileName(options);
  type BridgeWindow = Window & {
      MarsaaAndroid?: {
        sharePdf?: (html: string, title: string, fileName: string, text: string) => void;
        sharePdfBase64?: (fileName: string, base64: string, text: string) => void;
      };
      MarsaaDownload?: {
        saveBase64?: (fileName: string, base64: string) => void;
      };
    };
  let bridge = (window as BridgeWindow).MarsaaAndroid;
  let downloadBridge = (window as BridgeWindow).MarsaaDownload;
  const inWrapper = /MarsaaAndroid\//.test(navigator.userAgent);
  if (inWrapper && !bridge?.sharePdf) {
    // APK 1.1.9+ injects a JS bridge shim (ArkWeb never exposes the
    // native interface objects); it lands on page-finish/progress, so
    // give it a moment before falling back to the blob download that
    // never reaches Downloads inside the wrapper.
    for (let waited = 0; waited < 3000 && !bridge?.sharePdf; waited += 100) {
      await new Promise((resolve) => window.setTimeout(resolve, 100));
      bridge = (window as BridgeWindow).MarsaaAndroid;
      downloadBridge = (window as BridgeWindow).MarsaaDownload;
    }
    if (!bridge?.sharePdf) {
      lastSharePdfError = 'bridge missing: update the app';
    }
  }
  // ArkWeb bridge methods are not always typeof 'function'; presence +
  // try/catch is the reliable detection.
  if (bridge && bridge.sharePdf) {
    try {
      bridge.sharePdf(
        buildStandalonePrintableHtml(source, options, false),
        options.title || 'Marsaa',
        fileName,
        options.text || '',
      );
      return 'native';
    } catch {
      // fall through to the web routes below
    }
  }
  try {
    let blob: Blob;
    try {
      blob = await buildPrintablePdfBlob(source, options);
    } catch (firstErr) {
      // ArkWeb can refuse the SVG raster when the logo image is present;
      // retry without images before giving up to the text fallback.
      lastSharePdfError = firstErr instanceof Error ? firstErr.message : 'PDF_FAILED';
      blob = await buildPrintablePdfBlob(source, options, true);
    }
    const file = new File([blob], fileName, { type: 'application/pdf' });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
    };
    if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: options.title, text: options.text });
        return 'shared';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
        // share rejected (e.g. gesture expired while rendering): download
      }
    }
    if (inWrapper) {
      // Inside the APK a blob download may never land in Downloads
      // (scoped storage). Hand the bytes to the native bridge instead:
      // share sheet (WhatsApp) first, MediaStore Downloads fallback.
      const base64 = await blobToBase64(blob);
      if (bridge?.sharePdfBase64) {
        try {
          bridge.sharePdfBase64(fileName, base64, options.text || '');
          return 'native';
        } catch { /* fall through */ }
      }
      if (downloadBridge?.saveBase64) {
        try {
          downloadBridge.saveBase64(fileName, base64);
          return 'downloaded';
        } catch { /* fall through */ }
      }
    }
    downloadBlob(blob, fileName);
    return 'downloaded';
  } catch (err) {
    lastSharePdfError = err instanceof Error ? err.message : 'PDF_FAILED';
    if (/MarsaaAndroid\//.test(navigator.userAgent) && !bridge) {
      lastSharePdfError += ' (bridge missing: update the app)';
    }
    return 'failed';
  }
}
