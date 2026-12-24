import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Download,
  FileText,
  History,
  Printer,
  Search,
  Users,
} from 'lucide-react';
import {
  exportCsv,
  formatMoney,
  monthStartDateStr,
  roundMoney,
  todayDateStr,
} from '../../lib/format';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import {
  computeGlobalReceivablesAndPayables,
  computePartyLedger,
  isSupplierRole,
} from '../../lib/partyBalance';
import { downloadPrintableHtml, printReportElement } from '../../lib/printReport';
import { payPurchaseBalance, recordPartySettlement } from '../../services/shopService';
import type {
  AppTab,
  PartyAccount,
  PurchaseInvoice,
  ShopProfile,
  TreasuryTransaction,
  PaymentMethod,
} from '../../types/shop';

interface SupplierPaymentsViewProps {
  uid: string;
  shop: ShopProfile;
  parties: PartyAccount[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  permissions: EffectiveStaffPermissions;
  onNavigate?: (tab: AppTab) => void;
}

type PaymentMode = 'party' | 'invoice';
type RightTab = 'dues' | 'history';
type SupplierFilter = 'payable' | 'all';
type HistoryPeriod = 'today' | 'month' | 'all';

export function SupplierPaymentsView({
  uid,
  shop,
  parties,
  purchases,
  treasury,
  permissions,
  onNavigate,
}: SupplierPaymentsViewProps) {
  const canPaySuppliers = permissions.canEditSuppliers || permissions.canEditTreasury;
  const canExportSuppliers = permissions.canExportSuppliers;
  const canViewSuppliers = permissions.canViewSuppliers;
  const [mode, setMode] = useState<PaymentMode>('party');
  const [rightTab, setRightTab] = useState<RightTab>('dues');
  const [supplierFilter, setSupplierFilter] = useState<SupplierFilter>('payable');
  const [historyPeriod, setHistoryPeriod] = useState<HistoryPeriod>('month');
  const historyPrintRef = useRef<HTMLDivElement | null>(null);
  const [historyPrintHint, setHistoryPrintHint] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Form states
  const [selectedPartyId, setSelectedPartyId] = useState('');
  const [selectedPurchaseId, setSelectedPurchaseId] = useState('');
  const [amount, setAmount] = useState('');
  const [txDate, setTxDate] = useState(todayDateStr());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('نقدي');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const supplierLedgers = useMemo(() => {
    return parties
      .filter((p) => isSupplierRole(p.type))
      .map((party) => computePartyLedger(party, [], purchases, treasury, { currency: shop.currency, shopCurrency: shop.currency, parties }))
      .sort((a, b) => {
        const aPayable = a.balanceDirection === 'payable' ? a.remainingBalance : -1;
        const bPayable = b.balanceDirection === 'payable' ? b.remainingBalance : -1;
        if (bPayable !== aPayable) return bPayable - aPayable;
        return a.party.name.localeCompare(b.party.name, 'ar');
      });
  }, [parties, purchases, treasury]);

  const unpaidCreditPurchases = useMemo(() => {
    return purchases
      .filter((p) => p.status === 'آجل' && roundMoney(p.total - p.paidAmount) > 0.005)
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
  }, [purchases]);

  const { supplierPayables } = useMemo(
    () => computeGlobalReceivablesAndPayables(parties, [], purchases, treasury, { currency: shop.currency, shopCurrency: shop.currency }),
    [parties, purchases, treasury, shop.currency],
  );

  const supplierPaymentsHistory = useMemo(() => {
    return treasury
      .filter((t) => t.category === 'سداد مورد' && t.type === 'منصرف')
      .sort((a, b) => {
        const cmp = b.txDate.localeCompare(a.txDate);
        if (cmp !== 0) return cmp;
        return (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0);
      });
  }, [treasury]);

  const totalPaidEver = useMemo(
    () => supplierPaymentsHistory.reduce((acc, t) => acc + t.amount, 0),
    [supplierPaymentsHistory],
  );

  const payableSuppliersCount = useMemo(
    () => supplierLedgers.filter((l) => l.balanceDirection === 'payable').length,
    [supplierLedgers],
  );

  const unpaidInvoicesTotalRemaining = useMemo(
    () => unpaidCreditPurchases.reduce((acc, p) => acc + Math.max(0, p.total - p.paidAmount), 0),
    [unpaidCreditPurchases],
  );

  const selectedSupplierLedger = useMemo(
    () => supplierLedgers.find((l) => l.party.id === selectedPartyId) || null,
    [supplierLedgers, selectedPartyId],
  );

  const selectedPurchase = useMemo(
    () => unpaidCreditPurchases.find((p) => p.id === selectedPurchaseId) || null,
    [unpaidCreditPurchases, selectedPurchaseId],
  );

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return supplierLedgers.filter((l) => {
      if (supplierFilter === 'payable' && l.balanceDirection !== 'payable') return false;
      if (!q) return true;
      return (
        l.party.name.toLowerCase().includes(q) ||
        l.party.phone.toLowerCase().includes(q)
      );
    });
  }, [supplierLedgers, supplierFilter, search]);

  const filteredUnpaidInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unpaidCreditPurchases.filter((p) => {
      if (!q) return true;
      return (
        p.invoiceNumber.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.supplierPhone.toLowerCase().includes(q)
      );
    });
  }, [unpaidCreditPurchases, search]);

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayDateStr();
    const monthStart = monthStartDateStr();
    return supplierPaymentsHistory.filter((tx) => {
      if (historyPeriod === 'today' && tx.txDate !== today) return false;
      if (historyPeriod === 'month' && tx.txDate < monthStart) return false;
      if (!q) return true;
      return (
        tx.description.toLowerCase().includes(q) ||
        tx.txDate.includes(q)
      );
    });
  }, [supplierPaymentsHistory, historyPeriod, search]);

  const filteredHistoryTotal = useMemo(
    () => filteredHistory.reduce((acc, t) => acc + t.amount, 0),
    [filteredHistory],
  );

  function selectSupplierForPayment(partyId: string, suggestedAmount?: number) {
    setMode('party');
    setSelectedPartyId(partyId);
    setSelectedPurchaseId('');
    setError(null);
    setSuccessMsg(null);
    if (suggestedAmount && suggestedAmount > 0) {
      setAmount(String(roundMoney(suggestedAmount)));
    } else {
      const ledger = supplierLedgers.find((l) => l.party.id === partyId);
      if (ledger && ledger.balanceDirection === 'payable') {
        setAmount(String(ledger.remainingBalance));
      } else {
        setAmount('');
      }
    }
  }

  function selectInvoiceForPayment(purchase: PurchaseInvoice) {
    setMode('invoice');
    setSelectedPurchaseId(purchase.id);
    setSelectedPartyId('');
    setError(null);
    setSuccessMsg(null);
    const rem = roundMoney(Math.max(0, purchase.total - purchase.paidAmount));
    setAmount(rem > 0 ? String(rem) : '');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!canPaySuppliers) {
      setError('ليس لديك صلاحية تسجيل مدفوعات الموردين.');
      return;
    }

    const numAmount = roundMoney(Number(amount));
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('يرجى إدخال مبلغ سداد صحيح أكبر من صفر.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'party') {
        if (!selectedSupplierLedger) {
          throw new Error('يرجى اختيار المورد أولاً.');
        }
        await recordPartySettlement(
          uid,
          selectedSupplierLedger.party,
          numAmount,
          txDate || todayDateStr(),
          notes,
          'pay',
          shop.currency,
          paymentMethod,
        );
        setSuccessMsg(
          `تم تسجيل سداد بمبلغ ${formatMoney(numAmount, shop.currency)} للمورد "${selectedSupplierLedger.party.name}" وخصمه من الخزينة.`,
        );
        setAmount('');
        setNotes('');
      } else {
        if (!selectedPurchase) {
          throw new Error('يرجى اختيار فاتورة المشتريات الآجلة.');
        }
        const invCur = selectedPurchase.currency || shop.currency;
        const remaining = roundMoney(Math.max(0, selectedPurchase.total - selectedPurchase.paidAmount));
        if (numAmount > remaining + 0.01) {
          throw new Error(
            `المبلغ المدخل (${formatMoney(numAmount, invCur)}) أكبر من المتبقي على الفاتورة (${formatMoney(remaining, invCur)}).`,
          );
        }
        await payPurchaseBalance(uid, selectedPurchase, numAmount, {
          txDate: txDate || todayDateStr(),
          notes,
          paymentMethod,
        });
        setSuccessMsg(
          `تم سداد ${formatMoney(numAmount, invCur)} من فاتورة ${selectedPurchase.invoiceNumber} (${selectedPurchase.supplierName}).`,
        );
        setAmount('');
        setNotes('');
        if (numAmount >= remaining - 0.005) {
          setSelectedPurchaseId('');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل عملية السداد.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleExportHistoryCsv() {
    if (!canExportSuppliers) {
      setError('ليس لديك صلاحية تصدير سجل مدفوعات الموردين.');
      return;
    }
    const headers = ['التاريخ', 'المرجع', 'البيان', `المبلغ (${shop.currency})`];
    const rows = filteredHistory.map((tx) => [
      tx.txDate,
      tx.referenceType === 'purchase' ? 'فاتورة مشتريات' : 'حساب مورد',
      tx.description,
      Number(tx.amount.toFixed(2)),
    ]);
    exportCsv(`سجل-مدفوعات-الموردين-${todayDateStr()}.csv`, headers, rows);
  }

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs text-slate-500">إجمالي المستحق للموردين</div>
          <div className="font-mono text-xl font-bold text-amber-700 tabular-nums">
            {formatMoney(supplierPayables, shop.currency)}
          </div>
          <div className="text-xs text-slate-500">يشمل الأرصدة الافتتاحية والفواتير الآجلة</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs text-slate-500">موردون لهم مستحقات</div>
          <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
            {payableSuppliersCount}
          </div>
          <div className="text-xs text-slate-500">
            من إجمالي {supplierLedgers.length} مورد مسجل
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs text-slate-500">
            فواتير مشتريات آجلة ({unpaidCreditPurchases.length})
          </div>
          <div className="font-mono text-xl font-bold text-red-700 tabular-nums">
            {formatMoney(unpaidInvoicesTotalRemaining, shop.currency)}
          </div>
          <div className="text-xs text-slate-500">متبقي سداد فواتير الشراء المفتوحة</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs text-slate-500">
            إجمالي المدفوعات المسجلة ({supplierPaymentsHistory.length})
          </div>
          <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums">
            {formatMoney(totalPaidEver, shop.currency)}
          </div>
          <div className="text-xs text-slate-500">إجمالي دفعات سداد الموردين من الخزينة</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Independent Supplier Payment Form */}
        <form
          noValidate
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Banknote className="w-4 h-4 text-sky-700" />
              <h3 className="font-display font-bold text-sm text-slate-900">
                صرف دفعة سداد لمورد
              </h3>
            </div>
            {onNavigate && canViewSuppliers && (
              <button
                type="button"
                onClick={() => onNavigate('parties')}
                className="text-xs text-sky-700 hover:text-sky-800 font-semibold cursor-pointer whitespace-nowrap"
              >
                إدارة الموردين
              </button>
            )}
          </div>

          {/* Payment Mode Toggle */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode('party');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                mode === 'party'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-sky-700" />
              <span>سداد على حساب مورد</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('invoice');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                mode === 'invoice'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-amber-700" />
              <span>سداد فاتورة آجلة</span>
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{successMsg}</span>
            </div>
          )}

          {mode === 'party' ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  اختر المورد *
                </label>
                <select
                  value={selectedPartyId}
                  onChange={(e) => selectSupplierForPayment(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                >
                  <option value="">-- اختر المورد من القائمة --</option>
                  {supplierLedgers.map((l) => (
                    <option key={l.party.id} value={l.party.id}>
                      {l.party.name}
                      {l.balanceDirection === 'payable'
                        ? ` (مستحق له: ${formatMoney(l.remainingBalance, shop.currency)})`
                        : l.balanceDirection === 'receivable'
                          ? ` (عليه لنا: ${formatMoney(l.remainingBalance, shop.currency)})`
                          : ' (متزن)'}
                    </option>
                  ))}
                </select>
                {supplierLedgers.length === 0 && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    لا يوجد موردون مسجلون حالياً. يمكنك إضافة مورد من صفحة العملاء والموردين أو السداد عبر فاتورة آجلة.
                  </p>
                )}
              </div>

              {selectedSupplierLedger && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600">إجمالي المشتريات:</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {formatMoney(selectedSupplierLedger.purchasesVolume, shop.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">المدفوعات السابقة:</span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700">
                      {formatMoney(
                        selectedSupplierLedger.paidOnInvoices +
                          selectedSupplierLedger.settlementsPaid,
                        shop.currency,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold">
                    <span className="text-slate-700">الرصيد الحالي:</span>
                    <span
                      className={`font-mono tabular-nums ${
                        selectedSupplierLedger.balanceDirection === 'payable'
                          ? 'text-amber-700'
                          : selectedSupplierLedger.balanceDirection === 'receivable'
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {selectedSupplierLedger.balanceDirection === 'payable'
                        ? `مستحق للمورد ${formatMoney(selectedSupplierLedger.remainingBalance, shop.currency)}`
                        : selectedSupplierLedger.balanceDirection === 'receivable'
                          ? `مستحق لنا ${formatMoney(selectedSupplierLedger.remainingBalance, shop.currency)}`
                          : 'متزن (0)'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  اختر فاتورة المشتريات الآجلة *
                </label>
                <select
                  value={selectedPurchaseId}
                  onChange={(e) => {
                    const inv = unpaidCreditPurchases.find((p) => p.id === e.target.value);
                    if (inv) {
                      selectInvoiceForPayment(inv);
                    } else {
                      setSelectedPurchaseId('');
                      setAmount('');
                    }
                  }}
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                >
                  <option value="">-- اختر فاتورة غير مسددة --</option>
                  {unpaidCreditPurchases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.invoiceNumber} · {p.supplierName} (متبقي:{' '}
                      {formatMoney(p.total - p.paidAmount, p.currency || shop.currency)})
                    </option>
                  ))}
                </select>
                {unpaidCreditPurchases.length === 0 && (
                  <p className="text-[11px] text-emerald-700 mt-1">
                    لا توجد فواتير مشتريات آجلة مفتوحة حالياً.
                  </p>
                )}
              </div>

              {selectedPurchase && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600">المورد · التاريخ:</span>
                    <span className="font-semibold text-slate-900 tabular-nums">
                      {selectedPurchase.supplierName} · {selectedPurchase.invoiceDate}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">إجمالي الفاتورة:</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatMoney(selectedPurchase.total, selectedPurchase.currency || shop.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">المدفوع مسبقاً:</span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700">
                      {formatMoney(selectedPurchase.paidAmount, selectedPurchase.currency || shop.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold">
                    <span className="text-slate-700">المتبقي للسداد:</span>
                    <span className="font-mono tabular-nums text-red-700">
                      {formatMoney(
                        Math.max(0, selectedPurchase.total - selectedPurchase.paidAmount),
                        selectedPurchase.currency || shop.currency,
                      )}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">
                  مبلغ السداد ({shop.currency}) *
                </label>
                {((mode === 'party' &&
                  selectedSupplierLedger &&
                  selectedSupplierLedger.balanceDirection === 'payable') ||
                  (mode === 'invoice' && selectedPurchase)) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === 'party' && selectedSupplierLedger) {
                        setAmount(String(selectedSupplierLedger.remainingBalance));
                      } else if (mode === 'invoice' && selectedPurchase) {
                        setAmount(
                          String(
                            roundMoney(Math.max(0, selectedPurchase.total - selectedPurchase.paidAmount)),
                          ),
                        );
                      }
                    }}
                    className="text-[11px] font-semibold text-sky-700 hover:text-sky-800 cursor-pointer whitespace-nowrap"
                  >
                    كامل المستحق
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono font-bold border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                تاريخ السداد
              </label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">طريقة الدفع</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
            >
              <option value="نقدي">نقدي (الدرج)</option>
              <option value="تحويل بنكي">تحويل بنكي / بطاقة</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ملاحظات / رقم الإيصال (اختياري)
            </label>
            <input
              type="text"
              maxLength={60}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: دفعة نقدية / تحويل بنكي..."
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          {!canPaySuppliers && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              عرض فقط — ليس لديك صلاحية صرف دفعات للموردين.
            </div>
          )}

          <button
            type="submit"
            disabled={
              !canPaySuppliers ||
              submitting ||
              (mode === 'party' ? !selectedPartyId : !selectedPurchaseId)
            }
            className="w-full py-2.5 px-4 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer whitespace-nowrap transition-colors"
          >
            {submitting ? 'جارٍ حفظ السداد...' : 'تأكيد السداد والخصم من الخزينة'}
          </button>
        </form>

        {/* Right Workspace: Dues & Payment History */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setRightTab('dues')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                  rightTab === 'dues'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5 text-amber-700" />
                <span>أرصدة الموردين والفواتير الآجلة</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                  rightTab === 'history'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5 text-sky-700" />
                <span>سجل مدفوعات الموردين ({supplierPaymentsHistory.length})</span>
              </button>
            </div>

            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالاسم أو رقم الفاتورة..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          </div>

          {rightTab === 'dues' ? (
            <div className="space-y-4">
              {/* Suppliers Ledger Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="font-display font-bold text-sm text-slate-900">
                    أرصدة الموردين المسجلين
                  </h3>
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSupplierFilter('payable')}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer whitespace-nowrap ${
                        supplierFilter === 'payable'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      لهم مستحقات فقط ({payableSuppliersCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSupplierFilter('all')}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer whitespace-nowrap ${
                        supplierFilter === 'all'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      كل الموردين ({supplierLedgers.length})
                    </button>
                  </div>
                </div>

                {filteredSuppliers.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    لا توجد أرصدة موردين مطابقة للعرض الحالي.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-2.5 px-4 text-right font-semibold">المورد</th>
                          <th className="py-2.5 px-4 text-left font-semibold">المشتريات</th>
                          <th className="py-2.5 px-4 text-left font-semibold">المدفوع</th>
                          <th className="py-2.5 px-4 text-left font-semibold">الرصيد المتبقي</th>
                          <th className="py-2.5 px-4 text-center font-semibold">إجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredSuppliers.map((l) => {
                          const totalPaidToSupplier = roundMoney(
                            l.paidOnInvoices + l.settlementsPaid,
                          );
                          return (
                            <tr key={l.party.id} className="hover:bg-slate-50">
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-slate-900">
                                  {l.party.name}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                  {l.party.phone || l.party.type}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700">
                                {formatMoney(l.purchasesVolume, shop.currency)}
                              </td>
                              <td className="py-2.5 px-4 text-left font-mono tabular-nums text-emerald-700">
                                {formatMoney(totalPaidToSupplier, shop.currency)}
                              </td>
                              <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums">
                                <span
                                  className={
                                    l.balanceDirection === 'payable'
                                      ? 'text-amber-700'
                                      : l.balanceDirection === 'receivable'
                                        ? 'text-emerald-700'
                                        : 'text-slate-500'
                                  }
                                >
                                  {l.balanceDirection === 'settled'
                                    ? 'متزن'
                                    : formatMoney(l.remainingBalance, shop.currency)}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-center">
                                <button
                                  type="button"
                                  onClick={() => selectSupplierForPayment(l.party.id)}
                                  className="px-3 py-1 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  تحديد للسداد
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Unpaid Credit Purchase Invoices Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm text-slate-900">
                    فواتير المشتريات الآجلة المفتوحة ({filteredUnpaidInvoices.length})
                  </h3>
                </div>

                {filteredUnpaidInvoices.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    لا توجد فواتير مشتريات آجلة متبقية للسداد.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-2.5 px-4 text-right font-semibold">الفاتورة</th>
                          <th className="py-2.5 px-4 text-right font-semibold">المورد</th>
                          <th className="py-2.5 px-4 text-left font-semibold">الإجمالي</th>
                          <th className="py-2.5 px-4 text-left font-semibold">المتبقي</th>
                          <th className="py-2.5 px-4 text-center font-semibold">إجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredUnpaidInvoices.map((p) => {
                          const rem = roundMoney(Math.max(0, p.total - p.paidAmount));
                          return (
                            <tr key={p.id} className="hover:bg-slate-50">
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                <div className="font-mono font-bold text-slate-900">
                                  {p.invoiceNumber}
                                </div>
                                <div className="text-[11px] text-slate-500 tabular-nums">
                                  {p.invoiceDate}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-slate-800 font-medium">
                                {p.supplierName}
                              </td>
                              <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700">
                                {formatMoney(p.total, p.currency || shop.currency)}
                              </td>
                              <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums text-red-700">
                                {formatMoney(rem, p.currency || shop.currency)}
                              </td>
                              <td className="py-2.5 px-4 text-center">
                                <button
                                  type="button"
                                  onClick={() => selectInvoiceForPayment(p)}
                                  className="px-3 py-1 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  سداد الفاتورة
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Supplier Payment History Table */
            <div ref={historyPrintRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden print-only">
              <div className="hidden print:block border-b-2 border-slate-800 pb-3 mb-3">
                <h2 className="font-display font-bold text-lg text-slate-900">
                  {shop.shopName} — سجل سداد الموردين
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  الفترة: {historyPeriod === 'today' ? 'اليوم' : historyPeriod === 'month' ? 'هذا الشهر' : 'الكل'} · عدد العمليات: {filteredHistory.length}
                </p>
              </div>
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap no-print">
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                  {(
                    [
                      { key: 'today', label: 'اليوم' },
                      { key: 'month', label: 'هذا الشهر' },
                      { key: 'all', label: 'الكل' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setHistoryPeriod(item.key)}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer whitespace-nowrap ${
                        historyPeriod === item.key
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  {canExportSuppliers && (
                    <button
                      type="button"
                      onClick={handleExportHistoryCsv}
                      disabled={filteredHistory.length === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-sky-700" />
                      <span>تصدير CSV</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryPrintHint(null);
                      printReportElement(historyPrintRef.current, {
                        title: 'سجل سداد الموردين',
                        subtitle: `الفترة: ${historyPeriod === 'today' ? 'اليوم' : historyPeriod === 'month' ? 'هذا الشهر' : 'الكل'} · عدد العمليات: ${filteredHistory.length}`,
                        shopName: shop.shopName,
                        shopPhone: shop.phone,
                        shopAddress: shop.address,
                        paperMode: 'a4',
                        fileName: `سجل-سداد-الموردين-${todayDateStr()}`,
                        onPrintFallbackNeeded: () => {
                          setHistoryPrintHint(
                            'تعذّرت الطباعة المباشرة داخل نافذة المعاينة. اضغط «ملف طباعة / PDF» لتحميل التقرير جاهزًا للطباعة.',
                          );
                        },
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ok = downloadPrintableHtml(historyPrintRef.current, {
                        title: 'سجل سداد الموردين',
                        subtitle: `الفترة: ${historyPeriod === 'today' ? 'اليوم' : historyPeriod === 'month' ? 'هذا الشهر' : 'الكل'} · عدد العمليات: ${filteredHistory.length}`,
                        shopName: shop.shopName,
                        shopPhone: shop.phone,
                        shopAddress: shop.address,
                        paperMode: 'a4',
                        fileName: `سجل-سداد-الموردين-${todayDateStr()}`,
                      });
                      if (ok) {
                        setHistoryPrintHint('تم تحميل ملف سجل سداد الموردين جاهزًا للطباعة.');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>ملف طباعة / PDF</span>
                  </button>
                </div>
              </div>
              {historyPrintHint && (
                <div className="mx-5 my-2.5 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 no-print">
                  {historyPrintHint}
                </div>
              )}

              {filteredHistory.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  لا توجد عمليات سداد للموردين خلال الفترة المحددة.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-4 text-right font-semibold">التاريخ</th>
                        <th className="py-2.5 px-4 text-right font-semibold">المرجع</th>
                        <th className="py-2.5 px-4 text-right font-semibold">البيان</th>
                        <th className="py-2.5 px-4 text-left font-semibold">المبلغ المدفوع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredHistory.map((tx) => (
                        <tr key={tx.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {tx.txDate}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap font-semibold text-slate-600">
                            {tx.referenceType === 'purchase' ? 'فاتورة مشتريات' : 'حساب مورد'}
                          </td>
                          <td className="py-2.5 px-4 text-slate-900">{tx.description}</td>
                          <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums text-red-700 whitespace-nowrap">
                            {formatMoney(tx.amount, shop.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                        <td colSpan={3} className="py-2.5 px-4 text-right">
                          إجمالي المدفوعات الظاهرة ({filteredHistory.length} عملية)
                        </td>
                        <td className="py-2.5 px-4 text-left font-mono tabular-nums text-red-700">
                          {formatMoney(filteredHistoryTotal, shop.currency)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
