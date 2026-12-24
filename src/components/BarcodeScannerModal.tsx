import { useEffect, useRef, useState } from 'react';
import { Camera, Keyboard, X } from 'lucide-react';
import { normalizeBarcodeDigits } from '../lib/barcodeUtils';

interface BarcodeScannerModalProps {
  title?: string;
  onClose: () => void;
  onDetected: (code: string) => void;
}

interface DetectedBarcodeLike {
  rawValue?: string;
}
interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcodeLike[]>;
}
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

const FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'codabar',
  'qr_code',
];

function cameraErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'تم رفض إذن الكاميرا. اسمح للمتصفح/التطبيق باستخدام الكاميرا من إعدادات المتصفح ثم حاول مرة أخرى، أو اكتب الباركود يدوياً بالأسفل.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'لم يتم العثور على كاميرا متاحة على هذا الجهاز. اكتب الباركود يدوياً بالأسفل.';
  }
  if (name === 'NotReadableError') {
    return 'الكاميرا مستخدمة من تطبيق آخر حالياً. أغلقه وحاول مرة أخرى، أو اكتب الباركود يدوياً.';
  }
  return 'تعذر تشغيل الكاميرا. تحقق من الإذن وحاول مرة أخرى، أو اكتب الباركود يدوياً بالأسفل.';
}

/**
 * Camera barcode scanner: native BarcodeDetector when available
 * (Chrome/Android, installed PWA, Android WebView with camera permission),
 * otherwise @zxing/browser fallback (iOS Safari etc., loaded lazily).
 * Manual entry is always available.
 */
export function BarcodeScannerModal({
  title = 'مسح الباركود بالكاميرا',
  onClose,
  onDetected,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const doneRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [manual, setManual] = useState('');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let zxingControls: { stop: () => void } | null = null;
    let cancelled = false;

    function finish(code: string) {
      const clean = normalizeBarcodeDigits(code).trim();
      if (!clean || doneRef.current) return;
      doneRef.current = true;
      try {
        navigator.vibrate?.(80);
      } catch {
        /* ignore */
      }
      onDetected(clean);
    }

    async function start() {
      if (!window.isSecureContext) {
        setError(
          'الكاميرا تعمل فقط على اتصال آمن (HTTPS). اكتب الباركود يدوياً بالأسفل.',
        );
        setStarting(false);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('هذا المتصفح لا يدعم تشغيل الكاميرا. اكتب الباركود يدوياً بالأسفل.');
        setStarting(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (err) {
        if (!cancelled) {
          setError(cameraErrorMessage(err));
          setStarting(false);
        }
        return;
      }
      if (cancelled || !videoRef.current) return;
      videoRef.current.srcObject = stream;
      try {
        await videoRef.current.play();
      } catch {
        /* autoplay of muted video normally succeeds */
      }
      if (cancelled) return;
      setStarting(false);

      const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
        .BarcodeDetector;
      if (Detector) {
        let detector: BarcodeDetectorLike;
        try {
          detector = new Detector({ formats: FORMATS });
        } catch {
          detector = new Detector();
        }
        const tick = async () => {
          if (cancelled || doneRef.current || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const value = codes.find((c) => c.rawValue)?.rawValue;
            if (value) {
              finish(value);
              return;
            }
          } catch {
            /* frame not ready; keep scanning */
          }
          raf = window.setTimeout(() => void tick(), 180) as unknown as number;
        };
        void tick();
        return;
      }

      // Fallback decoder (iOS Safari / browsers without BarcodeDetector).
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (cancelled || !videoRef.current) return;
        const reader = new BrowserMultiFormatReader();
        zxingControls = await reader.decodeFromVideoElement(videoRef.current, (result) => {
          if (result) finish(result.getText());
        });
      } catch {
        if (!cancelled) {
          setError(
            'تعذر تشغيل قارئ الباركود في هذا المتصفح. اكتب الباركود يدوياً بالأسفل.',
          );
        }
      }
    }

    void start();
    return () => {
      cancelled = true;
      window.clearTimeout(raf);
      try {
        zxingControls?.stop();
      } catch {
        /* ignore */
      }
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/70 flex items-end sm:items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
            <Camera className="w-4 h-4 text-sky-700" />
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative bg-black aspect-[4/3]">
          <video
            ref={videoRef}
            muted
            playsInline
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-x-8 top-1/2 -translate-y-1/2 h-24 border-2 border-emerald-400/90 rounded-xl pointer-events-none" />
          {starting && !error && (
            <p className="absolute inset-x-0 bottom-3 text-center text-xs font-semibold text-white">
              جارٍ تشغيل الكاميرا… اسمح بالإذن إذا طُلب منك.
            </p>
          )}
        </div>

        <div className="p-4 space-y-3">
          {error ? (
            <p role="alert" className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </p>
          ) : (
            <p className="text-xs text-slate-600">
              وجّه الكاميرا إلى الباركود المطبوع على المنتج وسيتم التقاطه تلقائياً.
            </p>
          )}
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              const clean = normalizeBarcodeDigits(manual).trim();
              if (clean && !doneRef.current) {
                doneRef.current = true;
                onDetected(clean);
              }
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Keyboard className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                dir="ltr"
                inputMode="numeric"
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder="أو اكتب الباركود يدوياً"
                aria-label="كتابة الباركود يدوياً"
                className="w-full pr-8 pl-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              تأكيد
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
