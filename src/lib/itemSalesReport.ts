import { formatQty, roundMoney, roundQty } from './format';
import { getInvoiceCurrency, getSaleLineNetRevenue, sumByCurrency, type CurrencyAmount } from './taxUtils';
import type { FishItem, SaleInvoice } from '../types/shop';

export type ItemSalesScope = 'all' | 'sold' | 'unsold';
export type ItemSalesSort = 'soldQtyDesc' | 'revenueDesc' | 'remainingAsc' | 'remainingDesc' | 'nameAsc';

export interface ItemSalesReportRow {
  rowKey: string;
  itemId: string;
  itemName: string;
  category: string;
  unit: string;
  currency: string;
  isCatalogItem: boolean;
  /** Number of active (non-cancelled) invoices containing this item. */
  invoiceCount: number;
  soldQty: number;
  /** Gross sum of line totals before invoice-level discount allocation. */
  grossRevenue: number;
  /** Net revenue after invoice-level discount allocation and excluding VAT. */
  netRevenue: number;
  /** Effective average selling price per unit (netRevenue / soldQty). */
  avgUnitPrice: number;
  totalCost: number;
  profit: number;
  remainingQty: number;
  minStock: number;
  stockStatus: 'ok' | 'low' | 'out' | 'archived';
}

export interface UnitQtyTotal {
  unit: string;
  qty: number;
}

export interface ItemSalesReportResult {
  rows: ItemSalesReportRow[];
  soldItemCount: number;
  unsoldItemCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  revenueByCur: CurrencyAmount[];
  grossRevenueByCur: CurrencyAmount[];
  costByCur: CurrencyAmount[];
  profitByCur: CurrencyAmount[];
  soldByUnit: UnitQtyTotal[];
  remainingByUnit: UnitQtyTotal[];
  isMultiCurrency: boolean;
  currencies: string[];
}

export function formatUnitQtyTotals(totals: ReadonlyArray<UnitQtyTotal>): string {
  if (totals.length === 0) return '0';
  return totals.map((t) => `${formatQty(t.qty)} ${t.unit}`).join(' · ');
}

function groupQtyByUnit<T>(
  entries: ReadonlyArray<T>,
  getUnit: (e: T) => string,
  getQty: (e: T) => number,
): UnitQtyTotal[] {
  const map = new Map<string, number>();
  for (const e of entries) {
    const unit = (getUnit(e) || 'كجم').trim() || 'كجم';
    map.set(unit, roundQty((map.get(unit) || 0) + (Number(getQty(e)) || 0)));
  }
  return Array.from(map.entries())
    .map(([unit, qty]) => ({ unit, qty }))
    .filter((t) => Math.abs(t.qty) > 0.0001)
    .sort((a, b) => b.qty - a.qty || a.unit.localeCompare(b.unit, 'ar'));
}

/**
 * Builds a per-item sales and remaining stock report from live branch-scoped
 * catalog items and sales invoices. Cancelled invoices are excluded.
 *
 * - Multi-currency sales for the same item stay separated on distinct rows.
 * - Remaining stock totals are deduplicated per itemId so multi-currency
 *   rows never double-count inventory.
 */
export function buildItemSalesReport(params: {
  items: ReadonlyArray<FishItem>;
  sales: ReadonlyArray<SaleInvoice>;
  fallbackCurrency: string;
  dateFrom: string;
  dateTo: string;
  currencyFilter?: string;
  search?: string;
  category?: string;
  scope?: ItemSalesScope;
  sortBy?: ItemSalesSort;
}): ItemSalesReportResult {
  const fallbackCurrency = (params.fallbackCurrency || 'ج.م').trim() || 'ج.م';
  const currencyFilter = params.currencyFilter && params.currencyFilter !== 'all'
    ? params.currencyFilter
    : 'all';
  const searchQuery = (params.search || '').trim().toLowerCase();
  const categoryFilter = params.category && params.category !== 'all' ? params.category : 'all';
  const scope: ItemSalesScope = params.scope || 'all';
  const sortBy: ItemSalesSort = params.sortBy || 'soldQtyDesc';

  const itemById = new Map<string, FishItem>();
  for (const item of params.items) {
    itemById.set(item.id, item);
  }

  const activeSales = params.sales.filter((s) => {
    if (s.status === 'ملغاة') return false;
    if (s.invoiceDate < params.dateFrom || s.invoiceDate > params.dateTo) return false;
    if (currencyFilter !== 'all' && getInvoiceCurrency(s, fallbackCurrency) !== currencyFilter) {
      return false;
    }
    return true;
  });

  type AggBucket = {
    itemId: string;
    itemName: string;
    unit: string;
    currency: string;
    soldQty: number;
    grossRevenue: number;
    netRevenue: number;
    totalCost: number;
    invoiceIds: Set<string>;
  };

  const buckets = new Map<string, AggBucket>();
  const soldItemIds = new Set<string>();

  for (const sale of activeSales) {
    const cur = getInvoiceCurrency(sale, fallbackCurrency);
    for (const line of sale.items) {
      const qty = roundQty(Math.max(0, Number(line.qty) || 0));
      if (qty <= 0) continue;
      const key = `${line.itemId}::${cur}`;
      const catalogItem = itemById.get(line.itemId);
      const bucket = buckets.get(key) || {
        itemId: line.itemId,
        itemName: catalogItem?.name || line.itemName || line.itemId,
        unit: catalogItem?.unit || line.unit || 'كجم',
        currency: cur,
        soldQty: 0,
        grossRevenue: 0,
        netRevenue: 0,
        totalCost: 0,
        invoiceIds: new Set<string>(),
      };
      // Return documents: qty stays positive, money negative — net both.
      const sign = sale.isReturn ? -1 : 1;
      bucket.soldQty = roundQty(bucket.soldQty + sign * qty);
      bucket.grossRevenue = roundMoney(bucket.grossRevenue + (Number(line.lineTotal) || 0));
      bucket.netRevenue = roundMoney(bucket.netRevenue + getSaleLineNetRevenue(sale, line));
      bucket.totalCost = roundMoney(bucket.totalCost + sign * qty * (Number(line.costPrice) || 0));
      bucket.invoiceIds.add(sale.id);
      buckets.set(key, bucket);
      soldItemIds.add(line.itemId);
    }
  }

  const allRows: ItemSalesReportRow[] = [];

  for (const [rowKey, bucket] of buckets.entries()) {
    const catalogItem = itemById.get(bucket.itemId);
    const remainingQty = catalogItem ? roundQty(Number(catalogItem.stockQty) || 0) : 0;
    const minStock = catalogItem ? roundQty(Math.max(0, Number(catalogItem.minStock) || 0)) : 0;
    const stockStatus: ItemSalesReportRow['stockStatus'] = !catalogItem
      ? 'archived'
      : remainingQty <= 0
        ? 'out'
        : remainingQty <= minStock
          ? 'low'
          : 'ok';
    const avgUnitPrice =
      bucket.soldQty > 0 ? roundMoney(bucket.netRevenue / bucket.soldQty) : 0;
    allRows.push({
      rowKey,
      itemId: bucket.itemId,
      itemName: bucket.itemName,
      category: catalogItem?.category || 'أصناف مؤرشفة',
      unit: bucket.unit,
      currency: bucket.currency,
      isCatalogItem: Boolean(catalogItem),
      invoiceCount: bucket.invoiceIds.size,
      soldQty: bucket.soldQty,
      grossRevenue: roundMoney(bucket.grossRevenue),
      netRevenue: roundMoney(bucket.netRevenue),
      avgUnitPrice,
      totalCost: roundMoney(bucket.totalCost),
      profit: roundMoney(bucket.netRevenue - bucket.totalCost),
      remainingQty,
      minStock,
      stockStatus,
    });
  }

  // Include unsold catalog items so the user can see what is still left in stock.
  const unsoldCurrency = currencyFilter !== 'all' ? currencyFilter : fallbackCurrency;
  for (const item of params.items) {
    if (soldItemIds.has(item.id)) continue;
    const remainingQty = roundQty(Number(item.stockQty) || 0);
    const minStock = roundQty(Math.max(0, Number(item.minStock) || 0));
    const stockStatus: ItemSalesReportRow['stockStatus'] =
      remainingQty <= 0 ? 'out' : remainingQty <= minStock ? 'low' : 'ok';
    allRows.push({
      rowKey: `${item.id}::${unsoldCurrency}`,
      itemId: item.id,
      itemName: item.name,
      category: item.category,
      unit: item.unit,
      currency: unsoldCurrency,
      isCatalogItem: true,
      invoiceCount: 0,
      soldQty: 0,
      grossRevenue: 0,
      netRevenue: 0,
      avgUnitPrice: 0,
      totalCost: 0,
      profit: 0,
      remainingQty,
      minStock,
      stockStatus,
    });
  }

  const filtered = allRows.filter((row) => {
    if (scope === 'sold' && row.soldQty <= 0) return false;
    if (scope === 'unsold' && row.soldQty > 0) return false;
    if (categoryFilter !== 'all' && row.category !== categoryFilter) return false;
    if (
      searchQuery &&
      !row.itemName.toLowerCase().includes(searchQuery) &&
      !row.category.toLowerCase().includes(searchQuery)
    ) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortBy === 'revenueDesc') {
      return b.netRevenue - a.netRevenue || b.soldQty - a.soldQty || a.itemName.localeCompare(b.itemName, 'ar');
    }
    if (sortBy === 'remainingAsc') {
      return a.remainingQty - b.remainingQty || b.soldQty - a.soldQty || a.itemName.localeCompare(b.itemName, 'ar');
    }
    if (sortBy === 'remainingDesc') {
      return b.remainingQty - a.remainingQty || b.soldQty - a.soldQty || a.itemName.localeCompare(b.itemName, 'ar');
    }
    if (sortBy === 'nameAsc') {
      return a.itemName.localeCompare(b.itemName, 'ar') || a.currency.localeCompare(b.currency);
    }
    return b.soldQty - a.soldQty || b.netRevenue - a.netRevenue || a.itemName.localeCompare(b.itemName, 'ar');
  });

  // Deduplicate remaining stock per itemId so multi-currency rows never double-count stock.
  const uniqueRemainingMap = new Map<string, { unit: string; remainingQty: number; stockStatus: ItemSalesReportRow['stockStatus'] }>();
  const soldIdsInFiltered = new Set<string>();
  const unsoldIdsInFiltered = new Set<string>();
  for (const row of filtered) {
    if (row.soldQty > 0) soldIdsInFiltered.add(row.itemId);
    else unsoldIdsInFiltered.add(row.itemId);
    if (row.isCatalogItem && !uniqueRemainingMap.has(row.itemId)) {
      uniqueRemainingMap.set(row.itemId, {
        unit: row.unit,
        remainingQty: row.remainingQty,
        stockStatus: row.stockStatus,
      });
    }
  }
  const uniqueRemaining = Array.from(uniqueRemainingMap.values());
  const lowStockCount = uniqueRemaining.filter((u) => u.stockStatus === 'low').length;
  const outOfStockCount = uniqueRemaining.filter((u) => u.stockStatus === 'out').length;

  const soldRows = filtered.filter((r) => r.soldQty > 0);
  const revenueByCur = sumByCurrency(soldRows, fallbackCurrency, (r) => r.netRevenue);
  const grossRevenueByCur = sumByCurrency(soldRows, fallbackCurrency, (r) => r.grossRevenue);
  const costByCur = sumByCurrency(soldRows, fallbackCurrency, (r) => r.totalCost);
  const profitByCur = sumByCurrency(soldRows, fallbackCurrency, (r) => r.profit);
  const currencies = Array.from(new Set(soldRows.map((r) => r.currency)));

  return {
    rows: filtered,
    soldItemCount: soldIdsInFiltered.size,
    unsoldItemCount: unsoldIdsInFiltered.size,
    lowStockCount,
    outOfStockCount,
    revenueByCur,
    grossRevenueByCur,
    costByCur,
    profitByCur,
    soldByUnit: groupQtyByUnit(soldRows, (r) => r.unit, (r) => r.soldQty),
    remainingByUnit: groupQtyByUnit(uniqueRemaining, (u) => u.unit, (u) => u.remainingQty),
    isMultiCurrency: currencies.length > 1,
    currencies,
  };
}
