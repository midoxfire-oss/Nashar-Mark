import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudOff,
  HardDrive,
  Info,
  RefreshCw,
  Unlink,
  WifiOff,
  X,
} from 'lucide-react';
import { formatDateTimeLabel } from '../lib/format';
import { setSyncIntervalMode, triggerSyncNow, useSyncState } from '../lib/syncState';
import {
  SYNC_INTERVAL_OPTIONS,
  storageWarningAr,
  type SyncIntervalMode,
} from '../lib/syncSchedule';
import { localStorageUsagePercent } from '../lib/storageStats';

export function OfflineIndicator() {
  const sync = useSyncState();
  const [localUsage, setLocalUsage] = useState(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!sync.isLocalMode) return;
    const check = () => setLocalUsage(localStorageUsagePercent());
    check();
    const id = window.setInterval(check, 30_000);
    return () => window.clearInterval(id);
  }, [sync.isLocalMode]);

  useEffect(() => {
    if (!sync.isLocalMode && sync.online && sync.status !== 'error') {
      setDismissedKey(null);
    }
  }, [sync.isLocalMode, sync.online, sync.status]);

  if (sync.isLocalMode) {
    const warning = storageWarningAr(localUsage, false);
    if (!warning) return null;
    const key = `local:${warning}`;
    if (dismissedKey === key) return null;
    return (
      <div
        className="flex w-full items-center justify-between gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm no-print"
        dir="rtl"
        role="alert"
      >
        <div className="flex min-w-0 items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="leading-snug">{warning}</span>
        </div>
        <button
          type="button"
          onClick={() => setDismissedKey(key)}
          aria-label="إخفاء التنبيه"
          className="shrink-0 rounded-md p-1 text-white/90 hover:bg-white/15 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }
  if (sync.online && sync.status !== 'error') {
    // Capped cloud lists must warn even while everything else is green:
    // totals/reports only cover the newest rows actually loaded.
    if (sync.capWarnings.length === 0) return null;
    const capKey = `cap:${sync.capWarnings.join('|')}`;
    if (dismissedKey === capKey) return null;
    return (
      <div
        className="flex w-full items-center justify-between gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm no-print"
        dir="rtl"
        role="alert"
      >
        <div className="flex min-w-0 items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="leading-snug">
            تنبيه حد العرض السحابي: {sync.capWarnings.join(' · ')} — المعروض أحدث السجلات فقط،
            والتقارير والإجماليات لا تشمل الأقدم منها. النسخة الاحتياطية السحابية تجلب الكل على صفحات.
          </span>
        </div>
        <button
          type="button"
          onClick={() => setDismissedKey(capKey)}
          aria-label="إخفاء التنبيه"
          className="shrink-0 rounded-md p-1 text-white/90 hover:bg-white/15 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const key = !sync.online ? 'offline' : `error:${sync.lastError || ''}`;
  if (dismissedKey === key) return null;

  return (
    <div
      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-sm no-print ${
        !sync.online ? 'bg-amber-600' : 'bg-red-600'
      }`}
      dir="rtl"
      role="status"
    >
      <div className="flex min-w-0 items-center gap-2">
        {!sync.online ? (
          <>
            <WifiOff className="w-4 h-4 shrink-0" />
            <span className="leading-snug">
              وضع عدم الاتصال — الفواتير تُحفظ محلياً وتُزامَن عند عودة الإنترنت
              {sync.pendingCount > 0 ? ` (بانتظار تأكيد Firestore: ${sync.pendingCount})` : ''}
              {sync.uploadFailedCount > 0 ? ` — فشل ويحتاج إعادة محاولة: ${sync.uploadFailedCount}` : ''}
            </span>
          </>
        ) : (
          <>
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="leading-snug">{sync.lastError || 'تعذرت المزامنة مع السحابة.'}</span>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={() => setDismissedKey(key)}
        aria-label="إخفاء التنبيه"
        className="shrink-0 rounded-md p-1 text-white/90 hover:bg-white/15 cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

interface SyncStatusPopoverProps {
  onUnlinkCloud?: () => void;
  accountEmail?: string | null;
}

export function SyncStatusPopover({ onUnlinkCloud, accountEmail }: SyncStatusPopoverProps) {
  const sync = useSyncState();
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setConfirmUnlink(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const badge = (() => {
    if (sync.status === 'local') {
      return {
        label: 'محلي فقط',
        dot: 'bg-slate-400',
        cls: 'text-slate-700 bg-slate-100 border-slate-200 hover:bg-slate-200/70',
        icon: <HardDrive className="w-3.5 h-3.5" />,
      };
    }
    if (sync.status === 'offline') {
      return {
        label: sync.pendingCount > 0 ? `غير متصل (${sync.pendingCount})` : 'غير متصل',
        dot: 'bg-amber-500',
        cls: 'text-amber-800 bg-amber-50 border-amber-200 hover:bg-amber-100/70',
        icon: <CloudOff className="w-3.5 h-3.5" />,
      };
    }
    if (sync.syncPhase === 'failed' || sync.status === 'error') {
      return {
        label:
          sync.uploadFailedCount > 0
            ? `فشل محفوظ (${sync.uploadFailedCount})`
            : 'خطأ مزامنة',
        dot: 'bg-red-500',
        cls: 'text-red-800 bg-red-50 border-red-200 hover:bg-red-100/70',
        icon: <AlertCircle className="w-3.5 h-3.5" />,
      };
    }
    if (sync.syncPhase === 'pending_firestore' || sync.status === 'syncing') {
      return {
        label:
          sync.pendingCount > 0
            ? `بانتظار التأكيد (${sync.pendingCount})`
            : 'بانتظار تأكيد Firestore...',
        dot: 'bg-sky-500 animate-pulse',
        cls: 'text-sky-800 bg-sky-50 border-sky-200 hover:bg-sky-100/70',
        icon: <RefreshCw className="w-3.5 h-3.5 animate-spin" />,
      };
    }
    return {
      label: 'مؤكد بالكامل',
      dot: 'bg-emerald-500',
      cls: 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100/70',
      icon: <CheckCircle2 className="w-3.5 h-3.5" />,
    };
  })();

  async function handleSyncNow() {
    setSyncing(true);
    setFeedback(null);
    const res = await triggerSyncNow();
    setFeedback(res.message);
    setSyncing(false);
  }

  return (
    <div className="relative no-print shrink-0" ref={ref} dir="rtl">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setFeedback(null);
        }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${badge.cls}`}
        title="حالة المزامنة السحابية"
      >
        <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
        <span className="hidden sm:inline">{badge.label}</span>
        <span className="sm:hidden">{badge.icon}</span>
      </button>

      {open && (
        <div className="absolute left-0 mt-2 w-80 max-w-[92vw] bg-white border border-slate-200 rounded-xl shadow-xl p-4 z-50 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
              <Cloud className="w-4 h-4 text-sky-700" />
              <span>حالة المزامنة</span>
            </div>
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold text-[11px] border ${badge.cls}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
              {badge.label}
            </span>
          </div>

          <div className="space-y-1.5 text-slate-700">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">نوع التخزين:</span>
              <span className="font-bold">
                {sync.isLocalMode ? 'محلي على هذا الجهاز فقط' : 'مزامنة سحابية (حساب Google)'}
              </span>
            </div>
            {!sync.isLocalMode && accountEmail && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 shrink-0">الحساب:</span>
                <span className="font-mono text-[11px] truncate" dir="ltr">
                  {accountEmail}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-slate-500">آخر مزامنة:</span>
              <span className="font-semibold">
                {sync.isLocalMode
                  ? 'غير مربوط بالسحابة'
                  : sync.lastSyncedAtMs
                    ? formatDateTimeLabel(new Date(sync.lastSyncedAtMs).toISOString())
                    : 'جارٍ التحقق...'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">بانتظار تأكيد Firestore:</span>
              <span className={`font-bold tabular-nums ${sync.pendingCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {sync.pendingCount}
              </span>
            </div>
            {!sync.isLocalMode && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500">فشل ويحتاج إعادة محاولة:</span>
                <span className={`font-bold tabular-nums ${sync.uploadFailedCount > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                  {sync.uploadFailedCount}
                </span>
              </div>
            )}
          </div>

          {(sync.uploadError || sync.lastError) && !sync.isLocalMode && (
            <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] space-y-1.5">
              {sync.uploadFailedCount > 0 && (
                <div className="font-bold">إخفاقات الرفع المحفوظة: {sync.uploadFailedCount}</div>
              )}
              <div>{sync.uploadError || sync.lastError}</div>
              {sync.uploadFailedSteps.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5" dir="ltr">
                  {sync.uploadFailedSteps.map((tag, i) => (
                    <span
                      key={`${tag}-${i}`}
                      className="px-1.5 py-0.5 rounded bg-white border border-red-200 font-mono text-[10px] text-red-800"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {feedback && (
            <div className="p-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px]">
              {feedback}
            </div>
          )}

          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed space-y-1">
            <div className="font-bold text-slate-800 flex items-center gap-1">
              <Info className="w-3.5 h-3.5 text-sky-600 shrink-0" />
              <span>سياسة حل التعارض:</span>
            </div>
            <p>
              يتم حفظ الفواتير والعمليات محلياً عند انقطاع الإنترنت ثم تُرفع تلقائياً عند عودته. عند تعديل نفس السجل من جهازين في الوقت نفسه يُعتمد التعديل الأحدث وصولاً للخادم (Last-Write-Wins)، بينما تُجمع العمليات المستقلة (الفواتير وحركات الخزينة) دون فقدان. يُنصح بتجنب تعديل نفس الصنف أو الإعداد من جهازين معاً دون اتصال.
            </p>
          </div>

          {!sync.isLocalMode && (
            <div className="space-y-1.5">
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-500">فترة تأكيد المزامنة:</span>
                <select
                  value={sync.syncIntervalMode}
                  onChange={(e) => setSyncIntervalMode(e.target.value as SyncIntervalMode)}
                  className="px-2 py-1 rounded-lg border border-slate-200 bg-white font-semibold cursor-pointer"
                >
                  {SYNC_INTERVAL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                لا يبدأ أي رفع أو مزامنة تلقائية عند فتح الحساب أو عودة الاتصال أو مع المؤقت الدوري.
                الفترة دي للتذكير الدوري فقط، وتبدأ المزامنة فقط عند ضغط «مزامنة الآن».
              </p>
              {sync.syncConfirmationDue && !sync.isReadOnlyMode && (
                <div className="p-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px]">
                  حان موعد التحقق الدوري — اضغط «مزامنة الآن» للتأكيد يدوياً.
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            {!sync.isLocalMode && sync.isReadOnlyMode && (
              <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] leading-snug">
                وضع القراءة فقط — تم إيقاف الرفع والمزامنة التلقائية دون تعديل أي بيانات سحابية.
              </div>
            )}

            {!sync.isLocalMode && (
              <button
                type="button"
                disabled={syncing || sync.isReadOnlyMode}
                onClick={handleSyncNow}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'جارٍ المزامنة...' : sync.isReadOnlyMode ? 'القراءة فقط (الرفع متوقف)' : 'مزامنة الآن'}</span>
              </button>
            )}

            {!sync.isLocalMode && onUnlinkCloud && !confirmUnlink && (
              <button
                type="button"
                onClick={() => setConfirmUnlink(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>فك الربط السحابي (تسجيل الخروج)</span>
              </button>
            )}

            {confirmUnlink && onUnlinkCloud && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 space-y-2">
                <p className="text-[11px] text-red-800 font-semibold leading-snug">
                  هل تريد فك الربط وتسجيل الخروج من السحابة؟
                  {sync.pendingCount > 0
                    ? ` تنبيه: توجد ${sync.pendingCount} عمليات معلقة لم تُرفع بعد.`
                    : ' بياناتك السحابية ستبقى محفوظة في حسابك.'}
                </p>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmUnlink(false)}
                    className="px-2.5 py-1 rounded bg-white border border-slate-200 text-slate-700 cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmUnlink(false);
                      setOpen(false);
                      onUnlinkCloud();
                    }}
                    className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                  >
                    تأكيد فك الربط
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
