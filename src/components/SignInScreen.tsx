import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Clock,
  HardDrive,
  KeyRound,
  Lock,
  ReceiptText,
  UtensilsCrossed,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { MersaaLogo } from './MersaaLogo';
import { BUSINESS_TYPE_LIST } from '../lib/businessTypes';
import { formatAllowedActivitiesLabel } from '../lib/licenseActivity';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { LOCAL_WARNING_SEEN_KEY } from '../lib/backupUtils';
import { signInWithGoogle } from '../lib/firebase';
import type { LicenseStatusResponse } from '../services/licenseService';

interface SignInScreenProps {
  onEnterLocalMode: () => void;
  licenseStatus?: LicenseStatusResponse | null;
  onLockLicense?: () => void;
  onUpgradeLicense?: () => void;
}

export function mapGoogleSignInError(err: unknown): { code: string; message: string } {
  const rawCode = (err as { code?: unknown } | null)?.code;
  const msg = err instanceof Error ? err.message : '';
  const code =
    typeof rawCode === 'string' && rawCode.trim()
      ? rawCode.trim().slice(0, 64)
      : (() => {
          const match = msg.match(/auth\/[a-z0-9-]+/i);
          return match ? match[0].toLowerCase() : 'unknown';
        })();

  if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
    return { code, message: 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.' };
  }
  if (code === 'auth/cancelled-popup-request') {
    return { code, message: 'تم إلغاء محاولة تسجيل الدخول بسبب فتح نافذة أخرى. حاول مرة واحدة بهدوء.' };
  }
  if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
    return {
      code,
      message:
        'تسجيل الدخول السحابي غير مفعّل على هذا الرابط حالياً. يمكنك استخدام الرابط المنشور الرسمي أو العمل محلياً فوراً بدون تسجيل.',
    };
  }
  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/web-storage-unsupported' ||
    msg.includes('popup-blocked') ||
    msg.includes('operation-not-supported') ||
    msg.includes('auth/web-storage-unsupported')
  ) {
    return {
      code,
      message:
        'نافذة تسجيل الدخول محجوبة داخل هذا التطبيق. افتح الرابط عبر Chrome أو صدّر نسخة (.json) من جهازك القديم واستعدها هنا.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: `تعذر الاتصال بخدمة تسجيل الدخول (رمز: ${code}). تحقق من الإنترنت وحاول مجدداً أو اعمل محلياً.`,
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      code,
      message: `تم إيقاف المحاولات مؤقتاً لكثرتها (رمز: ${code}). انتظر قليلاً ثم حاول مجدداً.`,
    };
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return {
      code,
      message: `هذا البريد مرتبط بطريقة دخول أخرى (رمز: ${code}). استخدم نفس الطريقة الأصلية.`,
    };
  }
  const codeHint = code && code !== 'unknown' ? ` (رمز: ${code})` : '';
  return {
    code,
    message: `حدث خطأ أثناء تسجيل الدخول${codeHint}. يمكنك المحاولة مجدداً أو العمل محلياً بدون إنترنت.`,
  };
}

export function SignInScreen({
  onEnterLocalMode,
  licenseStatus,
  onLockLicense,
  onUpgradeLicense,
}: SignInScreenProps) {
  const isOnline = useOnlineStatus();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [showLocalWarning, setShowLocalWarning] = useState(false);

  function handleLocalModeClick() {
    try {
      if (localStorage.getItem(LOCAL_WARNING_SEEN_KEY)) {
        onEnterLocalMode();
        return;
      }
    } catch {
      onEnterLocalMode();
      return;
    }
    setShowLocalWarning(true);
  }

  function handleConfirmLocalMode() {
    try {
      localStorage.setItem(LOCAL_WARNING_SEEN_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    setShowLocalWarning(false);
    onEnterLocalMode();
  }

  async function handleGoogleLogin() {
    if (!isOnline) {
      setErrorMsg('لا يوجد اتصال بالإنترنت لتسجيل الدخول بحساب Google. يمكنك العمل محلياً بدون إنترنت.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const mapped = mapGoogleSignInError(err);
      setErrorMsg(mapped.message);
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-4 lg:p-10" dir="rtl">
      <div className="w-full max-w-5xl bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch shadow-[var(--card-shadow)]">
        <div className="lg:col-span-6 p-8 lg:p-12 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <MersaaLogo size={42} />
                <span className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap">
                  Nashar Group
                </span>
              </div>
              {onLockLicense && (
                <button
                  type="button"
                  onClick={onLockLicense}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  <span>قفل البرنامج</span>
                </button>
              )}
            </div>

            {(licenseStatus?.license.readOnly || licenseStatus?.license.expired) && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                  <span className="font-bold">
                    انتهى الترخيص، جدد للمتابعة (يمكنك الدخول بوضع القراءة فقط لعرض بياناتك وتنزيل
                    نسخة احتياطية).
                  </span>
                </div>
                {onUpgradeLicense && (
                  <button
                    type="button"
                    onClick={onUpgradeLicense}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>تجديد الترخيص</span>
                  </button>
                )}
              </div>
            )}

            {licenseStatus?.license.valid && !licenseStatus.license.isOwner && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                  <span className="font-semibold tabular-nums">
                    {licenseStatus.license.mode === 'demo' ? 'النسخة التجريبية' : 'النسخة الكاملة'} —{' '}
                    {formatAllowedActivitiesLabel(licenseStatus.license.allowedActivities)}
                    {licenseStatus.license.expiresAtMs
                      ? ` · متبقي ${licenseStatus.license.remainingDays ?? 0} ${
                          (licenseStatus.license.remainingDays ?? 0) === 1 ? 'يوم' : 'أيام'
                        }`
                      : ''}
                  </span>
                </div>
                {onUpgradeLicense && (
                  <button
                    type="button"
                    onClick={onUpgradeLicense}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>ترقية / إدخال كود</span>
                  </button>
                )}
              </div>
            )}

            <div className="space-y-3">
              <h1 className="font-display text-3xl lg:text-4xl font-bold text-slate-900 leading-tight">
                إدارة متكاملة للأصناف والمبيعات من الكاشير إلى الخزينة
              </h1>
              <p className="text-slate-600 text-base leading-relaxed">
                نظام عملي وسريع لمحلات الإكسسوارات والسوبر ماركت والهايبر ماركت والأنشطة التجارية:
                فواتير المبيعات والمشتريات، ضبط الأصناف والباركود، الورديات، مراقبة المخزون، ومتابعة الأرباح الصافية — بالإنترنت أو بدونه.
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs font-medium text-slate-700">
                {BUSINESS_TYPE_LIST.map((cfg) => {
                  const Icon = cfg.icon;
                  return (
                    <span key={cfg.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <Icon className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                      <span>{cfg.shortLabel}</span>
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
              <div className="flex items-start gap-3">
                <ReceiptText className="w-5 h-5 text-sky-700 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-slate-900">فواتير بيع وشراء</div>
                  <div className="text-xs text-slate-500 mt-0.5">خصم وإضافة فورية للمخزون</div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <UtensilsCrossed className="w-5 h-5 text-sky-700 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-slate-900">الأصناف والأسعار</div>
                  <div className="text-xs text-slate-500 mt-0.5">أوزان كسرية وتنبيهات نقص</div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Wallet className="w-5 h-5 text-sky-700 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-slate-900">الخزينة والمصروفات</div>
                  <div className="text-xs text-slate-500 mt-0.5">دفتر وارد ومنصرف دقيق</div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <BarChart3 className="w-5 h-5 text-sky-700 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-slate-900">تقارير الأرباح</div>
                  <div className="text-xs text-slate-500 mt-0.5">صافي الربح وتصدير CSV</div>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {!isOnline && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <WifiOff className="w-4 h-4 shrink-0" />
                <span>أنت غير متصل بالإنترنت حالياً — يمكنك بدء العمل فوراً بالوضع المحلي.</span>
              </div>
            )}
            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {errorMsg}
              </div>
            )}
            <button
              type="button"
              disabled={loading || !isOnline}
              onClick={handleGoogleLogin}
              className="w-full inline-flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>{loading ? 'جارٍ تسجيل الدخول...' : 'الدخول بحساب Google للمزامنة السحابية (موصى به)'}</span>
              <ArrowLeft className="w-4 h-4 shrink-0" />
            </button>

            <button
              type="button"
              onClick={handleLocalModeClick}
              className="w-full inline-flex items-center justify-center gap-3 px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              <HardDrive className="w-4 h-4 shrink-0" />
              <span>العمل بدون إنترنت (حفظ محلي على هذا الجهاز)</span>
            </button>
            <p className="text-xs text-slate-500 text-center leading-relaxed">
              للحفاظ على فواتيرك عند تحديث البرنامج أو تحويله إلى APK، استخدم تسجيل الدخول بحساب Google أو نزّل نسخة احتياطية (.json) واستعدها داخل التطبيق.
            </p>
          </div>
        </div>

        <div className="lg:col-span-6 relative min-h-[280px] lg:min-h-full bg-slate-900">
          {!imgFailed ? (
            <img
              src="/src/assets/images/restaurant_hero.jpg"
              alt="إدارة الأصناف ونقاط البيع"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-8 text-slate-100 bg-gradient-to-br from-[#062128] via-[#0a2d36] to-[#0f172a]">
              <MersaaLogo size={68} variant="mark" className="text-white mb-4" />
              <div className="font-display text-xl font-bold">Nashar Group لإدارة الأصناف والمبيعات</div>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent flex items-end p-8">
            <div className="text-white space-y-1">
              <div className="text-xs text-sky-200">متكامل · دقيق · يعمل بدون إنترنت</div>
              <div className="font-display text-lg font-semibold">
                دفتر مبيعات ومشتريات ومخزون في شاشة واحدة
              </div>
            </div>
          </div>
        </div>
      </div>

      {showLocalWarning && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-base text-slate-900">
                  تنبيه مهم قبل الحفظ المحلي
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  في وضع الحفظ المحلي تُخزَّن الفواتير والبيانات داخل هذا المتصفح فقط. مسح بيانات
                  المتصفح أو فقدان الجهاز يؤدي إلى فقدان البيانات. ننصح بشدة بالربط السحابي أو تنزيل
                  نسخة احتياطية (JSON) بشكل دوري.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowLocalWarning(false)}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                رجوع
              </button>
              <button
                type="button"
                onClick={handleConfirmLocalMode}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                أفهم ذلك، متابعة بالحفظ المحلي
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
