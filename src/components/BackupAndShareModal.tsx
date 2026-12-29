import { useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  DatabaseBackup,
  Download,
  Lock,
  Mail,
  MessageCircle,
  QrCode,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import { downloadJsonBackup, getLastBackupLabel } from '../lib/backupUtils';
import {
  buildNumberingMigrationProposal,
  formatNumberingMigrationReport,
} from '../lib/invoiceNumbers';
import { openExternalUrl, whatsappTextUrl } from '../lib/sharePdf';
import { formatQty, todayDateStr } from '../lib/format';
import {
  buildDefaultMigrationValues,
  inspectLegacyPieceFractions,
  type PieceMigrationApproval,
  type PieceMigrationPreview,
  type PieceMigrationRoundingMode,
} from '../lib/backupMigration';
import { isWholeNumber } from '../lib/qtyRules';
import { isLocalOfflineUid } from '../services/localOfflineStore';
import { isLicenseReadOnly, READ_ONLY_ERROR_MESSAGE } from '../lib/readOnlyGuard';
import { verifyAnyManagerPin } from '../lib/staffAuth';
import {
  backupHasManagerProof,
  SETUP_RESTORE_NO_PROOF_MESSAGE,
  SETUP_RESTORE_WRONG_PIN_MESSAGE,
} from '../lib/setupRestore';
import {
  buildRestaurantBackupSlice,
  createBackupSnapshot,
  fetchCloudBackupSnapshot,
  parseShopBackup,
  restoreShopBackup,
  type RestoreBackupResult,
  type ShopBackupPayload,
} from '../services/shopService';
import type {
  AuditActor,
  AuditLogEntry,
  Branch,
  BranchStockEntry,
  CashierShift,
  ChequeRecord,
  ClosingRecord,
  DeliveryPlatformOrder,
  DishRecipe,
  FishItem,
  PartyAccount,
  PurchaseInvoice,
  RestaurantOrder,
  RestaurantTable,
  SaleInvoice,
  ShopProfile,
  StaffUser,
  StockBatch,
  StockMovement,
  StocktakeRecord,
  TreasuryTransaction,
} from '../types/shop';

interface BackupAndShareModalProps {
  uid: string;
  userEmail: string;
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  stocktakes: StocktakeRecord[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  cheques?: ChequeRecord[];
  staff?: StaffUser[];
  auditLogs?: AuditLogEntry[];
  closings?: ClosingRecord[];
  branches?: Branch[];
  branchStock?: BranchStockEntry[];
  recipes?: DishRecipe[];
  batches?: StockBatch[];
  stockMovements?: StockMovement[];
  shifts?: CashierShift[];
  tables?: RestaurantTable[];
  orders?: RestaurantOrder[];
  deliveryOrders?: DeliveryPlatformOrder[];
  actor?: AuditActor;
  canBackupRestore?: boolean;
  /** Set on a branch device: export covers only this branch and is labelled as such. */
  branchScope?: { branchId: string; branchName?: string };
  /** Fresh-device setup restore: file alone is not proof; require backup manager PIN before preview/write. */
  requireBackupManagerPin?: boolean;
  onRestored?: () => void;
  onClose: () => void;
}

export function BackupAndShareModal({
  uid,
  userEmail,
  shop,
  items,
  parties,
  stocktakes,
  sales,
  purchases,
  treasury,
  cheques = [],
  staff = [],
  auditLogs = [],
  closings = [],
  branches = [],
  branchStock = [],
  recipes = [],
  batches = [],
  stockMovements = [],
  shifts = [],
  tables = [],
  orders = [],
  deliveryOrders = [],
  actor,
  canBackupRestore = true,
  branchScope,
  requireBackupManagerPin = false,
  onRestored,
  onClose,
}: BackupAndShareModalProps) {
  const [activeSection, setActiveSection] = useState<'share' | 'backup'>('backup');
  const [copied, setCopied] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => getLastBackupLabel());

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingBackup, setPendingBackup] = useState<ShopBackupPayload | null>(null);
  const [originalBackupRaw, setOriginalBackupRaw] = useState<string>('');
  const [originalBackupFileName, setOriginalBackupFileName] = useState<string>('');
  const [migrationPreview, setMigrationPreview] = useState<PieceMigrationPreview | null>(null);
  const [migrationValueInputs, setMigrationValueInputs] = useState<Record<string, string>>({});
  const [migrationApproved, setMigrationApproved] = useState(false);
  const [migrationIssuesAcked, setMigrationIssuesAcked] = useState(false);
  const [migrationNote, setMigrationNote] = useState('');
  const [safetyBackupDownloaded, setSafetyBackupDownloaded] = useState(false);
  const [restoreConfirmed, setRestoreConfirmed] = useState(false);
  const [backupPin, setBackupPin] = useState('');
  const [backupPinVerified, setBackupPinVerified] = useState(false);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [lastRestoreResult, setLastRestoreResult] = useState<RestoreBackupResult | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const appUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return window.location.origin;
  }, []);

  const shareMessage = `برنامج ${shop.shopName} لإدارة الأصناف والمبيعات (نشار) — المبيعات والمشتريات والمخزون والخزينة:\n${appUrl}`;
  const whatsappUrl = whatsappTextUrl(shareMessage);
  const mailtoUrl = `mailto:?subject=${encodeURIComponent(`رابط برنامج ${shop.shopName}`)}&body=${encodeURIComponent(shareMessage)}`;
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setStatusMessage({
        type: 'error',
        text: 'تعذر النسخ التلقائي. يمكنك تحديد الرابط ونسخه يدوياً.',
      });
    }
  }

  async function handleNativeShare() {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: shop.shopName,
        text: `فتح برنامج ${shop.shopName} لإدارة الأصناف والمبيعات (نشار)`,
        url: appUrl,
      });
    } catch {
      // User cancelled native share sheet
    }
  }

  function buildCurrentSnapshot() {
    return createBackupSnapshot({
      shop,
      items,
      parties,
      stocktakes,
      sales,
      purchases,
      treasury,
      cheques,
      staff,
      auditLogs,
      closings,
      branches,
      branchStock,
      restaurant: buildRestaurantBackupSlice({
        recipes,
        batches,
        stockMovements,
        shifts,
        tables,
        orders,
        deliveryOrders,
      }),
    });
  }

  async function handleDownloadBackup(forSafety = false) {
    if (!canBackupRestore) {
      setStatusMessage({ type: 'error', text: 'ليس لديك صلاحية إنشاء أو استعادة النسخ الاحتياطية.' });
      return;
    }
    setStatusMessage(null);
    setDownloading(true);
    try {
      // Cloud: fetch every collection paged from Firestore — the lists
      // in memory are capped subscriptions, so building from them
      // silently dropped older records. Local mode is uncapped.
      let snapshot: ShopBackupPayload;
      let fetchFailed = false;
      if (isLocalOfflineUid(uid)) {
        snapshot = { ...buildCurrentSnapshot(), completeness: { complete: true, scope: 'shop' } };
      } else {
        try {
          snapshot = await fetchCloudBackupSnapshot(uid, branchScope);
        } catch {
          fetchFailed = true;
          snapshot = {
            ...buildCurrentSnapshot(),
            completeness: {
              complete: false,
              scope: branchScope ? 'branch' : 'shop',
              ...(branchScope ? { branchId: branchScope.branchId, branchName: branchScope.branchName } : {}),
              note: 'تعذّر الجلب الكامل من السحابة؛ هذه النسخة من البيانات المعروضة على الجهاز فقط وقد تكون ناقصة.',
            },
          };
        }
      }
      const c = snapshot.completeness;
      const filename = c?.scope === 'branch'
        ? `nashar-backup-branch-${c.branchId || 'branch'}-${todayDateStr()}.json`
        : c && !c.complete
          ? `nashar-backup-INCOMPLETE-${todayDateStr()}.json`
          : undefined;
      const nowLabel = downloadJsonBackup(snapshot, filename);
      setLastBackupAt(nowLabel);
      if (forSafety) setSafetyBackupDownloaded(true);
      if (c?.scope === 'branch') {
        setStatusMessage({
          type: 'error',
          text: `تم تنزيل نسخة فرع فقط (${c.branchName || c.branchId}) — ليست نسخة كاملة للمحل ولا تشمل بيانات الفروع الأخرى${c.missingCollections?.length ? ` ولا أقسام: ${c.missingCollections.join('، ')}` : ''}. لا تستعدها على حساب المحل الرئيسي.`,
        });
      } else if (c && !c.complete) {
        setStatusMessage({
          type: 'error',
          text: `تنبيه: النسخة المنزّلة غير مكتملة${fetchFailed ? ' (تعذّر الجلب الكامل من السحابة)' : ''}${c.cappedCollections?.length ? ` — أقسام بلغت حد الجلب: ${c.cappedCollections.join('، ')}` : ''}${c.note ? ` ${c.note}` : ''} أعد التنزيل وأنت متصل قبل الاعتماد عليها.`,
        });
      } else if (!forSafety) {
        setStatusMessage({
          type: 'success',
          text: 'تم تنزيل النسخة الاحتياطية الكاملة بنجاح (جُلبت كل الأقسام من السحابة: الإعدادات والفواتير والخزينة والمخزون والصلاحيات). احتفظ بالملف في مكان آمن.',
        });
      }
    } finally {
      setDownloading(false);
    }
  }

  function resetPendingRestoreState() {
    setPendingBackup(null);
    setOriginalBackupRaw('');
    setOriginalBackupFileName('');
    setMigrationPreview(null);
    setMigrationValueInputs({});
    setMigrationApproved(false);
    setMigrationIssuesAcked(false);
    setMigrationNote('');
    setSafetyBackupDownloaded(false);
    setRestoreConfirmed(false);
    setBackupPin('');
    setBackupPinVerified(false);
  }

  function applyBulkMigrationRounding(mode: PieceMigrationRoundingMode) {
    if (!migrationPreview) return;
    const defaults = buildDefaultMigrationValues(migrationPreview, mode);
    const nextInputs: Record<string, string> = {};
    for (const [k, v] of Object.entries(defaults)) {
      nextInputs[k] = String(v);
    }
    setMigrationValueInputs(nextInputs);
    setMigrationApproved(false);
  }

  function handleDownloadOriginalBackup() {
    if (!originalBackupRaw) return;
    const blob = new Blob([originalBackupRaw], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const base = originalBackupFileName ? originalBackupFileName.replace(/\.json$/i, '') : `backup-${todayDateStr()}`;
    link.download = `${base}-original.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function parseMigrationWholeQty(raw: string | undefined): number | null {
    if (raw === undefined || raw.trim() === '') return null;
    const normalized = raw
      .trim()
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    const num = Number(normalized);
    if (!Number.isFinite(num) || num < 0 || !isWholeNumber(num)) return null;
    return Math.round(num);
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    setStatusMessage(null);
    resetPendingRestoreState();
    setLastRestoreResult(null);
    if (isLicenseReadOnly()) {
      setStatusMessage({ type: 'error', text: READ_ONLY_ERROR_MESSAGE });
      e.target.value = '';
      return;
    }
    if (!canBackupRestore) {
      setStatusMessage({ type: 'error', text: 'ليس لديك صلاحية استعادة النسخ الاحتياطية.' });
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onerror = () => {
      resetPendingRestoreState();
      setStatusMessage({
        type: 'error',
        text: 'تعذر قراءة الملف المختار. تأكد أنه ملف نصي (JSON) سليم وغير تالف.',
      });
    };
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        const parsed = parseShopBackup(text);
        if (requireBackupManagerPin && !backupHasManagerProof(parsed.staff)) {
          resetPendingRestoreState();
          setStatusMessage({ type: 'error', text: SETUP_RESTORE_NO_PROOF_MESSAGE });
          return;
        }
        const preview = inspectLegacyPieceFractions(parsed);
        const defaults = buildDefaultMigrationValues(preview, 'nearest');
        const nextInputs: Record<string, string> = {};
        for (const [k, v] of Object.entries(defaults)) {
          nextInputs[k] = String(v);
        }
        setPendingBackup(parsed);
        setOriginalBackupRaw(text);
        setOriginalBackupFileName(file.name);
        setMigrationPreview(preview);
        setMigrationValueInputs(nextInputs);
      } catch (err) {
        resetPendingRestoreState();
        setStatusMessage({
          type: 'error',
          text: err instanceof Error ? err.message : 'تعذر قراءة ملف النسخة الاحتياطية.',
        });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function handleVerifyBackupPin() {
    if (!pendingBackup) return;
    setVerifyingPin(true);
    setStatusMessage(null);
    try {
      const mgr = await verifyAnyManagerPin(uid, backupPin, (pendingBackup.staff ?? []) as StaffUser[]);
      if (!mgr) {
        setBackupPinVerified(false);
        setStatusMessage({ type: 'error', text: SETUP_RESTORE_WRONG_PIN_MESSAGE });
        return;
      }
      setBackupPinVerified(true);
      setBackupPin('');
    } finally {
      setVerifyingPin(false);
    }
  }

  async function handleConfirmRestore() {
    if (!pendingBackup || !canBackupRestore) return;
    if (requireBackupManagerPin && !backupPinVerified) {
      setStatusMessage({ type: 'error', text: SETUP_RESTORE_WRONG_PIN_MESSAGE });
      return;
    }
    if (!safetyBackupDownloaded) {
      setStatusMessage({
        type: 'error',
        text: 'يجب تنزيل نسخة احتياطية للحالة الحالية أولاً قبل استبدال البيانات.',
      });
      return;
    }
    if (!restoreConfirmed) {
      setStatusMessage({
        type: 'error',
        text: 'يرجى تفعيل مربع التأكيد للإقرار بأن الاستعادة ستستبدل جميع البيانات الحالية بالكامل.',
      });
      return;
    }
    const hasAdjustments = Boolean(migrationPreview && migrationPreview.adjustments.length > 0);
    const hasConsistencyIssues = Boolean(migrationPreview && migrationPreview.consistencyIssues.length > 0);
    const needsPieceMigration = hasAdjustments || hasConsistencyIssues;
    let migrationApproval: PieceMigrationApproval | undefined;
    if (needsPieceMigration && migrationPreview) {
      if (hasConsistencyIssues && !migrationIssuesAcked) {
        setStatusMessage({
          type: 'error',
          text: 'توجد تعارضات بين مرآة الصنف ورصيد الفرع الرئيسي؛ راجعها وفعّل مربع الموافقة على توحيد الأرصدة من الفرع الرئيسي قبل المتابعة.',
        });
        return;
      }
      if (!migrationApproved) {
        setStatusMessage({
          type: 'error',
          text: 'راجع معاينة ترحيل كميات القطعة الكسرية وفعّل مربع الموافقة على تسوية المخزون قبل المتابعة.',
        });
        return;
      }
      const valuesByKey: Record<string, number> = {};
      for (const adj of migrationPreview.adjustments) {
        const parsedVal = parseMigrationWholeQty(migrationValueInputs[adj.key]);
        if (parsedVal === null) {
          setStatusMessage({
            type: 'error',
            text: `القيمة المعتمدة للصنف «${adj.itemName}» (${adj.fieldLabel}) يجب أن تكون عدداً صحيحاً صفراً أو أكبر.`,
          });
          return;
        }
        valuesByKey[adj.key] = parsedVal;
      }
      migrationApproval = {
        approved: true,
        valuesByKey,
        ...(hasConsistencyIssues ? { acknowledgeInconsistencies: migrationIssuesAcked } : {}),
        ...(migrationNote.trim() ? { note: migrationNote.trim() } : {}),
      };
    }
    setRestoring(true);
    setStatusMessage(null);
    try {
      const res = await restoreShopBackup(
        uid,
        pendingBackup,
        {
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
        },
        actor,
        migrationApproval,
      );
      resetPendingRestoreState();
      setLastRestoreResult(res);
      onRestored?.();
      setStatusMessage(
        (res.failedRestoreOps ?? 0) > 0
          ? {
              type: 'error',
              text: `استعادة جزئية: فشل ${res.failedRestoreOps} عملية، والبيانات المكتملة محفوظة. راجع ملخص الأعداد والتنبيهات أسفل، وأعد الاستعادة بعد إصلاح سبب الفشل.`,
            }
          : {
              type: 'success',
              text: res.migrationAdjustedCount
                ? `تمت استعادة النسخة الاحتياطية بنجاح مع ترحيل ${res.migrationAdjustedCount} قيمة قطعة كسرية وتسجيلها كتسوية مخزون معتمدة مع الحفاظ على الفواتير الأصلية.`
                : 'تمت استعادة النسخة الاحتياطية بالكامل بنجاح واستُبدلت البيانات الحالية، كما سُجِّلت العملية في سجل التدقيق.',
            },
      );
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'حدث خطأ أثناء استعادة النسخة الاحتياطية.',
      });
    } finally {
      setRestoring(false);
    }
  }

  const currentCounts: { label: string; value: number }[] = [
    { label: 'الأصناف', value: items.length },
    { label: 'العملاء/الموردون', value: parties.length },
    { label: 'الجرد', value: stocktakes.length },
    { label: 'المبيعات', value: sales.length },
    { label: 'المشتريات', value: purchases.length },
    { label: 'الخزينة', value: treasury.length },
    { label: 'الشيكات', value: cheques.length },
    { label: 'المستخدمون', value: staff.length },
    { label: 'التدقيق', value: auditLogs.length },
    { label: 'الإقفالات', value: closings.length },
    { label: 'الدفعات', value: batches.length },
    { label: 'حركات المخزون', value: stockMovements.length },
    { label: 'الورديات', value: shifts.length },
  ];

  // Report-only numbering/branch audit: detects duplicates + branchless
  // records and proposes fixes. It never writes or renumbers anything.
  const numberingProposal = buildNumberingMigrationProposal({
    sales,
    purchases,
    branchCount: Math.max(1, branches.length),
    nextSaleSeq: shop.nextSaleSeq,
    nextPurchaseSeq: shop.nextPurchaseSeq,
    branchScoped: {
      treasury, stockMovements, batches, shifts, orders, tables,
      deliveryOrders, stocktakes, closings, auditLogs,
    },
  });
  const numberingReport = formatNumberingMigrationReport(numberingProposal, {
    scopeNote: branchScope
      ? 'النطاق: بيانات هذا الفرع المحملة حالياً فقط، فقد توجد سجلات أخرى غير ظاهرة هنا.'
      : 'النطاق: البيانات المحملة حالياً في البرنامج؛ إن تجاوزت السجلات حد التحميل فقد توجد سجلات أخرى غير مفحوصة.',
  });
  const branchlessTotal = Object.values(numberingProposal.branchlessCounts)
    .reduce((n, v) => n + v, 0);

  function handleDownloadNumberingReport() {
    const blob = new Blob([numberingReport], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `marsaa-numbering-report-${todayDateStr()}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const previewCounts: { label: string; value: number }[] = pendingBackup
    ? [
        { label: 'الأصناف', value: pendingBackup.items.length },
        { label: 'العملاء/الموردون', value: pendingBackup.parties?.length ?? 0 },
        { label: 'الجرد', value: pendingBackup.stocktakes?.length ?? 0 },
        { label: 'المبيعات', value: pendingBackup.sales.length },
        { label: 'المشتريات', value: pendingBackup.purchases.length },
        { label: 'الخزينة', value: pendingBackup.treasury.length },
        { label: 'الشيكات', value: pendingBackup.cheques?.length ?? 0 },
        { label: 'المستخدمون', value: pendingBackup.staff?.length ?? 0 },
        { label: 'التدقيق', value: pendingBackup.auditLogs?.length ?? 0 },
        { label: 'الإقفالات', value: pendingBackup.closings?.length ?? 0 },
        { label: 'الدفعات', value: pendingBackup.restaurant?.batches?.length ?? 0 },
        { label: 'حركات المخزون', value: pendingBackup.restaurant?.stockMovements?.length ?? 0 },
        { label: 'الورديات', value: pendingBackup.restaurant?.shifts?.length ?? 0 },
      ]
    : [];

  const resultCounts: { label: string; value: number }[] = lastRestoreResult
    ? [
        { label: 'الأصناف', value: lastRestoreResult.itemsRestored },
        { label: 'العملاء/الموردون', value: lastRestoreResult.partiesRestored },
        { label: 'الجرد', value: lastRestoreResult.stocktakesRestored },
        { label: 'المبيعات', value: lastRestoreResult.salesRestored },
        { label: 'المشتريات', value: lastRestoreResult.purchasesRestored },
        { label: 'الخزينة', value: lastRestoreResult.treasuryRestored },
        { label: 'الشيكات', value: lastRestoreResult.chequesRestored },
        { label: 'المستخدمون', value: lastRestoreResult.staffRestored },
        { label: 'التدقيق', value: lastRestoreResult.auditLogsRestored },
        { label: 'الإقفالات', value: lastRestoreResult.closingsRestored },
        { label: 'الدفعات', value: lastRestoreResult.batchesRestored },
        { label: 'حركات المخزون', value: lastRestoreResult.stockMovementsRestored },
        { label: 'الورديات', value: lastRestoreResult.shiftsRestored },
      ]
    : [];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <DatabaseBackup className="w-4 h-4 text-sky-700" />
            <h3 className="font-display font-bold text-base text-slate-900">
              النسخ الاحتياطي ومشاركة الجهاز
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setActiveSection('backup');
                setStatusMessage(null);
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeSection === 'backup'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              النسخ الاحتياطي والاستعادة
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSection('share');
                setStatusMessage(null);
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeSection === 'share'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              فتح على جهاز آخر وإرسال الرابط
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {statusMessage && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          {activeSection === 'backup' ? (
            !canBackupRestore ? (
              <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-2">
                <Lock className="w-6 h-6 text-slate-400 mx-auto" />
                <div className="text-sm font-bold text-slate-800">غير مصرح بالوصول</div>
                <p className="text-xs text-slate-600">
                  ليس لديك صلاحية إنشاء أو تنزيل أو استعادة النسخ الاحتياطية. راجع مدير النظام.
                </p>
              </div>
            ) : (
            <div className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">ملخص البيانات الحالية في حسابك</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    تسلسل البيع: {shop.nextSaleSeq || 1} · الشراء: {shop.nextPurchaseSeq || 1}
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 tabular-nums">
                  {currentCounts.map((c) => (
                    <div key={c.label} className="bg-white border border-slate-200 rounded p-2 text-center">
                      <div className="text-slate-500 text-[11px]">{c.label}</div>
                      <div className="font-mono font-bold text-slate-900 mt-0.5">{c.value}</div>
                    </div>
                  ))}
                </div>
                {lastBackupAt && (
                  <div className="text-[11px] text-slate-500 pt-1">
                    آخر نسخة تم تنزيلها: <span className="tabular-nums">{lastBackupAt}</span>
                  </div>
                )}
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-2 text-xs">
                <div className="font-semibold text-slate-900">فحص تكرار الأرقام والسجلات بدون فرع (تقرير فقط)</div>
                <p className="text-slate-700 leading-relaxed">
                  أرقام مكررة في البيانات المحملة: <strong>{numberingProposal.duplicates.length}</strong>
                  {' · '}سجلات بدون فرع: <strong>{branchlessTotal}</strong>.
                  هذا الفحص لا يعدّل أي سجل ولا يعيد ترقيم أي فاتورة؛ التقرير يقترح فقط،
                  وأي تنفيذ يحتاج موافقتك الصريحة أولاً.
                </p>
                <button
                  type="button"
                  onClick={handleDownloadNumberingReport}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>تنزيل تقرير الاقتراح (بدون أي تعديل)</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={downloading}
                  onClick={() => void handleDownloadBackup(false)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>{downloading ? 'جارٍ جلب كل البيانات...' : branchScope ? `تنزيل نسخة هذا الفرع فقط (${branchScope.branchName || branchScope.branchId})` : 'تنزيل نسخة احتياطية كاملة (JSON)'}</span>
                </button>

                <button
                  type="button"
                  disabled={isLicenseReadOnly()}
                  onClick={() => fileInputRef.current?.click()}
                  title={isLicenseReadOnly() ? READ_ONLY_ERROR_MESSAGE : undefined}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4 text-sky-700" />
                  <span>
                    {isLicenseReadOnly()
                      ? 'الاستعادة مقفلة (وضع القراءة فقط)'
                      : 'استعادة من ملف نسخة احتياطية'}
                  </span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileSelected}
                  className="hidden"
                />
              </div>

              {pendingBackup && (
                <div className="border-2 border-red-200 bg-red-50/60 rounded-xl p-4 space-y-3 text-xs">
                  <div className="flex items-start gap-2 text-red-900">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div className="space-y-1 leading-relaxed">
                      <div className="font-bold">
                        تحذير مهم: الاستعادة تستبدل جميع البيانات الحالية بالكامل (لا دمج)
                      </div>
                      <p className="text-red-800">
                        المساحة المستهدفة: {requireBackupManagerPin ? 'مساحة جديدة فارغة على هذا الجهاز' : `المساحة الحالية (${shop.shopName})`}. سيُحذف كل سجل أُضيف بعد تاريخ هذه النسخة، وتعود الإعدادات وملفات الضريبة
                        والبيانات مطابقة للملف المختار. استثناء واحد: عداد أرقام الفواتير لا يرجع للخلف أبداً، فإذا كان هذا الجهاز قد أصدر أرقاماً أحدث من الملف بقي العداد متقدماً منعاً لتكرار رقم فاتورة، وسيظهر ذلك في تقرير الاستعادة.
                      </p>
                    </div>
                  </div>

                  {requireBackupManagerPin && !backupPinVerified ? (
                    <div className="bg-white border border-red-200 rounded-lg p-3 space-y-2">
                      <div className="font-bold text-slate-900">التحقق من صلاحية الاستعادة</div>
                      <p className="text-slate-700">وجود الملف وحده ليس إثبات صلاحية. أدخل رمز مدير المساحة التي تخصها النسخة؛ لن تُعرض بيانات الملف ولن تُكتب أي بيانات قبل التحقق.</p>
                      <div className="flex gap-2">
                        <input type="password" inputMode="numeric" autoComplete="off" value={backupPin}
                          onChange={(e) => setBackupPin(e.target.value)} placeholder="رمز مدير النسخة"
                          className="flex-1 px-3 py-2 border border-slate-300 rounded-lg" />
                        <button type="button" disabled={verifyingPin || !backupPin.trim()}
                          onClick={() => void handleVerifyBackupPin()}
                          className="px-4 py-2 rounded-lg bg-sky-700 text-white font-semibold disabled:opacity-50 cursor-pointer">
                          {verifyingPin ? 'جارٍ التحقق...' : 'تحقق'}
                        </button>
                      </div>
                    </div>
                  ) : (
                  <div className="bg-white border border-red-200 rounded-lg p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-slate-800">
                      <div>
                        المحل: <strong>{pendingBackup.shop.shopName}</strong> (إصدار النسخة:{' '}
                        <span className="font-mono">v{pendingBackup.version}</span>)
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        تسلسل البيع: {pendingBackup.shop.nextSaleSeq} · الشراء:{' '}
                        {pendingBackup.shop.nextPurchaseSeq}
                      </div>
                    </div>
                    <div className="text-[11px] font-semibold text-slate-700">
                      معاينة أعداد السجلات داخل الملف:
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 tabular-nums">
                      {previewCounts.map((c) => (
                        <div
                          key={c.label}
                          className="flex items-center justify-between px-2 py-1 rounded bg-slate-50 border border-slate-200 text-[11px]"
                        >
                          <span className="text-slate-600">{c.label}</span>
                          <span className="font-mono font-bold text-slate-900">{c.value}</span>
                        </div>
                      ))}
                    </div>
                    {(pendingBackup.sales.length === 0 || pendingBackup.treasury.length === 0) &&
                      (sales.length > 0 || treasury.length > 0) && (
                        <div className="text-[11px] text-red-800 bg-red-50 border border-red-200 rounded px-2.5 py-1.5 font-semibold">
                          تنبيه: هذا الملف لا يحتوي على{' '}
                          {pendingBackup.sales.length === 0 && pendingBackup.treasury.length === 0
                            ? 'مبيعات ولا حركات خزينة'
                            : pendingBackup.sales.length === 0
                              ? 'مبيعات'
                              : 'حركات خزينة'}
                          ، بينما مساحتك الحالية فيها مبيعات ({sales.length}) وحركات خزينة ({treasury.length}).
                          الاستعادة ستمسحها. تأكد أن هذا هو الملف الصحيح قبل المتابعة.
                        </div>
                      )}
                    {pendingBackup.completeness && !pendingBackup.completeness.complete && (
                      <div className="text-[11px] text-red-900 bg-red-100 border border-red-300 rounded px-2.5 py-1.5 font-bold">
                        تحذير: هذا الملف نسخة {pendingBackup.completeness.scope === 'branch'
                          ? `فرع فقط (${pendingBackup.completeness.branchName || pendingBackup.completeness.branchId || ''}) وليس نسخة كاملة للمحل`
                          : 'غير مكتملة'}
                        {pendingBackup.completeness.missingCollections?.length
                          ? ` — أقسام غير موجودة: ${pendingBackup.completeness.missingCollections.join('، ')}`
                          : ''}
                        {pendingBackup.completeness.cappedCollections?.length
                          ? ` — أقسام ناقصة عند حد الجلب: ${pendingBackup.completeness.cappedCollections.join('، ')}`
                          : ''}
                        . الاستعادة ستستبدل كل البيانات الحالية بهذا المحتوى الناقص.
                      </div>
                    )}
                    {!pendingBackup.restaurant && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        ملاحظة: هذه نسخة قديمة لا تحتوي على قسم الدفعات والورديات؛
                        ستُفرغ تلك الأقسام لتطابق الملف.
                      </div>
                    )}
                    {migrationPreview &&
                      (migrationPreview.adjustments.length > 0 ||
                        migrationPreview.consistencyIssues.length > 0) && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2.5 text-[11px] text-amber-950">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="font-bold text-amber-900 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                              <span>
                                معاينة ترحيل كميات «قطعة» كسرية ({migrationPreview.affectedItemCount} صنف · {migrationPreview.adjustments.length} حقل{migrationPreview.consistencyIssues.length > 0 ? ` · ${migrationPreview.consistencyIssues.length} تعارض` : ''})
                              </span>
                            </div>
                            <p className="text-amber-900 leading-relaxed">
                              بدلاً من رفض النسخة أو التقريب الصامت، اختر الأعداد الصحيحة لكل صنف وسيُسجَّل التصحيح الفعلي <strong>مرة واحدة لكل فرع</strong> كـ<strong>تسوية مخزون معتمدة</strong> (مع اشتقاق مرآة الصنف من الفرع الرئيسي دون تكرار)، والحفاظ على الملف الأصلي وفواتير البيع والشراء كما هي بدون تعديل.
                            </p>
                          </div>
                          {originalBackupRaw && (
                            <button
                              type="button"
                              onClick={handleDownloadOriginalBackup}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer whitespace-nowrap"
                            >
                              <Download className="w-3 h-3" />
                              <span>حفظ الملف الأصلي</span>
                            </button>
                          )}
                        </div>

                        {migrationPreview.consistencyIssues.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-300 text-rose-950 space-y-2">
                            <div className="font-bold text-rose-900 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                              <span>
                                فحص الاتساق: تم رصد {migrationPreview.consistencyIssues.length} تعارض بين مرآة الصنف وسجلات الفروع
                              </span>
                            </div>
                            <ul className="list-disc pr-4 space-y-1 text-[10.5px] leading-relaxed text-rose-900">
                              {migrationPreview.consistencyIssues.map((issue) => (
                                <li key={issue.key}>{issue.message}</li>
                              ))}
                            </ul>
                            <label className="flex items-start gap-2 cursor-pointer select-none font-semibold text-rose-950 pt-0.5">
                              <input
                                type="checkbox"
                                checked={migrationIssuesAcked}
                                onChange={(e) => setMigrationIssuesAcked(e.target.checked)}
                                className="mt-0.5 rounded border-rose-400 text-rose-700 focus:ring-rose-600"
                              />
                              <span>
                                أوافق على اعتماد رصيد الفرع الرئيسي كمصدر وحيد واشتقاق مرآة الصنف منه وإزالة التكرار/التعارض أثناء الاستعادة.
                              </span>
                            </label>
                          </div>
                        )}

                        {migrationPreview.adjustments.length > 0 && (
                          <>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-amber-900">تطبيق سريع:</span>
                              <button
                                type="button"
                                onClick={() => applyBulkMigrationRounding('nearest')}
                                className="px-2 py-0.5 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-medium cursor-pointer"
                              >
                                أقرب عدد صحيح
                              </button>
                              <button
                                type="button"
                                onClick={() => applyBulkMigrationRounding('floor')}
                                className="px-2 py-0.5 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-medium cursor-pointer"
                              >
                                تقريب للأدنى
                              </button>
                              <button
                                type="button"
                                onClick={() => applyBulkMigrationRounding('ceil')}
                                className="px-2 py-0.5 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-medium cursor-pointer"
                              >
                                تقريب للأعلى
                              </button>
                            </div>

                            <div className="max-h-56 overflow-y-auto bg-white border border-amber-200 rounded-lg overflow-x-auto">
                              <table className="w-full text-[11px]">
                                <thead className="bg-amber-100/70 text-amber-950 sticky top-0">
                                  <tr>
                                    <th className="py-1.5 px-2 text-right font-semibold">الصنف</th>
                                    <th className="py-1.5 px-2 text-right font-semibold">الحقل</th>
                                    <th className="py-1.5 px-2 text-center font-semibold">الأصلي</th>
                                    <th className="py-1.5 px-2 text-center font-semibold">المعتمد</th>
                                    <th className="py-1.5 px-2 text-center font-semibold">الفرق</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-amber-100">
                                  {migrationPreview.adjustments.map((adj) => {
                                    const rawVal = migrationValueInputs[adj.key] ?? '';
                                    const parsedVal = parseMigrationWholeQty(rawVal);
                                    const diff = parsedVal !== null ? Number((parsedVal - adj.originalValue).toFixed(3)) : null;
                                    return (
                                      <tr key={adj.key}>
                                        <td className="py-1.5 px-2 font-semibold text-slate-900">
                                          {adj.itemName}
                                          {adj.branchName && (
                                            <span className="mr-1 text-[10px] font-normal text-slate-500">
                                              ({adj.branchName})
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2 text-slate-700 whitespace-nowrap">
                                          {adj.fieldLabel}
                                        </td>
                                        <td className="py-1.5 px-2 text-center font-mono text-rose-700 font-bold tabular-nums">
                                          {formatQty(adj.originalValue)}
                                        </td>
                                        <td className="py-1.5 px-2 text-center">
                                          <input
                                            type="text"
                                            inputMode="numeric"
                                            value={rawVal}
                                            aria-invalid={parsedVal === null}
                                            onChange={(e) => {
                                              const next = e.target.value;
                                              setMigrationValueInputs((prev) => ({ ...prev, [adj.key]: next }));
                                              setMigrationApproved(false);
                                            }}
                                            className={`w-16 mx-auto px-1.5 py-0.5 text-center font-mono font-bold tabular-nums border rounded ${
                                              parsedVal === null
                                                ? 'border-red-500 bg-red-50 text-red-800'
                                                : 'border-slate-300 bg-white text-slate-900'
                                            }`}
                                          />
                                        </td>
                                        <td
                                          className={`py-1.5 px-2 text-center font-mono font-semibold tabular-nums whitespace-nowrap ${
                                            diff === null
                                              ? 'text-red-600'
                                              : diff > 0
                                                ? 'text-emerald-700'
                                                : 'text-rose-700'
                                          }`}
                                          dir="ltr"
                                        >
                                          {diff === null ? 'غير صحيح' : `${diff > 0 ? '+' : ''}${formatQty(diff)}`}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </>
                        )}

                        {migrationPreview.historicalInvoiceLines.length > 0 && (
                          <div className="p-2 rounded bg-white border border-amber-200 text-slate-700 space-y-1">
                            <div className="font-semibold text-slate-900">
                              فواتير تاريخية بها كميات قطعة كسرية ({migrationPreview.historicalInvoiceLines.length} بند) — محفوظة كما هي بدون تعديل:
                            </div>
                            <div className="max-h-20 overflow-y-auto text-[10px] space-y-0.5">
                              {migrationPreview.historicalInvoiceLines.slice(0, 30).map((ln, idx) => (
                                <div key={`${ln.source}-${ln.invoiceNumber}-${idx}`} className="flex items-center justify-between gap-2">
                                  <span>
                                    {ln.source === 'sale' ? 'بيع' : 'شراء'} #{ln.invoiceNumber} — {ln.itemName}
                                  </span>
                                  <span className="font-mono font-semibold">{formatQty(ln.qty)} قطعة</span>
                                </div>
                              ))}
                              {migrationPreview.historicalInvoiceLines.length > 30 && (
                                <div className="text-slate-500">
                                  +{migrationPreview.historicalInvoiceLines.length - 30} بند آخر محفوظ بدون تعديل.
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        <input
                          type="text"
                          value={migrationNote}
                          maxLength={120}
                          onChange={(e) => setMigrationNote(e.target.value)}
                          placeholder="ملاحظة اختيارية تُرفق بتسوية المخزون المعتمدة..."
                          className="w-full px-2.5 py-1.5 text-[11px] bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />

                        <label className="flex items-start gap-2 cursor-pointer select-none font-semibold text-amber-950">
                          <input
                            type="checkbox"
                            checked={migrationApproved}
                            onChange={(e) => setMigrationApproved(e.target.checked)}
                            className="mt-0.5 rounded border-amber-400 text-amber-700 focus:ring-amber-600"
                          />
                          <span>
                            أوافق على اعتماد هذه القيم الصحيحة وتسجيل فرق المخزون كتسوية جرد رسمية معتمدة، مع الإبقاء على النسخة الأصلية والفواتير دون تغيير.
                          </span>
                        </label>
                      </div>
                    )}
                    {migrationPreview &&
                      migrationPreview.adjustments.length === 0 &&
                      migrationPreview.consistencyIssues.length === 0 &&
                      migrationPreview.historicalInvoiceLines.length > 0 && (
                        <div className="text-[11px] text-sky-900 bg-sky-50 border border-sky-200 rounded px-2.5 py-1.5">
                          ملاحظة: أرصدة الأصناف كلها صحيحة، لكن توجد {migrationPreview.historicalInvoiceLines.length} بنود في فواتير قديمة بكميات قطعة كسرية وستُحفظ الفواتير التاريخية كما هي دون أي تعديل.
                        </div>
                      )}
                  </div>

                  )}
                  <div className="p-3 rounded-lg bg-white border border-red-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-slate-800">
                      {safetyBackupDownloaded ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : (
                        <Download className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                      <span className="font-semibold">
                        {safetyBackupDownloaded
                          ? 'تم تنزيل نسخة أمان للحالة الحالية'
                          : 'الخطوة 1 (إلزامية): نزّل نسخة احتياطية للحالة الحالية أولاً'}
                      </span>
                    </div>
                    <button
                      type="button"
                        disabled={downloading}
                        onClick={() => void handleDownloadBackup(true)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer whitespace-nowrap"
                    >
                      تنزيل نسخة أمان
                    </button>
                  </div>

                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-white border border-red-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={restoreConfirmed}
                      onChange={(e) => setRestoreConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-red-300 text-red-700 focus:ring-red-600"
                    />
                    <span className="text-red-950 font-semibold leading-relaxed">
                      أؤكد فهمي أن الاستعادة ستحذف وتستبدل جميع البيانات الحالية بالكامل (لا دمج)
                    </span>
                  </label>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={restoring}
                      onClick={() => {
                        resetPendingRestoreState();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      إلغاء
                    </button>
                    <button
                      type="button"
                      disabled={
                        restoring ||
                        !safetyBackupDownloaded ||
                        !restoreConfirmed ||
                        (requireBackupManagerPin && !backupPinVerified) ||
                        Boolean(
                          migrationPreview &&
                            (migrationPreview.adjustments.length > 0 ||
                              migrationPreview.consistencyIssues.length > 0) &&
                            (!migrationApproved ||
                              (migrationPreview.consistencyIssues.length > 0 &&
                                !migrationIssuesAcked) ||
                              migrationPreview.adjustments.some(
                                (adj) => parseMigrationWholeQty(migrationValueInputs[adj.key]) === null,
                              )),
                        )
                      }
                      onClick={() => void handleConfirmRestore()}
                      className="px-4 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {restoring ? 'جارٍ الاستعادة...' : 'الخطوة 2: تأكيد الاستعادة والاستبدال'}
                    </button>
                  </div>
                </div>
              )}

              {lastRestoreResult && (
                <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl p-4 space-y-2 text-xs">
                  <div className="font-bold text-emerald-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    <span>تقرير أعداد السجلات المستعادة (مطابق للملف):</span>
                  </div>
                  {(lastRestoreResult.restoreWarnings ?? []).map((w) => (
                    <div key={w} className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 font-semibold">
                      {w}
                    </div>
                  ))}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 tabular-nums">
                    {resultCounts.map((c) => (
                      <div
                        key={c.label}
                        className="flex items-center justify-between px-2 py-1 rounded bg-white border border-emerald-200 text-[11px]"
                      >
                        <span className="text-slate-600">{c.label}</span>
                        <span className="font-mono font-bold text-emerald-900">{c.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            )
          ) : (
            <div className="space-y-4">
              {appUrl.includes('ais-' + 'dev-') && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 text-xs text-amber-900 space-y-1 leading-relaxed">
                  <div className="font-bold">تنبيه: هذا رابط معاينة مؤقت</div>
                  <p>شارك رابط التطبيق المنشور النهائي عند إرساله للآخرين أو تثبيته على الهواتف.</p>
                </div>
              )}

              <div className="bg-sky-50 border border-sky-200 rounded-lg p-3.5 text-xs text-sky-950 flex items-start gap-2.5 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">
                    مشاركة الرابط تنقل التطبيق فقط ولا تنقل بياناتك أو فواتيرك
                  </div>
                  <p className="text-sky-900">
                    لنقل بياناتك إلى جهاز آخر، استخدم ملف النسخة الاحتياطية (JSON) من تبويب النسخ
                    الاحتياطي، أو سجّل الدخول بنفس الحساب السحابي (
                    <span className="font-mono">{userEmail}</span>).
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-4 border border-slate-200 rounded-xl p-4">
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg shrink-0">
                  <QRCodeSVG value={appUrl} size={120} bgColor="#FFFFFF" fgColor="#0F172A" />
                </div>
                <div className="flex-1 min-w-0 space-y-3 w-full">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <QrCode className="w-4 h-4 text-sky-700 shrink-0" />
                    <span>امسح الرمز بكاميرا الهاتف أو انسخ الرابط</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={appUrl}
                      dir="ltr"
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={handleCopyUrl}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'تم النسخ' : 'نسخ'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openExternalUrl(whatsappUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>إرسال عبر واتساب</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openExternalUrl(mailtoUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Mail className="w-3.5 h-3.5 text-sky-700" />
                      <span>إرسال بالبريد</span>
                    </button>
                    {canNativeShare && (
                      <button
                        type="button"
                        onClick={handleNativeShare}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Share2 className="w-3.5 h-3.5 text-sky-700" />
                        <span>مشاركة</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
