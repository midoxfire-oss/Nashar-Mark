import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { MersaaLogo } from './MersaaLogo';
import {
  setupLicensePasswords,
  verifyLicensePassword,
  type LicenseStatusResponse,
} from '../services/licenseService';

interface LicenseGateScreenProps {
  status: LicenseStatusResponse;
  onUnlocked: (nextStatus: LicenseStatusResponse) => void;
  onRefreshStatus: () => void;
  onOpenOwnerPanel?: () => void;
}

export function LicenseGateScreen({
  status,
  onUnlocked,
  onRefreshStatus,
  onOpenOwnerPanel,
}: LicenseGateScreenProps) {
  const unlockInputRef = useRef<HTMLInputElement | null>(null);
  const setupFullRef = useRef<HTMLInputElement | null>(null);
  const setupConfirmRef = useRef<HTMLInputElement | null>(null);
  const [fieldResetNonce, setFieldResetNonce] = useState(0);

  const [showPass, setShowPass] = useState(false);
  const [showSetupPasswords, setShowSetupPasswords] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expiredFlag, setExpiredFlag] = useState(Boolean(status.license.expired));

  function clearAllInputs() {
    if (unlockInputRef.current) unlockInputRef.current.value = '';
    if (setupFullRef.current) setupFullRef.current.value = '';
    if (setupConfirmRef.current) setupConfirmRef.current.value = '';
    setFieldResetNonce((n) => n + 1);
  }

  useEffect(() => {
    return () => {
      if (unlockInputRef.current) unlockInputRef.current.value = '';
      if (setupFullRef.current) setupFullRef.current.value = '';
      if (setupConfirmRef.current) setupConfirmRef.current.value = '';
    };
  }, []);

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const raw = unlockInputRef.current?.value || '';
    if (!raw.trim()) {
      setErrorMsg('يرجى إدخال كود التفعيل أو كلمة مرور المالك.');
      return;
    }
    setSubmitting(true);
    try {
      const next = await verifyLicensePassword(raw.trim());
      if (next.license.expired || next.license.readOnly) {
        setExpiredFlag(true);
      }
      onUnlocked(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر التحقق من كود التفعيل.';
      if (msg === 'BACKEND_UNAVAILABLE') {
        setErrorMsg('خدمة التحقق من التراخيص غير متاحة حالياً. أعد تحميل الصفحة أو انشر التحديث.');
      } else {
        setErrorMsg(msg);
      }
      const errData = (err as { data?: { expired?: boolean } })?.data;
      if (errData?.expired) {
        setExpiredFlag(true);
      }
    } finally {
      clearAllInputs();
      setShowPass(false);
      setSubmitting(false);
    }
  }

  async function handleSetup(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const full = (setupFullRef.current?.value || '').trim();
    const confirm = (setupConfirmRef.current?.value || '').trim();
    if (full.length < 4) {
      setErrorMsg('كلمة مرور النسخة الكاملة يجب أن لا تقل عن 4 أحرف أو أرقام.');
      return;
    }
    if (full !== confirm) {
      setErrorMsg('كلمتا المرور غير متطابقتين. يرجى التأكد وإعادة المحاولة.');
      return;
    }

    setSubmitting(true);
    try {
      const next = await setupLicensePasswords(full);
      onUnlocked(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ كلمة المرور.';
      setErrorMsg(msg);
    } finally {
      clearAllInputs();
      setShowSetupPasswords(false);
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-4 lg:p-10" dir="rtl">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6 shadow-[var(--card-shadow)]">
        <div className="flex items-center gap-3">
          <MersaaLogo size={44} />
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 leading-tight">Nashar Group</h1>
            <p className="text-xs text-slate-500 mt-0.5">نظام إدارة الأصناف ونقاط البيع — تفعيل وتراخيص التشغيل</p>
          </div>
        </div>

        {status.backendUnavailable ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2 leading-relaxed">
              <div className="font-bold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>تعذر التحقق من الترخيص مؤقتًا</span>
              </div>
              <p>
                حدث خطأ مؤقت في الاتصال بخادم التحقق، وهذا لا يعني انتهاء الترخيص. تحقق من
                الاتصال ثم اضغط إعادة التحقق؛ لن يُفتح البرنامج على جهاز غير مفعّل لأول مرة
                قبل تأكيد الخادم لصلاحية الترخيص والجهاز المسجل.
              </p>
              <p className="text-[11px] text-amber-800 border-t border-amber-200 pt-2">
                ملاحظة: التفعيل الأول لأي جهاز جديد يتطلب اتصالاً بالإنترنت. إذا كان الجهاز مفعّلاً
                مسبقاً وتعذّر الوصول للخادم مؤقتاً، تبقى البيانات المحلية محفوظة كما هي حتى يعود
                الاتصال ويتم التحقق.
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshStatus}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              <span>إعادة التحقق</span>
            </button>
          </div>
        ) : !status.configured ? (
          <form noValidate onSubmit={handleSetup} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1 leading-relaxed">
              <div className="font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0" />
                <span>إعداد كلمة مرور المالك لأول مرة</span>
              </div>
              <p>
                حدد كلمة مرور النسخة الكاملة (للمالك) لإدارة التراخيص وفتح البرنامج دائماً. بعد الدخول،
                يمكنك فتح لوحة المالك لتوليد أكواد تفعيل (تجريبية أو كاملة) مخصصة حسب النشاط والمدة
                وعدد الأجهزة.
              </p>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                كلمة مرور النسخة الكاملة (للمالك) *
              </label>
              <input
                key={`sf-${fieldResetNonce}`}
                ref={setupFullRef}
                type={showSetupPasswords ? 'text' : 'password'}
                required
                minLength={4}
                maxLength={100}
                autoComplete="new-password"
                placeholder="أدخل كلمة المرور الكاملة..."
                dir="ltr"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تأكيد كلمة مرور النسخة الكاملة *
              </label>
              <input
                key={`sc-${fieldResetNonce}`}
                ref={setupConfirmRef}
                type={showSetupPasswords ? 'text' : 'password'}
                required
                minLength={4}
                maxLength={100}
                autoComplete="new-password"
                placeholder="أعد إدخال كلمة المرور..."
                dir="ltr"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSetupPasswords}
                onChange={(e) => setShowSetupPasswords(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-sky-700"
              />
              <span>إظهار كلمة المرور للتأكد منها قبل الحفظ</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer whitespace-nowrap transition-colors"
            >
              {submitting ? 'جارٍ الحفظ والتفعيل...' : 'حفظ كلمة المرور وفتح البرنامج'}
            </button>
          </form>
        ) : (
          <form noValidate onSubmit={handleVerify} className="space-y-4">
            <div className="space-y-1">
              <h2 className="font-display font-bold text-base text-slate-900">
                تفعيل أو ترقية البرنامج
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                أدخل كود التفعيل أو الترقية (تجريبي أو كامل) المخصص لنشاطك، أو كلمة مرور النسخة الكاملة
                للمالك. تُحفظ بياناتك الحالية دون حذف عند التفعيل أو الترقية.
              </p>
              <p className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
                يتطلب التفعيل لأول مرة على جهاز جديد اتصالاً بالإنترنت لتأكيد الترخيص من الخادم.
                أما تشغيل «محلي فقط» دون إنترنت فهو متاح بعد إتمام التفعيل.
              </p>
            </div>

            {expiredFlag && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2 leading-relaxed">
                <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">انتهى الترخيص، جدد للمتابعة</div>
                  <div>أدخل كود تفعيل جديداً أو كلمة مرور النسخة الكاملة للعودة إلى العمل الكامل.</div>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                كود التفعيل / الترقية أو كلمة مرور المالك *
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  key={`ul-${fieldResetNonce}`}
                  ref={unlockInputRef}
                  type={showPass ? 'text' : 'password'}
                  required
                  autoFocus
                  autoComplete="off"
                  placeholder="MRS-XXXXX-XXXXX أو كلمة المرور"
                  dir="ltr"
                  className="w-full pr-10 pl-10 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="إظهار أو إخفاء الكود"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer whitespace-nowrap transition-colors"
            >
              {submitting ? 'جارٍ التحقق...' : 'تفعيل وفتح البرنامج'}
            </button>

            <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-3 text-[11px] text-slate-600">
              <div className="flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                <span>تراخيص مرنة حسب نشاطك التجاري</span>
              </div>
              <div className="flex items-start gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                <span>ترقية فورية وبيانات محفوظة حتى بعد الانتهاء</span>
              </div>
            </div>

            {onOpenOwnerPanel && (
              <div className="pt-2 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={onOpenOwnerPanel}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-sky-700 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>لوحة المالك (إدارة وتوليد الأكواد)</span>
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
