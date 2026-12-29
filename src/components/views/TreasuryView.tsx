import { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, Info, Lock, Plus, Wallet } from 'lucide-react';
import { MultiMoney } from '../MultiMoney';
import { ChequesSection } from '../ChequesSection';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from '../BranchTargetBanner';
import { BRANCH_CHANGED_ERROR_MESSAGE, MAIN_BRANCH_ID } from '../../lib/branches';
import { findLockedClosingForDate, formatLockedPeriodError } from '../../lib/closingUtils';
import {
  exportCsv,
  formatMoney,
  formatSignedMoney,
  roundMoney,
  todayDateStr,
} from '../../lib/format';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import {
  amountForCurrency,
  classifyTreasuryChannel,
  computeTreasuryRunningBalances,
  sortTreasuryChronological,
  formatMoneyByCurrencyText,
  resolveTreasuryCurrency,
  sortCurrencyCodes,
  sumByCurrency,
  sumTreasuryByChannelCurrency,
  treasuryChannelLabel,
} from '../../lib/taxUtils';
import { addManualTreasuryTx } from '../../services/shopService';
import { getBusinessTypeConfig } from '../../lib/businessTypes';
import {
  CURRENCIES,
  MANUAL_INFLOW_CATEGORIES,
  MANUAL_OUTFLOW_CATEGORIES,
  SCHEMA_LIMITS,
  type CashierShift,
  type ChequeRecord,
  type PartyAccount,
  type ClosingRecord,
  type PurchaseInvoice,
  type SaleInvoice,
  type ShopProfile,
  type TreasuryCategory,
  type TreasuryTransaction,
  type PaymentMethod,
  type TreasuryType,
} from '../../types/shop';

/** Shows service errors only when they are already Arabic; otherwise an Arabic fallback. */
function arabicErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && /[\u0600-\u06FF]/.test(err.message) ? err.message : fallback;
}

interface TreasuryViewProps {
  uid: string;
  shop: ShopProfile;
  treasury: TreasuryTransaction[];
  cheques?: ChequeRecord[];
  parties?: PartyAccount[];
  sales?: SaleInvoice[];
  purchases?: PurchaseInvoice[];
  closings?: ClosingRecord[];
  activeShift?: CashierShift | null;
  permissions?: EffectiveStaffPermissions;
  branchContext?: BranchWriteContext;
}

export function TreasuryView({
  uid,
  shop,
  treasury,
  cheques = [],
  parties = [],
  sales = [],
  purchases = [],
  closings = [],
  activeShift = null,
  permissions,
  branchContext,
}: TreasuryViewProps) {
  const canViewTreasury = permissions ? permissions.canViewTreasury : true;
  const canEditTreasury = permissions ? permissions.canEditTreasury : true;
  const canExportTreasury = permissions ? permissions.canExportTreasury : true;
  const [filterType, setFilterType] = useState<'all' | TreasuryType>('all');
  const [currencyFilter, setCurrencyFilter] = useState<string>('all');
  const [txType, setTxType] = useState<TreasuryType>('منصرف');
  const [category, setCategory] = useState<TreasuryCategory>('مصروف تشغيل');
  const [amount, setAmount] = useState('');
  const [txCurrency, setTxCurrency] = useState(shop.currency);
  const [description, setDescription] = useState('');
  const [txDate, setTxDate] = useState(todayDateStr());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('نقدي');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [descError, setDescError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [txBranchId, setTxBranchId] = useState<string>(
    branchContext?.selectedBranchId || MAIN_BRANCH_ID,
  );
  const [txBranchConfirmed, setTxBranchConfirmed] = useState(false);

  useEffect(() => {
    setTxCurrency(shop.currency);
  }, [shop.currency]);

  useEffect(() => {
    if (!amount.trim() && !description.trim()) {
      setTxBranchId(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
      setTxBranchConfirmed(false);
    }
  }, [amount, description, branchContext?.selectedBranchId]);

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

  const salePaymentMethodMap = useMemo(
    () => new Map(sales.map((sale) => [sale.id, sale.paymentMethod])),
    [sales],
  );
  const purchasePaymentMethodMap = useMemo(
    () => new Map(purchases.map((purchase) => [purchase.id, purchase.paymentMethod])),
    [purchases],
  );

  const resolvedTxs = useMemo(() => {
    const withCurrency = treasury.map((tx) => ({
      ...tx,
      channel: classifyTreasuryChannel(tx, salePaymentMethodMap, purchasePaymentMethodMap),
      resolvedCurrency: resolveTreasuryCurrency(
        tx,
        saleCurrencyMap,
        purchaseCurrencyMap,
        shop.currency,
      ),
    }));
    const chronological = sortTreasuryChronological(withCurrency).map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount,
      currency: t.resolvedCurrency,
    }));
    const { runningById } = computeTreasuryRunningBalances(chronological, shop.currency);
    return withCurrency.map((tx) => ({
      ...tx,
      runningBalance: runningById.get(tx.id) ?? 0,
    }));
  }, [treasury, saleCurrencyMap, purchaseCurrencyMap, salePaymentMethodMap, purchasePaymentMethodMap, shop.currency]);

  const availableCurrencies = useMemo(
    () =>
      sortCurrencyCodes(
        resolvedTxs.map((tx) => tx.resolvedCurrency),
        shop.currency,
      ),
    [resolvedTxs, shop.currency],
  );

  const manualCurrencyOptions = useMemo(
    () =>
      sortCurrencyCodes(
        [shop.currency, ...availableCurrencies, ...CURRENCIES.map((c) => c.code)],
        shop.currency,
      ),
    [shop.currency, availableCurrencies],
  );

  const effectiveCurrencyFilter =
    currencyFilter !== 'all' && availableCurrencies.includes(currencyFilter)
      ? currencyFilter
      : 'all';
  const fallbackDisplayCurrency =
    effectiveCurrencyFilter !== 'all' ? effectiveCurrencyFilter : shop.currency;

  const currencyScopedTxs = useMemo(
    () =>
      effectiveCurrencyFilter === 'all'
        ? resolvedTxs
        : resolvedTxs.filter((tx) => tx.resolvedCurrency === effectiveCurrencyFilter),
    [resolvedTxs, effectiveCurrencyFilter],
  );

  const summary = useMemo(() => {
    const normalized = currencyScopedTxs.map((tx) => ({
      ...tx,
      currency: tx.resolvedCurrency,
    }));
    const totalInByCur = sumByCurrency(
      normalized.filter((tx) => tx.type === 'وارد'),
      shop.currency,
      (tx) => tx.amount,
    );
    const totalOutByCur = sumByCurrency(
      normalized.filter((tx) => tx.type === 'منصرف'),
      shop.currency,
      (tx) => tx.amount,
    );
    const codes = sortCurrencyCodes(
      normalized.map((tx) => tx.currency),
      shop.currency,
    );
    const balanceByCur = codes.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(totalInByCur, currency) - amountForCurrency(totalOutByCur, currency),
      ),
    }));
    const channelBalances = sumTreasuryByChannelCurrency(
      normalized.map((tx) => ({ ...tx, currency: tx.resolvedCurrency })),
      shop.currency,
    );
    return {
      totalInByCur,
      totalOutByCur,
      balanceByCur,
      cashBalanceByCur: channelBalances.cashByCur,
      bankBalanceByCur: channelBalances.bankByCur,
    };
  }, [currencyScopedTxs, shop.currency]);

  const filteredTxs = useMemo(() => {
    if (filterType === 'all') return currencyScopedTxs;
    return currencyScopedTxs.filter((tx) => tx.type === filterType);
  }, [currencyScopedTxs, filterType]);

  const filteredSummary = useMemo(() => {
    const normalized = filteredTxs.map((tx) => ({ ...tx, currency: tx.resolvedCurrency }));
    const inByCur = sumByCurrency(
      normalized.filter((tx) => tx.type === 'وارد'),
      shop.currency,
      (tx) => tx.amount,
    );
    const outByCur = sumByCurrency(
      normalized.filter((tx) => tx.type === 'منصرف'),
      shop.currency,
      (tx) => tx.amount,
    );
    const codes = sortCurrencyCodes(
      normalized.map((tx) => tx.currency),
      shop.currency,
    );
    const netByCur = codes.map((currency) => ({
      currency,
      amount: roundMoney(amountForCurrency(inByCur, currency) - amountForCurrency(outByCur, currency)),
    }));
    return { inByCur, outByCur, netByCur };
  }, [filteredTxs, shop.currency]);

  function handleSwitchType(nextType: TreasuryType) {
    setTxType(nextType);
    setCategory(
      nextType === 'وارد' ? MANUAL_INFLOW_CATEGORIES[0] : MANUAL_OUTFLOW_CATEGORIES[0],
    );
    setAmountError(null);
    setDescError(null);
    setErrorMsg(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditTreasury) {
      setErrorMsg('ليس لديك صلاحية تسجيل حركات في الخزينة.');
      return;
    }
    setErrorMsg(null);
    setAmountError(null);
    setDescError(null);
    setSuccessMsg(null);
    const branchState = evaluateLockedBranch(branchContext, txBranchId);
    if (!branchState.valid) {
      setErrorMsg(branchState.errorMessage);
      return;
    }
    if (branchState.changed && !txBranchConfirmed) {
      setErrorMsg(BRANCH_CHANGED_ERROR_MESSAGE);
      return;
    }
    const trimmedAmount = amount.trim();
    const numAmount = trimmedAmount === '' ? NaN : Number(trimmedAmount);
    let hasFieldError = false;
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setAmountError('أدخل مبلغًا أكبر من صفر');
      hasFieldError = true;
    }
    if (!description.trim()) {
      setDescError('يرجى كتابة وصف أو بيان الحركة.');
      hasFieldError = true;
    }
    if (hasFieldError) {
      return;
    }
    if (!txDate.trim()) {
      setErrorMsg('يرجى اختيار تاريخ الحركة.');
      return;
    }

    const locked = findLockedClosingForDate(txDate, closings);
    if (locked) {
      setErrorMsg(formatLockedPeriodError(locked.toDate));
      return;
    }

    setSubmitting(true);
    try {
      await addManualTreasuryTx(uid, {
        type: txType,
        category,
        amount: numAmount,
        description,
        txDate,
        branchId: txBranchId,
        shiftId: activeShift?.id,
        currency: txCurrency || shop.currency,
        paymentMethod,
      });
      setAmount('');
      setDescription('');
      setTxBranchConfirmed(false);
      setSuccessMsg(
        `تم تسجيل الحركة في خزينة${branchState.targetBranchName ? ` فرع «${branchState.targetBranchName}»` : ''} بنجاح.`,
      );
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر تسجيل الحركة في الخزينة. يرجى المحاولة مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  function handleExportCsv() {
    if (!canExportTreasury) return;
    const headers = [
      'التاريخ',
      'الحركة',
      'قناة الحركة',
      'التصنيف',
      'البيان',
      'المبلغ',
      'العملة',
      'الرصيد الإجمالي بعد الحركة',
    ];
    const rows = filteredTxs.map((tx) => [
      tx.txDate,
      tx.type,
      treasuryChannelLabel(tx.channel),
      tx.category,
      tx.description,
      Number(tx.amount.toFixed(2)),
      tx.resolvedCurrency,
      Number(tx.runningBalance.toFixed(2)),
    ]);
    exportCsv(`الخزينة-${todayDateStr()}.csv`, headers, rows);
  }

  const availableCategories =
    txType === 'وارد' ? MANUAL_INFLOW_CATEGORIES : MANUAL_OUTFLOW_CATEGORIES;

  if (!canViewTreasury) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-center text-sm text-amber-950">
        ليس لديك صلاحية عرض الخزينة أو أرصدتها.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ChequesSection
        uid={uid}
        shop={shop}
        cheques={cheques}
        parties={parties}
        canEdit={canEditTreasury}
        branchContext={branchContext}
      />

      {effectiveCurrencyFilter === 'all' && availableCurrencies.length > 1 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-start gap-2 text-xs text-amber-950">
          <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            تحتوي الخزينة على حركات بأكثر من عملة ({availableCurrencies.join(' · ')}) — تُعرض الأرصدة
            والإجماليات منفصلة لكل عملة دون جمع رقمي. يمكنك التصفية بعملة محددة من دفتر الحركات.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">رصيد الخزينة الإجمالي (نقدي + بنكي)</div>
          <div className="font-mono text-2xl font-bold tabular-nums mt-1">
            <MultiMoney
              entries={summary.balanceByCur}
              fallbackCurrency={fallbackDisplayCurrency}
              signedTone
              positiveClass="text-slate-900"
              negativeClass="text-red-700"
              multiTextClass="text-lg"
            />
          </div>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">رصيد الدرج النقدي</div>
          <div className="font-mono text-2xl font-bold tabular-nums mt-1">
            <MultiMoney
              entries={summary.cashBalanceByCur}
              fallbackCurrency={fallbackDisplayCurrency}
              signedTone
              positiveClass="text-emerald-700"
              negativeClass="text-red-700"
              multiTextClass="text-lg"
            />
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            يشمل الحركات اليدوية والتحصيلات بدون طريقة دفع بنكية مسجلة
          </div>
        </div>
        <div className="bg-white border border-sky-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">رصيد البنك / التحويلات</div>
          <div className="font-mono text-2xl font-bold tabular-nums mt-1">
            <MultiMoney
              entries={summary.bankBalanceByCur}
              fallbackCurrency={fallbackDisplayCurrency}
              signedTone
              positiveClass="text-sky-700"
              negativeClass="text-red-700"
              multiTextClass="text-lg"
            />
          </div>
          <div className="text-[11px] text-slate-500 mt-1">لا يدخل في نقدية الدرج</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">إجمالي الوارد (المقبوضات)</div>
          <div className="font-mono text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            <MultiMoney
              entries={summary.totalInByCur}
              fallbackCurrency={fallbackDisplayCurrency}
              sign="+"
              multiTextClass="text-lg"
            />
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">إجمالي المنصرف (المصروفات والمشتريات)</div>
          <div className="font-mono text-2xl font-bold text-red-700 tabular-nums mt-1">
            <MultiMoney
              entries={summary.totalOutByCur}
              fallbackCurrency={fallbackDisplayCurrency}
              sign="-"
              multiTextClass="text-lg"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {canEditTreasury && (
        <form
          noValidate
          onSubmit={handleSubmit}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Wallet className="w-4 h-4 text-sky-700" />
            <h3 className="font-display font-bold text-slate-900 text-sm">
              تسجيل حركة خزينة يدوية
            </h3>
          </div>

          <BranchTargetBanner
            branchContext={branchContext}
            lockedBranchId={txBranchId}
            compact
            onKeepOriginalBranch={() => {
              setTxBranchConfirmed(true);
              setErrorMsg(null);
            }}
            onConfirmSwitchBranch={(nextId) => {
              setTxBranchId(nextId);
              setTxBranchConfirmed(false);
              setErrorMsg(null);
            }}
          />

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {successMsg}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => handleSwitchType('منصرف')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                txType === 'منصرف'
                  ? 'bg-white text-red-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              منصرف / مصروف
            </button>
            <button
              type="button"
              onClick={() => handleSwitchType('وارد')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                txType === 'وارد'
                  ? 'bg-white text-emerald-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              وارد / إيداع
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">التصنيف</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as TreasuryCategory)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
            >
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">طريقة الدفع</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
            >
              <option value="نقدي">نقدي (الدرج)</option>
              <option value="تحويل بنكي">تحويل بنكي / بطاقة</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                المبلغ ({txCurrency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                aria-invalid={Boolean(amountError)}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  if (amountError) setAmountError(null);
                }}
                placeholder="0.00"
                className={`w-full px-3 py-2 text-sm font-mono tabular-nums border rounded-lg focus:outline-none focus:ring-2 ${
                  amountError
                    ? 'border-red-400 focus:ring-red-500'
                    : 'border-slate-200 focus:ring-sky-600'
                }`}
              />
              {amountError && (
                <p role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                  {amountError}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">التاريخ</label>
              <input
                type="date"
                required
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          </div>

          {availableCurrencies.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                عملة الحركة
              </label>
              <select
                value={txCurrency}
                onChange={(e) => setTxCurrency(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
              >
                {manualCurrencyOptions.map((code) => (
                  <option key={code} value={code}>
                    {code}
                    {code === shop.currency ? ' (عملة المحل الحالية)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              البيان / الوصف
            </label>
            <input
              type="text"
              required
              aria-invalid={Boolean(descError)}
              maxLength={SCHEMA_LIMITS.TX_DESC_MAX}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (descError) setDescError(null);
              }}
              placeholder={
                txType === 'منصرف'
                  ? getBusinessTypeConfig(shop.businessType).expensePlaceholder
                  : 'مثال: إيداع رأس مال للخزينة'
              }
              className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                descError
                  ? 'border-red-400 focus:ring-red-500'
                  : 'border-slate-200 focus:ring-sky-600'
              }`}
            />
            {descError && (
              <p role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                {descError}
              </p>
            )}
          </div>

          {txType === 'منصرف' && (
            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-500">مصروفات سريعة:</div>
              <div className="flex flex-wrap gap-1.5">
                {getBusinessTypeConfig(shop.businessType).expensePresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setCategory('مصروف تشغيل');
                      setDescription(preset);
                    }}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer whitespace-nowrap"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            <span>{submitting ? 'جارٍ الحفظ...' : 'تسجيل في الخزينة'}</span>
          </button>
        </form>
        )}

        <div className={`${canEditTreasury ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <h3 className="font-display font-bold text-slate-900 text-sm">
              دفتر حركات الخزينة
            </h3>
            <div className="flex items-center gap-2 flex-wrap">
              {availableCurrencies.length > 1 && (
                <select
                  value={effectiveCurrencyFilter}
                  onChange={(e) => setCurrencyFilter(e.target.value)}
                  aria-label="تصفية حركات الخزينة حسب العملة"
                  className="px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-800"
                >
                  <option value="all">كل العملات (منفصلة)</option>
                  {availableCurrencies.map((c) => (
                    <option key={c} value={c}>
                      عملة: {c}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { key: 'all', label: 'الكل' },
                    { key: 'وارد', label: 'الوارد فقط' },
                    { key: 'منصرف', label: 'المنصرف فقط' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilterType(tab.key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      filterType === tab.key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {canExportTreasury && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={filteredTxs.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-sky-700" />
                  <span>تصدير CSV</span>
                </button>
              )}
            </div>
          </div>

          {filteredTxs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              لا توجد حركات مطابقة في الخزينة.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 text-right font-semibold">الحركة</th>
                    <th className="py-3 px-4 text-right font-semibold">القناة</th>
                    <th className="py-3 px-4 text-right font-semibold">التصنيف</th>
                    <th className="py-3 px-4 text-right font-semibold">البيان</th>
                    <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                    <th className="py-3 px-4 text-left font-semibold">المبلغ</th>
                    <th className="py-3 px-4 text-left font-semibold whitespace-nowrap">
                      الرصيد الإجمالي بعد الحركة
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTxs.map((tx) => {
                    const isLocked = Boolean(findLockedClosingForDate(tx.txDate, closings));
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 whitespace-nowrap">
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
                        <td className="py-3 px-4 whitespace-nowrap">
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
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {tx.category}
                        </td>
                        <td className="py-3 px-4 text-slate-900">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{tx.description}</span>
                            {isLocked && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold whitespace-nowrap">
                                <Lock className="w-2.5 h-2.5" />
                                <span>مقفلة</span>
                              </span>
                            )}
                            {tx.isDemo && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold whitespace-nowrap">
                                تجريبي
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                          {tx.txDate}
                        </td>
                        <td
                          className={`py-3 px-4 text-left font-mono font-bold tabular-nums whitespace-nowrap ${
                            tx.type === 'وارد' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatSignedMoney(
                            tx.amount,
                            tx.resolvedCurrency,
                            tx.type === 'وارد' ? '+' : '-',
                          )}
                        </td>
                        <td className="py-3 px-4 text-left font-mono font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                          {formatMoney(tx.runningBalance, tx.resolvedCurrency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td colSpan={5} className="py-3 px-4 text-right text-[11px] leading-relaxed">
                      إجمالي الظاهر ({filteredTxs.length}) · وارد:{' '}
                      {formatMoneyByCurrencyText(filteredSummary.inByCur, fallbackDisplayCurrency)} ·
                      منصرف:{' '}
                      {formatMoneyByCurrencyText(filteredSummary.outByCur, fallbackDisplayCurrency)}
                    </td>
                    <td className="py-3 px-4 text-left font-mono tabular-nums text-[11px]">
                      <MultiMoney
                        entries={filteredSummary.netByCur}
                        fallbackCurrency={fallbackDisplayCurrency}
                        signedTone
                        positiveClass="text-emerald-700"
                        negativeClass="text-red-700"
                      />
                    </td>
                    <td className="py-3 px-4 text-left font-mono tabular-nums text-[11px] text-sky-700">
                      <MultiMoney
                        entries={summary.balanceByCur}
                        fallbackCurrency={fallbackDisplayCurrency}
                      />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
