import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  DatabaseBackup,
  Info,
  KeyRound,
  Package,
  Play,
  ReceiptText,
  ShoppingBag,
  ShoppingCart,
  Users,
  Wallet,
} from 'lucide-react';
import { MultiMoney } from '../MultiMoney';
import { BACKUP_REMINDER_DAYS } from '../../lib/backupUtils';
import { getBusinessTypeConfig } from '../../lib/businessTypes';
import { formatMoney, formatQty, formatSignedMoney, todayDateStr } from '../../lib/format';
import { computeGlobalReceivablesAndPayables } from '../../lib/partyBalance';
import {
  canAccessTab,
  DEFAULT_ADMIN_PERMISSIONS,
  type EffectiveStaffPermissions,
} from '../../lib/staffAuth';
import {
  classifyTreasuryChannel,
  resolveTreasuryCurrency,
  sortCurrencyCodes,
  sumByCurrency,
  sumTreasuryByChannelCurrency,
  treasuryChannelLabel,
} from '../../lib/taxUtils';
import type {
  AppTab,
  CashierShift,
  FishItem,
  PartyAccount,
  PurchaseInvoice,
  SaleInvoice,
  ShopProfile,
  StockBatch,
  TreasuryTransaction,
} from '../../types/shop';

interface DashboardViewProps {
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  batches?: StockBatch[];
  activeShift?: CashierShift | null;
  lastBackupLabel?: string | null;
  backupDays?: number | null;
  permissions?: EffectiveStaffPermissions;
  onNavigate: (tab: AppTab) => void;
  onSeedSampleData?: () => Promise<void>;
  onOpenStaffModal?: () => void;
  onOpenOnboarding?: () => void;
  onQuickBackup?: () => void;
}

function addDaysDateStr(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function DashboardView({
  shop,
  items,
  parties,
  sales,
  purchases,
  treasury,
  batches = [],
  activeShift = null,
  lastBackupLabel = null,
  backupDays = null,
  permissions,
  onNavigate,
  onOpenStaffModal,
  onOpenOnboarding,
  onQuickBackup,
}: DashboardViewProps) {
  const effPerms = permissions ?? DEFAULT_ADMIN_PERMISSIONS;
  const canSeeTreasury = effPerms.canViewDashboardBalances && effPerms.canViewTreasury;
  const canBackup = effPerms.canBackupRestore;
  const canSeeSales = effPerms.canViewSales;
  const canSeePurchases = effPerms.canViewPurchases;
  const canSeeItems = effPerms.canViewItems;
  const canSeeShifts = effPerms.canManageShifts;
  const canSeeParties = effPerms.canViewCustomers || effPerms.canViewSuppliers;
  const today = todayDateStr();
  const soonDate = addDaysDateStr(3);

  const saleCurrencyMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sales) {
      if (s.currency && s.currency.trim()) map.set(s.id, s.currency.trim());
    }
    return map;
  }, [sales]);

  const purchaseCurrencyMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of purchases) {
      if (p.currency && p.currency.trim()) map.set(p.id, p.currency.trim());
    }
    return map;
  }, [purchases]);

  const todaySales = sales.filter((s) => s.status !== 'ملغاة' && s.invoiceDate === today);
  const todaySalesByCur = useMemo(
    () => sumByCurrency(todaySales, shop.currency, (s) => s.total),
    [todaySales, shop.currency],
  );

  const todayPurchases = purchases.filter((p) => p.status !== 'ملغاة' && p.invoiceDate === today);
  const todayPurchasesByCur = useMemo(
    () => sumByCurrency(todayPurchases, shop.currency, (p) => p.total),
    [todayPurchases, shop.currency],
  );

  const salePaymentMethodMap = useMemo(
    () => new Map(sales.map((sale) => [sale.id, sale.paymentMethod])),
    [sales],
  );
  const purchasePaymentMethodMap = useMemo(
    () => new Map(purchases.map((purchase) => [purchase.id, purchase.paymentMethod])),
    [purchases],
  );

  const resolvedTreasury = useMemo(
    () =>
      treasury.map((tx) => ({
        ...tx,
        channel: classifyTreasuryChannel(tx, salePaymentMethodMap, purchasePaymentMethodMap),
        currency: resolveTreasuryCurrency(tx, saleCurrencyMap, purchaseCurrencyMap, shop.currency),
      })),
    [treasury, saleCurrencyMap, purchaseCurrencyMap, salePaymentMethodMap, purchasePaymentMethodMap, shop.currency],
  );

  const treasuryChannelBalances = useMemo(
    () => sumTreasuryByChannelCurrency(resolvedTreasury, shop.currency),
    [resolvedTreasury, shop.currency],
  );

  const treasuryBalanceByCur = useMemo(
    () =>
      sumByCurrency(resolvedTreasury, shop.currency, (tx) =>
        tx.type === 'وارد' ? tx.amount : -tx.amount,
      ),
    [resolvedTreasury, shop.currency],
  );

  const dashboardCurrencies = useMemo(
    () =>
      sortCurrencyCodes(
        [
          ...(canSeeSales ? todaySalesByCur.map((e) => e.currency) : []),
          ...(canSeePurchases ? todayPurchasesByCur.map((e) => e.currency) : []),
          ...(canSeeTreasury ? treasuryBalanceByCur.map((e) => e.currency) : []),
        ],
        shop.currency,
      ),
    [
      canSeeSales,
      canSeePurchases,
      canSeeTreasury,
      todaySalesByCur,
      todayPurchasesByCur,
      treasuryBalanceByCur,
      shop.currency,
    ],
  );

  const lowStockItems = items.filter((i) => i.active && i.stockQty <= i.minStock);
  const { customerReceivables: deferredReceivables } = computeGlobalReceivablesAndPayables(
    parties,
    sales,
    purchases,
    treasury,
    { currency: shop.currency, shopCurrency: shop.currency },
  );

  const expiredBatches = batches.filter(
    (b) => b.qtyRemaining > 0 && b.expiryDate && b.expiryDate < today,
  );
  const expiringSoonBatches = batches.filter(
    (b) => b.qtyRemaining > 0 && b.expiryDate && b.expiryDate >= today && b.expiryDate <= soonDate,
  );

  const visiblePartiesCount = useMemo(
    () =>
      parties.filter((p) => {
        if (p.type === 'عميل') return effPerms.canViewCustomers;
        if (p.type === 'مورد') return effPerms.canViewSuppliers;
        return effPerms.canViewCustomers || effPerms.canViewSuppliers;
      }).length,
    [parties, effPerms.canViewCustomers, effPerms.canViewSuppliers],
  );

  const partiesButtonLabel =
    effPerms.canViewCustomers && effPerms.canViewSuppliers
      ? 'حسابات العملاء والموردين'
      : effPerms.canViewCustomers
        ? 'حسابات العملاء'
        : 'حسابات الموردين';

  const hasOnboardingAction =
    effPerms.canManageStaff ||
    canAccessTab('items', effPerms) ||
    canAccessTab('parties', effPerms) ||
    canAccessTab('sales', effPerms) ||
    Boolean(onOpenOnboarding && effPerms.canManageSettings);

  return (
    <div className="space-y-6">
      <div className={`grid grid-cols-1 ${canBackup ? 'lg:grid-cols-2' : 'lg:grid-cols-1'} gap-3 text-xs`}>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-slate-700 min-w-0">
            <Clock className={`w-4 h-4 shrink-0 ${activeShift ? 'text-emerald-700' : 'text-amber-700'}`} />
            {activeShift ? (
              <span className="truncate">
                الوردية المفتوحة: <strong className="text-slate-900">{activeShift.registerName}</strong>{' '}
                — الكاشير: <strong className="text-slate-900">{activeShift.openedByName}</strong>
              </span>
            ) : (
              <span className="text-amber-900 font-semibold">
                لا توجد وردية مفتوحة حالياً
                {shop.requireOpenShift ? ' (يلزم فتح وردية قبل إصدار الفواتير)' : ''}
              </span>
            )}
          </div>
          {canSeeShifts && (
            <button
              type="button"
              onClick={() => onNavigate('shifts')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold cursor-pointer whitespace-nowrap ${
                activeShift
                  ? 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-sky-700 hover:bg-sky-800 text-white'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              <span>{activeShift ? 'إدارة / إقفال الوردية' : 'فتح وردية'}</span>
            </button>
          )}
        </div>

        {canBackup && (
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-slate-700 min-w-0">
              <DatabaseBackup
                className={`w-4 h-4 shrink-0 ${
                  !lastBackupLabel || (backupDays !== null && backupDays >= BACKUP_REMINDER_DAYS)
                    ? 'text-amber-700'
                    : 'text-emerald-700'
                }`}
              />
              <span className="min-w-0">
                آخر نسخة احتياطية:{' '}
                {lastBackupLabel ? (
                  <strong className="text-slate-900 tabular-nums" dir="ltr">
                    {lastBackupLabel}
                  </strong>
                ) : (
                  <strong className="text-amber-900">لم تُؤخذ نسخة بعد</strong>
                )}
              </span>
            </div>
            {onQuickBackup && (
              <button
                type="button"
                onClick={onQuickBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer whitespace-nowrap"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                <span>نسخة الآن</span>
              </button>
            )}
          </div>
        )}
      </div>

      {items.length === 0 && sales.length === 0 && hasOnboardingAction && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-slate-900">
                ابدأ من هنا — مرحباً بك في {shop.shopName}
              </h2>
              <p className="text-sm text-slate-600">
                اتبع هذه الخطوات السريعة لتجهيز المحل والأصناف والبدء في إصدار أول فاتورة.
              </p>
            </div>
            {onOpenOnboarding && permissions?.canManageSettings !== false && (
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
              >
                إعادة فتح معالج الإعداد
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {effPerms.canManageStaff && (
              <button
                type="button"
                onClick={() => (onOpenStaffModal ? onOpenStaffModal() : onNavigate('dashboard'))}
                className="text-right p-4 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between text-sky-700">
                  <KeyRound className="w-4 h-4" />
                  <span className="font-mono font-bold">1</span>
                </div>
                <div className="font-bold text-slate-900">إعداد المدير ورمز PIN</div>
                <div className="text-slate-500">تأمين الدخول وإضافة الكاشير والمحاسب</div>
              </button>
            )}
            {canAccessTab('items', effPerms) && (
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="text-right p-4 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between text-sky-700">
                  {(() => {
                    const ActivityIcon = getBusinessTypeConfig(shop.businessType).icon;
                    return <ActivityIcon className="w-4 h-4" />;
                  })()}
                  <span className="font-mono font-bold">2</span>
                </div>
                <div className="font-bold text-slate-900">إضافة أول صنف</div>
                <div className="text-slate-500">
                  {getBusinessTypeConfig(shop.businessType).dashboardItemsHint}
                </div>
              </button>
            )}
            {canAccessTab('parties', effPerms) && (
              <button
                type="button"
                onClick={() => onNavigate('parties')}
                className="text-right p-4 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between text-sky-700">
                  <Users className="w-4 h-4" />
                  <span className="font-mono font-bold">3</span>
                </div>
                <div className="font-bold text-slate-900">إضافة أول مورد</div>
                <div className="text-slate-500">لتسجيل فواتير المشتريات والحسابات</div>
              </button>
            )}
            {canAccessTab('sales', effPerms) && (
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="text-right p-4 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between text-sky-700">
                  <ReceiptText className="w-4 h-4" />
                  <span className="font-mono font-bold">4</span>
                </div>
                <div className="font-bold text-slate-900">تسجيل أول فاتورة</div>
                <div className="text-slate-500">نقطة بيع سريعة أو طلبات الصالة</div>
              </button>
            )}
          </div>
          {effPerms.canManageSettings && (
            <p className="text-[11px] text-slate-500">
              لتجربة البرنامج ببيانات افتراضية قابلة للحذف لاحقاً، يمكنك تفعيل «وضع التجربة» من
              الإعدادات.
            </p>
          )}
        </div>
      )}

      {canAccessTab('batches', effPerms) &&
        (expiredBatches.length > 0 || expiringSoonBatches.length > 0) && (
        <div className="bg-white border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold text-slate-900">تنبيهات صلاحية الدفعات</div>
              <div className="text-slate-600 tabular-nums">
                {expiredBatches.length > 0 && (
                  <span className="text-red-700 font-semibold ml-3">
                    منتهية الصلاحية: {expiredBatches.length} دفعة
                  </span>
                )}
                {expiringSoonBatches.length > 0 && (
                  <span className="text-amber-800 font-semibold">
                    تنتهي خلال 3 أيام: {expiringSoonBatches.length} دفعة
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('batches')}
            className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer whitespace-nowrap"
          >
            مراجعة الدفعات والإتلاف
          </button>
        </div>
      )}

      {dashboardCurrencies.length > 1 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-start gap-2 text-xs text-amber-950">
          <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            توجد عمليات بأكثر من عملة ({dashboardCurrencies.join(' · ')}) — تُعرض المبيعات والمشتريات
            ورصيد الخزينة منفصلة لكل عملة دون جمع رقمي. (تبقى مستحقات الذمم الآجلة التراكمية بعملة
            المحل الحالية {shop.currency}).
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {canSeeSales && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">مبيعات اليوم</span>
              <ReceiptText className="w-4 h-4 text-sky-700 shrink-0" />
            </div>
            <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
              <MultiMoney
                entries={todaySalesByCur}
                fallbackCurrency={shop.currency}
                multiTextClass="text-lg"
              />
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              {todaySales.length} فاتورة صادرة اليوم
            </div>
          </div>
        )}

        {canSeePurchases && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">مشتريات اليوم</span>
              <ShoppingBag className="w-4 h-4 text-teal-700 shrink-0" />
            </div>
            <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
              <MultiMoney
                entries={todayPurchasesByCur}
                fallbackCurrency={shop.currency}
                multiTextClass="text-lg"
              />
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              {todayPurchases.length} فاتورة توريد اليوم
            </div>
          </div>
        )}

        {canSeeTreasury && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">رصيد الخزينة الإجمالي (نقدي + بنكي)</span>
              <Wallet className="w-4 h-4 text-emerald-700 shrink-0" />
            </div>
            <div className="font-mono text-2xl font-bold tabular-nums tracking-tight">
              <MultiMoney
                entries={treasuryBalanceByCur}
                fallbackCurrency={shop.currency}
                signedTone
                positiveClass="text-emerald-700"
                negativeClass="text-red-700"
                multiTextClass="text-lg"
              />
            </div>
            <div className="space-y-1 text-xs tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">رصيد الدرج النقدي</span>
                <span className="font-mono font-bold text-emerald-700">
                  <MultiMoney
                    entries={treasuryChannelBalances.cashByCur}
                    fallbackCurrency={shop.currency}
                    signedTone
                    positiveClass="text-emerald-700"
                    negativeClass="text-red-700"
                  />
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">رصيد البنك / التحويلات</span>
                <span className="font-mono font-bold text-sky-700">
                  <MultiMoney
                    entries={treasuryChannelBalances.bankByCur}
                    fallbackCurrency={shop.currency}
                    signedTone
                    positiveClass="text-sky-700"
                    negativeClass="text-red-700"
                  />
                </span>
              </div>
            </div>
            {effPerms.canViewCustomers && (
              <div className="text-xs text-slate-500 tabular-nums">
                مستحقات آجل لدى العملاء: {formatMoney(deferredReceivables, shop.currency)}
              </div>
            )}
          </div>
        )}

        {canSeeItems && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">تنبيهات المخزون</span>
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${
                  lowStockItems.length > 0 ? 'text-amber-700' : 'text-slate-400'
                }`}
              />
            </div>
            <div
              className={`font-mono text-2xl font-bold tabular-nums tracking-tight ${
                lowStockItems.length > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {lowStockItems.length} صنف
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              إجمالي الأصناف النشطة: {items.filter((i) => i.active).length}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {canAccessTab('sales', effPerms) && (
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <ShoppingCart className="w-4 h-4" />
            <span>فتح نقطة البيع وفاتورة المبيعات</span>
          </button>
        )}
        {canAccessTab('items', effPerms) && (
          <button
            type="button"
            onClick={() => onNavigate('items')}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Package className="w-4 h-4 text-sky-700" />
            <span>الأصناف والمخزون</span>
          </button>
        )}
        {canAccessTab('purchases', effPerms) && (
          <button
            type="button"
            onClick={() => onNavigate('purchases')}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <ShoppingBag className="w-4 h-4 text-sky-700" />
            <span>{getBusinessTypeConfig(shop.businessType).purchaseCtaLabel}</span>
          </button>
        )}
        {canSeeParties && canAccessTab('parties', effPerms) && (
          <button
            type="button"
            onClick={() => onNavigate('parties')}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Users className="w-4 h-4 text-sky-700" />
            <span>
              {partiesButtonLabel} ({visiblePartiesCount})
            </span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canSeeTreasury && (
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display font-bold text-slate-900 text-sm">أحدث حركات الخزينة</h3>
            {canAccessTab('treasury', effPerms) && (
              <button
                type="button"
                onClick={() => onNavigate('treasury')}
                className="text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer whitespace-nowrap"
              >
                عرض دفتر الخزينة
              </button>
            )}
          </div>
          {treasury.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              لا توجد حركات مالية مسجلة حتى الآن.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4 text-right font-semibold">النوع</th>
                    <th className="py-2.5 px-4 text-right font-semibold">القناة</th>
                    <th className="py-2.5 px-4 text-right font-semibold">البيان</th>
                    <th className="py-2.5 px-4 text-right font-semibold">التاريخ</th>
                    <th className="py-2.5 px-4 text-left font-semibold">المبلغ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resolvedTreasury.slice(0, 7).map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            tx.type === 'وارد' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {tx.type === 'وارد' ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                          <span>{tx.type}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            tx.channel === 'bank'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {treasuryChannelLabel(tx.channel)}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 max-w-[240px] truncate">
                        {tx.description}
                      </td>
                      <td className="py-2.5 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                        {tx.txDate}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-left font-mono font-semibold tabular-nums whitespace-nowrap ${
                          tx.type === 'وارد' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {formatSignedMoney(tx.amount, tx.currency, tx.type === 'وارد' ? '+' : '-')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        )}

        {canSeeItems && (
        <div className={`${canSeeTreasury ? 'lg:col-span-5' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display font-bold text-slate-900 text-sm">
              أصناف قاربت على النفاد
            </h3>
            {canAccessTab('items', effPerms) && (
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer whitespace-nowrap"
              >
                إدارة المخزون
              </button>
            )}
          </div>
          {lowStockItems.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              جميع الأصناف متوفرة بكميات آمنة حالياً.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {lowStockItems.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                    <div className="text-slate-500 mt-0.5">
                      {item.category} · الحد الأدنى {formatQty(item.minStock)} {item.unit}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-amber-700 font-mono font-bold tabular-nums shrink-0">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>
                      {formatQty(item.stockQty)} {item.unit}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
