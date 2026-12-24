import { useState } from 'react';
import { Download, Monitor, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  async function handleClick() {
    if (isInstallable) {
      const ok = await install();
      if (!ok) {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title={compact ? 'تثبيت التطبيق (كمبيوتر / أندرويد)' : undefined}
        aria-label={compact ? 'تثبيت التطبيق' : undefined}
        className={`w-full flex items-center ${
          compact ? 'justify-center px-0 py-2' : 'gap-3 px-3.5 py-2'
        } rounded-lg text-xs font-medium text-[var(--sb-install-text)] bg-[var(--sb-install-bg)] hover:bg-[var(--sb-install-hover)] transition-colors cursor-pointer whitespace-nowrap`}
      >
        <Download className="w-4 h-4 shrink-0" />
        {!compact && <span className="truncate">تثبيت التطبيق (كمبيوتر / أندرويد)</span>}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 text-slate-900"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-sky-700" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  تثبيت البرنامج على الهاتف أو الكمبيوتر
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs leading-relaxed text-slate-700">
              {isIOS ? (
                <div className="space-y-2">
                  <p className="font-semibold text-slate-900">التثبيت على iPhone / iPad:</p>
                  <p>1. افتح التطبيق في متصفح Safari واضغط على زر المشاركة (Share).</p>
                  <p>2. اختر &quot;إضافة إلى الشاشة الرئيسية&quot; (Add to Home Screen).</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p>
                    يعمل التطبيق كتطبيق مستقل (PWA) على هواتف <strong>أندرويد</strong> وأجهزة{' '}
                    <strong>Windows</strong> بدون إنترنت:
                  </p>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
                    <p>
                      <strong>على هاتف أندرويد:</strong> افتح رابط التطبيق في{' '}
                      <strong>Google Chrome</strong>، ثم اضغط قائمة المتصفح (⋮) واختر{' '}
                      <strong>تثبيت التطبيق</strong> أو <strong>إضافة إلى الشاشة الرئيسية</strong>.
                    </p>
                    <p>
                      <strong>على الكمبيوتر:</strong> من شريط العنوان في Chrome أو Edge اضغط أيقونة{' '}
                      <strong>التثبيت</strong> ليعمل في نافذة مستقلة.
                    </p>
                    <p>
                      <strong>للرفع على Google Play:</strong> التطبيق مهيأ بمعايير TWA؛ بعد نشر
                      الرابط العام يمكنك تحويله مباشرة إلى حزمة <strong>AAB</strong> عبر موقع{' '}
                      <strong>PWABuilder</strong> أو Android Studio ورفعه على حساب Google Play
                      Console.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                >
                  فهمت
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
