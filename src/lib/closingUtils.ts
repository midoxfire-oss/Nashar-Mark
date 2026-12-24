import { roundMoney, todayDateStr } from './format';
import {
  amountForCurrency,
  collectCurrencies,
  getInvoiceCurrency,
  getInvoiceNetBeforeTax,
  getInvoiceTaxAmount,
  resolveTreasuryCurrency,
  sortCurrencyCodes,
  sumByCurrency,
} from './taxUtils';
import type {
  AuditLogEntry,
  ClosingRecord,
  PurchaseInvoice,
  SaleInvoice,
  StocktakeRecord,
  TreasuryTransaction,
} from '../types/shop';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function getActiveLockedThroughDate(closings: ClosingRecord[] = []): string | null {
  let maxDate: string | null = null;
  for (const c of closings) {
    if (c.isUnlocked) continue;
    if (!DATE_RE.test(c.toDate)) continue;
    if (!maxDate || c.toDate > maxDate) {
      maxDate = c.toDate;
    }
  }
  return maxDate;
}

export function findLockedClosingForDate(
  dateStr: string,
  closings: ClosingRecord[] = [],
): ClosingRecord | null {
  if (!DATE_RE.test(dateStr)) return null;
  let match: ClosingRecord | null = null;
  for (const c of closings) {
    if (c.isUnlocked) continue;
    if (dateStr <= c.toDate) {
      if (!match || c.toDate > match.toDate) {
        match = c;
      }
    }
  }
  return match;
}

export function formatLockedPeriodError(lockedThroughDate: string): string {
  return `لا يمكن تعديل أو إلغاء أو إضافة سجلات ضمن فترة مقفلة (حتى ${lockedThroughDate}). يرجى فك إقفال الفترة أولاً من شاشة المساحة والإقفال بصلاحية المدير.`;
}

export interface CurrencyClosingSummary {
  currency: string;
  salesCount: number;
  salesRevenue: number;
  salesRevenueExclTax: number;
  salesTaxTotal: number;
  salesCogs: number;
  grossProfit: number;
  operatingExpenses: number;
  deliveryCommission: number;
  netProfit: number;
  purchasesCount: number;
  purchasesTotal: number;
  purchasesTaxTotal: number;
  vatPayable: number;
  treasuryIn: number;
  treasuryOut: number;
  carriedTreasuryBalance: number;
}

export interface PeriodClosingPreview {
  fromDate: string;
  toDate: string;
  salesCount: number;
  cancelledSalesCount: number;
  salesRevenue: number;
  salesRevenueExclTax: number;
  salesTaxTotal: number;
  purchasesTaxTotal: number;
  vatPayable: number;
  salesCogs: number;
  grossProfit: number;
  operatingExpenses: number;
  deliveryCommissionTotal: number;
  netProfit: number;
  purchasesCount: number;
  purchasesTotal: number;
  treasuryIn: number;
  treasuryOut: number;
  carriedTreasuryBalance: number;
  openCreditSalesKept: number;
  openCreditPurchasesKept: number;
  purgedSalesIds: string[];
  purgedPurchaseIds: string[];
  purgedTreasuryIds: string[];
  purgedStocktakeIds: string[];
  purgedAuditLogIds: string[];
  netPurgedCash: number;
  purgedRecordsCount: number;
  freedBytes: number;
  totalLockedRecordsCount: number;
  hasAnyActivityInRange: boolean;
  byCurrency: CurrencyClosingSummary[];
}

/**
 * Period closing is strictly non-destructive: records are locked against
 * edits/cancellations/deletions, and NO records are ever purged.
 */
export function computePeriodClosingPreview(params: {
  toDate: string;
  defaultCurrency?: string;
  purgeArchivedRecords?: boolean;
  purgeLogsAndStocktakes?: boolean;
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  stocktakes: StocktakeRecord[];
  auditLogs: AuditLogEntry[];
}): PeriodClosingPreview {
  const toDate = DATE_RE.test(params.toDate) ? params.toDate : todayDateStr();
  const defaultCur = (params.defaultCurrency || '').trim() || 'ج.م';

  const salesInRange = params.sales.filter((s) => s.invoiceDate <= toDate);
  const activeSales = salesInRange.filter((s) => s.status !== 'ملغاة');
  const cancelledSales = salesInRange.filter((s) => s.status === 'ملغاة');

  const purchasesInRange = params.purchases.filter((p) => p.invoiceDate <= toDate);
  const activePurchases = purchasesInRange.filter((p) => p.status !== 'ملغاة');

  const treasuryInRange = params.treasury.filter((t) => t.txDate <= toDate);
  const stocktakesInRange = params.stocktakes.filter((s) => s.stocktakeDate <= toDate);
  const auditLogsInRange = params.auditLogs.filter((a) => a.eventDate <= toDate);

  const salesCount = Math.round(activeSales.length);
  const cancelledSalesCount = Math.round(cancelledSales.length);
  const salesRevenue = Math.max(
    0,
    roundMoney(activeSales.reduce((acc, s) => acc + s.total, 0)),
  );
  const salesTaxTotal = Math.max(
    0,
    roundMoney(activeSales.reduce((acc, s) => acc + getInvoiceTaxAmount(s), 0)),
  );
  const salesRevenueExclTax = Math.max(
    0,
    roundMoney(activeSales.reduce((acc, s) => acc + getInvoiceNetBeforeTax(s), 0)),
  );
  const salesCogs = Math.max(
    0,
    roundMoney(activeSales.reduce((acc, s) => acc + s.totalCost, 0)),
  );
  const grossProfit = roundMoney(salesRevenueExclTax - salesCogs);

  const operatingExpenses = Math.max(
    0,
    roundMoney(
      treasuryInRange
        .filter((t) => t.type === 'منصرف' && t.category === 'مصروف تشغيل')
        .reduce((acc, t) => acc + t.amount, 0),
    ),
  );
  const deliveryCommissionTotal = Math.max(
    0,
    roundMoney(activeSales.reduce((acc, s) => acc + Math.max(0, s.deliveryCommissionAmount || 0), 0)),
  );
  const netProfit = roundMoney(grossProfit - operatingExpenses - deliveryCommissionTotal);

  const purchasesCount = Math.round(activePurchases.length);
  const purchasesTotal = Math.max(
    0,
    roundMoney(activePurchases.reduce((acc, p) => acc + p.total, 0)),
  );
  const purchasesTaxTotal = Math.max(
    0,
    roundMoney(activePurchases.reduce((acc, p) => acc + getInvoiceTaxAmount(p), 0)),
  );
  const vatPayable = roundMoney(salesTaxTotal - purchasesTaxTotal);

  const treasuryIn = Math.max(
    0,
    roundMoney(
      treasuryInRange
        .filter((t) => t.type === 'وارد')
        .reduce((acc, t) => acc + t.amount, 0),
    ),
  );
  const treasuryOut = Math.max(
    0,
    roundMoney(
      treasuryInRange
        .filter((t) => t.type === 'منصرف')
        .reduce((acc, t) => acc + t.amount, 0),
    ),
  );
  const carriedTreasuryBalance = roundMoney(treasuryIn - treasuryOut);

  const openCreditSalesKept = Math.round(
    salesInRange.filter((s) => s.status === 'آجل').length,
  );
  const openCreditPurchasesKept = Math.round(
    purchasesInRange.filter((p) => p.status === 'آجل').length,
  );

  const candidateDates = [
    ...salesInRange.map((s) => s.invoiceDate),
    ...purchasesInRange.map((p) => p.invoiceDate),
    ...treasuryInRange.map((t) => t.txDate),
    ...stocktakesInRange.map((s) => s.stocktakeDate),
    ...auditLogsInRange.map((a) => a.eventDate),
  ].filter((d) => DATE_RE.test(d));

  const fromDate = candidateDates.length > 0 ? [...candidateDates].sort()[0] : toDate;
  const totalLockedRecordsCount =
    salesInRange.length + purchasesInRange.length + treasuryInRange.length;
  const hasAnyActivityInRange =
    salesInRange.length > 0 ||
    purchasesInRange.length > 0 ||
    treasuryInRange.length > 0 ||
    stocktakesInRange.length > 0 ||
    auditLogsInRange.length > 0;

  const saleCurrencyMap = new Map<string, string>();
  for (const s of params.sales) {
    if (s.currency && s.currency.trim()) saleCurrencyMap.set(s.id, s.currency.trim());
  }
  const purchaseCurrencyMap = new Map<string, string>();
  for (const p of params.purchases) {
    if (p.currency && p.currency.trim()) purchaseCurrencyMap.set(p.id, p.currency.trim());
  }
  const resolvedTreasuryInRange = treasuryInRange.map((t) => ({
    ...t,
    currency: resolveTreasuryCurrency(t, saleCurrencyMap, purchaseCurrencyMap, defaultCur),
  }));

  const salesCountByCur = sumByCurrency(activeSales, defaultCur, () => 1, defaultCur);
  const salesRevByCur = sumByCurrency(activeSales, defaultCur, (s) => s.total, defaultCur);
  const salesExclByCur = sumByCurrency(
    activeSales,
    defaultCur,
    (s) => getInvoiceNetBeforeTax(s),
    defaultCur,
  );
  const salesTaxByCur = sumByCurrency(
    activeSales,
    defaultCur,
    (s) => getInvoiceTaxAmount(s),
    defaultCur,
  );
  const salesCogsByCur = sumByCurrency(activeSales, defaultCur, (s) => s.totalCost, defaultCur);
  const commissionByCur = sumByCurrency(
    activeSales,
    defaultCur,
    (s) => Math.max(0, s.deliveryCommissionAmount || 0),
    defaultCur,
  );
  const purCountByCur = sumByCurrency(activePurchases, defaultCur, () => 1, defaultCur);
  const purTotalByCur = sumByCurrency(activePurchases, defaultCur, (p) => p.total, defaultCur);
  const purTaxByCur = sumByCurrency(
    activePurchases,
    defaultCur,
    (p) => getInvoiceTaxAmount(p),
    defaultCur,
  );
  const opExpByCur = sumByCurrency(
    resolvedTreasuryInRange.filter((t) => t.type === 'منصرف' && t.category === 'مصروف تشغيل'),
    defaultCur,
    (t) => t.amount,
    defaultCur,
  );
  const treasuryInByCur = sumByCurrency(
    resolvedTreasuryInRange.filter((t) => t.type === 'وارد'),
    defaultCur,
    (t) => t.amount,
    defaultCur,
  );
  const treasuryOutByCur = sumByCurrency(
    resolvedTreasuryInRange.filter((t) => t.type === 'منصرف'),
    defaultCur,
    (t) => t.amount,
    defaultCur,
  );

  const invoiceCurrencies = collectCurrencies([...activeSales, ...activePurchases], defaultCur);
  const treasuryCurrencies = sortCurrencyCodes(
    resolvedTreasuryInRange.map((t) => getInvoiceCurrency(t, defaultCur)),
    defaultCur,
  );
  const currencyList = sortCurrencyCodes(
    [...invoiceCurrencies, ...treasuryCurrencies],
    defaultCur,
  );

  const byCurrency: CurrencyClosingSummary[] = currencyList.map((currency) => {
    const rev = amountForCurrency(salesRevByCur, currency);
    const excl = amountForCurrency(salesExclByCur, currency);
    const sTax = amountForCurrency(salesTaxByCur, currency);
    const cogs = amountForCurrency(salesCogsByCur, currency);
    const gross = roundMoney(excl - cogs);
    const opExp = amountForCurrency(opExpByCur, currency);
    const commission = amountForCurrency(commissionByCur, currency);
    const pTotal = amountForCurrency(purTotalByCur, currency);
    const pTax = amountForCurrency(purTaxByCur, currency);
    const tIn = amountForCurrency(treasuryInByCur, currency);
    const tOut = amountForCurrency(treasuryOutByCur, currency);
    return {
      currency,
      salesCount: Math.round(amountForCurrency(salesCountByCur, currency)),
      salesRevenue: rev,
      salesRevenueExclTax: excl,
      salesTaxTotal: sTax,
      salesCogs: cogs,
      grossProfit: gross,
      operatingExpenses: opExp,
      deliveryCommission: commission,
      netProfit: roundMoney(gross - opExp - commission),
      purchasesCount: Math.round(amountForCurrency(purCountByCur, currency)),
      purchasesTotal: pTotal,
      purchasesTaxTotal: pTax,
      vatPayable: roundMoney(sTax - pTax),
      treasuryIn: tIn,
      treasuryOut: tOut,
      carriedTreasuryBalance: roundMoney(tIn - tOut),
    };
  });

  return {
    fromDate,
    toDate,
    salesCount,
    cancelledSalesCount,
    salesRevenue,
    salesRevenueExclTax,
    salesTaxTotal,
    purchasesTaxTotal,
    vatPayable,
    salesCogs,
    grossProfit,
    operatingExpenses,
    deliveryCommissionTotal,
    netProfit,
    purchasesCount,
    purchasesTotal,
    treasuryIn,
    treasuryOut,
    carriedTreasuryBalance,
    openCreditSalesKept,
    openCreditPurchasesKept,
    purgedSalesIds: [],
    purgedPurchaseIds: [],
    purgedTreasuryIds: [],
    purgedStocktakeIds: [],
    purgedAuditLogIds: [],
    netPurgedCash: 0,
    purgedRecordsCount: 0,
    freedBytes: 0,
    totalLockedRecordsCount,
    hasAnyActivityInRange,
    byCurrency,
  };
}
