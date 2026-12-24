import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileArchive,
  HardDrive,
  Lock,
  LockOpen,
  Printer,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import {
  formatMoney,
  todayDateStr,
} from '../../lib/format';
import { downloadJsonBackup } from '../../lib/backupUtils';
import { getActiveLockedThroughDate } from '../../lib/closingUtils';
import { downloadPrintableHtml, printReportElement } from '../../lib/printReport';
import {
  computeShopStorageBreakdown,
  formatBytesAr,
  getBrowserStorageEstimate,
} from '../../lib/storageStats';
import { storageWarningAr } from '../../lib/syncSchedule';
import {
  computePeriodClosingPreview,
  createBackupSnapshot,
  executePeriodClosing,
  unlockPeriodClosing,
} from '../../services/shopService';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import type {
  AuditActor,
  AuditLogEntry,
  Branch,
  BranchStockEntry,
  ClosingRecord,
  FishItem,
  PartyAccount,
  PurchaseInvoice,
  SaleInvoice,
  ShopProfile,
  StaffUser,
  StocktakeRecord,
  TreasuryTransaction,
} from '../../types/shop';

interface StorageAndClosingViewProps {
  uid: string;
  isCloudSynced: boolean;
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  stocktakes: StocktakeRecord[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  staff: StaffUser[];
  auditLogs: AuditLogEntry[];
  closings: ClosingRecord[];
  branches?: Branch[];
  branchStock?: BranchStockEntry[];
  fullBackup?: { items: FishItem[]; stocktakes: StocktakeRecord[]; sales: SaleInvoice[]; purchases: PurchaseInvoice[]; treasury: TreasuryTransaction[]; auditLogs: AuditLogEntry[] };
  permissions: EffectiveStaffPermissions;
  actor: AuditActor;
  onOpenBackupModal: () => void;
}

const WIDTH_CLASSES = [
  'w-[0%]',
  'w-[5%]',
  'w-[10%]',
  'w-[15%]',
  'w-[20%]',
  'w-[25%]',
  'w-[30%]',
  'w-[35%]',
  'w-[40%]',
  'w-[45%]',
  'w-[50%]',
  'w-[55%]',
  'w-[60%]',
  'w-[65%]',
  'w-[70%]',
  'w-[75%]',
  'w-[80%]',
  'w-[85%]',
  'w-[90%]',
  'w-[95%]',
  'w-[100%]',
] as const;

// Never surface a raw English service/Firestore message to the user.
function arabicErrorMessage(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if (/[\u0600-\u06FF]/.test(msg)) return msg;
  const lower = msg.toLowerCase();
  if (lower.includes('negative')) return 'لا يمكن أن تكون القيمة سالبة. راجع الرقم المدخل.';
  if (lower.includes('permission') || lower.includes('unauthorized'))
    return 'ليس لديك صلاحية تنفيذ هذه العملية.';
  if (lower.includes('network') || lower.includes('offline') || lower.includes('unavailable'))
    return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
  if (lower.includes('not found')) return 'السجل المطلوب غير موجود أو تم حذفه.';
  return fallback;
}

function percentToWidthClass(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return WIDTH_CLASSES[0];
  if (percent >= 100) return WIDTH_CLASSES[20];
  const idx = Math.max(1, Math.min(20, Math.round(percent / 5)));
  return WIDTH_CLASSES[idx];
}

export function StorageAndClosingView({
  uid,
  isCloudSynced,
  shop,
  items,
  parties,
  stocktakes,
  sales,
  purchases,
  treasury,
  staff,
  auditLogs,
  closings,
  branches = [],
  branchStock = [],
  fullBackup,
  permissions,
  actor,
  onOpenBackupModal,
}: StorageAndClosingViewProps) {
  const canBackup = permissions.canBackupRestore;
  const canClose = permissions.canClosePeriod;
  const [browserEst, setBrowserEst] = useState<{ usageBytes: number; quotaBytes: number } | null>(null);
  const [isPersisted, setIsPersisted] = useState<boolean | null>(null);

  // Closing form state (strictly non-destructive locking)
  const [toDate, setToDate] = useState(todayDateStr());
  const [closingNotes, setClosingNotes] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [backupDownloadedAt, setBackupDownloadedAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [unlockTarget, setUnlockTarget] = useState<ClosingRecord | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [selectedClosing, setSelectedClosing] = useState<ClosingRecord | null>(null);
  const closingPrintRef = useRef<HTMLDivElement | null>(null);

  const lockedThroughDate = useMemo(() => getActiveLockedThroughDate(closings), [closings]);

  useEffect(() => {
    let mounted = true;
    void getBrowserStorageEstimate().then((est) => {
      if (mounted) setBrowserEst(est);
    });
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      void navigator.storage
        .persisted()
        .then((res) => {
          if (mounted) setIsPersisted(res);
        })
        .catch(() => {
          if (mounted) setIsPersisted(null);
        });
    }
    return () => {
      mounted = false;
    };
  }, [sales.length, purchases.length, treasury.length, items.length, closings.length]);

  const breakdown = useMemo(
    () =>
      computeShopStorageBreakdown({
        shop,
        items,
        parties,
        stocktakes,
        sales,
        purchases,
        treasury,
        staff,
        auditLogs,
        closings,
      }),
    [shop, items, parties, stocktakes, sales, purchases, treasury, staff, auditLogs, closings],
  );

  const preview = useMemo(
    () =>
      computePeriodClosingPreview({
        toDate,
        defaultCurrency: shop.currency,
        sales,
        purchases,
        treasury,
        stocktakes,
        auditLogs,
      }),
    [toDate, shop.currency, sales, purchases, treasury, stocktakes, auditLogs],
  );
  const isMultiCurrencyPreview = preview.byCurrency.length > 1;

  async function handleEnablePersistentStorage() {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return;
    try {
      const granted = await navigator.storage.persist();
      setIsPersisted(granted);
      setFeedback({
        type: granted ? 'success' : 'error',
        text: granted
          ? 'تم تفعيل حماية التخزين الدائم على هذا الجهاز لمنع مسح البيانات التلقائي.'
          : 'المتصفح لم يمنح صلاحية التخزين الدائم تلقائياً — يُنصح بتثبيت التطبيق أو تسجيل الدخول بحساب Google.',
      });
    } catch {
      setFeedback({ type: 'error', text: 'تعذر طلب صلاحية التخزين الدائم من المتصفح.' });
    }
  }

  function triggerClosingBackup(filename?: string) {
    const snapshot = createBackupSnapshot({
      shop,
      items: fullBackup?.items ?? items,
      parties,
      stocktakes: fullBackup?.stocktakes ?? stocktakes,
      sales: fullBackup?.sales ?? sales,
      purchases: fullBackup?.purchases ?? purchases,
      treasury: fullBackup?.treasury ?? treasury,
      staff,
      auditLogs: fullBackup?.auditLogs ?? auditLogs,
      closings,
      branches,
      branchStock,
    });
    const label = downloadJsonBackup(snapshot, filename || `nashar-backup-${todayDateStr()}.json`);
    return label;
  }

  function handleQuickBackupDownload() {
    if (!canBackup) {
      setFeedback({ type: 'error', text: 'ليس لديك صلاحية تنزيل النسخ الاحتياطية.' });
      return;
    }
    triggerClosingBackup(`nashar-backup-${todayDateStr()}.json`);
    setFeedback({
      type: 'success',
      text: 'تم تنزيل نسخة احتياطية كاملة بصيغة JSON لحفظ بياناتك.',
    });
  }

  function handleStartClosing() {
    if (!toDate || Number.isNaN(Date.parse(toDate))) {
      setFeedback({ type: 'error', text: 'يرجى اختيار تاريخ صحيح لإقفال الفترة.' });
      return;
    }
    if (toDate > todayDateStr()) {
      setFeedback({
        type: 'error',
        text: 'لا يمكن إقفال فترة بتاريخ مستقبلي. اختر تاريخ اليوم أو تاريخاً سابقاً.',
      });
      return;
    }
    if (!canClose) {
      setFeedback({ type: 'error', text: 'ليس لديك صلاحية إقفال الفترة المالية.' });
      return;
    }
    setFeedback(null);
    if (canBackup) {
      const label = triggerClosingBackup(`nashar-backup-before-closing-${toDate}.json`);
      setBackupDownloadedAt(label);
    } else {
      setBackupDownloadedAt('غير مصرح بالتنزيل');
    }
    setBackupConfirmed(false);
    setConfirmOpen(true);
  }

  async function handleExecuteClosing() {
    if (!canClose || !backupConfirmed) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await executePeriodClosing(
        uid,
        {
          toDate,
          notes: closingNotes,
        },
        { sales, purchases, treasury, stocktakes, auditLogs },
        actor,
      );

      setConfirmOpen(false);
      setBackupConfirmed(false);
      setClosingNotes('');
      setSelectedClosing(created);
      setFeedback({
        type: 'success',
        text: `تم إقفال الفترة حتى ${created.toDate} بنجاح دون حذف أي سجل. أصبحت الفواتير والحركات حتى هذا التاريخ مقفلة ومحمية من التعديل.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: arabicErrorMessage(err, 'تعذر تنفيذ إقفال الفترة. حاول مرة أخرى.'),
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmUnlock() {
    if (!canClose || !unlockTarget) return;
    setUnlocking(true);
    setFeedback(null);
    try {
      await unlockPeriodClosing(uid, unlockTarget, actor);
      setFeedback({
        type: 'success',
        text: `تم فك إقفال الفترة حتى ${unlockTarget.toDate} وتسجيل العملية في سجل التعديلات.`,
      });
      setUnlockTarget(null);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: arabicErrorMessage(err, 'تعذر فك إقفال الفترة. حاول مرة أخرى.'),
      });
    } finally {
      setUnlocking(false);
    }
  }

  const budgetBarColor =
    breakdown.usageRatioPercent >= 85
      ? 'bg-rose-600'
      : breakdown.usageRatioPercent >= 60
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  const totalRecordsCount =
    items.length +
    parties.length +
    stocktakes.length +
    sales.length +
    purchases.length +
    treasury.length +
    auditLogs.length +
    closings.length;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 no-print ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* APK & Data Preservation Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display font-bold text-sm text-slate-900">
                  حالة حفظ البيانات والأمان (للمتصفح وتطبيق APK)
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                    isCloudSynced
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {isCloudSynced ? 'مزامنة سحابية نشطة (Google)' : 'حفظ محلي على هذا الجهاز فقط'}
                </span>
                {isPersisted !== null && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                      isPersisted
                        ? 'bg-sky-50 text-sky-800 border-sky-200'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {isPersisted ? 'تخزين محمي دائم' : 'تخزين المتصفح الافتراضي'}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {isCloudSynced
                  ? 'بياناتك محفوظة في السحابة وتتم مزامنتها تلقائياً داخل أي APK طالما سجّلت الدخول بنفس حساب Google.'
                  : 'أنت تعمل بالوضع المحلي؛ عند إنشاء ملف APK أو تثبيت التطبيق من جديد تكون مساحة APK منفصلة عن المتصفح — صدّر نسخة احتياطية (.json) أو سجّل بحساب Google للحفاظ على كل بياناتك.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isPersisted === false && (
              <button
                type="button"
                onClick={handleEnablePersistentStorage}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>تفعيل حماية التخزين</span>
              </button>
            )}
            {canBackup && (
              <>
                <button
                  type="button"
                  onClick={handleQuickBackupDownload}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تنزيل نسخة احتياطية (JSON)</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenBackupModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <DatabaseBackup className="w-3.5 h-3.5 text-sky-700" />
                  <span>استعادة نسخة</span>
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {storageWarningAr(breakdown.usageRatioPercent, isCloudSynced) && (
        <div className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 no-print ${breakdown.usageRatioPercent >= 85 ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{storageWarningAr(breakdown.usageRatioPercent, isCloudSynced)}</span>
        </div>
      )}

      {/* Storage Space Summary Cards */}
      <section className="space-y-4 no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>إجمالي مساحة بيانات البرنامج</span>
              <HardDrive className="w-4 h-4 text-sky-700" />
            </div>
            <div className="font-mono font-bold text-xl text-slate-900 tabular-nums">
              {formatBytesAr(breakdown.totalBytes)}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {totalRecordsCount} سجل إجمالاً · السعة السريعة الموصى بها 5 م.ب
            </div>
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${budgetBarColor} ${percentToWidthClass(
                  breakdown.usageRatioPercent,
                )}`}
              />
            </div>
            <div className="text-[11px] font-semibold text-slate-600 tabular-nums">
              نسبة الامتلاء: {breakdown.usageRatioPercent}%
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>مساحة الفواتير (بيع وشراء)</span>
              <FileArchive className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="font-mono font-bold text-xl text-slate-900 tabular-nums">
              {formatBytesAr(breakdown.invoicesBytes)}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {sales.length} فاتورة مبيعات · {purchases.length} فاتورة مشتريات
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>صور الأصناف والذاكرة المحلية</span>
              <Sparkles className="w-4 h-4 text-amber-600" />
            </div>
            <div className="font-mono font-bold text-xl text-slate-900 tabular-nums">
              {formatBytesAr(breakdown.embeddedImagesBytes)}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              حجم البيانات المحفوظة على الجهاز: {formatBytesAr(breakdown.localStorageBytes)}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>حصة التخزين على الجهاز</span>
              <Archive className="w-4 h-4 text-emerald-700" />
            </div>
            <div className="font-mono font-bold text-xl text-slate-900 tabular-nums">
              {browserEst ? formatBytesAr(browserEst.usageBytes) : formatBytesAr(breakdown.localStorageBytes)}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {browserEst
                ? `المتاح من الجهاز: ${formatBytesAr(browserEst.quotaBytes)}`
                : 'تخزين المتصفح / التطبيق النشط'}
            </div>
          </div>
        </div>

        {/* Visual Breakdown Bar + Table */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-sm text-slate-900">
                توزيع المساحة التخزينية حسب أقسام البرنامج
              </h3>
              <p className="text-xs text-slate-500">
                متابعة استهلاك الفواتير والخزينة والصور وسجلات التعديل والنسخ المؤرشفة
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-slate-700 tabular-nums">
              الإجمالي: {formatBytesAr(breakdown.totalBytes)}
            </div>
          </div>

          <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden flex">
            {breakdown.categories
              .filter((c) => c.percent >= 2)
              .map((cat) => (
                <div
                  key={cat.key}
                  title={`${cat.label}: ${formatBytesAr(cat.bytes)} (${cat.percent}%)`}
                  className={`h-full ${cat.colorClass} ${percentToWidthClass(cat.percent)}`}
                />
              ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 font-semibold">القسم</th>
                  <th className="py-2.5 font-semibold text-center">عدد السجلات</th>
                  <th className="py-2.5 font-semibold text-center">المساحة المقدرة</th>
                  <th className="py-2.5 font-semibold text-left">النسبة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {breakdown.categories.map((cat) => (
                  <tr key={cat.key} className="hover:bg-slate-50/70">
                    <td className="py-2.5 font-medium text-slate-800 flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${cat.colorClass}`} />
                      <span>{cat.label}</span>
                    </td>
                    <td className="py-2.5 text-center font-mono text-slate-700">{cat.count}</td>
                    <td className="py-2.5 text-center font-mono font-semibold text-slate-900">
                      {formatBytesAr(cat.bytes)}
                    </td>
                    <td className="py-2.5 text-left font-mono text-slate-600">{cat.percent}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Period Closing ("عمل إقفال") Section */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display font-bold text-base text-slate-900">
                إقفال الفترة المالية (قفل بلا حذف)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                يقفل الفترة ويمنع تعديل أو إلغاء أو إضافة أي فاتورة أو حركة خزينة ضمنها دون حذف أي سجل نهائياً. تبقى جميع الفواتير ظاهرة في السجلات والتقارير بعلامة «مقفلة».
              </p>
              {lockedThroughDate && (
                <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                  <Lock className="w-3.5 h-3.5" />
                  <span>الفترة مقفلة حالياً حتى تاريخ {lockedThroughDate}</span>
                </div>
              )}
            </div>
          </div>
          {!canClose && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold shrink-0">
              <Lock className="w-3.5 h-3.5" />
              <span>تتطلب صلاحية إقفال الفترة</span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Controls */}
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                إقفال العمليات حتى تاريخ
              </label>
              <input
                type="date"
                max={todayDateStr()}
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value || todayDateStr());
                  setConfirmOpen(false);
                  setBackupConfirmed(false);
                }}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-900 font-mono"
              />
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-950 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>حماية السجلات: الإقفال لا يحذف أي بيانات</span>
              </div>
              <p className="text-[11px] text-emerald-900 leading-relaxed">
                عند الضغط على «تنفيذ إقفال الفترة» سيتم تنزيل نسخة احتياطية كاملة (JSON) تلقائياً على جهازك قبل التأكيد النهائي، ولن يُحذف أي سجل أو فاتورة أو حركة خزينة.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                ملاحظات محضر الإقفال (اختياري)
              </label>
              <textarea
                rows={2}
                maxLength={300}
                value={closingNotes}
                onChange={(e) => setClosingNotes(e.target.value)}
                placeholder="مثال: إقفال شهر ديسمبر بعد المراجعة..."
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-900"
              />
            </div>

            {canClose && !confirmOpen && (
              <button
                type="button"
                disabled={!preview.hasAnyActivityInRange}
                onClick={handleStartClosing}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                <Lock className="w-4 h-4" />
                <span>تنزيل نسخة احتياطية وإقفال حتى {preview.toDate}</span>
              </button>
            )}

            {canClose && confirmOpen && (
              <div className="border border-amber-300 bg-amber-50 rounded-xl p-4 space-y-3 text-xs">
                <div className="font-bold text-amber-950 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>تأكيد حفظ النسخة الاحتياطية والإقفال حتى {preview.toDate}</span>
                </div>
                <p className="text-amber-900 leading-relaxed">
                  تم تنزيل نسخة احتياطية JSON تلقائياً ({backupDownloadedAt || 'الآن'}). سيتم قفل{' '}
                  <span className="font-bold tabular-nums">{preview.totalLockedRecordsCount}</span>{' '}
                  سجل (فواتير بيع وشراء وحركات خزينة) بصافي ربح{' '}
                  <span className="font-bold">
                    {isMultiCurrencyPreview
                      ? preview.byCurrency
                          .map((b) => formatMoney(b.netProfit, b.currency))
                          .join(' | ')
                      : formatMoney(
                          preview.byCurrency[0]?.netProfit ?? preview.netProfit,
                          preview.byCurrency[0]?.currency ?? shop.currency,
                        )}
                  </span>{' '}
                  دون حذف أي سجل.
                </p>
                {canBackup && (
                  <button
                    type="button"
                    onClick={() => {
                      const label = triggerClosingBackup(`nashar-backup-before-closing-${toDate}.json`);
                      setBackupDownloadedAt(label);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>إعادة تنزيل النسخة الاحتياطية</span>
                  </button>
                )}
                <label className="flex items-start gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={backupConfirmed}
                    onChange={(e) => setBackupConfirmed(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400 text-amber-700"
                  />
                  <span className="font-semibold text-amber-950">
                    أؤكد أنني قمت بحفظ النسخة الاحتياطية (JSON) على جهازي وأرغب في قفل الفترة.
                  </span>
                </label>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setConfirmOpen(false);
                      setBackupConfirmed(false);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="button"
                    disabled={submitting || !backupConfirmed}
                    onClick={handleExecuteClosing}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{submitting ? 'جارٍ الإقفال...' : 'تأكيد وإتمام الإقفال'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Live Preview */}
          <div className="lg:col-span-7 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900">
                معاينة مالية للفترة ({preview.fromDate} ← {preview.toDate})
              </div>
              <span className="text-[11px] font-semibold text-amber-800 tabular-nums whitespace-nowrap">
                سيتم قفل {preview.totalLockedRecordsCount} سجل (حذف: 0)
              </span>
            </div>

            {isMultiCurrencyPreview && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-[11px] text-amber-950 leading-relaxed">
                تحتوي الفترة على عمليات بأكثر من عملة — تُعرض المبيعات والمشتريات والمصروفات والربح
                والضريبة والخزينة منفصلة لكل عملة دون جمع رقمي.
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">المبيعات ({preview.salesCount} فاتورة)</div>
                {isMultiCurrencyPreview ? (
                  <div className="font-mono font-bold text-slate-900 mt-1 space-y-0.5 text-[11px]">
                    {preview.byCurrency.some((b) => b.salesCount > 0) ? (
                      preview.byCurrency
                        .filter((b) => b.salesCount > 0)
                        .map((b) => (
                          <div key={b.currency} className="whitespace-nowrap">
                            {formatMoney(b.salesRevenue, b.currency)}
                          </div>
                        ))
                    ) : (
                      <div>{formatMoney(0, shop.currency)}</div>
                    )}
                  </div>
                ) : (
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(
                      preview.byCurrency[0]?.salesRevenue ?? preview.salesRevenue,
                      preview.byCurrency[0]?.currency ?? shop.currency,
                    )}
                  </div>
                )}
                {!isMultiCurrencyPreview && preview.salesTaxTotal > 0 && (
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    قبل الضريبة:{' '}
                    {formatMoney(
                      preview.salesRevenueExclTax,
                      preview.byCurrency[0]?.currency ?? shop.currency,
                    )}
                  </div>
                )}
                {isMultiCurrencyPreview && preview.salesTaxTotal > 0 && (
                  <div className="text-[10px] text-slate-500 mt-0.5 space-y-0.5">
                    {preview.byCurrency
                      .filter((b) => b.salesTaxTotal > 0)
                      .map((b) => (
                        <div key={b.currency} className="whitespace-nowrap">
                          قبل الضريبة: {formatMoney(b.salesRevenueExclTax, b.currency)}
                        </div>
                      ))}
                  </div>
                )}
                {preview.cancelledSalesCount > 0 && (
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    ملغاة: {preview.cancelledSalesCount}
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">تكلفة البضاعة ومصروفات التشغيل</div>
                {isMultiCurrencyPreview ? (
                  <div className="font-mono font-bold text-slate-900 mt-1 space-y-0.5 text-[11px]">
                    {preview.byCurrency
                      .filter((b) => b.salesCogs > 0 || b.operatingExpenses > 0)
                      .map((b) => (
                        <div key={b.currency} className="whitespace-nowrap">
                          {formatMoney(b.salesCogs + b.operatingExpenses, b.currency)}
                        </div>
                      ))}
                    {preview.byCurrency.every((b) => b.salesCogs === 0 && b.operatingExpenses === 0) && (
                      <div>{formatMoney(0, shop.currency)}</div>
                    )}
                  </div>
                ) : (
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(
                      preview.salesCogs + preview.operatingExpenses,
                      preview.byCurrency[0]?.currency ?? shop.currency,
                    )}
                  </div>
                )}
                <div className="text-[10px] text-slate-400 mt-0.5">
                  {isMultiCurrencyPreview
                    ? `مصروفات: ${
                        preview.byCurrency
                          .filter((b) => b.operatingExpenses > 0)
                          .map((b) => formatMoney(b.operatingExpenses, b.currency))
                          .join(' | ') || formatMoney(0, shop.currency)
                      }`
                    : `تكلفة: ${formatMoney(preview.salesCogs, preview.byCurrency[0]?.currency ?? shop.currency)}`}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">صافي ربح الفترة</div>
                {isMultiCurrencyPreview ? (
                  <div className="font-mono font-bold mt-1 space-y-0.5 text-[11px]">
                    {preview.byCurrency.map((b) => (
                      <div
                        key={b.currency}
                        className={`whitespace-nowrap ${
                          b.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatMoney(b.netProfit, b.currency)}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div
                    className={`font-mono font-bold mt-1 ${
                      (preview.byCurrency[0]?.netProfit ?? preview.netProfit) >= 0
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {formatMoney(
                      preview.byCurrency[0]?.netProfit ?? preview.netProfit,
                      preview.byCurrency[0]?.currency ?? shop.currency,
                    )}
                  </div>
                )}
                <div className="text-[10px] text-slate-400 mt-0.5">
                  {isMultiCurrencyPreview
                    ? 'بدون الضريبة · مصروفات كل عملة منفصلة'
                    : `مجمل: ${formatMoney(preview.grossProfit, preview.byCurrency[0]?.currency ?? shop.currency)} · بدون الضريبة`}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">المشتريات ({preview.purchasesCount} فاتورة)</div>
                {isMultiCurrencyPreview ? (
                  <div className="font-mono font-bold text-slate-900 mt-1 space-y-0.5 text-[11px]">
                    {preview.byCurrency.some((b) => b.purchasesCount > 0) ? (
                      preview.byCurrency
                        .filter((b) => b.purchasesCount > 0)
                        .map((b) => (
                          <div key={b.currency} className="whitespace-nowrap">
                            {formatMoney(b.purchasesTotal, b.currency)}
                          </div>
                        ))
                    ) : (
                      <div>{formatMoney(0, shop.currency)}</div>
                    )}
                  </div>
                ) : (
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(
                      preview.purchasesTotal,
                      preview.byCurrency[0]?.currency ?? shop.currency,
                    )}
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">صافي الخزينة المرحّل</div>
                {isMultiCurrencyPreview ? (
                  <>
                    <div className="font-mono font-bold text-sky-700 mt-1 space-y-0.5 text-[11px]">
                      {preview.byCurrency
                        .filter((b) => b.treasuryIn > 0 || b.treasuryOut > 0)
                        .map((b) => (
                          <div key={b.currency} className="whitespace-nowrap">
                            {formatMoney(b.carriedTreasuryBalance, b.currency)}
                          </div>
                        ))}
                      {preview.byCurrency.every(
                        (b) => b.treasuryIn === 0 && b.treasuryOut === 0,
                      ) && <div>{formatMoney(0, shop.currency)}</div>}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 space-y-0.5">
                      {preview.byCurrency
                        .filter((b) => b.treasuryIn > 0 || b.treasuryOut > 0)
                        .map((b) => (
                          <div key={b.currency} className="whitespace-nowrap">
                            وارد {formatMoney(b.treasuryIn, b.currency)} · منصرف{' '}
                            {formatMoney(b.treasuryOut, b.currency)}
                          </div>
                        ))}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="font-mono font-bold text-sky-700 mt-1">
                      {formatMoney(
                        preview.byCurrency[0]?.carriedTreasuryBalance ??
                          preview.carriedTreasuryBalance,
                        preview.byCurrency[0]?.currency ?? shop.currency,
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      وارد{' '}
                      {formatMoney(
                        preview.byCurrency[0]?.treasuryIn ?? preview.treasuryIn,
                        preview.byCurrency[0]?.currency ?? shop.currency,
                      )}{' '}
                      · منصرف{' '}
                      {formatMoney(
                        preview.byCurrency[0]?.treasuryOut ?? preview.treasuryOut,
                        preview.byCurrency[0]?.currency ?? shop.currency,
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">فواتير آجلة سيتم الإبقاء عليها</div>
                <div className="font-mono font-bold text-amber-700 mt-1">
                  {preview.openCreditSalesKept + preview.openCreditPurchasesKept} فاتورة
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  بيع آجل: {preview.openCreditSalesKept} · شراء آجل: {preview.openCreditPurchasesKept}
                </div>
              </div>
            </div>

            <div className="bg-white border border-amber-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <div>
                <span className="font-bold text-slate-900">ضريبة قيمة مضافة مستحقة</span>
                <span className="text-[11px] text-slate-500 mr-2">
                  {isMultiCurrencyPreview ? (
                    <>
                      (
                      {preview.byCurrency
                        .filter((b) => b.salesTaxTotal > 0 || b.purchasesTaxTotal > 0)
                        .map(
                          (b) =>
                            `${b.currency}: مخرجات ${formatMoney(b.salesTaxTotal, b.currency)} − مدخلات ${formatMoney(b.purchasesTaxTotal, b.currency)}`,
                        )
                        .join(' | ') || 'لا توجد ضريبة مسجلة'}{' '}
                      · مستبعدة من صافي الربح)
                    </>
                  ) : (
                    <>
                      (مخرجات{' '}
                      {formatMoney(
                        preview.salesTaxTotal,
                        preview.byCurrency[0]?.currency ?? shop.currency,
                      )}{' '}
                      − مدخلات{' '}
                      {formatMoney(
                        preview.purchasesTaxTotal,
                        preview.byCurrency[0]?.currency ?? shop.currency,
                      )}{' '}
                      · مستبعدة من صافي الربح)
                    </>
                  )}
                </span>
              </div>
              {isMultiCurrencyPreview ? (
                <div className="font-mono font-bold text-left space-y-0.5">
                  {preview.byCurrency
                    .filter((b) => b.salesTaxTotal > 0 || b.purchasesTaxTotal > 0)
                    .map((b) => (
                      <div
                        key={b.currency}
                        className={`whitespace-nowrap ${
                          b.vatPayable >= 0 ? 'text-amber-800' : 'text-emerald-700'
                        }`}
                      >
                        {formatMoney(b.vatPayable, b.currency)}
                      </div>
                    ))}
                  {preview.byCurrency.every(
                    (b) => b.salesTaxTotal === 0 && b.purchasesTaxTotal === 0,
                  ) && <span className="text-amber-800">{formatMoney(0, shop.currency)}</span>}
                </div>
              ) : (
                <span
                  className={`font-mono font-bold ${
                    preview.vatPayable >= 0 ? 'text-amber-800' : 'text-emerald-700'
                  }`}
                >
                  {formatMoney(
                    preview.vatPayable,
                    preview.byCurrency[0]?.currency ?? shop.currency,
                  )}
                </span>
              )}
            </div>

            {!preview.hasAnyActivityInRange && (
              <div className="text-xs text-slate-500 bg-white border border-dashed border-slate-300 rounded-lg p-3 text-center">
                لا توجد فواتير أو حركات خزينة حتى تاريخ {preview.toDate}.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Closing History */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900">
              سجل الإقفالات السابقة ({closings.length})
            </h3>
            <p className="text-xs text-slate-500">
              محاضر الإقفال المعتمدة مع إمكانية المعاينة والطباعة في أي وقت
            </p>
          </div>
        </div>

        {closings.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
            لم يتم تسجيل أي إقفال فترة بعد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 font-semibold">الفترة</th>
                  <th className="py-2.5 font-semibold text-center">الفواتير</th>
                  <th className="py-2.5 font-semibold text-center">إجمالي المبيعات</th>
                  <th className="py-2.5 font-semibold text-center">صافي الربح</th>
                  <th className="py-2.5 font-semibold text-center">حالة القفل</th>
                  <th className="py-2.5 font-semibold text-center">بواسطة</th>
                  <th className="py-2.5 font-semibold text-left">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {closings.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {c.fromDate} ← {c.toDate}
                    </td>
                    <td className="py-2.5 text-center text-slate-600">
                      {c.salesCount} بيع · {c.purchasesCount} شراء
                    </td>
                    <td className="py-2.5 text-center font-mono text-slate-900">
                      {formatMoney(c.salesRevenue, shop.currency)}
                    </td>
                    <td
                      className={`py-2.5 text-center font-mono font-bold ${
                        c.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatMoney(c.netProfit, shop.currency)}
                    </td>
                    <td className="py-2.5 text-center whitespace-nowrap">
                      {c.isUnlocked ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                          <LockOpen className="w-3.5 h-3.5" />
                          <span>مفكوكة{c.unlockedByName ? ` (${c.unlockedByName})` : ''}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                          <Lock className="w-3.5 h-3.5" />
                          <span>مقفلة</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-center text-slate-600">{c.closedByName}</td>
                    <td className="py-2.5 text-left">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedClosing(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <Printer className="w-3.5 h-3.5 text-sky-700" />
                          <span>عرض / طباعة</span>
                        </button>
                        {canClose && !c.isUnlocked && (
                          <button
                            type="button"
                            onClick={() => setUnlockTarget(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer whitespace-nowrap"
                          >
                            <LockOpen className="w-3.5 h-3.5" />
                            <span>فك الإقفال</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Inline Unlock Confirmation Modal */}
      {unlockTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 no-print"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                <LockOpen className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-sm text-slate-900">
                  تأكيد فك إقفال الفترة
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  هل أنت متأكد من فك إقفال الفترة ({unlockTarget.fromDate} ← {unlockTarget.toDate})؟
                  سيُسمح مجدداً بتعديل فواتير هذه الفترة، وسيتم تسجيل عملية فك الإقفال في سجل التعديلات باسمك.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={unlocking}
                onClick={() => setUnlockTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={unlocking}
                onClick={handleConfirmUnlock}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {unlocking ? 'جارٍ فك الإقفال...' : 'تأكيد فك الإقفال'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Closing Summary Modal */}
      {selectedClosing && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto print-modal-overlay"
          dir="rtl"
        >
          <div ref={closingPrintRef} className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden my-auto print-only">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 no-print">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-700" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  محضر إقفال فترة مالي
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClosing(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="text-center border-b border-slate-200 pb-4 space-y-1">
                <div className="font-display font-bold text-lg text-slate-900">{shop.shopName}</div>
                <div className="font-semibold text-slate-700">محضر إقفال وتصفية فترة</div>
                <div className="font-mono text-slate-500 tabular-nums">
                  من {selectedClosing.fromDate} إلى {selectedClosing.toDate}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 tabular-nums">
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">إجمالي المبيعات ({selectedClosing.salesCount})</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(selectedClosing.salesRevenue, shop.currency)}
                  </div>
                  {typeof selectedClosing.salesRevenueExclTax === 'number' &&
                    (selectedClosing.salesTaxTotal || 0) > 0 && (
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        قبل الضريبة:{' '}
                        {formatMoney(selectedClosing.salesRevenueExclTax, shop.currency)}
                      </div>
                    )}
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">التكلفة والمصروفات</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(
                      selectedClosing.salesCogs + selectedClosing.operatingExpenses,
                      shop.currency,
                    )}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">صافي الربح</div>
                  <div
                    className={`font-mono font-bold mt-1 ${
                      selectedClosing.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {formatMoney(selectedClosing.netProfit, shop.currency)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">
                    إجمالي المشتريات ({selectedClosing.purchasesCount})
                  </div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(selectedClosing.purchasesTotal, shop.currency)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">الرصيد المرحّل بالخزينة</div>
                  <div className="font-mono font-bold text-sky-700 mt-1">
                    {formatMoney(selectedClosing.carriedTreasuryBalance, shop.currency)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-slate-500">المساحة المفرغة</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {selectedClosing.purgeArchivedRecords
                      ? `${formatBytesAr(selectedClosing.freedBytes)} (${selectedClosing.purgedRecordsCount} سجل)`
                      : 'لم يتم التفريغ'}
                  </div>
                </div>
              </div>

              {(typeof selectedClosing.vatPayable === 'number' ||
                (selectedClosing.salesTaxTotal || 0) > 0) && (
                <div className="px-3.5 py-2.5 bg-amber-50/70 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-2 tabular-nums">
                  <span className="font-bold text-slate-900">
                    ضريبة قيمة مضافة مستحقة (مستبعدة من الربح)
                  </span>
                  <span className="font-mono font-bold text-amber-800">
                    {formatMoney(
                      selectedClosing.vatPayable ?? selectedClosing.salesTaxTotal ?? 0,
                      shop.currency,
                    )}
                  </span>
                </div>
              )}

              <div className="text-[11px] text-slate-600 space-y-1 pt-2 border-t border-slate-200">
                <div>
                  فواتير آجلة محتفظ بها: بيع ({selectedClosing.openCreditSalesKept}) · شراء (
                  {selectedClosing.openCreditPurchasesKept})
                </div>
                <div>المسؤول عن الإقفال: {selectedClosing.closedByName}</div>
                {selectedClosing.notes && <div>ملاحظات: {selectedClosing.notes}</div>}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 no-print">
                <button
                  type="button"
                  onClick={() => setSelectedClosing(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadPrintableHtml(closingPrintRef.current, {
                      title: 'محضر إقفال وتصفية فترة',
                      subtitle: `من ${selectedClosing.fromDate} إلى ${selectedClosing.toDate}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      shopAddress: shop.address,
                      paperMode: 'a4',
                      fileName: `محضر-اقفال-${selectedClosing.toDate}`,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>PDF / ملف</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    printReportElement(closingPrintRef.current, {
                      title: 'محضر إقفال وتصفية فترة',
                      subtitle: `من ${selectedClosing.fromDate} إلى ${selectedClosing.toDate}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      shopAddress: shop.address,
                      paperMode: 'a4',
                      fileName: `محضر-اقفال-${selectedClosing.toDate}`,
                      onPrintFallbackNeeded: () => {
                        downloadPrintableHtml(closingPrintRef.current, {
                          title: 'محضر إقفال وتصفية فترة',
                          subtitle: `من ${selectedClosing.fromDate} إلى ${selectedClosing.toDate}`,
                          shopName: shop.shopName,
                          shopPhone: shop.phone,
                          shopAddress: shop.address,
                          paperMode: 'a4',
                          fileName: `محضر-اقفال-${selectedClosing.toDate}`,
                        });
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة المحضر</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
