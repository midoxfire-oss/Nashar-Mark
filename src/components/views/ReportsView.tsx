import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  BarChart3,
  Check,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Info,
  Lock,
  Mail,
  MessageCircle,
  Package,
  Printer,
  Receipt,
  ReceiptText,
  Scale,
  Search,
  Send,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { findLockedClosingForDate } from '../../lib/closingUtils';
import {
  daysAgoDateStr,
  exportCsv,
  formatMoney,
  formatQty,
  formatSignedMoney,
  formatTimeLabel,
  monthStartDateStr,
  roundMoney,
  stripBidiIsolates,
  todayDateStr,
} from '../../lib/format';
import {
  buildPartyMovementStatement,
  computeGlobalReceivablesAndPayables,
  computePartyLedger,
  isCustomerRole,
  isSupplierRole,
} from '../../lib/partyBalance';
import {
  downloadPrintableHtml,
  printReportElement,
} from '../../lib/printReport';
import { openExternalUrl, openWhatsAppText, sharePrintablePdf } from '../../lib/sharePdf';
import {
  buildItemSalesReport,
  formatUnitQtyTotals,
  type ItemSalesScope,
  type ItemSalesSort,
} from '../../lib/itemSalesReport';
import { MultiMoney } from '../MultiMoney';
import { computeActualVsTheoretical } from '../../lib/recipeUtils';
import {
  amountForCurrency,
  classifyTreasuryChannel,
  collectCurrencies,
  computeTreasuryRunningBalances,
  sortTreasuryChronological,
  formatMoneyByCurrencyText,
  getInvoiceCurrency,
  getInvoiceNetBeforeTax,
  getInvoiceTaxAmount,
  getSaleGrossProfit,
  getSaleLineNetRevenue,
  resolveTreasuryCurrency,
  sortCurrencyCodes,
  sumByCurrency,
  sumTreasuryByChannelCurrency,
  treasuryChannelLabel,
  type CurrencyAmount,
} from '../../lib/taxUtils';
import { getBusinessTypeConfig, getCategoriesForBusiness } from '../../lib/businessTypes';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import {
  PAYMENT_METHODS,
  type AuditActionType,
  type AuditEntityType,
  type AuditLogEntry,
  type ClosingRecord,
  type DeliveryPlatformOrder,
  type DishRecipe,
  type FishItem,
  type PartyAccount,
  type PartyType,
  type PaymentMethod,
  type PurchaseInvoice,
  type SaleInvoice,
  type ShopProfile,
  type StaffUser,
  type StockBatch,
  type StockMovement,
  type TreasuryCategory,
  type TreasuryTransaction,
} from '../../types/shop';

interface ReportsViewProps {
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  auditLogs?: AuditLogEntry[];
  staff?: StaffUser[];
  closings?: ClosingRecord[];
  recipes?: DishRecipe[];
  movements?: StockMovement[];
  batches?: StockBatch[];
  deliveryOrders?: DeliveryPlatformOrder[];
  permissions?: EffectiveStaffPermissions;
}

type ReportTab =
  | 'financial'
  | 'itemSales'
  | 'inventory'
  | 'treasury'
  | 'sales'
  | 'parties'
  | 'purchases'
  | 'expenses'
  | 'tax'
  | 'waste'
  | 'audit';

type PeriodPreset = 'today' | 'week' | 'month' | 'all' | 'custom';

function formatAuditTime(createdAt: AuditLogEntry['createdAt']): string {
  if (!createdAt) return '';
  try {
    if (typeof (createdAt as { toDate?: () => Date }).toDate === 'function') {
      return (createdAt as { toDate: () => Date })
        .toDate()
        .toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    }
    const seconds = (createdAt as { seconds?: number }).seconds;
    if (typeof seconds === 'number') {
      return new Date(seconds * 1000).toLocaleTimeString('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  } catch {
    // Ignore formatting failure
  }
  return '';
}

const REPORT_TABS: {
  key: ReportTab;
  label: string;
  icon: typeof BarChart3;
  iconCls: string;
}[] = [
  { key: 'financial', label: 'الملخص المالي والأرباح', icon: BarChart3, iconCls: 'text-sky-700' },
  { key: 'itemSales', label: 'مبيعات الأصناف والمتبقي', icon: Scale, iconCls: 'text-cyan-700' },
  { key: 'inventory', label: 'تقرير المخزون', icon: Package, iconCls: 'text-indigo-700' },
  { key: 'treasury', label: 'تقرير الخزينة', icon: Wallet, iconCls: 'text-emerald-700' },
  { key: 'sales', label: 'تقرير المبيعات', icon: ReceiptText, iconCls: 'text-sky-700' },
  { key: 'parties', label: 'العملاء والموردون', icon: Users, iconCls: 'text-violet-700' },
  { key: 'purchases', label: 'تقرير المشتريات', icon: ShoppingBag, iconCls: 'text-amber-700' },
  { key: 'expenses', label: 'تقرير المصروفات', icon: Receipt, iconCls: 'text-rose-700' },
  { key: 'tax', label: 'التقرير الضريبي', icon: FileSpreadsheet, iconCls: 'text-teal-700' },
  { key: 'waste', label: 'الهالك والتكلفة', icon: Scale, iconCls: 'text-orange-700' },
  { key: 'audit', label: 'سجل التعديلات والحذف', icon: History, iconCls: 'text-amber-700' },
];

export function ReportsView({
  shop,
  items,
  parties,
  sales,
  purchases,
  treasury,
  auditLogs = [],
  staff = [],
  closings = [],
  movements = [],
  deliveryOrders = [],
  permissions,
}: ReportsViewProps) {
  const canViewReportsSection = permissions ? permissions.canViewReportsSection : true;
  const canExportReports = permissions ? permissions.canExportReports : true;
  const canViewAuditLog = permissions ? permissions.canViewAuditLog : true;
  const canExportAuditLog = permissions ? permissions.canExportAuditLog : true;
  const canViewCostProfit = permissions ? permissions.canViewCostProfit : true;
  const canViewTreasury = permissions ? permissions.canViewTreasury : true;

  const visibleTabs = useMemo(
    () =>
      REPORT_TABS.filter((tab) => {
        if (tab.key === 'audit') return canViewAuditLog;
        if (tab.key === 'treasury') return canViewReportsSection && canViewTreasury;
        return canViewReportsSection;
      }),
    [canViewAuditLog, canViewReportsSection, canViewTreasury],
  );

  const [reportTab, setReportTab] = useState<ReportTab>(() =>
    permissions && !permissions.canViewReportsSection && permissions.canViewAuditLog
      ? 'audit'
      : 'financial',
  );

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.key === reportTab)) {
      setReportTab(visibleTabs[0].key);
    }
  }, [visibleTabs, reportTab]);

  const [preset, setPreset] = useState<PeriodPreset>('month');
  const [customFrom, setCustomFrom] = useState(monthStartDateStr());
  const [customTo, setCustomTo] = useState(todayDateStr());
  const [currencyFilter, setCurrencyFilter] = useState<string>('all');
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [printFallbackHint, setPrintFallbackHint] = useState<string | null>(null);
  const reportPrintRef = useRef<HTMLDivElement | null>(null);

  // Inventory report filters
  const [invSearch, setInvSearch] = useState('');
  const [invCategory, setInvCategory] = useState('all');
  const [invStatus, setInvStatus] = useState<'all' | 'ok' | 'low' | 'out'>('all');

  // Item sales & remaining stock report filters
  const [itemSalesSearch, setItemSalesSearch] = useState('');
  const [itemSalesCategory, setItemSalesCategory] = useState('all');
  const [itemSalesScope, setItemSalesScope] = useState<ItemSalesScope>('all');
  const [itemSalesSort, setItemSalesSort] = useState<ItemSalesSort>('soldQtyDesc');

  // Treasury report filters
  const [trsSearch, setTrsSearch] = useState('');
  const [trsType, setTrsType] = useState<'all' | 'وارد' | 'منصرف'>('all');
  const [trsCategory, setTrsCategory] = useState<'all' | TreasuryCategory>('all');

  // Sales report filters
  const [salesSearch, setSalesSearch] = useState('');
  const [salesStatus, setSalesStatus] = useState<'active' | 'مكتملة' | 'آجل' | 'ملغاة' | 'all'>('active');
  const [salesMethod, setSalesMethod] = useState<'all' | PaymentMethod>('all');

  // Parties report filters
  const [partySearch, setPartySearch] = useState('');
  const [partyRoleFilter, setPartyRoleFilter] = useState<'all' | PartyType>('all');
  const [partyBalanceFilter, setPartyBalanceFilter] = useState<
    'all' | 'receivable' | 'payable' | 'settled'
  >('all');
  const [selectedPartyId, setSelectedPartyId] = useState<string>('');
  const [partyStmtPreset, setPartyStmtPreset] = useState<PeriodPreset>('all');
  const [partyStmtFrom, setPartyStmtFrom] = useState(monthStartDateStr());
  const [partyStmtTo, setPartyStmtTo] = useState(todayDateStr());

  // Purchases report filters
  const [purSearch, setPurSearch] = useState('');
  const [purStatus, setPurStatus] = useState<'active' | 'مكتملة' | 'آجل' | 'ملغاة' | 'all'>('active');
  const [purMethod, setPurMethod] = useState<'all' | PaymentMethod>('all');

  // Expenses report filters
  const [expSearch, setExpSearch] = useState('');
  const [expScope, setExpScope] = useState<
    'مصروف تشغيل' | 'مسحوبات' | 'سداد مورد' | 'non-purchase' | 'all'
  >('مصروف تشغيل');

  // Tax report scope filter
  const [taxScope, setTaxScope] = useState<'all' | 'taxed' | 'untaxed'>('all');

  // Audit filters
  const [auditActorFilter, setAuditActorFilter] = useState<string>('all');
  const [auditActionFilter, setAuditActionFilter] = useState<'all' | AuditActionType>('all');
  const [auditEntityFilter, setAuditEntityFilter] = useState<'all' | AuditEntityType>('all');
  const [auditSearch, setAuditSearch] = useState('');

  const dateRange = useMemo(() => {
    const today = todayDateStr();
    if (preset === 'today') return { from: today, to: today };
    if (preset === 'week') return { from: daysAgoDateStr(6), to: today };
    if (preset === 'month') return { from: monthStartDateStr(), to: today };
    if (preset === 'custom') return { from: customFrom, to: customTo };
    return { from: '1970-01-01', to: '2999-12-31' };
  }, [preset, customFrom, customTo]);

  const periodLabel =
    preset === 'today'
      ? `اليوم (${dateRange.from})`
      : preset === 'all'
        ? 'كل الفترات'
        : `من ${dateRange.from} إلى ${dateRange.to}`;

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

  const resolvedTreasury = useMemo(
    () =>
      treasury.map((t) => ({
        ...t,
        channel: classifyTreasuryChannel(t, salePaymentMethodMap, purchasePaymentMethodMap),
        currency: resolveTreasuryCurrency(t, saleCurrencyMap, purchaseCurrencyMap, shop.currency),
      })),
    [treasury, saleCurrencyMap, purchaseCurrencyMap, salePaymentMethodMap, purchasePaymentMethodMap, shop.currency],
  );

  const availableCurrencies = useMemo(
    () => collectCurrencies([...sales, ...purchases, ...resolvedTreasury], shop.currency),
    [sales, purchases, resolvedTreasury, shop.currency],
  );
  const effectiveCurrencyFilter =
    currencyFilter !== 'all' && availableCurrencies.includes(currencyFilter)
      ? currencyFilter
      : 'all';
  const fallbackDisplayCurrency =
    effectiveCurrencyFilter !== 'all' ? effectiveCurrencyFilter : shop.currency;

  const filteredSalesBase = useMemo(
    () =>
      effectiveCurrencyFilter === 'all'
        ? sales
        : sales.filter((s) => getInvoiceCurrency(s, shop.currency) === effectiveCurrencyFilter),
    [sales, effectiveCurrencyFilter, shop.currency],
  );

  const filteredPurchasesBase = useMemo(
    () =>
      effectiveCurrencyFilter === 'all'
        ? purchases
        : purchases.filter((p) => getInvoiceCurrency(p, shop.currency) === effectiveCurrencyFilter),
    [purchases, effectiveCurrencyFilter, shop.currency],
  );

  const filteredTreasuryBase = useMemo(
    () =>
      effectiveCurrencyFilter === 'all'
        ? resolvedTreasury
        : resolvedTreasury.filter((t) => t.currency === effectiveCurrencyFilter),
    [resolvedTreasury, effectiveCurrencyFilter],
  );

  const globalBalances = useMemo(
    () => computeGlobalReceivablesAndPayables(parties, sales, purchases, treasury, { currency: shop.currency, shopCurrency: shop.currency }),
    [parties, sales, purchases, treasury, shop.currency],
  );

  const taxData = useMemo(() => {
    const activeSales = filteredSalesBase
      .filter(
        (s) =>
          s.status !== 'ملغاة' &&
          s.invoiceDate >= dateRange.from &&
          s.invoiceDate <= dateRange.to,
      )
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
    const activePurchases = filteredPurchasesBase.filter(
      (p) =>
        p.status !== 'ملغاة' &&
        p.invoiceDate >= dateRange.from &&
        p.invoiceDate <= dateRange.to,
    );
    const getSaleExempt = (s: SaleInvoice) => {
      const exemptLines = s.items
        .filter((l) => l.taxExempt)
        .reduce((acc, l) => acc + l.lineTotal, 0);
      const beforeTax = getInvoiceNetBeforeTax(s);
      return Math.min(exemptLines, beforeTax);
    };
    const getSaleTaxable = (s: SaleInvoice) =>
      Math.max(0, getInvoiceNetBeforeTax(s) - getSaleExempt(s));

    const taxableSalesByCur = sumByCurrency(activeSales, shop.currency, getSaleTaxable);
    const exemptSalesByCur = sumByCurrency(activeSales, shop.currency, getSaleExempt);
    const outputVatByCur = sumByCurrency(activeSales, shop.currency, (s) => getInvoiceTaxAmount(s));
    const purchasesBeforeTaxByCur = sumByCurrency(activePurchases, shop.currency, (p) =>
      getInvoiceNetBeforeTax(p),
    );
    const inputVatByCur = sumByCurrency(activePurchases, shop.currency, (p) =>
      getInvoiceTaxAmount(p),
    );
    const taxCurrencies = sortCurrencyCodes(
      [...collectCurrencies(activeSales, shop.currency), ...collectCurrencies(activePurchases, shop.currency)],
      shop.currency,
    );
    const netVatByCur: CurrencyAmount[] = taxCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(outputVatByCur, currency) - amountForCurrency(inputVatByCur, currency),
      ),
    }));

    const taxableSales = roundMoney(taxableSalesByCur.reduce((a, b) => a + b.amount, 0));
    const exemptSales = roundMoney(exemptSalesByCur.reduce((a, b) => a + b.amount, 0));
    const outputVat = roundMoney(outputVatByCur.reduce((a, b) => a + b.amount, 0));
    const purchasesBeforeTax = roundMoney(purchasesBeforeTaxByCur.reduce((a, b) => a + b.amount, 0));
    const inputVat = roundMoney(inputVatByCur.reduce((a, b) => a + b.amount, 0));
    const taxedSalesRows = activeSales.filter((s) => getInvoiceTaxAmount(s) !== 0);
    const untaxedSalesRows = activeSales.filter((s) => getInvoiceTaxAmount(s) === 0);
    const taxedPurchasesCount = activePurchases.filter((p) => getInvoiceTaxAmount(p) !== 0).length;

    return {
      salesCount: activeSales.length,
      taxedSalesCount: taxedSalesRows.length,
      untaxedSalesCount: untaxedSalesRows.length,
      purchasesCount: activePurchases.length,
      taxedPurchasesCount,
      taxableSales,
      exemptSales,
      outputVat,
      purchasesBeforeTax,
      inputVat,
      netVat: roundMoney(outputVat - inputVat),
      taxableSalesByCur,
      exemptSalesByCur,
      outputVatByCur,
      inputVatByCur,
      netVatByCur,
      taxCurrencies,
      isMultiCurrency: taxCurrencies.length > 1,
      salesRows: activeSales,
      taxedSalesRows,
      untaxedSalesRows,
    };
  }, [filteredSalesBase, filteredPurchasesBase, dateRange, shop.currency]);

  const hasMixedTaxSales = taxData.taxedSalesCount > 0 && taxData.untaxedSalesCount > 0;
  const effectiveTaxScope: 'all' | 'taxed' | 'untaxed' = hasMixedTaxSales ? taxScope : 'all';
  const displayedTaxRows =
    effectiveTaxScope === 'taxed'
      ? taxData.taxedSalesRows
      : effectiveTaxScope === 'untaxed'
        ? taxData.untaxedSalesRows
        : taxData.salesRows;
  const displayedTaxTotals = useMemo(
    () => ({
      netBeforeTaxByCur: sumByCurrency(displayedTaxRows, shop.currency, (s) =>
        getInvoiceNetBeforeTax(s),
      ),
      taxByCur: sumByCurrency(displayedTaxRows, shop.currency, (s) => getInvoiceTaxAmount(s)),
      grossByCur: sumByCurrency(displayedTaxRows, shop.currency, (s) => s.total),
    }),
    [displayedTaxRows, shop.currency],
  );
  const taxEnabled = Boolean(shop.taxEnabled);
  const showCurrentShopTaxNumber =
    Boolean(shop.taxRegistrationNumber) &&
    (effectiveCurrencyFilter !== 'all'
      ? effectiveCurrencyFilter === shop.currency
      : taxData.taxCurrencies.length === 0 ||
        taxData.taxCurrencies.every((c) => c === shop.currency));

  const wasteData = useMemo(() => {
    const wasteMovements = movements.filter(
      (m) =>
        m.kind === 'إتلاف' &&
        m.movementDate >= dateRange.from &&
        m.movementDate <= dateRange.to,
    );
    const totalWasteCost = roundMoney(wasteMovements.reduce((acc, m) => acc + Math.abs(m.totalCost), 0));
    const varianceRows = computeActualVsTheoretical({
      items,
      movements,
      fromDate: dateRange.from,
      toDate: dateRange.to,
    });
    const totalVarianceValue = roundMoney(varianceRows.reduce((acc, r) => acc + r.varianceValue, 0));

    const activeDelivery = deliveryOrders.filter(
      (d) =>
        d.status === 'مكتمل' &&
        d.orderDate >= dateRange.from &&
        d.orderDate <= dateRange.to,
    );
    const byPlatform = new Map<string, { count: number; gross: number; commission: number; net: number }>();
    for (const d of activeDelivery) {
      const prev = byPlatform.get(d.platformName) || { count: 0, gross: 0, commission: 0, net: 0 };
      byPlatform.set(d.platformName, {
        count: prev.count + 1,
        gross: roundMoney(prev.gross + d.subtotal),
        commission: roundMoney(prev.commission + d.commissionAmount),
        net: roundMoney(prev.net + d.netAmount),
      });
    }
    const deliverySummary = Array.from(byPlatform.entries()).map(([platform, agg]) => ({
      platform,
      ...agg,
    }));
    const deliveryNetTotal = roundMoney(activeDelivery.reduce((acc, d) => acc + d.netAmount, 0));
    return {
      wasteMovements,
      totalWasteCost,
      varianceRows,
      totalVarianceValue,
      deliverySummary,
      deliveryNetTotal,
      deliveryCount: activeDelivery.length,
    };
  }, [movements, items, deliveryOrders, dateRange]);

  // 1. Financial Report
  const report = useMemo(() => {
    const activeSales = filteredSalesBase.filter(
      (s) =>
        s.status !== 'ملغاة' &&
        s.invoiceDate >= dateRange.from &&
        s.invoiceDate <= dateRange.to,
    );
    const activePurchases = filteredPurchasesBase.filter(
      (p) =>
        p.status !== 'ملغاة' &&
        p.invoiceDate >= dateRange.from &&
        p.invoiceDate <= dateRange.to,
    );
    const periodTreasury = filteredTreasuryBase.filter(
      (t) => t.txDate >= dateRange.from && t.txDate <= dateRange.to,
    );

    const salesRevenueByCur = sumByCurrency(activeSales, shop.currency, (s) => s.total);
    const salesTaxByCur = sumByCurrency(activeSales, shop.currency, (s) => getInvoiceTaxAmount(s));
    const salesRevenueExclTaxByCur = sumByCurrency(activeSales, shop.currency, (s) =>
      getInvoiceNetBeforeTax(s),
    );
    const salesCogsByCur = sumByCurrency(activeSales, shop.currency, (s) => s.totalCost);
    const salesCurrencies = collectCurrencies(activeSales, shop.currency);
    const grossProfitByCur: CurrencyAmount[] = salesCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(salesRevenueExclTaxByCur, currency) -
          amountForCurrency(salesCogsByCur, currency),
      ),
    }));

    const operatingExpensesByCur = sumByCurrency(
      periodTreasury.filter((t) => t.type === 'منصرف' && t.category === 'مصروف تشغيل'),
      shop.currency,
      (t) => t.amount,
    );
    const operatingExpenses = roundMoney(
      operatingExpensesByCur.reduce((acc, e) => acc + e.amount, 0),
    );
    const deliveryCommissionByCur = sumByCurrency(activeSales, shop.currency, (s) =>
      Math.max(0, s.deliveryCommissionAmount || 0),
    );
    const deliveryCommissionTotal = roundMoney(
      deliveryCommissionByCur.reduce((acc, e) => acc + e.amount, 0),
    );

    const purchasesTotalByCur = sumByCurrency(activePurchases, shop.currency, (p) => p.total);
    const purchasesTaxByCur = sumByCurrency(activePurchases, shop.currency, (p) =>
      getInvoiceTaxAmount(p),
    );
    const purchasesCurrencies = collectCurrencies(activePurchases, shop.currency);
    const invoiceCurrencies = sortCurrencyCodes(
      [...salesCurrencies, ...purchasesCurrencies],
      shop.currency,
    );
    const vatPayableByCur: CurrencyAmount[] = invoiceCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(salesTaxByCur, currency) - amountForCurrency(purchasesTaxByCur, currency),
      ),
    }));

    const opExpCurrencies = operatingExpensesByCur
      .filter((e) => e.amount > 0)
      .map((e) => e.currency);
    const netCurrencies = sortCurrencyCodes([...salesCurrencies, ...opExpCurrencies], shop.currency);
    const netProfitByCur: CurrencyAmount[] = netCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(grossProfitByCur, currency) -
          amountForCurrency(operatingExpensesByCur, currency) -
          amountForCurrency(deliveryCommissionByCur, currency),
      ),
    }));

    const cashInByCur = sumByCurrency(
      periodTreasury.filter((t) => t.type === 'وارد'),
      shop.currency,
      (t) => t.amount,
    );
    const cashOutByCur = sumByCurrency(
      periodTreasury.filter((t) => t.type === 'منصرف'),
      shop.currency,
      (t) => t.amount,
    );
    const treasuryCurrencies = sortCurrencyCodes(
      periodTreasury.map((t) => t.currency),
      shop.currency,
    );
    const netCashByCur: CurrencyAmount[] = treasuryCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(cashInByCur, currency) - amountForCurrency(cashOutByCur, currency),
      ),
    }));

    const allCurrencies = sortCurrencyCodes(
      [...invoiceCurrencies, ...treasuryCurrencies],
      shop.currency,
    );
    const isMultiCurrency = allCurrencies.length > 1;

    const salesRevenue = roundMoney(salesRevenueByCur.reduce((a, b) => a + b.amount, 0));
    const salesTaxTotal = roundMoney(salesTaxByCur.reduce((a, b) => a + b.amount, 0));
    const salesRevenueExclTax = roundMoney(
      salesRevenueExclTaxByCur.reduce((a, b) => a + b.amount, 0),
    );
    const salesCogs = roundMoney(salesCogsByCur.reduce((a, b) => a + b.amount, 0));
    const grossProfit = roundMoney(salesRevenueExclTax - salesCogs);
    const netProfit = roundMoney(grossProfit - operatingExpenses - deliveryCommissionTotal);
    const purchasesTotal = roundMoney(purchasesTotalByCur.reduce((a, b) => a + b.amount, 0));
    const purchasesTaxTotal = roundMoney(purchasesTaxByCur.reduce((a, b) => a + b.amount, 0));
    const vatPayable = roundMoney(salesTaxTotal - purchasesTaxTotal);

    const cashIn = roundMoney(cashInByCur.reduce((a, b) => a + b.amount, 0));
    const cashOut = roundMoney(cashOutByCur.reduce((a, b) => a + b.amount, 0));

    const itemStatsMap = new Map<
      string,
      { itemName: string; unit: string; currency: string; qty: number; revenue: number; cost: number }
    >();

    for (const s of activeSales) {
      const cur = getInvoiceCurrency(s, shop.currency);
      for (const line of s.items) {
        const key = `${line.itemId}::${cur}`;
        const existing = itemStatsMap.get(key) || {
          itemName: line.itemName,
          unit: line.unit,
          currency: cur,
          qty: 0,
          revenue: 0,
          cost: 0,
        };
        const sign = s.isReturn ? -1 : 1;
        existing.qty += sign * line.qty;
        existing.revenue += getSaleLineNetRevenue(s, line);
        existing.cost += sign * line.qty * line.costPrice;
        itemStatsMap.set(key, existing);
      }
    }

    const topItems = Array.from(itemStatsMap.entries())
      .map(([id, st]) => {
        const revenue = roundMoney(st.revenue);
        const cost = roundMoney(st.cost);
        return {
          id,
          ...st,
          revenue,
          cost,
          profit: roundMoney(revenue - cost),
        };
      })
      .sort((a, b) => b.revenue - a.revenue);

    // Item table reconciliation: line revenue already has the invoice
    // discount allocated (getSaleLineNetRevenue) and excludes VAT. The
    // residual versus sales-before-tax is service/delivery fees (and
    // rounding), shown explicitly so the table ties to the summary.
    const itemRevenueByCur = sumByCurrency(topItems, shop.currency, (r) => r.revenue);
    const itemCostByCur = sumByCurrency(topItems, shop.currency, (r) => r.cost);
    const itemProfitByCur = sumByCurrency(topItems, shop.currency, (r) => r.profit);
    const invoiceDiscountByCur = sumByCurrency(activeSales, shop.currency, (sale) =>
      sale.discount || 0,
    );
    const feesAndRoundingByCur: CurrencyAmount[] = salesCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(salesRevenueExclTaxByCur, currency) -
          amountForCurrency(itemRevenueByCur, currency),
      ),
    }));
    const periodChannelBalances = sumTreasuryByChannelCurrency(periodTreasury, shop.currency);

    const inventoryCost = items.reduce((acc, i) => acc + i.stockQty * i.buyPrice, 0);
    const inventoryRetail = items.reduce((acc, i) => acc + i.stockQty * i.sellPrice, 0);

    return {
      salesCount: activeSales.length,
      purchasesCount: activePurchases.length,
      salesRevenue,
      salesRevenueExclTax,
      salesTaxTotal,
      purchasesTaxTotal,
      vatPayable,
      salesCogs,
      grossProfit,
      operatingExpenses,
      deliveryCommissionTotal,
      deliveryCommissionByCur,
      netProfit,
      purchasesTotal,
      salesRevenueByCur,
      salesRevenueExclTaxByCur,
      salesTaxByCur,
      salesCogsByCur,
      grossProfitByCur,
      operatingExpensesByCur,
      netProfitByCur,
      purchasesTotalByCur,
      purchasesTaxByCur,
      vatPayableByCur,
      invoiceCurrencies,
      isMultiCurrency,
      cashIn,
      cashOut,
      cashInByCur,
      cashOutByCur,
      netCashByCur,
      periodCashNetByCur: periodChannelBalances.cashByCur,
      periodBankNetByCur: periodChannelBalances.bankByCur,
      itemRevenueByCur,
      itemCostByCur,
      itemProfitByCur,
      invoiceDiscountByCur,
      feesAndRoundingByCur,
      customerReceivables: globalBalances.customerReceivables,
      supplierPayables: globalBalances.supplierPayables,
      topItems,
      inventoryCost,
      inventoryRetail,
    };
  }, [
    filteredSalesBase,
    filteredPurchasesBase,
    filteredTreasuryBase,
    items,
    globalBalances,
    dateRange,
    shop.currency,
  ]);

  // 2. Inventory Report Data
  const inventoryData = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    const rows = items
      .map((item) => {
        const status: 'ok' | 'low' | 'out' =
          item.stockQty <= 0 ? 'out' : item.stockQty <= item.minStock ? 'low' : 'ok';
        const costValue = roundMoney(item.stockQty * item.buyPrice);
        const retailValue = roundMoney(item.stockQty * item.sellPrice);
        const expectedProfit = roundMoney(retailValue - costValue);
        return { ...item, stockStatus: status, costValue, retailValue, expectedProfit };
      })
      .filter((row) => {
        if (invCategory !== 'all' && row.category !== invCategory) return false;
        if (invStatus !== 'all' && row.stockStatus !== invStatus) return false;
        if (q && !row.name.toLowerCase().includes(q) && !row.category.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });

    const totalCostValue = rows.reduce((acc, r) => acc + r.costValue, 0);
    const totalRetailValue = rows.reduce((acc, r) => acc + r.retailValue, 0);
    const lowCount = rows.filter((r) => r.stockStatus === 'low').length;
    const outCount = rows.filter((r) => r.stockStatus === 'out').length;
    const totalQty = rows.reduce((acc, r) => acc + r.stockQty, 0);

    return { rows, totalCostValue, totalRetailValue, lowCount, outCount, totalQty };
  }, [items, invSearch, invCategory, invStatus]);

  // 2b. Per-Item Sales & Remaining Stock Report Data
  const itemSalesData = useMemo(
    () =>
      buildItemSalesReport({
        items,
        sales,
        fallbackCurrency: shop.currency,
        dateFrom: dateRange.from,
        dateTo: dateRange.to,
        currencyFilter: effectiveCurrencyFilter,
        search: itemSalesSearch,
        category: itemSalesCategory,
        scope: itemSalesScope,
        sortBy: itemSalesSort,
      }),
    [
      items,
      sales,
      shop.currency,
      dateRange.from,
      dateRange.to,
      effectiveCurrencyFilter,
      itemSalesSearch,
      itemSalesCategory,
      itemSalesScope,
      itemSalesSort,
    ],
  );

  // 3. Treasury Report Data (with true chronological per-currency running balance)
  const treasuryData = useMemo(() => {
    const chronological = sortTreasuryChronological(filteredTreasuryBase);

    const { runningById, balancesByCur: currentBalanceByCur } = computeTreasuryRunningBalances(
      chronological,
      shop.currency,
    );

    const q = trsSearch.trim().toLowerCase();
    const periodAll = chronological.filter(
      (t) => t.txDate >= dateRange.from && t.txDate <= dateRange.to,
    );
    const periodInByCur = sumByCurrency(
      periodAll.filter((t) => t.type === 'وارد'),
      shop.currency,
      (t) => t.amount,
    );
    const periodOutByCur = sumByCurrency(
      periodAll.filter((t) => t.type === 'منصرف'),
      shop.currency,
      (t) => t.amount,
    );
    const periodCurrencies = sortCurrencyCodes(
      periodAll.map((t) => t.currency),
      shop.currency,
    );
    const periodNetByCur: CurrencyAmount[] = periodCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(periodInByCur, currency) - amountForCurrency(periodOutByCur, currency),
      ),
    }));

    const rows = [...periodAll]
      .reverse()
      .filter((t) => {
        if (trsType !== 'all' && t.type !== trsType) return false;
        if (trsCategory !== 'all' && t.category !== trsCategory) return false;
        if (
          q &&
          !t.description.toLowerCase().includes(q) &&
          !t.category.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .map((t) => ({
        ...t,
        runningBalance: runningById.get(t.id) ?? 0,
      }));

    const filteredInByCur = sumByCurrency(
      rows.filter((t) => t.type === 'وارد'),
      shop.currency,
      (t) => t.amount,
    );
    const filteredOutByCur = sumByCurrency(
      rows.filter((t) => t.type === 'منصرف'),
      shop.currency,
      (t) => t.amount,
    );
    const filteredCurrencies = sortCurrencyCodes(
      rows.map((t) => t.currency),
      shop.currency,
    );
    const filteredNetByCur: CurrencyAmount[] = filteredCurrencies.map((currency) => ({
      currency,
      amount: roundMoney(
        amountForCurrency(filteredInByCur, currency) -
          amountForCurrency(filteredOutByCur, currency),
      ),
    }));

    const isMultiCurrency = currentBalanceByCur.length > 1 || periodCurrencies.length > 1;
    const currentChannelBalances = sumTreasuryByChannelCurrency(
      filteredTreasuryBase,
      shop.currency,
    );
    const periodChannelBalances = sumTreasuryByChannelCurrency(periodAll, shop.currency);

    return {
      currentBalanceByCur,
      currentCashBalanceByCur: currentChannelBalances.cashByCur,
      currentBankBalanceByCur: currentChannelBalances.bankByCur,
      periodCashNetByCur: periodChannelBalances.cashByCur,
      periodBankNetByCur: periodChannelBalances.bankByCur,
      periodInByCur,
      periodOutByCur,
      periodNetByCur,
      rows,
      filteredInByCur,
      filteredOutByCur,
      filteredNetByCur,
      isMultiCurrency,
    };
  }, [filteredTreasuryBase, dateRange, trsSearch, trsType, trsCategory, shop.currency]);

  // 4. Sales Report Data
  const salesData = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    const inRange = filteredSalesBase
      .filter((s) => s.invoiceDate >= dateRange.from && s.invoiceDate <= dateRange.to)
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));

    const rows = inRange.filter((s) => {
      if (salesStatus === 'active' && s.status === 'ملغاة') return false;
      if (salesStatus !== 'active' && salesStatus !== 'all' && s.status !== salesStatus) {
        return false;
      }
      if (salesMethod !== 'all' && s.paymentMethod !== salesMethod) return false;
      if (
        q &&
        !s.invoiceNumber.toLowerCase().includes(q) &&
        !s.customerName.toLowerCase().includes(q) &&
        !s.customerPhone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const activeRows = rows.filter((s) => s.status !== 'ملغاة');
    const totalSalesByCur = sumByCurrency(activeRows, shop.currency, (s) => s.total);
    const totalPaidByCur = sumByCurrency(activeRows, shop.currency, (s) => s.paidAmount);
    const totalRemainingByCur = sumByCurrency(activeRows, shop.currency, (s) =>
      Math.max(0, s.total - s.paidAmount),
    );
    const totalProfitByCur = sumByCurrency(activeRows, shop.currency, (s) => getSaleGrossProfit(s));

    return {
      rows,
      activeCount: activeRows.length,
      totalSales: roundMoney(totalSalesByCur.reduce((a, b) => a + b.amount, 0)),
      totalPaid: roundMoney(totalPaidByCur.reduce((a, b) => a + b.amount, 0)),
      totalRemaining: roundMoney(totalRemainingByCur.reduce((a, b) => a + b.amount, 0)),
      totalProfit: roundMoney(totalProfitByCur.reduce((a, b) => a + b.amount, 0)),
      totalSalesByCur,
      totalPaidByCur,
      totalRemainingByCur,
      totalProfitByCur,
      isMultiCurrency: totalSalesByCur.length > 1,
    };
  }, [filteredSalesBase, dateRange, salesSearch, salesStatus, salesMethod, shop.currency]);

  const zeroTotalSales = useMemo(
    () =>
      filteredSalesBase
        .filter(
          (s) =>
            s.status !== 'ملغاة' &&
            s.invoiceDate >= dateRange.from &&
            s.invoiceDate <= dateRange.to &&
            s.total <= 0.001,
        )
        .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate)),
    [filteredSalesBase, dateRange],
  );

  // 5. Parties (Customers & Suppliers) Report Data
  const partiesData = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    const allLedgers = parties
      .map((party) => computePartyLedger(party, sales, purchases, treasury, { currency: shop.currency, shopCurrency: shop.currency, parties }))
      .sort((a, b) => b.remainingBalance - a.remainingBalance);

    const rows = allLedgers.filter((l) => {
      if (partyRoleFilter === 'عميل' && !isCustomerRole(l.party.type)) return false;
      if (partyRoleFilter === 'مورد' && !isSupplierRole(l.party.type)) return false;
      if (partyRoleFilter === 'عميل ومورد' && l.party.type !== 'عميل ومورد') return false;
      if (partyBalanceFilter !== 'all' && l.balanceDirection !== partyBalanceFilter) return false;
      if (
        q &&
        !l.party.name.toLowerCase().includes(q) &&
        !l.party.phone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const totalReceivables = rows
      .filter((r) => r.balanceDirection === 'receivable')
      .reduce((acc, r) => acc + r.remainingBalance, 0);
    const totalPayables = rows
      .filter((r) => r.balanceDirection === 'payable')
      .reduce((acc, r) => acc + r.remainingBalance, 0);

    return {
      rows,
      totalCount: allLedgers.length,
      totalReceivables,
      totalPayables,
      globalReceivables: globalBalances.customerReceivables,
      globalPayables: globalBalances.supplierPayables,
    };
  }, [
    parties,
    sales,
    purchases,
    treasury,
    globalBalances,
    partySearch,
    partyRoleFilter,
    partyBalanceFilter,
  ]);

  const partyStmtRange = useMemo(() => {
    const today = todayDateStr();
    if (partyStmtPreset === 'today') return { from: today, to: today };
    if (partyStmtPreset === 'week') return { from: daysAgoDateStr(6), to: today };
    if (partyStmtPreset === 'month') return { from: monthStartDateStr(), to: today };
    if (partyStmtPreset === 'custom') return { from: partyStmtFrom, to: partyStmtTo };
    return null;
  }, [partyStmtPreset, partyStmtFrom, partyStmtTo]);

  const partyStmtPeriodLabel =
    partyStmtPreset === 'all'
      ? 'كل الفترات (كشف تراكمي كامل)'
      : partyStmtPreset === 'today'
        ? `اليوم (${todayDateStr()})`
        : partyStmtRange
          ? `من ${partyStmtRange.from} إلى ${partyStmtRange.to}`
          : 'كل الفترات';

  const selectedParty = useMemo(
    () => (selectedPartyId ? parties.find((p) => p.id === selectedPartyId) || null : null),
    [selectedPartyId, parties],
  );

  const selectedPartyStatement = useMemo(() => {
    if (!selectedParty) return null;
    return buildPartyMovementStatement(
      selectedParty,
      sales,
      purchases,
      treasury,
      shop.currency,
      partyStmtRange,
      parties,
    );
  }, [selectedParty, sales, purchases, treasury, shop.currency, partyStmtRange, parties]);

  // 6. Purchases Report Data
  const purchasesData = useMemo(() => {
    const q = purSearch.trim().toLowerCase();
    const inRange = filteredPurchasesBase
      .filter((p) => p.invoiceDate >= dateRange.from && p.invoiceDate <= dateRange.to)
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));

    const rows = inRange.filter((p) => {
      if (purStatus === 'active' && p.status === 'ملغاة') return false;
      if (purStatus !== 'active' && purStatus !== 'all' && p.status !== purStatus) {
        return false;
      }
      if (purMethod !== 'all' && p.paymentMethod !== purMethod) return false;
      if (
        q &&
        !p.invoiceNumber.toLowerCase().includes(q) &&
        !p.supplierName.toLowerCase().includes(q) &&
        !p.supplierPhone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const activeRows = rows.filter((p) => p.status !== 'ملغاة');
    const totalPurchasesByCur = sumByCurrency(activeRows, shop.currency, (p) => p.total);
    const totalPaidByCur = sumByCurrency(activeRows, shop.currency, (p) => p.paidAmount);
    const totalRemainingByCur = sumByCurrency(activeRows, shop.currency, (p) =>
      Math.max(0, p.total - p.paidAmount),
    );
    const countByCur = sumByCurrency(activeRows, shop.currency, () => 1);
    const avgInvoiceByCur: CurrencyAmount[] = totalPurchasesByCur.map((entry) => {
      const cnt = amountForCurrency(countByCur, entry.currency);
      return {
        currency: entry.currency,
        amount: cnt > 0 ? roundMoney(entry.amount / cnt) : 0,
      };
    });

    return {
      rows,
      activeCount: activeRows.length,
      totalPurchases: roundMoney(totalPurchasesByCur.reduce((a, b) => a + b.amount, 0)),
      totalPaid: roundMoney(totalPaidByCur.reduce((a, b) => a + b.amount, 0)),
      totalRemaining: roundMoney(totalRemainingByCur.reduce((a, b) => a + b.amount, 0)),
      totalPurchasesByCur,
      totalPaidByCur,
      totalRemainingByCur,
      avgInvoiceByCur,
      isMultiCurrency: totalPurchasesByCur.length > 1,
    };
  }, [filteredPurchasesBase, dateRange, purSearch, purStatus, purMethod, shop.currency]);

  // 7. Expenses Report Data
  const expensesData = useMemo(() => {
    const q = expSearch.trim().toLowerCase();
    const periodOutflows = filteredTreasuryBase
      .filter(
        (t) =>
          t.type === 'منصرف' &&
          t.txDate >= dateRange.from &&
          t.txDate <= dateRange.to,
      )
      .sort((a, b) => b.txDate.localeCompare(a.txDate));

    const opTotalByCur = sumByCurrency(
      periodOutflows.filter((t) => t.category === 'مصروف تشغيل'),
      shop.currency,
      (t) => t.amount,
    );
    const drawingsTotalByCur = sumByCurrency(
      periodOutflows.filter((t) => t.category === 'مسحوبات'),
      shop.currency,
      (t) => t.amount,
    );
    const supplierPayTotalByCur = sumByCurrency(
      periodOutflows.filter((t) => t.category === 'سداد مورد'),
      shop.currency,
      (t) => t.amount,
    );

    const rows = periodOutflows.filter((t) => {
      if (expScope === 'non-purchase') {
        if (t.category === 'مشتريات') return false;
      } else if (expScope !== 'all' && t.category !== expScope) {
        return false;
      }
      if (
        q &&
        !t.description.toLowerCase().includes(q) &&
        !t.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const filteredTotalByCur = sumByCurrency(rows, shop.currency, (t) => t.amount);
    const isMultiCurrency = sortCurrencyCodes(
      periodOutflows.map((t) => t.currency),
      shop.currency,
    ).length > 1;

    return {
      opTotalByCur,
      drawingsTotalByCur,
      supplierPayTotalByCur,
      rows,
      filteredTotalByCur,
      isMultiCurrency,
    };
  }, [filteredTreasuryBase, dateRange, expSearch, expScope, shop.currency]);

  // 8. Audit Data
  const actorOptions = useMemo(() => {
    const names = new Set<string>();
    staff.forEach((u) => {
      if (u.name) names.add(u.name);
    });
    auditLogs.forEach((log) => {
      if (log.actorName) names.add(log.actorName);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [staff, auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (log.eventDate < dateRange.from || log.eventDate > dateRange.to) return false;
      if (auditActorFilter !== 'all' && log.actorName !== auditActorFilter) return false;
      if (auditActionFilter !== 'all' && log.action !== auditActionFilter) return false;
      if (auditEntityFilter !== 'all' && log.entityType !== auditEntityFilter) return false;
      if (
        q &&
        !log.actorName.toLowerCase().includes(q) &&
        !log.entityLabel.toLowerCase().includes(q) &&
        !log.details.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [
    auditLogs,
    dateRange,
    auditActorFilter,
    auditActionFilter,
    auditEntityFilter,
    auditSearch,
  ]);

  const auditStats = useMemo(() => {
    let edits = 0;
    let deletes = 0;
    let cancels = 0;
    let stockAdjusts = 0;
    for (const log of filteredAuditLogs) {
      if (log.action === 'تعديل') edits += 1;
      else if (log.action === 'حذف') deletes += 1;
      else if (log.action === 'إلغاء') cancels += 1;
      else if (log.action === 'تسوية مخزون') stockAdjusts += 1;
    }
    return { edits, deletes, cancels, stockAdjusts };
  }, [filteredAuditLogs]);

  const canExportThisTab = reportTab === 'audit' ? canExportAuditLog : canExportReports;

  // Export CSV dynamically for active tab
  function handleExportActiveCsv() {
    if (!canExportThisTab) return;
    if (reportTab === 'treasury' && !canViewTreasury) return;
    const suffix = `${dateRange.from}-${dateRange.to}.csv`;
    if (reportTab === 'financial') {
      exportCsv(
        `الملخص-المالي-${suffix}`,
        canViewCostProfit
          ? ['الصنف', 'الوحدة', 'الكمية المباعة', 'المبيعات بعد توزيع خصم الفاتورة وقبل الضريبة', 'التكلفة', 'هامش الصنف قبل مصروفات التشغيل', 'العملة']
          : ['الصنف', 'الوحدة', 'الكمية المباعة', 'المبيعات بعد توزيع خصم الفاتورة وقبل الضريبة', 'العملة'],
        report.topItems.map((row) =>
          canViewCostProfit
            ? [
                row.itemName,
                row.unit,
                Number(row.qty.toFixed(3)),
                Number(row.revenue.toFixed(2)),
                Number(row.cost.toFixed(2)),
                Number(row.profit.toFixed(2)),
                row.currency,
              ]
            : [
                row.itemName,
                row.unit,
                Number(row.qty.toFixed(3)),
                Number(row.revenue.toFixed(2)),
                row.currency,
              ],
        ),
      );
    } else if (reportTab === 'itemSales') {
      const statusLabel = (s: string) =>
        s === 'out' ? 'نافد' : s === 'low' ? 'منخفض' : s === 'archived' ? 'مؤرشف' : 'متوفر';
      exportCsv(
        `مبيعات-الأصناف-والمتبقي-${suffix}`,
        canViewCostProfit
          ? [
              'الصنف',
              'القسم',
              'الوحدة',
              'الكمية المباعة',
              'متوسط سعر البيع',
              'إجمالي المبيعات (بعد الخصم وقبل الضريبة)',
              'إجمالي التكلفة',
              'هامش الربح',
              'المتبقي بالمخزون',
              'عدد الفواتير',
              'العملة',
              'حالة المخزون',
            ]
          : [
              'الصنف',
              'القسم',
              'الوحدة',
              'الكمية المباعة',
              'متوسط سعر البيع',
              'إجمالي المبيعات (بعد الخصم وقبل الضريبة)',
              'المتبقي بالمخزون',
              'عدد الفواتير',
              'العملة',
              'حالة المخزون',
            ],
        itemSalesData.rows.map((r) =>
          canViewCostProfit
            ? [
                r.itemName,
                r.category,
                r.unit,
                Number(r.soldQty.toFixed(3)),
                Number(r.avgUnitPrice.toFixed(2)),
                Number(r.netRevenue.toFixed(2)),
                Number(r.totalCost.toFixed(2)),
                Number(r.profit.toFixed(2)),
                Number(r.remainingQty.toFixed(3)),
                r.invoiceCount,
                r.currency,
                statusLabel(r.stockStatus),
              ]
            : [
                r.itemName,
                r.category,
                r.unit,
                Number(r.soldQty.toFixed(3)),
                Number(r.avgUnitPrice.toFixed(2)),
                Number(r.netRevenue.toFixed(2)),
                Number(r.remainingQty.toFixed(3)),
                r.invoiceCount,
                r.currency,
                statusLabel(r.stockStatus),
              ],
        ),
      );
    } else if (reportTab === 'inventory') {
      exportCsv(
        `تقرير-المخزون-${todayDateStr()}.csv`,
        canViewCostProfit
          ? [
              'الصنف',
              'القسم',
              'الوحدة',
              'الرصيد الحالي',
              'حد التنبيه',
              `سعر الشراء (${shop.currency})`,
              `سعر البيع (${shop.currency})`,
              `قيمة التكلفة (${shop.currency})`,
              `القيمة البيعية (${shop.currency})`,
              'الحالة',
            ]
          : [
              'الصنف',
              'القسم',
              'الوحدة',
              'الرصيد الحالي',
              'حد التنبيه',
              `سعر البيع (${shop.currency})`,
              `القيمة البيعية (${shop.currency})`,
              'الحالة',
            ],
        inventoryData.rows.map((r) => {
          const statusLabel =
            r.stockStatus === 'out' ? 'نافد' : r.stockStatus === 'low' ? 'منخفض' : 'متوفر';
          return canViewCostProfit
            ? [
                r.name,
                r.category,
                r.unit,
                Number(r.stockQty.toFixed(3)),
                Number(r.minStock.toFixed(3)),
                Number(r.buyPrice.toFixed(2)),
                Number(r.sellPrice.toFixed(2)),
                Number(r.costValue.toFixed(2)),
                Number(r.retailValue.toFixed(2)),
                statusLabel,
              ]
            : [
                r.name,
                r.category,
                r.unit,
                Number(r.stockQty.toFixed(3)),
                Number(r.minStock.toFixed(3)),
                Number(r.sellPrice.toFixed(2)),
                Number(r.retailValue.toFixed(2)),
                statusLabel,
              ];
        }),
      );
    } else if (reportTab === 'treasury') {
      exportCsv(
        `تقرير-الخزينة-${suffix}`,
        ['التاريخ', 'النوع', 'قناة الحركة', 'التصنيف', 'البيان', 'المبلغ', 'الرصيد الإجمالي بعد العملية', 'العملة'],
        treasuryData.rows.map((t) => [
          t.txDate,
          t.type,
          treasuryChannelLabel(t.channel),
          t.category,
          t.description,
          Number(t.amount.toFixed(2)),
          Number(t.runningBalance.toFixed(2)),
          t.currency,
        ]),
      );
    } else if (reportTab === 'sales') {
      exportCsv(
        `تقرير-المبيعات-${suffix}`,
        canViewCostProfit
          ? [
              'رقم الفاتورة',
              'التاريخ',
              'العميل',
              'طريقة الدفع',
              'الحالة',
              'الإجمالي',
              'الضريبة',
              'المدفوع',
              'المتبقي',
              'الربح التقديري (بدون الضريبة)',
              'العملة',
            ]
          : [
              'رقم الفاتورة',
              'التاريخ',
              'العميل',
              'طريقة الدفع',
              'الحالة',
              'الإجمالي',
              'الضريبة',
              'المدفوع',
              'المتبقي',
              'العملة',
            ],
        salesData.rows.map((s) =>
          canViewCostProfit
            ? [
                s.invoiceNumber,
                s.invoiceDate,
                s.customerName,
                s.paymentMethod,
                s.status,
                Number(s.total.toFixed(2)),
                Number(getInvoiceTaxAmount(s).toFixed(2)),
                Number(s.paidAmount.toFixed(2)),
                Number(Math.max(0, s.total - s.paidAmount).toFixed(2)),
                Number(getSaleGrossProfit(s).toFixed(2)),
                s.currency || shop.currency,
              ]
            : [
                s.invoiceNumber,
                s.invoiceDate,
                s.customerName,
                s.paymentMethod,
                s.status,
                Number(s.total.toFixed(2)),
                Number(getInvoiceTaxAmount(s).toFixed(2)),
                Number(s.paidAmount.toFixed(2)),
                Number(Math.max(0, s.total - s.paidAmount).toFixed(2)),
                s.currency || shop.currency,
              ],
        ),
      );
    } else if (reportTab === 'parties') {
      if (selectedPartyStatement && selectedParty) {
        const safeName = selectedParty.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40) || 'party';
        exportCsv(
          `كشف-حركات-${safeName}-${todayDateStr()}.csv`,
          [
            'التاريخ',
            'نوع الحركة',
            'المرجع / البيان',
            'الأصناف / التفاصيل',
            'طريقة الدفع',
            'قيمة الفاتورة',
            'المدفوع / المحصّل',
            'الرصيد الجاري',
            'اتجاه الرصيد',
            'العملة',
          ],
          selectedPartyStatement.rows.map((r) => [
            r.date,
            r.kindLabel,
            r.ref,
            r.itemsSummaryText || r.notes || '—',
            r.paymentMethod,
            r.invoiceTotal !== null ? Number(r.invoiceTotal.toFixed(2)) : '',
            Number(r.paidAmount.toFixed(2)),
            Number(r.runningRemaining.toFixed(2)),
            r.runningDirection === 'receivable'
              ? 'لنا عنده'
              : r.runningDirection === 'payable'
                ? 'له عندنا'
                : 'متزن',
            r.currency,
          ]),
        );
      } else {
        exportCsv(
          `تقرير-العملاء-والموردين-${todayDateStr()}.csv`,
          [
            'الاسم',
            'الهاتف',
            'النوع',
            `رصيد أول المدة (${shop.currency})`,
            `المبيعات (${shop.currency})`,
            `المشتريات (${shop.currency})`,
            `المدفوع على الفواتير (${shop.currency})`,
            `التسويات المباشرة (${shop.currency})`,
            `الرصيد الصافي (${shop.currency})`,
            'الاتجاه',
          ],
          partiesData.rows.map((l) => [
            l.party.name,
            l.party.phone || '—',
            l.party.type,
            Number(l.party.openingBalance.toFixed(2)),
            Number(l.salesVolume.toFixed(2)),
            Number(l.purchasesVolume.toFixed(2)),
            Number(l.paidOnInvoices.toFixed(2)),
            Number(l.directSettlements.toFixed(2)),
            Number(l.remainingBalance.toFixed(2)),
            l.balanceDirection === 'receivable'
              ? 'لنا عنده'
              : l.balanceDirection === 'payable'
                ? 'له عندنا'
                : 'متزن',
          ]),
        );
      }
    } else if (reportTab === 'purchases') {
      exportCsv(
        `تقرير-المشتريات-${suffix}`,
        [
          'رقم الفاتورة',
          'التاريخ',
          'المورد',
          'طريقة الدفع',
          'الحالة',
          'الإجمالي',
          'المدفوع',
          'المتبقي',
          'العملة',
        ],
        purchasesData.rows.map((p) => [
          p.invoiceNumber,
          p.invoiceDate,
          p.supplierName,
          p.paymentMethod,
          p.status,
          Number(p.total.toFixed(2)),
          Number(p.paidAmount.toFixed(2)),
          Number(Math.max(0, p.total - p.paidAmount).toFixed(2)),
          p.currency || shop.currency,
        ]),
      );
    } else if (reportTab === 'expenses') {
      exportCsv(
        `تقرير-المصروفات-${suffix}`,
        ['التاريخ', 'التصنيف', 'البيان', 'المبلغ', 'العملة'],
        expensesData.rows.map((e) => [
          e.txDate,
          e.category,
          e.description,
          Number(e.amount.toFixed(2)),
          e.currency,
        ]),
      );
    } else if (reportTab === 'tax') {
      exportCsv(
        `التقرير-الضريبي-${suffix}`,
        ['رقم الفاتورة', 'التاريخ', 'العميل', 'قبل الضريبة', 'النسبة %', 'الضريبة', 'الإجمالي', 'الحالة الضريبية', 'العملة'],
        displayedTaxRows.map((s) => {
          const taxAmt = getInvoiceTaxAmount(s);
          const taxStatusLabel =
            taxAmt > 0
              ? 'عليها ضريبة'
              : s.items.length > 0 && s.items.every((l) => l.taxExempt)
                ? 'معفاة'
                : 'بدون ضريبة';
          return [
            s.invoiceNumber,
            s.invoiceDate,
            s.customerName,
            Number(getInvoiceNetBeforeTax(s).toFixed(2)),
            taxAmt > 0 ? s.taxRate || 0 : 0,
            Number(taxAmt.toFixed(2)),
            Number(s.total.toFixed(2)),
            taxStatusLabel,
            getInvoiceCurrency(s, shop.currency),
          ];
        }),
      );
    } else if (reportTab === 'waste') {
      exportCsv(
        `تقرير-الهالك-والتكلفة-${suffix}`,
        canViewCostProfit
          ? ['التاريخ', 'الصنف', 'الكمية', 'الوحدة', 'التكلفة', 'السبب', 'المستخدم']
          : ['التاريخ', 'الصنف', 'الكمية', 'الوحدة', 'السبب', 'المستخدم'],
        wasteData.wasteMovements.map((m) =>
          canViewCostProfit
            ? [
                m.movementDate,
                m.itemName,
                Math.abs(m.qtyDelta),
                m.unit,
                Number(Math.abs(m.totalCost).toFixed(2)),
                m.reason,
                m.actorName,
              ]
            : [
                m.movementDate,
                m.itemName,
                Math.abs(m.qtyDelta),
                m.unit,
                m.reason,
                m.actorName,
              ],
        ),
      );
    } else if (reportTab === 'audit') {
      exportCsv(
        `سجل-تعديلات-المستخدمين-${suffix}`,
        [
          'التاريخ',
          'الوقت',
          'المستخدم',
          'الدور',
          'نوع العملية',
          'القسم',
          'المرجع',
          'تفاصيل العملية',
        ],
        filteredAuditLogs.map((log) => [
          log.eventDate,
          formatAuditTime(log.createdAt) || '—',
          log.actorName,
          log.actorRole,
          log.action,
          log.entityType,
          log.entityLabel,
          log.details,
        ]),
      );
    }
  }

  const canExportCurrentTab = useMemo(() => {
    if (reportTab === 'financial') return report.topItems.length > 0;
    if (reportTab === 'itemSales') return itemSalesData.rows.length > 0;
    if (reportTab === 'inventory') return inventoryData.rows.length > 0;
    if (reportTab === 'treasury') return treasuryData.rows.length > 0;
    if (reportTab === 'sales') return salesData.rows.length > 0;
    if (reportTab === 'parties') {
      return selectedPartyStatement
        ? selectedPartyStatement.rows.length > 0
        : partiesData.rows.length > 0;
    }
    if (reportTab === 'purchases') return purchasesData.rows.length > 0;
    if (reportTab === 'expenses') return expensesData.rows.length > 0;
    if (reportTab === 'tax') return displayedTaxRows.length > 0;
    if (reportTab === 'waste') return wasteData.wasteMovements.length > 0;
    return filteredAuditLogs.length > 0;
  }, [
    reportTab,
    report.topItems.length,
    itemSalesData.rows.length,
    inventoryData.rows.length,
    treasuryData.rows.length,
    salesData.rows.length,
    partiesData.rows.length,
    selectedPartyStatement,
    purchasesData.rows.length,
    expensesData.rows.length,
    displayedTaxRows.length,
    wasteData.wasteMovements.length,
    filteredAuditLogs.length,
  ]);

  const activeTabMeta = visibleTabs.find((t) => t.key === reportTab) || visibleTabs[0] || REPORT_TABS[0];

  const reportSummaryText = useMemo(() => {
    if (reportTab === 'itemSales') {
      const topLines =
        itemSalesData.rows.length > 0
          ? itemSalesData.rows
              .slice(0, 15)
              .map(
                (r, idx) =>
                  `${idx + 1}. ${r.itemName}: مباع ${formatQty(r.soldQty)} ${r.unit} (${formatMoney(r.netRevenue, r.currency)}) | متبقي ${formatQty(r.remainingQty)} ${r.unit}`,
              )
              .join('\n')
          : 'لا توجد أصناف مطابقة.';
      return [
        `تقرير مبيعات الأصناف والمتبقي — ${shop.shopName}`,
        `الفترة: ${periodLabel}${effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}`,
        '--------------------',
        `أصناف مباعة: ${itemSalesData.soldItemCount} · لم تُبع: ${itemSalesData.unsoldItemCount}`,
        `إجمالي المباع: ${formatUnitQtyTotals(itemSalesData.soldByUnit)}`,
        `إجمالي المبيعات (بعد الخصم وقبل الضريبة): ${formatMoneyByCurrencyText(itemSalesData.revenueByCur, fallbackDisplayCurrency)}`,
        `المتبقي في المخزون: ${formatUnitQtyTotals(itemSalesData.remainingByUnit)}`,
        `منخفض: ${itemSalesData.lowStockCount} · نافد: ${itemSalesData.outOfStockCount}`,
        '--------------------',
        topLines,
      ].join('\n');
    }
    if (reportTab === 'inventory') {
      return [
        `تقرير المخزون — ${shop.shopName}`,
        `التاريخ: ${todayDateStr()}`,
        '--------------------',
        `عدد الأصناف المعروضة: ${inventoryData.rows.length}`,
        `إجمالي الكميات: ${formatQty(inventoryData.totalQty)}`,
        ...(canViewCostProfit
          ? [`قيمة المخزون بالتكلفة: ${formatMoney(inventoryData.totalCostValue, shop.currency)}`]
          : []),
        `القيمة البيعية المتوقعة: ${formatMoney(inventoryData.totalRetailValue, shop.currency)}`,
        `أصناف منخفضة: ${inventoryData.lowCount} · نافدة: ${inventoryData.outCount}`,
      ].join('\n');
    }
    if (reportTab === 'treasury') {
      return [
        `تقرير الخزينة — ${shop.shopName}`,
        `الفترة: ${periodLabel}${effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}`,
        ...(treasuryData.isMultiCurrency
          ? ['ملاحظة: الأرصدة والإجماليات مفصولة لكل عملة دون جمع رقمي.']
          : []),
        '--------------------',
        `رصيد الخزينة الإجمالي (نقدي + بنكي): ${formatMoneyByCurrencyText(treasuryData.currentBalanceByCur, fallbackDisplayCurrency)}`,
        `رصيد الدرج النقدي: ${formatMoneyByCurrencyText(treasuryData.currentCashBalanceByCur, fallbackDisplayCurrency)}`,
        `رصيد البنك / التحويلات: ${formatMoneyByCurrencyText(treasuryData.currentBankBalanceByCur, fallbackDisplayCurrency)}`,
        `وارد الفترة: ${formatMoneyByCurrencyText(treasuryData.periodInByCur, fallbackDisplayCurrency)}`,
        `منصرف الفترة: ${formatMoneyByCurrencyText(treasuryData.periodOutByCur, fallbackDisplayCurrency)}`,
        `صافي حركة الفترة (نقدي + بنكي): ${formatMoneyByCurrencyText(treasuryData.periodNetByCur, fallbackDisplayCurrency)}`,
        `صافي حركة الدرج النقدي: ${formatMoneyByCurrencyText(treasuryData.periodCashNetByCur, fallbackDisplayCurrency)}`,
        `صافي حركة البنك: ${formatMoneyByCurrencyText(treasuryData.periodBankNetByCur, fallbackDisplayCurrency)}`,
        `عدد الحركات المعروضة: ${treasuryData.rows.length}`,
      ].join('\n');
    }
    if (reportTab === 'sales') {
      return [
        `تقرير المبيعات — ${shop.shopName}`,
        `الفترة: ${periodLabel}${effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}`,
        '--------------------',
        `الفواتير الفعالة: ${salesData.activeCount}`,
        `إجمالي المبيعات: ${formatMoneyByCurrencyText(salesData.totalSalesByCur, fallbackDisplayCurrency)}`,
        `المحصل: ${formatMoneyByCurrencyText(salesData.totalPaidByCur, fallbackDisplayCurrency)}`,
        `المتبقي آجل: ${formatMoneyByCurrencyText(salesData.totalRemainingByCur, fallbackDisplayCurrency)}`,
        ...(canViewCostProfit
          ? [`الربح التقديري: ${formatMoneyByCurrencyText(salesData.totalProfitByCur, fallbackDisplayCurrency)}`]
          : []),
      ].join('\n');
    }
    if (reportTab === 'parties') {
      if (selectedPartyStatement && selectedParty) {
        const dirText =
          selectedPartyStatement.closingDirection === 'receivable'
            ? 'عليه مستحقات لنا'
            : selectedPartyStatement.closingDirection === 'payable'
              ? 'له مستحقات عندنا'
              : 'الحساب متزن';
        return [
          `كشف حركات ${selectedParty.type}: ${selectedParty.name} — ${shop.shopName}`,
          ...(selectedParty.phone ? [`الهاتف: ${selectedParty.phone}`] : []),
          `الفترة: ${partyStmtPeriodLabel}`,
          '--------------------',
          `رصيد أول المدة: ${formatMoney(selectedParty.openingBalance, shop.currency)}`,
          ...(selectedPartyStatement.periodSalesCount > 0
            ? [
                `إجمالي المبيعات له (${selectedPartyStatement.periodSalesCount}): ${formatMoney(selectedPartyStatement.periodSalesTotal, shop.currency)}`,
              ]
            : []),
          ...(selectedPartyStatement.periodPurchasesCount > 0
            ? [
                `إجمالي المشتريات منه (${selectedPartyStatement.periodPurchasesCount}): ${formatMoney(selectedPartyStatement.periodPurchasesTotal, shop.currency)}`,
              ]
            : []),
          `إجمالي التحصيل / السداد المباشر: ${formatMoney(selectedPartyStatement.periodCollectionsTotal + selectedPartyStatement.periodPaymentsTotal, shop.currency)}`,
          `الرصيد الختامي (${dirText}): ${formatMoney(selectedPartyStatement.closingRemaining, shop.currency)}`,
        ].join('\n');
      }
      return [
        `تقرير حسابات العملاء والموردين — ${shop.shopName}`,
        `التاريخ: ${todayDateStr()}`,
        '--------------------',
        `عدد الحسابات المعروضة: ${partiesData.rows.length}`,
        `إجمالي مستحقاتنا عند العملاء: ${formatMoney(partiesData.globalReceivables, shop.currency)}`,
        `إجمالي مستحقات الموردين عندنا: ${formatMoney(partiesData.globalPayables, shop.currency)}`,
      ].join('\n');
    }
    if (reportTab === 'purchases') {
      return [
        `تقرير المشتريات — ${shop.shopName}`,
        `الفترة: ${periodLabel}${effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}`,
        '--------------------',
        `الفواتير الفعالة: ${purchasesData.activeCount}`,
        `إجمالي المشتريات: ${formatMoneyByCurrencyText(purchasesData.totalPurchasesByCur, fallbackDisplayCurrency)}`,
        `المدفوع للموردين: ${formatMoneyByCurrencyText(purchasesData.totalPaidByCur, fallbackDisplayCurrency)}`,
        `المتبقي آجل: ${formatMoneyByCurrencyText(purchasesData.totalRemainingByCur, fallbackDisplayCurrency)}`,
      ].join('\n');
    }
    if (reportTab === 'expenses') {
      return [
        `تقرير المصروفات — ${shop.shopName}`,
        `الفترة: ${periodLabel}${effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}`,
        '--------------------',
        `مصروفات التشغيل: ${formatMoneyByCurrencyText(expensesData.opTotalByCur, fallbackDisplayCurrency)}`,
        `المسحوبات: ${formatMoneyByCurrencyText(expensesData.drawingsTotalByCur, fallbackDisplayCurrency)}`,
        `سداد الموردين: ${formatMoneyByCurrencyText(expensesData.supplierPayTotalByCur, fallbackDisplayCurrency)}`,
        `إجمالي البنود المعروضة (${expensesData.rows.length}): ${formatMoneyByCurrencyText(expensesData.filteredTotalByCur, fallbackDisplayCurrency)}`,
      ].join('\n');
    }
    if (reportTab === 'tax') {
      const salesCountNote =
        taxData.taxedSalesCount !== taxData.salesCount
          ? ` (${taxData.taxedSalesCount} عليها ضريبة · ${taxData.untaxedSalesCount} بدون ضريبة)`
          : '';
      return stripBidiIsolates(
        [
          `التقرير الضريبي — ${shop.shopName}`,
          `الفترة: ${periodLabel}${effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}`,
          `فواتير المبيعات المشمولة: ${taxData.salesCount}${salesCountNote}`,
          '--------------------',
          taxEnabled
            ? `المبيعات الخاضعة للضريبة (قبل الضريبة): ${formatMoneyByCurrencyText(taxData.taxableSalesByCur, fallbackDisplayCurrency)}`
            : `مبيعات الفترة بدون ضريبة (الضريبة غير مفعّلة): ${formatMoneyByCurrencyText(taxData.taxableSalesByCur, fallbackDisplayCurrency)}`,
          `المبيعات المعفاة: ${formatMoneyByCurrencyText(taxData.exemptSalesByCur, fallbackDisplayCurrency)}`,
          `ضريبة المخرجات (المبيعات): ${formatMoneyByCurrencyText(taxData.outputVatByCur, fallbackDisplayCurrency)}`,
          `ضريبة المدخلات (المشتريات): ${formatMoneyByCurrencyText(taxData.inputVatByCur, fallbackDisplayCurrency)}`,
          `ضريبة قيمة مضافة مستحقة: ${formatMoneyByCurrencyText(taxData.netVatByCur, fallbackDisplayCurrency)}`,
        ].join('\n'),
      );
    }
    if (reportTab === 'waste') {
      return stripBidiIsolates(
        [
          `${canViewCostProfit ? 'تقرير الهالك والتكلفة' : 'تقرير الهالك والتوصيل'} — ${shop.shopName}`,
          `الفترة: ${periodLabel}`,
          '--------------------',
          `عمليات الإتلاف الموثقة: ${wasteData.wasteMovements.length}`,
          ...(canViewCostProfit
            ? [
                `إجمالي تكلفة الإتلاف: ${formatMoney(wasteData.totalWasteCost, shop.currency)}`,
                `قيمة فروق الاستهلاك: ${formatMoney(wasteData.totalVarianceValue, shop.currency)}`,
              ]
            : []),
          `صافي بعد العمولة لتطبيقات التوصيل (${wasteData.deliveryCount} طلب): ${formatMoney(wasteData.deliveryNetTotal, shop.currency)}`,
        ].join('\n'),
      );
    }
    if (reportTab === 'audit') {
      return [
        `سجل التعديلات والحذف — ${shop.shopName}`,
        `الفترة: ${periodLabel}`,
        '--------------------',
        `إجمالي العمليات: ${filteredAuditLogs.length}`,
        `تعديلات: ${auditStats.edits} · حذف: ${auditStats.deletes} · إلغاء: ${auditStats.cancels} · جرد: ${auditStats.stockAdjusts}`,
      ].join('\n');
    }

    const topLines =
      report.topItems.length > 0
        ? report.topItems
            .slice(0, 5)
            .map(
              (item, idx) =>
                `${idx + 1}. ${item.itemName}: ${formatQty(item.qty)} ${item.unit} (${formatMoney(item.revenue, item.currency)})`,
            )
            .join('\n')
        : 'لا توجد مبيعات مسجلة في هذه الفترة.';

    return [
      `تقرير ${shop.shopName}`,
      `الفترة: ${periodLabel}${effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}`,
      ...(report.isMultiCurrency
        ? ['ملاحظة: الإجماليات مفصولة لكل عملة دون جمع رقمي.']
        : []),
      '--------------------',
      `إجمالي المبيعات (${report.salesCount} فاتورة): ${formatMoneyByCurrencyText(report.salesRevenueByCur, fallbackDisplayCurrency)}`,
      `المبيعات قبل الضريبة: ${formatMoneyByCurrencyText(report.salesRevenueExclTaxByCur, fallbackDisplayCurrency)}`,
      `ضريبة قيمة مضافة مستحقة: ${formatMoneyByCurrencyText(report.vatPayableByCur, fallbackDisplayCurrency)}`,
      ...(canViewCostProfit
        ? [
            `تكلفة البضاعة المباعة: ${formatMoneyByCurrencyText(report.salesCogsByCur, fallbackDisplayCurrency)}`,
            `مجمل الربح التجاري: ${formatMoneyByCurrencyText(report.grossProfitByCur, fallbackDisplayCurrency)}`,
          ]
        : []),
      `مصروفات التشغيل: ${formatMoneyByCurrencyText(report.operatingExpensesByCur, fallbackDisplayCurrency)}`,
      ...(canViewCostProfit
        ? [
            `صافي الربح الفعلي (بعد استبعاد الضريبة): ${formatMoneyByCurrencyText(report.netProfitByCur, fallbackDisplayCurrency)}`,
          ]
        : []),
      `إجمالي المشتريات (${report.purchasesCount} فاتورة): ${formatMoneyByCurrencyText(report.purchasesTotalByCur, fallbackDisplayCurrency)}`,
      '--------------------',
      ...(canViewTreasury
        ? [
            `وارد الخزينة: ${formatMoneyByCurrencyText(report.cashInByCur, fallbackDisplayCurrency)}`,
            `منصرف الخزينة: ${formatMoneyByCurrencyText(report.cashOutByCur, fallbackDisplayCurrency)}`,
            `صافي التدفق المالي (نقدي + بنكي): ${formatMoneyByCurrencyText(report.netCashByCur, fallbackDisplayCurrency)}`,
            `صافي حركة الدرج النقدي: ${formatMoneyByCurrencyText(report.periodCashNetByCur, fallbackDisplayCurrency)}`,
            `صافي حركة البنك: ${formatMoneyByCurrencyText(report.periodBankNetByCur, fallbackDisplayCurrency)}`,
          ]
        : []),
      `مستحقات العملاء (آجل): ${formatMoney(report.customerReceivables, shop.currency)}`,
      `مستحقات الموردين (آجل): ${formatMoney(report.supplierPayables, shop.currency)}`,
      '--------------------',
      'أعلى الأصناف مبيعاً:',
      topLines,
    ].join('\n');
  }, [
    reportTab,
    shop.shopName,
    shop.currency,
    periodLabel,
    effectiveCurrencyFilter,
    fallbackDisplayCurrency,
    report,
    itemSalesData,
    inventoryData,
    treasuryData,
    salesData,
    partiesData,
    selectedParty,
    selectedPartyStatement,
    partyStmtPeriodLabel,
    purchasesData,
    expensesData,
    taxData,
    wasteData,
    filteredAuditLogs.length,
    auditStats,
    canViewCostProfit,
    canViewTreasury,
    taxEnabled,
  ]);

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function handleCopyReport() {
    try {
      await navigator.clipboard.writeText(reportSummaryText);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleNativeShareReport() {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: `${activeTabMeta.label} - ${shop.shopName}`,
        text: reportSummaryText,
      });
    } catch {
      // Cancelled
    }
  }

  const showPeriodBar = reportTab !== 'inventory' && reportTab !== 'parties';

  if (visibleTabs.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <Lock className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="text-sm font-bold text-slate-900">
          ليس لديك صلاحية عرض التقارير أو سجل التدقيق
        </div>
        <p className="text-xs text-slate-500">
          تواصل مع مدير النظام لتفعيل صلاحية التقارير المطلوبة لحسابك.
        </p>
      </div>
    );
  }

  return (
    <div ref={reportPrintRef} className="space-y-5 print-only">
      {/* Print-only Header */}
      <div className="hidden print:block border-b-2 border-slate-800 pb-3 mb-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display font-bold text-lg text-slate-900">
              {shop.shopName} —{' '}
              {reportTab === 'parties' && selectedParty
                ? `كشف حركات ${selectedParty.type}: ${selectedParty.name}`
                : activeTabMeta.label}
            </h2>
            <p className="text-xs text-slate-700 mt-0.5">
              {reportTab === 'parties' && selectedParty
                ? `الفترة: ${partyStmtPeriodLabel}${selectedParty.phone ? ` · الهاتف: ${selectedParty.phone}` : ''}`
                : showPeriodBar
                  ? `الفترة: ${periodLabel}`
                  : `تاريخ الطباعة: ${todayDateStr()}`}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              تاريخ الطباعة: {todayDateStr()}
            </p>
          </div>
          <div className="text-xs text-slate-700 font-mono tabular-nums text-left">
            {shop.phone && <div>{shop.phone}</div>}
            {shop.address && <div className="font-sans text-[11px] text-slate-600">{shop.address}</div>}
          </div>
        </div>
      </div>

      {/* Report Selector Tabs */}
      <div className="bg-slate-200/70 p-1.5 rounded-xl flex items-center gap-1 overflow-x-auto no-print">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const active = reportTab === tab.key;
          const tabLabel =
            !canViewCostProfit && tab.key === 'financial'
              ? 'الملخص المالي'
              : !canViewCostProfit && tab.key === 'waste'
                ? 'الهالك والتوصيل'
                : tab.label;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setReportTab(tab.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${tab.iconCls}`} />
              <span>{tabLabel}</span>
              {tab.key === 'audit' && auditLogs.length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800 font-mono font-bold tabular-nums">
                  {auditLogs.length}
                </span>
              )}
              {tab.key === 'sales' && zeroTotalSales.length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] rounded bg-red-100 text-red-800 font-mono font-bold tabular-nums">
                  {zeroTotalSales.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Period Filter & Export / Print Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        {showPeriodBar ? (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  { key: 'today', label: 'اليوم' },
                  { key: 'week', label: 'آخر 7 أيام' },
                  { key: 'month', label: 'هذا الشهر' },
                  { key: 'all', label: 'كل الفترات' },
                  { key: 'custom', label: 'فترة مخصصة' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setPreset(tab.key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    preset === tab.key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg tabular-nums"
                />
                <span className="text-slate-500">إلى</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
            )}
            {availableCurrencies.length > 1 &&
              (reportTab === 'financial' ||
                reportTab === 'treasury' ||
                reportTab === 'sales' ||
                reportTab === 'purchases' ||
                reportTab === 'expenses' ||
                reportTab === 'tax') && (
                <select
                  value={effectiveCurrencyFilter}
                  onChange={(e) => setCurrencyFilter(e.target.value)}
                  aria-label="تصفية التقرير حسب العملة"
                  className="px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-800"
                >
                  <option value="all">كل العملات (منفصلة)</option>
                  {availableCurrencies.map((c) => (
                    <option key={c} value={c}>
                      عملة: {c}
                    </option>
                  ))}
                </select>
              )}
          </div>
        ) : (
          <div className="text-xs font-semibold text-slate-700">
            {reportTab === 'inventory'
              ? `جرد وتقييم المخزون الحالي (${inventoryData.rows.length} صنف)`
              : selectedParty
                ? `كشف حركات ${selectedParty.type}: ${selectedParty.name} (${partyStmtPeriodLabel})`
                : `كشف أرصدة العملاء والموردين التراكمي (${partiesData.rows.length} حساب)`}
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {canExportThisTab && (
            <>
              <button
                type="button"
                onClick={() => setSendModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                <span>مشاركة الملخص</span>
              </button>
              <button
                type="button"
                onClick={handleExportActiveCsv}
                disabled={!canExportCurrentTab}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-sky-700" />
                <span>تصدير CSV</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setPrintFallbackHint(null);
              const title =
                reportTab === 'parties' && selectedParty
                  ? `كشف حركات ${selectedParty.name}`
                  : activeTabMeta.label;
              const subtitle =
                reportTab === 'parties' && selectedParty
                  ? `الفترة: ${partyStmtPeriodLabel}`
                  : showPeriodBar
                    ? `الفترة: ${periodLabel}`
                    : `تاريخ الطباعة: ${todayDateStr()}`;
              printReportElement(reportPrintRef.current, {
                title,
                subtitle,
                shopName: shop.shopName,
                shopPhone: shop.phone,
                shopAddress: shop.address,
                paperMode: 'a4',
                fileName: `${title}-${todayDateStr()}`,
                onPrintFallbackNeeded: (reason) => {
                  if (reason === 'blocked') {
                    setPrintFallbackHint(
                      'نافذة المعاينة الحالية تمنع الطباعة المباشرة على جهازك. اضغط زر «حفظ للطباعة / PDF» بالأسفل لفتح التقرير وطباعته أو حفظه كـ PDF مباشرة، أو افتح التطبيق في تبويب متصفح مستقل.',
                    );
                  } else {
                    setPrintFallbackHint(
                      'تعذّر فتح نافذة الطباعة في هذا المتصفح. يمكنك الضغط على «حفظ للطباعة / PDF» لفتح التقرير جاهزًا للطباعة.',
                    );
                  }
                },
              });
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة التقرير</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const title =
                reportTab === 'parties' && selectedParty
                  ? `كشف حركات ${selectedParty.name}`
                  : activeTabMeta.label;
              const subtitle =
                reportTab === 'parties' && selectedParty
                  ? `الفترة: ${partyStmtPeriodLabel}`
                  : showPeriodBar
                    ? `الفترة: ${periodLabel}`
                    : `تاريخ الطباعة: ${todayDateStr()}`;
              const ok = downloadPrintableHtml(reportPrintRef.current, {
                title,
                subtitle,
                shopName: shop.shopName,
                shopPhone: shop.phone,
                shopAddress: shop.address,
                paperMode: 'a4',
                fileName: `${title}-${todayDateStr()}`,
              });
              if (ok) {
                setPrintFallbackHint(
                  'تم تحميل ملف التقرير الجاهز للطباعة. افتحه من التنزيلات ثم اضغط «طباعة / حفظ كـ PDF».',
                );
              } else {
                setPrintFallbackHint('تعذّر تجهيز ملف الطباعة. حاول مرة أخرى.');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
            title="تحميل نسخة جاهزة للطباعة أو الحفظ كـ PDF (يعمل على الجوال وداخل نافذة المعاينة وأوفلاين)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>حفظ للطباعة / PDF</span>
          </button>
        </div>
      </div>

      {printFallbackHint && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-2.5 flex items-start justify-between gap-3 text-xs text-amber-950 no-print">
          <div className="flex items-start gap-2">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{printFallbackHint}</span>
          </div>
          <button
            type="button"
            onClick={() => setPrintFallbackHint(null)}
            className="p-0.5 rounded text-amber-700 hover:bg-amber-100 cursor-pointer shrink-0"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {effectiveCurrencyFilter === 'all' &&
        ((reportTab === 'financial' && report.isMultiCurrency) ||
          (reportTab === 'treasury' && treasuryData.isMultiCurrency) ||
          (reportTab === 'sales' && salesData.isMultiCurrency) ||
          (reportTab === 'purchases' && purchasesData.isMultiCurrency) ||
          (reportTab === 'expenses' && expensesData.isMultiCurrency) ||
          (reportTab === 'tax' && taxData.isMultiCurrency)) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-start gap-2 text-xs text-amber-950">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              تحتوي الفترة على عمليات بأكثر من عملة — تُعرض الإجماليات منفصلة لكل عملة دون جمع رقمي.
              {reportTab === 'financial'
                ? ` تبقى أرصدة الذمم التراكمية وتقييم المخزون بعملة المحل الحالية (${shop.currency}).`
                : ' يمكنك اختيار عملة واحدة من قائمة التصفية أعلاه.'}
            </span>
          </div>
        )}

      {/* TAB 1: Financial Summary */}
      {reportTab === 'financial' && (
        <>
          {zeroTotalSales.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-red-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>
                  <strong>تنبيه: توجد {zeroTotalSales.length} فواتير بقيمة صفر</strong> خلال هذه الفترة. يُرجى مراجعة أسباب التجاوز والموافقات في تقرير المبيعات.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReportTab('sales')}
                className="px-3 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer whitespace-nowrap no-print"
              >
                عرض التفاصيل
              </button>
            </div>
          )}

          <div
            className={`grid grid-cols-1 sm:grid-cols-2 ${
              canViewCostProfit ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
            } gap-4`}
          >
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
              <div className="text-xs text-slate-500">
                إجمالي المبيعات ({report.salesCount} فاتورة)
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                <MultiMoney
                  entries={report.salesRevenueByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                {report.salesTaxTotal > 0 ? (
                  <>
                    قبل الضريبة:{' '}
                    {formatMoneyByCurrencyText(
                      report.salesRevenueExclTaxByCur,
                      fallbackDisplayCurrency,
                    )}
                    {canViewCostProfit && (
                      <>
                        {' '}· التكلفة:{' '}
                        {formatMoneyByCurrencyText(report.salesCogsByCur, fallbackDisplayCurrency)}
                      </>
                    )}
                  </>
                ) : canViewCostProfit ? (
                  <>
                    تكلفة البضاعة:{' '}
                    {formatMoneyByCurrencyText(report.salesCogsByCur, fallbackDisplayCurrency)}
                  </>
                ) : (
                  'الفواتير الفعالة خلال الفترة'
                )}
              </div>
            </div>

            {canViewCostProfit ? (
              <>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-slate-500">مجمل الربح التجاري</div>
                  <div className="font-mono text-xl font-bold text-sky-700 tabular-nums">
                    <MultiMoney
                      entries={report.grossProfitByCur}
                      fallbackCurrency={fallbackDisplayCurrency}
                      multiTextClass="text-base"
                    />
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    مصروفات التشغيل:{' '}
                    {formatMoneyByCurrencyText(report.operatingExpensesByCur, fallbackDisplayCurrency)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-slate-500">صافي الربح الفعلي</div>
                  <div className="font-mono text-xl font-bold tabular-nums">
                    <MultiMoney
                      entries={report.netProfitByCur}
                      fallbackCurrency={fallbackDisplayCurrency}
                      signedTone
                      positiveClass="text-emerald-700"
                      negativeClass="text-red-700"
                      multiTextClass="text-base"
                    />
                  </div>
                  <div className="text-xs text-slate-500">
                    {report.isMultiCurrency
                      ? 'بعد استبعاد الضريبة والتكلفة ومصروفات كل عملة'
                      : 'بعد استبعاد الضريبة والتكلفة والمصروفات'}
                  </div>
                </div>
              </>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
                <div className="text-xs text-slate-500">مصروفات التشغيل</div>
                <div className="font-mono text-xl font-bold text-red-700 tabular-nums">
                  <MultiMoney
                    entries={report.operatingExpensesByCur}
                    fallbackCurrency={fallbackDisplayCurrency}
                    multiTextClass="text-base"
                  />
                </div>
                <div className="text-xs text-slate-500">خلال الفترة المختارة</div>
              </div>
            )}

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
              <div className="text-xs text-slate-500">
                إجمالي المشتريات ({report.purchasesCount})
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                <MultiMoney
                  entries={report.purchasesTotalByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              {canViewTreasury ? (
                <div className="text-xs text-slate-500 tabular-nums">
                  صافي حركة الخزينة (نقدي + بنكي):{' '}
                  {formatMoneyByCurrencyText(report.netCashByCur, fallbackDisplayCurrency)}
                </div>
              ) : (
                <div className="text-xs text-slate-500">الفواتير الفعالة خلال الفترة</div>
              )}
            </div>
          </div>

          <div className="bg-white border border-amber-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <div>
              <span className="font-bold text-slate-900">ضريبة قيمة مضافة مستحقة</span>
              <span className="text-slate-500 mr-2">
                {report.vatPayableByCur.length > 1 ? (
                  <>
                    (
                    {report.vatPayableByCur
                      .map(
                        (v) =>
                          `${v.currency}: مخرجات ${formatMoney(amountForCurrency(report.salesTaxByCur, v.currency), v.currency)} − مدخلات ${formatMoney(amountForCurrency(report.purchasesTaxByCur, v.currency), v.currency)}`,
                      )
                      .join(' | ')}{' '}
                    · مستبعدة من صافي الربح)
                  </>
                ) : (
                  <>
                    (مخرجات{' '}
                    {formatMoneyByCurrencyText(report.salesTaxByCur, fallbackDisplayCurrency)} −
                    مدخلات{' '}
                    {formatMoneyByCurrencyText(report.purchasesTaxByCur, fallbackDisplayCurrency)} ·
                    مستبعدة من صافي الربح)
                  </>
                )}
              </span>
            </div>
            <div className="font-mono text-sm font-bold text-left">
              <MultiMoney
                entries={report.vatPayableByCur}
                fallbackCurrency={fallbackDisplayCurrency}
                signedTone
                positiveClass="text-amber-800"
                negativeClass="text-emerald-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="font-display font-bold text-slate-900 text-sm">
                  {canViewCostProfit ? 'تحليل المبيعات والأرباح حسب الصنف' : 'تحليل المبيعات حسب الصنف'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                  إيراد الصنف بعد توزيع خصم الفاتورة على الأصناف وبدون الضريبة
                  {report.invoiceDiscountByCur.some((e) => e.amount > 0)
                    ? ` (خصم الفواتير الموزّع: ${formatMoneyByCurrencyText(report.invoiceDiscountByCur, fallbackDisplayCurrency)})`
                    : ''}
                  .
                </p>
              </div>
              {report.topItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  لا توجد مبيعات مسجلة خلال الفترة المختارة.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-3 px-4 text-right font-semibold">الصنف</th>
                        <th className="py-3 px-4 text-center font-semibold">الكمية المباعة</th>
                        <th className="py-3 px-4 text-left font-semibold">المبيعات بعد الخصم (بدون الضريبة)</th>
                        {canViewCostProfit && (
                          <>
                            <th className="py-3 px-4 text-left font-semibold">التكلفة</th>
                            <th className="py-3 px-4 text-left font-semibold">هامش الصنف قبل مصروفات التشغيل</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.topItems.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-semibold text-slate-900">
                            <span>{row.itemName}</span>
                            {report.invoiceCurrencies.length > 1 && (
                              <span className="mr-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 whitespace-nowrap">
                                {row.currency}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center font-mono tabular-nums">
                            {formatQty(row.qty)} {row.unit}
                          </td>
                          <td className="py-3 px-4 text-left font-mono tabular-nums text-slate-900">
                            {formatMoney(row.revenue, row.currency)}
                          </td>
                          {canViewCostProfit && (
                            <>
                              <td className="py-3 px-4 text-left font-mono tabular-nums text-slate-600">
                                {formatMoney(row.cost, row.currency)}
                              </td>
                              <td
                                className={`py-3 px-4 text-left font-mono font-bold tabular-nums ${
                                  row.profit >= 0 ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {formatMoney(row.profit, row.currency)}
                              </td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                        <td colSpan={2} className="py-3 px-4 text-right">
                          إجمالي الأصناف (بعد الخصم)
                        </td>
                        <td className="py-3 px-4 text-left font-mono tabular-nums">
                          <MultiMoney
                            entries={report.itemRevenueByCur}
                            fallbackCurrency={fallbackDisplayCurrency}
                          />
                        </td>
                        {canViewCostProfit && (
                          <>
                            <td className="py-3 px-4 text-left font-mono tabular-nums text-slate-600">
                              <MultiMoney
                                entries={report.itemCostByCur}
                                fallbackCurrency={fallbackDisplayCurrency}
                              />
                            </td>
                            <td className="py-3 px-4 text-left font-mono tabular-nums">
                              <MultiMoney
                                entries={report.itemProfitByCur}
                                fallbackCurrency={fallbackDisplayCurrency}
                                signedTone
                                positiveClass="text-emerald-700"
                                negativeClass="text-red-700"
                              />
                            </td>
                          </>
                        )}
                      </tr>
                      {report.feesAndRoundingByCur.some((e) => Math.abs(e.amount) >= 0.01) && (
                        <tr className="bg-white border-t border-slate-100 text-slate-600">
                          <td colSpan={2} className="py-2.5 px-4 text-right">
                            + رسوم خدمة / توصيل وفروق تقريب (بدون الضريبة)
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono tabular-nums">
                            <MultiMoney
                              entries={report.feesAndRoundingByCur}
                              fallbackCurrency={fallbackDisplayCurrency}
                              signedTone
                              positiveClass="text-slate-700"
                              negativeClass="text-red-700"
                            />
                          </td>
                          {canViewCostProfit && (
                            <>
                              <td />
                              <td className="py-2.5 px-4 text-left font-mono tabular-nums">
                                <MultiMoney
                                  entries={report.feesAndRoundingByCur}
                                  fallbackCurrency={fallbackDisplayCurrency}
                                  signedTone
                                  positiveClass="text-slate-700"
                                  negativeClass="text-red-700"
                                />
                              </td>
                            </>
                          )}
                        </tr>
                      )}
                      <tr className="bg-sky-50 border-t border-sky-100 font-bold text-slate-900">
                        <td colSpan={2} className="py-3 px-4 text-right">
                          = المبيعات قبل الضريبة (كما في الملخص أعلاه)
                        </td>
                        <td className="py-3 px-4 text-left font-mono tabular-nums">
                          <MultiMoney
                            entries={report.salesRevenueExclTaxByCur}
                            fallbackCurrency={fallbackDisplayCurrency}
                          />
                        </td>
                        {canViewCostProfit && (
                          <>
                            <td className="py-3 px-4 text-left font-mono tabular-nums text-slate-600">
                              <MultiMoney
                                entries={report.salesCogsByCur}
                                fallbackCurrency={fallbackDisplayCurrency}
                              />
                            </td>
                            <td className="py-3 px-4 text-left font-mono tabular-nums">
                              <MultiMoney
                                entries={report.grossProfitByCur}
                                fallbackCurrency={fallbackDisplayCurrency}
                                signedTone
                                positiveClass="text-sky-700"
                                negativeClass="text-red-700"
                              />
                            </td>
                          </>
                        )}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>

            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
                <h3 className="font-display font-bold text-slate-900 text-sm border-b border-slate-100 pb-2">
                  ملخص الذمم والأرصدة الحالية
                </h3>
                <div className="flex justify-between py-1">
                  <span className="text-slate-600">مستحقات لك عند العملاء (آجل)</span>
                  <span className="font-mono font-bold tabular-nums text-emerald-700">
                    {formatMoney(report.customerReceivables, shop.currency)}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-600">مستحقات عليك للموردين (آجل)</span>
                  <span className="font-mono font-bold tabular-nums text-amber-700">
                    {formatMoney(report.supplierPayables, shop.currency)}
                  </span>
                </div>
                {canViewCostProfit && (
                  <div className="flex justify-between py-1 border-t border-slate-100 pt-2">
                    <span className="text-slate-600">تقييم المخزون بالتكلفة</span>
                    <span className="font-mono font-bold tabular-nums text-slate-900">
                      {formatMoney(report.inventoryCost, shop.currency)}
                    </span>
                  </div>
                )}
                <div className={`flex justify-between py-1 ${!canViewCostProfit ? 'border-t border-slate-100 pt-2' : ''}`}>
                  <span className="text-slate-600">القيمة البيعية للمخزون</span>
                  <span className="font-mono font-bold tabular-nums text-sky-700">
                    {formatMoney(report.inventoryRetail, shop.currency)}
                  </span>
                </div>
              </div>

              {canViewTreasury && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
                  <h3 className="font-display font-bold text-slate-900 text-sm border-b border-slate-100 pb-2">
                    ملخص حركة الخزينة خلال الفترة
                  </h3>
                  <div className="flex justify-between items-start gap-2 py-1">
                    <span className="text-slate-600">إجمالي الوارد</span>
                    <div className="font-mono font-bold tabular-nums text-emerald-700 text-left">
                      <MultiMoney
                        entries={report.cashInByCur}
                        fallbackCurrency={fallbackDisplayCurrency}
                        sign="+"
                      />
                    </div>
                  </div>
                  <div className="flex justify-between items-start gap-2 py-1">
                    <span className="text-slate-600">إجمالي المنصرف</span>
                    <div className="font-mono font-bold tabular-nums text-red-700 text-left">
                      <MultiMoney
                        entries={report.cashOutByCur}
                        fallbackCurrency={fallbackDisplayCurrency}
                        sign="-"
                      />
                    </div>
                  </div>
                  <div className="flex justify-between items-start gap-2 py-1">
                    <span className="text-slate-600">صافي حركة الدرج النقدي</span>
                    <div className="font-mono font-bold tabular-nums text-emerald-700 text-left">
                      <MultiMoney
                        entries={report.periodCashNetByCur}
                        fallbackCurrency={fallbackDisplayCurrency}
                        signedTone
                        positiveClass="text-emerald-700"
                        negativeClass="text-red-700"
                      />
                    </div>
                  </div>
                  <div className="flex justify-between items-start gap-2 py-1">
                    <span className="text-slate-600">صافي حركة البنك</span>
                    <div className="font-mono font-bold tabular-nums text-sky-700 text-left">
                      <MultiMoney
                        entries={report.periodBankNetByCur}
                        fallbackCurrency={fallbackDisplayCurrency}
                        signedTone
                        positiveClass="text-sky-700"
                        negativeClass="text-red-700"
                      />
                    </div>
                  </div>
                  <div className="flex justify-between items-start gap-2 py-1 border-t border-slate-100 pt-2 font-bold text-slate-900">
                    <span>صافي التدفق المالي (نقدي + بنكي)</span>
                    <div className="font-mono tabular-nums text-left">
                      <MultiMoney
                        entries={report.netCashByCur}
                        fallbackCurrency={fallbackDisplayCurrency}
                        signedTone
                        positiveClass="text-slate-900"
                        negativeClass="text-red-700"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* TAB 1b: Item Sales & Remaining Stock Report */}
      {reportTab === 'itemSales' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">الأصناف الظاهرة</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                {itemSalesData.rows.length} صف
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                مباع: {itemSalesData.soldItemCount} · لم يُبع: {itemSalesData.unsoldItemCount}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">إجمالي الكمية المباعة</div>
              <div className="font-mono text-lg font-bold text-cyan-700 tabular-nums leading-snug">
                {formatUnitQtyTotals(itemSalesData.soldByUnit)}
              </div>
              <div className="text-xs text-slate-500">خلال الفترة المختارة</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">إجمالي المبيعات (بدون الضريبة)</div>
              <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums">
                <MultiMoney
                  entries={itemSalesData.revenueByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                />
              </div>
              {canViewCostProfit ? (
                <div className="text-xs text-slate-600 font-semibold tabular-nums">
                  هامش الصنف:{' '}
                  <MultiMoney
                    entries={itemSalesData.profitByCur}
                    fallbackCurrency={fallbackDisplayCurrency}
                  />
                </div>
              ) : (
                <div className="text-xs text-slate-500">بعد توزيع خصم الفاتورة</div>
              )}
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">المتبقي حالياً في المخزون</div>
              <div className="font-mono text-lg font-bold text-slate-900 tabular-nums leading-snug">
                {formatUnitQtyTotals(itemSalesData.remainingByUnit)}
              </div>
              <div className="text-xs text-amber-700 font-semibold tabular-nums flex items-center gap-1.5 flex-wrap">
                <span className="whitespace-nowrap">{itemSalesData.lowStockCount} منخفض</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap text-red-700">{itemSalesData.outOfStockCount} نافد</span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
            <div className="md:col-span-4 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={itemSalesSearch}
                onChange={(e) => setItemSalesSearch(e.target.value)}
                placeholder="ابحث باسم الصنف أو القسم..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div className="md:col-span-3">
              <select
                value={itemSalesCategory}
                onChange={(e) => setItemSalesCategory(e.target.value)}
                aria-label="تصفية حسب القسم"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">جميع الأقسام</option>
                {getCategoriesForBusiness(shop.businessType, items).map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <select
                value={itemSalesScope}
                onChange={(e) => setItemSalesScope(e.target.value as ItemSalesScope)}
                aria-label="نطاق العرض"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل الأصناف</option>
                <option value="sold">المباعة فقط</option>
                <option value="unsold">لم تُبع في الفترة</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <select
                value={itemSalesSort}
                onChange={(e) => setItemSalesSort(e.target.value as ItemSalesSort)}
                aria-label="ترتيب التقرير"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="soldQtyDesc">الأكثر مبيعاً (كمية)</option>
                <option value="revenueDesc">الأعلى قيمة مبيعات</option>
                <option value="remainingAsc">الأقل رصيداً متبقياً</option>
                <option value="remainingDesc">الأكثر رصيداً متبقياً</option>
                <option value="nameAsc">الاسم (أ-ي)</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-bold text-slate-900 text-sm">
                  تقرير مبيعات الأصناف والمتبقي في المخزون
                </h3>
                <p className="text-[11px] text-slate-500 mt-1">
                  يعرض الكمية المباعة وقيمة المبيعات (بعد توزيع خصم الفاتورة وبدون الضريبة) ومتوسط سعر الوحدة والرصيد المتبقي الحالي في الفرع. الفواتير الملغاة مستبعدة.
                </p>
              </div>
              {itemSalesData.isMultiCurrency && (
                <div className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                  المبيعات مفصولة حسب العملة دون جمع رقمي
                </div>
              )}
            </div>

            {itemSalesData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد أصناف مطابقة للفترة أو خيارات البحث.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">الصنف</th>
                      <th className="py-3 px-3 text-right font-semibold">القسم</th>
                      <th className="py-3 px-3 text-center font-semibold">الكمية المباعة</th>
                      <th className="py-3 px-3 text-left font-semibold">متوسط السعر</th>
                      <th className="py-3 px-3 text-left font-semibold">إجمالي المبيعات</th>
                      {canViewCostProfit && (
                        <>
                          <th className="py-3 px-3 text-left font-semibold">التكلفة</th>
                          <th className="py-3 px-3 text-left font-semibold">الربح</th>
                        </>
                      )}
                      <th className="py-3 px-3 text-center font-semibold">المتبقي حالياً</th>
                      <th className="py-3 px-3 text-center font-semibold">الفواتير</th>
                      <th className="py-3 px-3 text-center font-semibold">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {itemSalesData.rows.map((r) => (
                      <tr key={r.rowKey} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          <span>{r.itemName}</span>
                          {itemSalesData.isMultiCurrency && r.soldQty > 0 && (
                            <span className="mr-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 whitespace-nowrap">
                              {r.currency}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{r.category}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums text-cyan-800 whitespace-nowrap">
                          {formatQty(r.soldQty)} {r.unit}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {r.soldQty > 0 ? formatMoney(r.avgUnitPrice, r.currency) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {r.soldQty > 0 ? formatMoney(r.netRevenue, r.currency) : '—'}
                        </td>
                        {canViewCostProfit && (
                          <>
                            <td className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {r.soldQty > 0 ? formatMoney(r.totalCost, r.currency) : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-left font-mono font-bold tabular-nums whitespace-nowrap ${
                                r.soldQty <= 0
                                  ? 'text-slate-400'
                                  : r.profit >= 0
                                    ? 'text-emerald-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {r.soldQty > 0 ? formatMoney(r.profit, r.currency) : '—'}
                            </td>
                          </>
                        )}
                        <td
                          className={`py-2.5 px-3 text-center font-mono font-bold tabular-nums whitespace-nowrap ${
                            r.stockStatus === 'out'
                              ? 'text-red-700'
                              : r.stockStatus === 'low'
                                ? 'text-amber-700'
                                : r.stockStatus === 'archived'
                                  ? 'text-slate-400'
                                  : 'text-emerald-800'
                          }`}
                        >
                          {r.isCatalogItem ? `${formatQty(r.remainingQty)} ${r.unit}` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-600">
                          {r.invoiceCount}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-center font-semibold whitespace-nowrap ${
                            r.stockStatus === 'out'
                              ? 'text-red-700'
                              : r.stockStatus === 'low'
                                ? 'text-amber-700'
                                : r.stockStatus === 'archived'
                                  ? 'text-slate-500'
                                  : 'text-emerald-700'
                          }`}
                        >
                          {r.stockStatus === 'out'
                            ? 'نافد'
                            : r.stockStatus === 'low'
                              ? 'منخفض'
                              : r.stockStatus === 'archived'
                                ? 'مؤرشف'
                                : 'متوفر'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={2} className="py-3 px-4 text-right">
                        الإجمالي ({itemSalesData.soldItemCount} مباع · {itemSalesData.unsoldItemCount} غير مباع)
                      </td>
                      <td className="py-3 px-3 text-center font-mono tabular-nums text-cyan-800">
                        {formatUnitQtyTotals(itemSalesData.soldByUnit)}
                      </td>
                      <td />
                      <td className="py-3 px-3 text-left font-mono tabular-nums text-emerald-700">
                        <MultiMoney
                          entries={itemSalesData.revenueByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      {canViewCostProfit && (
                        <>
                          <td className="py-3 px-3 text-left font-mono tabular-nums text-slate-600">
                            <MultiMoney
                              entries={itemSalesData.costByCur}
                              fallbackCurrency={fallbackDisplayCurrency}
                            />
                          </td>
                          <td className="py-3 px-3 text-left font-mono tabular-nums text-emerald-700">
                            <MultiMoney
                              entries={itemSalesData.profitByCur}
                              fallbackCurrency={fallbackDisplayCurrency}
                            />
                          </td>
                        </>
                      )}
                      <td className="py-3 px-3 text-center font-mono tabular-nums text-slate-900">
                        {formatUnitQtyTotals(itemSalesData.remainingByUnit)}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Inventory Report */}
      {reportTab === 'inventory' && (
        <div className="space-y-4">
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 ${
              canViewCostProfit ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
            } gap-4`}
          >
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">الأصناف الظاهرة</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                {inventoryData.rows.length} صنف
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                إجمالي الكميات: {formatQty(inventoryData.totalQty)}
              </div>
            </div>
            {canViewCostProfit && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                <div className="text-xs text-slate-500">قيمة المخزون بالتكلفة</div>
                <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {formatMoney(inventoryData.totalCostValue, shop.currency)}
                </div>
                <div className="text-xs text-slate-500">بحسب سعر الشراء الحالي</div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">القيمة البيعية المتوقعة</div>
              <div className="font-mono text-xl font-bold text-sky-700 tabular-nums">
                {formatMoney(inventoryData.totalRetailValue, shop.currency)}
              </div>
              {canViewCostProfit ? (
                <div className="text-xs text-emerald-700 font-semibold tabular-nums">
                  ربح متوقع: {formatMoney(inventoryData.totalRetailValue - inventoryData.totalCostValue, shop.currency)}
                </div>
              ) : (
                <div className="text-xs text-slate-500">بحسب سعر البيع الحالي</div>
              )}
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">تنبيهات المخزون</div>
              <div className="font-mono text-xl font-bold text-amber-700 tabular-nums flex items-center gap-1.5 flex-wrap">
                <span className="whitespace-nowrap">{inventoryData.lowCount} منخفض</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">{inventoryData.outCount} نافد</span>
              </div>
              <div className="text-xs text-slate-500">أصناف تحت حد التنبيه</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="ابحث باسم الصنف أو القسم..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div className="md:col-span-4">
              <select
                value={invCategory}
                onChange={(e) => setInvCategory(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">جميع الأقسام</option>
                {getCategoriesForBusiness(shop.businessType, items).map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3">
              <select
                value={invStatus}
                onChange={(e) => setInvStatus(e.target.value as 'all' | 'ok' | 'low' | 'out')}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل الحالات</option>
                <option value="ok">متوفر بالكامل</option>
                <option value="low">مخزون منخفض</option>
                <option value="out">رصيد نافد (0)</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {inventoryData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد أصناف مطابقة لخيارات البحث.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">الصنف</th>
                      <th className="py-3 px-4 text-right font-semibold">القسم</th>
                      <th className="py-3 px-4 text-center font-semibold">الرصيد الحالي</th>
                      <th className="py-3 px-4 text-center font-semibold">حد التنبيه</th>
                      {canViewCostProfit && (
                        <th className="py-3 px-4 text-left font-semibold">سعر الشراء</th>
                      )}
                      <th className="py-3 px-4 text-left font-semibold">سعر البيع</th>
                      {canViewCostProfit && (
                        <th className="py-3 px-4 text-left font-semibold">قيمة التكلفة</th>
                      )}
                      <th className="py-3 px-4 text-left font-semibold">القيمة البيعية</th>
                      <th className="py-3 px-4 text-center font-semibold">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inventoryData.rows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{r.name}</td>
                        <td className="py-2.5 px-4 text-slate-600">{r.category}</td>
                        <td className="py-2.5 px-4 text-center font-mono font-bold tabular-nums text-slate-900">
                          {formatQty(r.stockQty)} {r.unit}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-500">
                          {formatQty(r.minStock)} {r.unit}
                        </td>
                        {canViewCostProfit && (
                          <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600">
                            {formatMoney(r.buyPrice, shop.currency)}
                          </td>
                        )}
                        <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700">
                          {formatMoney(r.sellPrice, shop.currency)}
                        </td>
                        {canViewCostProfit && (
                          <td className="py-2.5 px-4 text-left font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(r.costValue, shop.currency)}
                          </td>
                        )}
                        <td className="py-2.5 px-4 text-left font-mono font-semibold tabular-nums text-sky-700">
                          {formatMoney(r.retailValue, shop.currency)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-center font-semibold whitespace-nowrap ${
                            r.stockStatus === 'out'
                              ? 'text-red-700'
                              : r.stockStatus === 'low'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {r.stockStatus === 'out'
                            ? 'نافد'
                            : r.stockStatus === 'low'
                              ? 'منخفض'
                              : 'متوفر'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={canViewCostProfit ? 6 : 5} className="py-3 px-4 text-right">
                        الإجمالي ({inventoryData.rows.length} صنف)
                      </td>
                      {canViewCostProfit && (
                        <td className="py-3 px-4 text-left font-mono tabular-nums">
                          {formatMoney(inventoryData.totalCostValue, shop.currency)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-sky-700">
                        {formatMoney(inventoryData.totalRetailValue, shop.currency)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Treasury Report */}
      {reportTab === 'treasury' && canViewTreasury && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">رصيد الخزينة الإجمالي الحالي (نقدي + بنكي)</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                <MultiMoney
                  entries={treasuryData.currentBalanceByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  signedTone
                  positiveClass="text-slate-900"
                  negativeClass="text-red-700"
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">
                إجمالي السيولة — لا يعني أن كامل المبلغ موجود نقداً في الدرج
              </div>
            </div>
            <div className="bg-white border border-emerald-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">رصيد الدرج النقدي</div>
              <div className="font-mono text-xl font-bold tabular-nums">
                <MultiMoney
                  entries={treasuryData.currentCashBalanceByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  signedTone
                  positiveClass="text-emerald-700"
                  negativeClass="text-red-700"
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">
                يشمل الحركات اليدوية والتحصيلات بدون طريقة دفع بنكية مسجلة
              </div>
            </div>
            <div className="bg-white border border-sky-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">رصيد البنك / التحويلات</div>
              <div className="font-mono text-xl font-bold tabular-nums">
                <MultiMoney
                  entries={treasuryData.currentBankBalanceByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  signedTone
                  positiveClass="text-sky-700"
                  negativeClass="text-red-700"
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">تحويلات بنكية — لا تدخل في نقدية الدرج</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">إجمالي الوارد خلال الفترة</div>
              <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums">
                <MultiMoney
                  entries={treasuryData.periodInByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  sign="+"
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">مبيعات وتحصيلات ورأس مال</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">إجمالي المنصرف خلال الفترة</div>
              <div className="font-mono text-xl font-bold text-red-700 tabular-nums">
                <MultiMoney
                  entries={treasuryData.periodOutByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  sign="-"
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">مشتريات ومصروفات وسداد موردين</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">صافي حركة الفترة (نقدي + بنكي)</div>
              <div className="font-mono text-xl font-bold tabular-nums">
                <MultiMoney
                  entries={treasuryData.periodNetByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  signedTone
                  positiveClass="text-sky-700"
                  negativeClass="text-amber-700"
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                درج نقدي:{' '}
                {formatMoneyByCurrencyText(treasuryData.periodCashNetByCur, fallbackDisplayCurrency)}{' '}
                · بنك:{' '}
                {formatMoneyByCurrencyText(treasuryData.periodBankNetByCur, fallbackDisplayCurrency)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={trsSearch}
                onChange={(e) => setTrsSearch(e.target.value)}
                placeholder="ابحث في بيان الحركة أو التصنيف..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div className="md:col-span-3">
              <select
                value={trsType}
                onChange={(e) => setTrsType(e.target.value as 'all' | 'وارد' | 'منصرف')}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">وارد ومنصرف</option>
                <option value="وارد">الوارد فقط (+)</option>
                <option value="منصرف">المنصرف فقط (-)</option>
              </select>
            </div>
            <div className="md:col-span-4">
              <select
                value={trsCategory}
                onChange={(e) => setTrsCategory(e.target.value as 'all' | TreasuryCategory)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل التصنيفات</option>
                <option value="مبيعات">مبيعات</option>
                <option value="تحصيل آجل">تحصيل آجل</option>
                <option value="مشتريات">مشتريات</option>
                <option value="سداد مورد">سداد مورد</option>
                <option value="مصروف تشغيل">مصروف تشغيل</option>
                <option value="رأس مال">رأس مال</option>
                <option value="مسحوبات">مسحوبات</option>
                <option value="استرداد">استرداد</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {treasuryData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد حركات خزينة مطابقة خلال الفترة المحددة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-right font-semibold">النوع</th>
                      <th className="py-3 px-4 text-right font-semibold">القناة</th>
                      <th className="py-3 px-4 text-right font-semibold">التصنيف</th>
                      <th className="py-3 px-4 text-right font-semibold">البيان</th>
                      <th className="py-3 px-4 text-left font-semibold">المبلغ</th>
                      <th className="py-3 px-4 text-left font-semibold">
                        رصيد الخزينة الإجمالي بعد الحركة
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {treasuryData.rows.map((tx) => {
                      const isLocked = Boolean(findLockedClosingForDate(tx.txDate, closings));
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {tx.txDate}
                          </td>
                          <td
                            className={`py-2.5 px-4 font-bold whitespace-nowrap ${
                              tx.type === 'وارد' ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {tx.type}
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
                          <td className="py-2.5 px-4 font-semibold text-slate-700 whitespace-nowrap">
                            {tx.category}
                          </td>
                          <td className="py-2.5 px-4 text-slate-900">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{tx.description}</span>
                              {isLocked && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold whitespace-nowrap">
                                  <Lock className="w-2.5 h-2.5" />
                                  <span>مقفلة</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td
                            className={`py-2.5 px-4 text-left font-mono font-bold tabular-nums whitespace-nowrap ${
                              tx.type === 'وارد' ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {formatSignedMoney(
                              tx.amount,
                              tx.currency,
                              tx.type === 'وارد' ? '+' : '-',
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(tx.runningBalance, tx.currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={5} className="py-3 px-4 text-right leading-relaxed">
                        إجمالي الحركات الظاهرة ({treasuryData.rows.length}) · وارد:{' '}
                        {formatMoneyByCurrencyText(
                          treasuryData.filteredInByCur,
                          fallbackDisplayCurrency,
                        )}{' '}
                        · منصرف:{' '}
                        {formatMoneyByCurrencyText(
                          treasuryData.filteredOutByCur,
                          fallbackDisplayCurrency,
                        )}
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums">
                        <MultiMoney
                          entries={treasuryData.filteredNetByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-sky-700">
                        <MultiMoney
                          entries={treasuryData.currentBalanceByCur}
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
      )}

      {/* TAB 4: Sales Report */}
      {reportTab === 'sales' && (
        <div className="space-y-4">
          {zeroTotalSales.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-red-200 flex items-center gap-2 text-xs font-bold text-red-900">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>تنبيه: توجد {zeroTotalSales.length} فواتير بقيمة صفر خلال الفترة ({periodLabel})</span>
              </div>
              <div className="overflow-x-auto bg-white/80">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-red-50/70 border-b border-red-200 text-red-900">
                      <th className="py-2 px-3 text-right font-semibold">الفاتورة</th>
                      <th className="py-2 px-3 text-right font-semibold">التاريخ والوقت</th>
                      <th className="py-2 px-3 text-right font-semibold">العميل</th>
                      <th className="py-2 px-3 text-right font-semibold">الكاشير</th>
                      <th className="py-2 px-3 text-right font-semibold">سبب التجاوز</th>
                      <th className="py-2 px-3 text-right font-semibold">موافقة المدير</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100">
                    {zeroTotalSales.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2 px-3 font-mono font-bold text-red-800 whitespace-nowrap">
                          {s.invoiceNumber}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {s.invoiceDate}{' '}
                          {formatTimeLabel(s.createdIso, s.createdAt)
                            ? `· ${formatTimeLabel(s.createdIso, s.createdAt)}`
                            : ''}
                        </td>
                        <td className="py-2 px-3 text-slate-800">{s.customerName}</td>
                        <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                          {s.cashierName || '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-800">
                          {s.overrideReason || 'بدون سبب مسجل'}
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                          {s.approvedByName || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div
            className={`grid grid-cols-1 sm:grid-cols-2 ${
              canViewCostProfit ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
            } gap-4`}
          >
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">إجمالي المبيعات ({salesData.activeCount} فاتورة)</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                <MultiMoney
                  entries={salesData.totalSalesByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">الفواتير الفعالة ضمن العرض</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">المحصل الفعلي</div>
              <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums">
                <MultiMoney
                  entries={salesData.totalPaidByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">المبالغ المدفوعة على الفواتير</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">المتبقي آجل عند العملاء</div>
              <div className="font-mono text-xl font-bold text-amber-700 tabular-nums">
                <MultiMoney
                  entries={salesData.totalRemainingByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">أرصدة فواتير غير محصلة</div>
            </div>
            {canViewCostProfit && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                <div className="text-xs text-slate-500">مجمل الربح التقديري</div>
                <div className="font-mono text-xl font-bold text-sky-700 tabular-nums">
                  <MultiMoney
                    entries={salesData.totalProfitByCur}
                    fallbackCurrency={fallbackDisplayCurrency}
                    multiTextClass="text-base"
                  />
                </div>
                <div className="text-xs text-slate-500">بعد استبعاد الضريبة وتكلفة البضاعة</div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={salesSearch}
                onChange={(e) => setSalesSearch(e.target.value)}
                placeholder="ابحث برقم الفاتورة أو اسم العميل أو الهاتف..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div className="md:col-span-4">
              <select
                value={salesStatus}
                onChange={(e) =>
                  setSalesStatus(
                    e.target.value as 'active' | 'مكتملة' | 'آجل' | 'ملغاة' | 'all',
                  )
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="active">الفواتير الفعالة (بدون الملغاة)</option>
                <option value="مكتملة">مكتملة السداد</option>
                <option value="آجل">آجل / متبقي عليها</option>
                <option value="ملغاة">ملغاة فقط</option>
                <option value="all">جميع الفواتير</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <select
                value={salesMethod}
                onChange={(e) => setSalesMethod(e.target.value as 'all' | PaymentMethod)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل طرق الدفع</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {salesData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد فواتير مبيعات مطابقة للفلاتر المختارة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">رقم الفاتورة</th>
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-right font-semibold">العميل</th>
                      <th className="py-3 px-4 text-center font-semibold">الأصناف</th>
                      <th className="py-3 px-4 text-right font-semibold">الدفع</th>
                      <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                      <th className="py-3 px-4 text-left font-semibold">المدفوع</th>
                      <th className="py-3 px-4 text-left font-semibold">المتبقي</th>
                      <th className="py-3 px-4 text-center font-semibold">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {salesData.rows.map((s) => {
                      const rem = roundMoney(Math.max(0, s.total - s.paidAmount));
                      const isCancelled = s.status === 'ملغاة';
                      return (
                        <tr
                          key={s.id}
                          className={`hover:bg-slate-50 ${isCancelled ? 'opacity-60' : ''}`}
                        >
                          <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{s.invoiceNumber}</span>
                              {findLockedClosingForDate(s.invoiceDate, closings) && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-sans text-[10px] font-semibold">
                                  <Lock className="w-2.5 h-2.5" />
                                  <span>مقفلة</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {s.invoiceDate}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            {s.customerName}
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-600">
                            {s.items.length}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                            {s.paymentMethod}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(s.total, s.currency || shop.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono tabular-nums text-emerald-700">
                            {formatMoney(s.paidAmount, s.currency || shop.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono font-semibold tabular-nums text-amber-700">
                            {isCancelled ? '—' : formatMoney(rem, s.currency || shop.currency)}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-center font-bold whitespace-nowrap ${
                              s.status === 'مكتملة'
                                ? 'text-emerald-700'
                                : s.status === 'آجل'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }`}
                          >
                            {s.status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={5} className="py-3 px-4 text-right">
                        إجمالي الفواتير الفعالة ({salesData.activeCount})
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums align-top">
                        <MultiMoney
                          entries={salesData.totalSalesByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-emerald-700 align-top">
                        <MultiMoney
                          entries={salesData.totalPaidByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-amber-700 align-top">
                        <MultiMoney
                          entries={salesData.totalRemainingByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: Customers & Suppliers Report */}
      {reportTab === 'parties' && (
        <div className="space-y-4">
          {/* Quick Party Selector Bar (Always accessible in parties tab) */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
              <FileText className="w-4 h-4 text-sky-700 shrink-0" />
              <label
                htmlFor="report-party-select"
                className="text-xs font-bold text-slate-800 whitespace-nowrap"
              >
                كشف حركات عميل / مورد محدد:
              </label>
              <select
                id="report-party-select"
                value={selectedPartyId}
                onChange={(e) => {
                  setSelectedPartyId(e.target.value);
                  setPartyStmtPreset('all');
                }}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-900 min-w-[220px] max-w-full flex-1 sm:flex-none"
              >
                <option value="">— عرض ملخص كل العملاء والموردين —</option>
                {parties
                  .slice()
                  .sort((a, b) => a.name.localeCompare(b.name, 'ar'))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.type}){p.phone ? ` — ${p.phone}` : ''}
                    </option>
                  ))}
              </select>
            </div>

            {selectedParty && (
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedPartyId('')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>رجوع لكل الحسابات</span>
                </button>
              </div>
            )}
          </div>

          {/* DETAILED SINGLE-PARTY MOVEMENT STATEMENT */}
          {selectedParty && selectedPartyStatement ? (
            <div className="space-y-4">
              {/* Period filter inside party statement */}
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 no-print">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      { key: 'all', label: 'كل الفترات' },
                      { key: 'today', label: 'اليوم' },
                      { key: 'week', label: 'آخر 7 أيام' },
                      { key: 'month', label: 'هذا الشهر' },
                      { key: 'custom', label: 'فترة مخصصة' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setPartyStmtPreset(item.key)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                        partyStmtPreset === item.key
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {partyStmtPreset === 'custom' && (
                  <div className="flex items-center gap-2 text-xs">
                    <input
                      type="date"
                      value={partyStmtFrom}
                      onChange={(e) => setPartyStmtFrom(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg tabular-nums"
                    />
                    <span className="text-slate-500">إلى</span>
                    <input
                      type="date"
                      value={partyStmtTo}
                      onChange={(e) => setPartyStmtTo(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg tabular-nums"
                    />
                  </div>
                )}

                <div className="text-xs text-slate-500">
                  {selectedPartyStatement.periodSalesCount} بيع ·{' '}
                  {selectedPartyStatement.periodPurchasesCount} شراء ·{' '}
                  {selectedPartyStatement.periodSettlementsCount} دفعة مباشرة
                </div>
              </div>

              {/* Party Identity Strip */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="font-display font-bold text-base text-slate-900">
                    {selectedParty.name}
                  </div>
                  <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{selectedParty.type}</span>
                    {selectedParty.accountType && <span>· {selectedParty.accountType}</span>}
                    {selectedParty.phone && (
                      <span className="font-mono tabular-nums">· {selectedParty.phone}</span>
                    )}
                    <span>· الفترة: {partyStmtPeriodLabel}</span>
                  </div>
                </div>
                <div
                  className={`text-left ${
                    selectedPartyStatement.closingDirection === 'receivable'
                      ? 'text-emerald-700'
                      : selectedPartyStatement.closingDirection === 'payable'
                        ? 'text-amber-700'
                        : 'text-slate-600'
                  }`}
                >
                  <div className="text-[11px] font-semibold">
                    {selectedPartyStatement.closingDirection === 'receivable'
                      ? 'صافي مستحق لنا عليه'
                      : selectedPartyStatement.closingDirection === 'payable'
                        ? 'صافي مستحق له عندنا'
                        : 'صافي الحساب متزن'}
                  </div>
                  <div className="font-mono text-xl font-bold tabular-nums">
                    {formatMoney(selectedPartyStatement.closingRemaining, shop.currency)}
                  </div>
                </div>
              </div>

              {/* KPI Cards for Selected Party */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 print:grid-cols-5 print:gap-2">
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 print:p-2.5">
                  <div className="text-[11px] text-slate-500">
                    {partyStmtPreset === 'all' ? 'رصيد أول المدة' : 'الرصيد السابق للفترة'}
                  </div>
                  <div className="font-mono text-base font-bold text-slate-900 tabular-nums print:text-xs">
                    {formatMoney(
                      partyStmtPreset === 'all'
                        ? selectedParty.openingBalance
                        : Math.abs(selectedPartyStatement.priorNetBalance),
                      shop.currency,
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 print:p-2.5">
                  <div className="text-[11px] text-slate-500">
                    المبيعات له ({selectedPartyStatement.periodSalesCount})
                  </div>
                  <div className="font-mono text-base font-bold text-sky-700 tabular-nums print:text-xs">
                    {formatMoney(selectedPartyStatement.periodSalesTotal, shop.currency)}
                  </div>
                  <div className="text-[10px] text-slate-500 tabular-nums">
                    مدفوع بالفواتير: {formatMoney(selectedPartyStatement.periodSalesPaid, shop.currency)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 print:p-2.5">
                  <div className="text-[11px] text-slate-500">
                    المشتريات منه ({selectedPartyStatement.periodPurchasesCount})
                  </div>
                  <div className="font-mono text-base font-bold text-amber-700 tabular-nums print:text-xs">
                    {formatMoney(selectedPartyStatement.periodPurchasesTotal, shop.currency)}
                  </div>
                  <div className="text-[10px] text-slate-500 tabular-nums">
                    مدفوع بالفواتير: {formatMoney(selectedPartyStatement.periodPurchasesPaid, shop.currency)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 print:p-2.5">
                  <div className="text-[11px] text-slate-500">
                    دفعات مباشرة ({selectedPartyStatement.periodSettlementsCount})
                  </div>
                  <div className="font-mono text-base font-bold text-emerald-700 tabular-nums print:text-xs">
                    {formatMoney(
                      selectedPartyStatement.periodCollectionsTotal +
                        selectedPartyStatement.periodPaymentsTotal,
                      shop.currency,
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 tabular-nums">
                    تحصيل: {formatMoney(selectedPartyStatement.periodCollectionsTotal, shop.currency)} · سداد:{' '}
                    {formatMoney(selectedPartyStatement.periodPaymentsTotal, shop.currency)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 print:p-2.5">
                  <div className="text-[11px] text-slate-500">الرصيد الختامي</div>
                  <div
                    className={`font-mono text-base font-bold tabular-nums print:text-xs ${
                      selectedPartyStatement.closingDirection === 'receivable'
                        ? 'text-emerald-700'
                        : selectedPartyStatement.closingDirection === 'payable'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {formatMoney(selectedPartyStatement.closingRemaining, shop.currency)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {selectedPartyStatement.closingDirection === 'receivable'
                      ? 'عليه لنا'
                      : selectedPartyStatement.closingDirection === 'payable'
                        ? 'له عندنا'
                        : 'متزن'}
                  </div>
                </div>
              </div>

              {(selectedPartyStatement.cancelledSalesCount > 0 ||
                selectedPartyStatement.cancelledPurchasesCount > 0) && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-[11px] text-slate-600">
                  ملاحظة: توجد فواتير ملغاة مستبعدة من الحركات والرصيد (
                  {selectedPartyStatement.cancelledSalesCount > 0
                    ? `${selectedPartyStatement.cancelledSalesCount} بيع ملغى`
                    : ''}
                  {selectedPartyStatement.cancelledSalesCount > 0 &&
                  selectedPartyStatement.cancelledPurchasesCount > 0
                    ? ' · '
                    : ''}
                  {selectedPartyStatement.cancelledPurchasesCount > 0
                    ? `${selectedPartyStatement.cancelledPurchasesCount} شراء ملغى`
                    : ''}
                  ).
                </div>
              )}

              {/* Movement Ledger Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                {selectedPartyStatement.rows.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    لا توجد حركات (مبيعات أو مشتريات أو سداد أو تحصيل) لهذا الحساب خلال الفترة المختارة.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                          <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">التاريخ</th>
                          <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">الحركة</th>
                          <th className="py-2.5 px-3 text-right font-semibold">المرجع والأصناف / التفاصيل</th>
                          <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">الدفع</th>
                          <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">قيمة الفاتورة</th>
                          <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">المدفوع / المحصّل</th>
                          <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">الرصيد بعد الحركة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedPartyStatement.rows.map((row) => {
                          const rowBg =
                            row.kind === 'purchase'
                              ? 'bg-amber-50/25'
                              : row.kind === 'collection' || row.kind === 'payment'
                                ? 'bg-emerald-50/30'
                                : row.kind === 'opening' || row.kind === 'prior'
                                  ? 'bg-slate-50/70'
                                  : '';
                          const kindTone =
                            row.kind === 'sale'
                              ? 'text-sky-800'
                              : row.kind === 'purchase'
                                ? 'text-amber-800'
                                : row.kind === 'collection'
                                  ? 'text-emerald-800'
                                  : row.kind === 'payment'
                                    ? 'text-rose-800'
                                    : 'text-slate-700';

                          return (
                            <tr key={row.id} className={rowBg}>
                              <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap align-top">
                                {row.date}
                              </td>
                              <td className={`py-2.5 px-3 font-bold whitespace-nowrap align-top ${kindTone}`}>
                                {row.kindLabel}
                              </td>
                              <td className="py-2.5 px-3 align-top space-y-1">
                                <div className="font-semibold text-slate-900">{row.ref}</div>
                                {row.items.length > 0 && (
                                  <div className="space-y-0.5 text-[11px] text-slate-700">
                                    {row.items.map((it, idx) => (
                                      <div key={`${row.id}-it-${idx}`} className="flex flex-wrap items-center gap-x-2">
                                        <span className="font-medium text-slate-900">
                                          • {it.itemName}
                                          {it.sizeName ? ` (${it.sizeName})` : ''}
                                        </span>
                                        <span className="font-mono tabular-nums text-slate-600">
                                          {formatQty(it.qty)} {it.unit} × {formatMoney(it.unitPrice, row.currency)} ={' '}
                                          {formatMoney(it.lineTotal, row.currency)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {row.notes && (
                                  <div className="text-[11px] text-slate-500">ملاحظة: {row.notes}</div>
                                )}
                                {(row.kind === 'collection' || row.kind === 'payment') &&
                                  (row.allocatedSettlementAmount || 0) > 0 && (
                                    <div className="text-[10px] text-slate-600">
                                      موزّع على فواتير مفتوحة:{' '}
                                      <span className="font-mono tabular-nums font-semibold">
                                        {formatMoney(row.allocatedSettlementAmount || 0, row.currency)}
                                      </span>
                                      {(row.unallocatedSettlementAmount || 0) > 0
                                        ? ` · مخصوم من الرصيد العام: ${formatMoney(row.unallocatedSettlementAmount || 0, row.currency)}`
                                        : ' (محسوب ضمن مدفوعات الفواتير أعلاه بدون تكرار)'}
                                    </div>
                                  )}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap align-top">
                                {row.paymentMethod}
                              </td>
                              <td className="py-2.5 px-3 text-left font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap align-top">
                                {row.invoiceTotal !== null ? formatMoney(row.invoiceTotal, row.currency) : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-left font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap align-top">
                                {row.paidAmount > 0 ? formatMoney(row.paidAmount, row.currency) : '—'}
                                {row.invoiceTotal !== null && row.remainingAmount > 0.005 && (
                                  <div className="text-[10px] font-normal text-amber-700">
                                    متبقي: {formatMoney(row.remainingAmount, row.currency)}
                                  </div>
                                )}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-left font-mono tabular-nums font-bold whitespace-nowrap align-top ${
                                  row.runningDirection === 'receivable'
                                    ? 'text-emerald-700'
                                    : row.runningDirection === 'payable'
                                      ? 'text-amber-700'
                                      : 'text-slate-600'
                                }`}
                              >
                                <div>{formatMoney(row.runningRemaining, shop.currency)}</div>
                                <div className="text-[10px] font-sans font-semibold">
                                  {row.runningDirection === 'receivable'
                                    ? 'عليه لنا'
                                    : row.runningDirection === 'payable'
                                      ? 'له عندنا'
                                      : 'متزن'}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-50 border-t-2 border-slate-300 font-bold text-slate-900">
                          <td colSpan={4} className="py-3 px-3 text-right">
                            الإجماليات خلال الفترة ({selectedPartyStatement.periodSalesCount} بيع ·{' '}
                            {selectedPartyStatement.periodPurchasesCount} شراء ·{' '}
                            {selectedPartyStatement.periodSettlementsCount} دفعة مباشرة)
                          </td>
                          <td className="py-3 px-3 text-left font-mono tabular-nums whitespace-nowrap">
                            <div>
                              {selectedPartyStatement.periodSalesTotal > 0 &&
                                `بيع: ${formatMoney(selectedPartyStatement.periodSalesTotal, shop.currency)}`}
                            </div>
                            <div>
                              {selectedPartyStatement.periodPurchasesTotal > 0 &&
                                `شراء: ${formatMoney(selectedPartyStatement.periodPurchasesTotal, shop.currency)}`}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-left font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                            {formatMoney(
                              selectedPartyStatement.periodSalesPaid +
                                selectedPartyStatement.periodPurchasesPaid +
                                selectedPartyStatement.periodCollectionsTotal +
                                selectedPartyStatement.periodPaymentsTotal,
                              shop.currency,
                            )}
                          </td>
                          <td
                            className={`py-3 px-3 text-left font-mono tabular-nums whitespace-nowrap ${
                              selectedPartyStatement.closingDirection === 'receivable'
                                ? 'text-emerald-700'
                                : selectedPartyStatement.closingDirection === 'payable'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                            }`}
                          >
                            {formatMoney(selectedPartyStatement.closingRemaining, shop.currency)}{' '}
                            <span className="font-sans text-[10px]">
                              {selectedPartyStatement.closingDirection === 'receivable'
                                ? 'عليه لنا'
                                : selectedPartyStatement.closingDirection === 'payable'
                                  ? 'له عندنا'
                                  : 'متزن'}
                            </span>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 print:grid-cols-4 print:gap-2">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1 print:p-3">
                  <div className="text-xs text-slate-500">الحسابات المسجلة</div>
                  <div className="font-mono text-xl font-bold text-slate-900 tabular-nums print:text-base">
                    {partiesData.rows.length} / {partiesData.totalCount}
                  </div>
                  <div className="text-xs text-slate-500">عملاء وموردون مطابقون للبحث</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1 print:p-3">
                  <div className="text-xs text-slate-500">مستحقاتنا عند العملاء (الإجمالي)</div>
                  <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums print:text-base">
                    {formatMoney(partiesData.globalReceivables, shop.currency)}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    منهم في الجدول: {formatMoney(partiesData.totalReceivables, shop.currency)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1 print:p-3">
                  <div className="text-xs text-slate-500">مستحقات الموردين عندنا (الإجمالي)</div>
                  <div className="font-mono text-xl font-bold text-amber-700 tabular-nums print:text-base">
                    {formatMoney(partiesData.globalPayables, shop.currency)}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    منهم في الجدول: {formatMoney(partiesData.totalPayables, shop.currency)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1 print:p-3">
                  <div className="text-xs text-slate-500">صافي مركز الذمم</div>
                  <div
                    className={`font-mono text-xl font-bold tabular-nums print:text-base ${
                      partiesData.globalReceivables - partiesData.globalPayables >= 0
                        ? 'text-sky-700'
                        : 'text-red-700'
                    }`}
                  >
                    {formatMoney(
                      partiesData.globalReceivables - partiesData.globalPayables,
                      shop.currency,
                    )}
                  </div>
                  <div className="text-xs text-slate-500">المستحقات لنا ناقص المستحق علينا</div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
                <div className="md:col-span-5 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={partySearch}
                    onChange={(e) => setPartySearch(e.target.value)}
                    placeholder="ابحث باسم العميل أو المورد أو الهاتف..."
                    className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div className="md:col-span-4">
                  <select
                    value={partyRoleFilter}
                    onChange={(e) => setPartyRoleFilter(e.target.value as 'all' | PartyType)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="all">العملاء والموردون معاً</option>
                    <option value="عميل">العملاء فقط</option>
                    <option value="مورد">الموردون فقط</option>
                    <option value="عميل ومورد">عميل ومورد معاً</option>
                  </select>
                </div>
                <div className="md:col-span-3">
                  <select
                    value={partyBalanceFilter}
                    onChange={(e) =>
                      setPartyBalanceFilter(
                        e.target.value as 'all' | 'receivable' | 'payable' | 'settled',
                      )
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="all">كل الأرصدة</option>
                    <option value="receivable">عليهم مستحقات لنا</option>
                    <option value="payable">لهم مستحقات عندنا</option>
                    <option value="settled">حسابات متزنة</option>
                  </select>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                {partiesData.rows.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    لا توجد حسابات مطابقة للفلاتر المختارة.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-3 px-4 text-right font-semibold">الاسم</th>
                          <th className="py-3 px-4 text-right font-semibold">النوع</th>
                          <th className="py-3 px-4 text-left font-semibold">أول المدة</th>
                          <th className="py-3 px-4 text-left font-semibold">المبيعات</th>
                          <th className="py-3 px-4 text-left font-semibold">المشتريات</th>
                          <th className="py-3 px-4 text-left font-semibold">المدفوع/التسويات</th>
                          <th className="py-3 px-4 text-left font-semibold">الرصيد المتبقي</th>
                          <th className="py-3 px-4 text-center font-semibold">حالة الحساب</th>
                          <th className="py-3 px-4 text-center font-semibold no-print">حركات تفصيلية</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {partiesData.rows.map((l) => (
                          <tr key={l.party.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-slate-900">{l.party.name}</div>
                              {l.party.phone && (
                                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                                  {l.party.phone}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                              {l.party.type}
                            </td>
                            <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600">
                              {formatMoney(l.party.openingBalance, shop.currency)}
                            </td>
                            <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-900">
                              {formatMoney(l.salesVolume, shop.currency)}
                            </td>
                            <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-900">
                              {formatMoney(l.purchasesVolume, shop.currency)}
                            </td>
                            <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700">
                              {formatMoney(l.paidOnInvoices + l.directSettlements, shop.currency)}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-left font-mono font-bold tabular-nums ${
                                l.balanceDirection === 'receivable'
                                  ? 'text-emerald-700'
                                  : l.balanceDirection === 'payable'
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {formatMoney(l.remainingBalance, shop.currency)}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-center font-bold whitespace-nowrap ${
                                l.balanceDirection === 'receivable'
                                  ? 'text-emerald-700'
                                  : l.balanceDirection === 'payable'
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {l.balanceDirection === 'receivable'
                                ? 'عليه مستحقات لنا'
                                : l.balanceDirection === 'payable'
                                  ? 'له مستحقات عندنا'
                                  : 'متزن'}
                            </td>
                            <td className="py-2.5 px-4 text-center no-print">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPartyId(l.party.id);
                                  setPartyStmtPreset('all');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                <FileText className="w-3 h-3" />
                                <span>كشف حركات</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 6: Purchases Report */}
      {reportTab === 'purchases' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">
                إجمالي المشتريات ({purchasesData.activeCount} فاتورة)
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                <MultiMoney
                  entries={purchasesData.totalPurchasesByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">الفواتير الفعالة ضمن العرض</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">المدفوع للموردين</div>
              <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums">
                <MultiMoney
                  entries={purchasesData.totalPaidByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">المسدد عند الشراء أو لاحقاً</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">المتبقي آجل على الفواتير</div>
              <div className="font-mono text-xl font-bold text-red-700 tabular-nums">
                <MultiMoney
                  entries={purchasesData.totalRemainingByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">فواتير شراء غير مسددة بالكامل</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">متوسط قيمة الفاتورة</div>
              <div className="font-mono text-xl font-bold text-sky-700 tabular-nums">
                <MultiMoney
                  entries={purchasesData.avgInvoiceByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">خلال الفترة المختارة</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={purSearch}
                onChange={(e) => setPurSearch(e.target.value)}
                placeholder="ابحث برقم الفاتورة أو اسم المورد أو الهاتف..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div className="md:col-span-4">
              <select
                value={purStatus}
                onChange={(e) =>
                  setPurStatus(
                    e.target.value as 'active' | 'مكتملة' | 'آجل' | 'ملغاة' | 'all',
                  )
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="active">الفواتير الفعالة (بدون الملغاة)</option>
                <option value="مكتملة">مكتملة السداد</option>
                <option value="آجل">آجل / متبقي عليها</option>
                <option value="ملغاة">ملغاة فقط</option>
                <option value="all">جميع الفواتير</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <select
                value={purMethod}
                onChange={(e) => setPurMethod(e.target.value as 'all' | PaymentMethod)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل طرق الدفع</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {purchasesData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد فواتير مشتريات مطابقة للفلاتر المختارة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">رقم الفاتورة</th>
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-right font-semibold">المورد</th>
                      <th className="py-3 px-4 text-center font-semibold">الأصناف</th>
                      <th className="py-3 px-4 text-right font-semibold">الدفع</th>
                      <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                      <th className="py-3 px-4 text-left font-semibold">المدفوع</th>
                      <th className="py-3 px-4 text-left font-semibold">المتبقي</th>
                      <th className="py-3 px-4 text-center font-semibold">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {purchasesData.rows.map((p) => {
                      const rem = roundMoney(Math.max(0, p.total - p.paidAmount));
                      const isCancelled = p.status === 'ملغاة';
                      return (
                        <tr
                          key={p.id}
                          className={`hover:bg-slate-50 ${isCancelled ? 'opacity-60' : ''}`}
                        >
                          <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{p.invoiceNumber}</span>
                              {findLockedClosingForDate(p.invoiceDate, closings) && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-sans text-[10px] font-semibold">
                                  <Lock className="w-2.5 h-2.5" />
                                  <span>مقفلة</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {p.invoiceDate}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            {p.supplierName}
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-600">
                            {p.items.length}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                            {p.paymentMethod}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(p.total, p.currency || shop.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono tabular-nums text-emerald-700">
                            {formatMoney(p.paidAmount, p.currency || shop.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono font-semibold tabular-nums text-red-700">
                            {isCancelled ? '—' : formatMoney(rem, p.currency || shop.currency)}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-center font-bold whitespace-nowrap ${
                              p.status === 'مكتملة'
                                ? 'text-emerald-700'
                                : p.status === 'آجل'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }`}
                          >
                            {p.status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={5} className="py-3 px-4 text-right">
                        إجمالي الفواتير الفعالة ({purchasesData.activeCount})
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums align-top">
                        <MultiMoney
                          entries={purchasesData.totalPurchasesByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-emerald-700 align-top">
                        <MultiMoney
                          entries={purchasesData.totalPaidByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-red-700 align-top">
                        <MultiMoney
                          entries={purchasesData.totalRemainingByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: Expenses Report */}
      {reportTab === 'expenses' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">مصروفات التشغيل</div>
              <div className="font-mono text-xl font-bold text-red-700 tabular-nums">
                <MultiMoney
                  entries={expensesData.opTotalByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">تخصم مباشرة من صافي الربح</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">المسحوبات الشخصية</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                <MultiMoney
                  entries={expensesData.drawingsTotalByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">مسحوبات المالك من الخزينة</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">سداد الموردين</div>
              <div className="font-mono text-xl font-bold text-amber-700 tabular-nums">
                <MultiMoney
                  entries={expensesData.supplierPayTotalByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">مدفوعات آجلة للموردين</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">
                إجمالي البنود المعروضة ({expensesData.rows.length})
              </div>
              <div className="font-mono text-xl font-bold text-sky-700 tabular-nums">
                <MultiMoney
                  entries={expensesData.filteredTotalByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-base"
                />
              </div>
              <div className="text-xs text-slate-500">بحسب التصنيف والبحث المختار</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
            <div className="md:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={expSearch}
                onChange={(e) => setExpSearch(e.target.value)}
                placeholder={`ابحث في بيان المصروف (${getBusinessTypeConfig(shop.businessType).expenseSearchPlaceholder})...`}
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div className="md:col-span-6">
              <select
                value={expScope}
                onChange={(e) =>
                  setExpScope(
                    e.target.value as
                      | 'مصروف تشغيل'
                      | 'مسحوبات'
                      | 'سداد مورد'
                      | 'non-purchase'
                      | 'all',
                  )
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="مصروف تشغيل">مصروفات التشغيل فقط (الافتراضي)</option>
                <option value="مسحوبات">المسحوبات فقط</option>
                <option value="سداد مورد">سداد الموردين فقط</option>
                <option value="non-purchase">كل المصروفات والمسحوبات (عدا المشتريات)</option>
                <option value="all">جميع المنصرفات النقدية</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {expensesData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد مصروفات مسجلة خلال الفترة المختارة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-right font-semibold">التصنيف</th>
                      <th className="py-3 px-4 text-right font-semibold">بيان المصروف</th>
                      <th className="py-3 px-4 text-left font-semibold">المبلغ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expensesData.rows.map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {e.txDate}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-800 whitespace-nowrap">
                          {e.category}
                        </td>
                        <td className="py-2.5 px-4 text-slate-900">{e.description}</td>
                        <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums text-red-700 whitespace-nowrap">
                          {formatMoney(e.amount, e.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={3} className="py-3 px-4 text-right">
                        الإجمالي ({expensesData.rows.length} بند)
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-red-700">
                        <MultiMoney
                          entries={expensesData.filteredTotalByCur}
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
      )}

      {/* TAB 8: Audit Log Report */}
      {reportTab === 'audit' && canViewAuditLog && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <Edit3 className="w-3.5 h-3.5 text-amber-600" />
                <span>عمليات التعديل</span>
              </div>
              <div className="font-mono text-2xl font-bold text-amber-700 tabular-nums">
                {auditStats.edits}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <Trash2 className="w-3.5 h-3.5 text-red-600" />
                <span>عمليات الحذف</span>
              </div>
              <div className="font-mono text-2xl font-bold text-red-700 tabular-nums">
                {auditStats.deletes}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <Ban className="w-3.5 h-3.5 text-rose-600" />
                <span>فواتير ملغاة</span>
              </div>
              <div className="font-mono text-2xl font-bold text-rose-700 tabular-nums">
                {auditStats.cancels}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-sky-700" />
                <span>تسويات المخزون والجرد</span>
              </div>
              <div className="font-mono text-2xl font-bold text-sky-700 tabular-nums">
                {auditStats.stockAdjusts}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 no-print">
            <div className="md:col-span-4 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="ابحث باسم المستخدم أو الفاتورة أو الصنف..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div className="md:col-span-3">
              <select
                value={auditActorFilter}
                onChange={(e) => setAuditActorFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">جميع المستخدمين</option>
                {actorOptions.map((name) => (
                  <option key={name} value={name}>
                    المستخدم: {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={auditActionFilter}
                onChange={(e) =>
                  setAuditActionFilter(e.target.value as 'all' | AuditActionType)
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل العمليات</option>
                <option value="تعديل">تعديل</option>
                <option value="حذف">حذف</option>
                <option value="إلغاء">إلغاء فواتير</option>
                <option value="تسوية مخزون">تسوية مخزون</option>
                <option value="إقفال فترة">إقفال فترة</option>
                <option value="فك إقفال فترة">فك إقفال فترة</option>
                <option value="إعادة ضبط المصنع">إعادة ضبط المصنع</option>
                <option value="محاولة دخول خاطئة">محاولة دخول خاطئة</option>
                <option value="بيانات تجريبية">بيانات تجريبية</option>
                <option value="إضافة دفعة">إضافة دفعة</option>
                <option value="إتلاف مخزون">إتلاف مخزون</option>
                <option value="فتح وردية">فتح وردية</option>
                <option value="إقفال وردية">إقفال وردية</option>
                <option value="تجاوز خصم/سعر">تجاوز خصم/سعر</option>
                <option value="استعادة نسخة احتياطية">استعادة نسخة احتياطية</option>
                <option value="إدارة التراخيص">إدارة التراخيص</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                value={auditEntityFilter}
                onChange={(e) =>
                  setAuditEntityFilter(e.target.value as 'all' | AuditEntityType)
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل الأقسام</option>
                <option value="فاتورة مبيعات">فواتير المبيعات</option>
                <option value="فاتورة مشتريات">فواتير المشتريات</option>
                <option value="صنف">الأصناف</option>
                <option value="عميل/مورد">العملاء والموردون</option>
                <option value="جرد ومخزون">الجرد والمخزون</option>
                <option value="إقفال فترة">إقفال الفترة</option>
                <option value="مستخدم">المستخدمون</option>
                <option value="دفعة مخزون">الدفعات والصلاحية</option>
                <option value="وردية">الورديات</option>
                <option value="ترخيص/كود">التراخيص والأكواد</option>
                <option value="النظام">إعدادات النظام</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="font-display font-bold text-slate-900 text-sm">
                  تقرير مراقبة التعديلات والحذف حسب المستخدم ({periodLabel})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  يظهر هنا كل تعديل أو حذف أو إلغاء فاتورة أو تسوية رصيد مع اسم المستخدم المسؤول
                </p>
              </div>
              <span className="text-xs font-mono font-bold text-slate-600 tabular-nums">
                {filteredAuditLogs.length} عملية مسجلة
              </span>
            </div>

            {filteredAuditLogs.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <History className="w-10 h-10 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-900">
                  لا توجد عمليات تعديل أو حذف مسجلة في هذه الفترة
                </div>
                <p className="text-xs text-slate-500">
                  سيتم تسجيل أي تعديل على الفواتير أو الأصناف أو الحسابات أو حذفها تلقائياً هنا
                  باسم المستخدم.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">التاريخ والوقت</th>
                      <th className="py-3 px-4 text-right font-semibold">المستخدم</th>
                      <th className="py-3 px-4 text-right font-semibold">العملية</th>
                      <th className="py-3 px-4 text-right font-semibold">القسم والمرجع</th>
                      <th className="py-3 px-4 text-right font-semibold">تفاصيل التعديل / الحذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAuditLogs.map((log) => {
                      const timeStr = formatAuditTime(log.createdAt);
                      const badgeCls =
                        log.action === 'حذف' ||
                        log.action === 'إعادة ضبط المصنع' ||
                        log.action === 'محاولة دخول خاطئة'
                          ? 'bg-red-100 text-red-800 border-red-200'
                          : log.action === 'إضافة دفعة'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : log.action === 'إلغاء' || log.action === 'إتلاف مخزون'
                              ? 'bg-rose-100 text-rose-800 border-rose-200'
                            : log.action === 'تسوية مخزون' ||
                                log.action === 'فتح وردية' ||
                                log.action === 'إقفال وردية'
                              ? 'bg-sky-100 text-sky-800 border-sky-200'
                              : log.action === 'إقفال فترة' || log.action === 'فك إقفال فترة'
                                ? 'bg-violet-100 text-violet-800 border-violet-200'
                                : 'bg-amber-100 text-amber-800 border-amber-200';
                      return (
                        <tr key={log.id} className="hover:bg-slate-50 align-top">
                          <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                            <div className="font-semibold text-slate-900">{log.eventDate}</div>
                            {timeStr && <div className="text-[11px] text-slate-500">{timeStr}</div>}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-bold text-slate-900">{log.actorName}</div>
                            <div className="text-[11px] text-slate-500">{log.actorRole}</div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${badgeCls}`}
                            >
                              {log.action}
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-semibold text-slate-800">{log.entityLabel}</div>
                            <div className="text-[11px] text-slate-500">{log.entityType}</div>
                          </td>
                          <td className="py-3 px-4 text-slate-700 leading-relaxed min-w-[220px]">
                            {log.details}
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
      )}

      {/* TAB: Tax Report */}
      {reportTab === 'tax' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500">
                {taxEnabled
                  ? 'مبيعات خاضعة للضريبة'
                  : 'مبيعات الفترة بدون ضريبة (الضريبة غير مفعّلة)'}
              </div>
              <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                <MultiMoney
                  entries={taxData.taxableSalesByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-sm"
                />
              </div>
              <div className="text-[11px] text-slate-500">
                {taxEnabled ? 'قبل الضريبة' : 'لا تُحتسب ضريبة عليها'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500">مبيعات معفاة</div>
              <div className="font-mono text-lg font-bold text-slate-700 tabular-nums">
                <MultiMoney
                  entries={taxData.exemptSalesByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-sm"
                />
              </div>
              <div className="text-[11px] text-slate-500">أصناف معفاة من الضريبة</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500">ضريبة المخرجات</div>
              <div className="font-mono text-lg font-bold text-sky-700 tabular-nums">
                <MultiMoney
                  entries={taxData.outputVatByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-sm"
                />
              </div>
              <div className="text-[11px] text-slate-500">
                {taxData.salesCount} فاتورة مبيعات
                {taxData.taxedSalesCount !== taxData.salesCount
                  ? ` (${taxData.taxedSalesCount} عليها ضريبة)`
                  : ''}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500">ضريبة المدخلات</div>
              <div className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
                <MultiMoney
                  entries={taxData.inputVatByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  multiTextClass="text-sm"
                />
              </div>
              <div className="text-[11px] text-slate-500">
                {taxData.purchasesCount} فاتورة مشتريات
                {taxData.taxedPurchasesCount !== taxData.purchasesCount
                  ? ` (${taxData.taxedPurchasesCount} عليها ضريبة)`
                  : ''}
              </div>
            </div>
            <div className="bg-white border border-amber-200 rounded-xl p-4 space-y-1">
              <div className="text-xs font-semibold text-slate-700">ضريبة قيمة مضافة مستحقة</div>
              <div className="font-mono text-lg font-bold tabular-nums">
                <MultiMoney
                  entries={taxData.netVatByCur}
                  fallbackCurrency={fallbackDisplayCurrency}
                  signedTone
                  positiveClass="text-amber-700"
                  negativeClass="text-emerald-700"
                  multiTextClass="text-sm"
                />
              </div>
              <div className="text-[11px] text-slate-500">
                {taxData.isMultiCurrency
                  ? 'مستحقة / دائن لكل عملة'
                  : taxData.netVat >= 0
                    ? 'مستحق للتوريد للدولة'
                    : 'رصيد دائن'}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="font-display font-bold text-sm text-slate-900">
                  {effectiveTaxScope === 'all'
                    ? `فواتير المبيعات المشمولة في التقرير (${taxData.salesCount})`
                    : `فواتير المبيعات المشمولة في التقرير (عرض ${displayedTaxRows.length} من إجمالي ${taxData.salesCount})`}
                </h3>
                <p className="text-xs text-slate-500">
                  {periodLabel}
                  {effectiveCurrencyFilter !== 'all' ? ` · العملة: ${effectiveCurrencyFilter}` : ''}
                  {taxData.salesCount > 0 &&
                    (taxData.untaxedSalesCount > 0
                      ? ` · ${taxData.taxedSalesCount} عليها ضريبة · ${taxData.untaxedSalesCount} بدون ضريبة`
                      : ' · جميعها عليها ضريبة')}
                </p>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                {hasMixedTaxSales && (
                  <select
                    value={effectiveTaxScope}
                    onChange={(e) =>
                      setTaxScope(e.target.value as 'all' | 'taxed' | 'untaxed')
                    }
                    aria-label="تصفية فواتير التقرير الضريبي"
                    className="px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-800 print:hidden"
                  >
                    <option value="all">كل الفواتير ({taxData.salesCount})</option>
                    <option value="taxed">عليها ضريبة فقط ({taxData.taxedSalesCount})</option>
                    <option value="untaxed">بدون ضريبة / معفاة ({taxData.untaxedSalesCount})</option>
                  </select>
                )}
                {showCurrentShopTaxNumber && (
                  <span className="text-xs text-slate-500 font-mono tabular-nums" dir="ltr">
                    {shop.taxRegistrationNumber}
                  </span>
                )}
              </div>
            </div>
            {displayedTaxRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد فواتير مبيعات مطابقة في هذه الفترة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-4 text-right font-semibold">الفاتورة</th>
                      <th className="py-2.5 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-2.5 px-4 text-right font-semibold">العميل</th>
                      <th className="py-2.5 px-4 text-left font-semibold">قبل الضريبة</th>
                      <th className="py-2.5 px-4 text-center font-semibold">النسبة</th>
                      <th className="py-2.5 px-4 text-left font-semibold">الضريبة</th>
                      <th className="py-2.5 px-4 text-left font-semibold">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayedTaxRows.map((s) => {
                      const invCurrency = getInvoiceCurrency(s, shop.currency);
                      const taxAmt = getInvoiceTaxAmount(s);
                      const isAllExempt =
                        taxAmt <= 0 && s.items.length > 0 && s.items.every((l) => l.taxExempt);
                      return (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                            {s.invoiceNumber}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {s.invoiceDate}
                          </td>
                          <td className="py-2.5 px-4 text-slate-900">{s.customerName}</td>
                          <td className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatMoney(getInvoiceNetBeforeTax(s), invCurrency)}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-center whitespace-nowrap ${
                              taxAmt > 0
                                ? 'font-mono tabular-nums text-slate-600'
                                : 'text-slate-400'
                            }`}
                          >
                            {taxAmt > 0 ? `${s.taxRate || 0}%` : isAllExempt ? 'معفاة' : 'بدون ضريبة'}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-left font-mono tabular-nums whitespace-nowrap ${
                              taxAmt > 0 ? 'font-semibold text-sky-700' : 'text-slate-400'
                            }`}
                          >
                            {formatMoney(taxAmt, invCurrency)}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(s.total, invCurrency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={3} className="py-3 px-4 text-right">
                        {effectiveTaxScope === 'all'
                          ? `إجمالي الفواتير المطابقة (${displayedTaxRows.length})`
                          : `إجمالي المعروض (${displayedTaxRows.length} من ${taxData.salesCount})`}
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums align-top">
                        <MultiMoney
                          entries={displayedTaxTotals.netBeforeTaxByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td />
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-sky-700 align-top">
                        <MultiMoney
                          entries={displayedTaxTotals.taxByCur}
                          fallbackCurrency={fallbackDisplayCurrency}
                        />
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums align-top">
                        <MultiMoney
                          entries={displayedTaxTotals.grossByCur}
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
      )}

      {/* TAB: Waste, Cost Variance & Delivery Net */}
      {reportTab === 'waste' && (
        <div className="space-y-4">
          <div className={`grid grid-cols-1 ${canViewCostProfit ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-4`}>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">
                {canViewCostProfit ? 'إجمالي تكلفة الإتلاف' : 'عمليات الإتلاف الموثقة'}
              </div>
              <div className="font-mono text-xl font-bold text-red-700 tabular-nums">
                {canViewCostProfit
                  ? formatMoney(wasteData.totalWasteCost, shop.currency)
                  : `${wasteData.wasteMovements.length} عملية`}
              </div>
              <div className="text-xs text-slate-500">
                {wasteData.wasteMovements.length} عملية إتلاف موثقة
              </div>
            </div>
            {canViewCostProfit && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                <div className="text-xs text-slate-500">قيمة فرق الاستهلاك (الفعلي - النظري)</div>
                <div className="font-mono text-xl font-bold text-amber-700 tabular-nums">
                  {formatMoney(wasteData.totalVarianceValue, shop.currency)}
                </div>
                <div className="text-xs text-slate-500">
                  {wasteData.varianceRows.length} صنف عليه حركة
                </div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
              <div className="text-xs text-slate-500">صافي بعد العمولة (التوصيل)</div>
              <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums">
                {formatMoney(wasteData.deliveryNetTotal, shop.currency)}
              </div>
              <div className="text-xs text-slate-500">
                {wasteData.deliveryCount} طلب بعد خصم عمولات التطبيقات
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-sm text-slate-900">
                الاستهلاك الفعلي مقابل النظري ({periodLabel})
              </h3>
            </div>
            {wasteData.varianceRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد حركات صرف أو إتلاف خلال الفترة المحددة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-4 text-right font-semibold">الصنف</th>
                      <th className="py-2.5 px-4 text-center font-semibold">صرف نظري</th>
                      <th className="py-2.5 px-4 text-center font-semibold">إتلاف</th>
                      <th className="py-2.5 px-4 text-center font-semibold">عجز جرد</th>
                      <th className="py-2.5 px-4 text-center font-semibold">الفعلي</th>
                      {canViewCostProfit && (
                        <th className="py-2.5 px-4 text-left font-semibold">قيمة الفرق</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {wasteData.varianceRows.map((row) => (
                      <tr key={row.itemId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {row.itemName} ({row.unit})
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums">
                          {formatQty(row.theoreticalQty)}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums text-red-700">
                          {formatQty(row.wasteQty)}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums text-amber-700">
                          {formatQty(row.stocktakeDiffQty)}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono font-bold tabular-nums">
                          {formatQty(row.actualQty)}
                        </td>
                        {canViewCostProfit && (
                          <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums text-slate-900">
                            {formatMoney(row.varianceValue, shop.currency)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-sm text-slate-900">
                سجل الإتلاف الموثق ({wasteData.wasteMovements.length})
              </h3>
            </div>
            {wasteData.wasteMovements.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد عمليات إتلاف مسجلة في هذه الفترة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-2.5 px-4 text-right font-semibold">الصنف</th>
                      <th className="py-2.5 px-4 text-center font-semibold">الكمية</th>
                      {canViewCostProfit && (
                        <th className="py-2.5 px-4 text-left font-semibold">التكلفة</th>
                      )}
                      <th className="py-2.5 px-4 text-right font-semibold">السبب</th>
                      <th className="py-2.5 px-4 text-right font-semibold">المستخدم</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {wasteData.wasteMovements.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {m.movementDate}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{m.itemName}</td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums whitespace-nowrap">
                          {formatQty(Math.abs(m.qtyDelta))} {m.unit}
                        </td>
                        {canViewCostProfit && (
                          <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums text-red-700">
                            {formatMoney(Math.abs(m.totalCost), shop.currency)}
                          </td>
                        )}
                        <td className="py-2.5 px-4 text-slate-700">{m.reason}</td>
                        <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{m.actorName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {wasteData.deliverySummary.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="font-display font-bold text-sm text-slate-900">
                  ملخص تطبيقات التوصيل (صافي بعد العمولة)
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-4 text-right font-semibold">التطبيق</th>
                      <th className="py-2.5 px-4 text-center font-semibold">الطلبات</th>
                      <th className="py-2.5 px-4 text-left font-semibold">الإجمالي</th>
                      <th className="py-2.5 px-4 text-left font-semibold">العمولة</th>
                      <th className="py-2.5 px-4 text-left font-semibold">صافي بعد العمولة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {wasteData.deliverySummary.map((row) => (
                      <tr key={row.platform} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{row.platform}</td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums">
                          {row.count}
                        </td>
                        <td className="py-2.5 px-4 text-left font-mono tabular-nums">
                          {formatMoney(row.gross, shop.currency)}
                        </td>
                        <td className="py-2.5 px-4 text-left font-mono tabular-nums text-red-700">
                          {formatSignedMoney(row.commission, shop.currency, '-')}
                        </td>
                        <td className="py-2.5 px-4 text-left font-mono font-bold tabular-nums text-emerald-700">
                          {formatMoney(row.net, shop.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {sendModalOpen && canExportThisTab && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 no-print"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-sky-700" />
                <h3 className="font-display font-bold text-sm text-slate-900">
                  إرسال ومشاركة: {activeTabMeta.label}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSendModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  معاينة نص التقرير الجاهز للإرسال ({showPeriodBar ? periodLabel : todayDateStr()})
                </label>
                <textarea
                  readOnly
                  rows={10}
                  value={reportSummaryText}
                  className="w-full p-3 text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-lg font-sans text-slate-800 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const title =
                      reportTab === 'parties' && selectedParty
                        ? `كشف حركات ${selectedParty.name}`
                        : activeTabMeta.label;
                    const outcome = await sharePrintablePdf(reportPrintRef.current, {
                      title,
                      subtitle: showPeriodBar ? `الفترة: ${periodLabel}` : `تاريخ الطباعة: ${todayDateStr()}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      shopAddress: shop.address,
                      paperMode: 'a4',
                      fileName: `${title}-${todayDateStr()}`,
                      text: reportSummaryText,
                    });
                    if (outcome === 'downloaded') {
                      setPrintFallbackHint('تم تنزيل التقرير PDF بنفس شكل الطباعة. أرفقه في واتساب من التنزيلات.');
                      setSendModalOpen(false);
                    } else if (outcome === 'failed') {
                      openWhatsAppText(reportSummaryText);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  title="إرسال التقرير ملف PDF بنفس شكل الطباعة عبر واتساب"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>واتساب PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => openWhatsAppText(reportSummaryText)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>واتساب نص فقط</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openExternalUrl(
                      `mailto:?subject=${encodeURIComponent(`${activeTabMeta.label} - ${shop.shopName}`)}&body=${encodeURIComponent(reportSummaryText)}`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Mail className="w-4 h-4 text-sky-700" />
                  <span>إرسال بالبريد</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyReport}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {copiedReport ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>{copiedReport ? 'تم نسخ التقرير' : 'نسخ النص'}</span>
                </button>
                {canNativeShare && (
                  <button
                    type="button"
                    onClick={handleNativeShareReport}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Share2 className="w-4 h-4 text-sky-700" />
                    <span>مشاركة</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
