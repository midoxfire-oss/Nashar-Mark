import { formatMoney, roundMoney } from './format';
import type { MarketCode, ShopProfile } from '../types/shop';

export interface MarketPreset {
  code: MarketCode;
  label: string;
  currency: string;
  defaultTaxRate: number;
  defaultTaxEnabled: boolean;
  defaultTaxInclusive: boolean;
  invoiceTitle: string;
  authorityNote: string;
}

export const MARKET_PRESETS: Record<MarketCode, MarketPreset> = {
  EG: {
    code: 'EG',
    label: 'مصر (ج.م · 14%)',
    currency: 'ج.م',
    defaultTaxRate: 14,
    defaultTaxEnabled: true,
    defaultTaxInclusive: true,
    invoiceTitle: 'فاتورة / إيصال ضريبي مبسط',
    authorityNote: 'متوافق مع نسبة ضريبة القيمة المضافة المصرية (14%)، ويمكن إيقافها يدوياً لغير المسجلين.',
  },
  SA: {
    code: 'SA',
    label: 'السعودية (ر.س · 15%)',
    currency: 'ر.س',
    defaultTaxRate: 15,
    defaultTaxEnabled: true,
    defaultTaxInclusive: true,
    invoiceTitle: 'فاتورة ضريبية مبسطة',
    authorityNote: 'تتضمن رمز QR وفق المرحلة الأولى لهيئة الزكاة والضريبة والجمارك (ZATCA).',
  },
  OTHER: {
    code: 'OTHER',
    label: 'سوق آخر (مخصص)',
    currency: 'ج.م',
    defaultTaxRate: 0,
    defaultTaxEnabled: false,
    defaultTaxInclusive: true,
    invoiceTitle: 'فاتورة مبيعات',
    authorityNote: 'يمكنك ضبط العملة ونسبة الضريبة يدوياً من إعدادات المحل.',
  },
};

const finiteOr = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

export function getShopTaxConfig(shop: ShopProfile | null | undefined) {
  const market: MarketCode =
    shop?.market === 'SA' || shop?.market === 'EG' || shop?.market === 'OTHER'
      ? shop.market
      : shop?.currency === 'ر.س'
        ? 'SA'
        : 'EG';
  // Legacy shops saved before taxEnabled existed have it undefined; fall back
  // to the market preset (SA/EG on) instead of silently disabling VAT.
  const enabled =
    shop?.taxEnabled === undefined
      ? MARKET_PRESETS[market].defaultTaxEnabled
      : Boolean(shop.taxEnabled);
  const rawRate = finiteOr(shop?.taxRate, MARKET_PRESETS[market].defaultTaxRate);
  const rate = enabled ? Math.max(0, Math.min(50, rawRate)) : 0;
  const inclusive = shop?.taxInclusive !== false;
  const registrationNumber = (shop?.taxRegistrationNumber || '').trim();
  return { market, enabled, rate, inclusive, registrationNumber };
}

export interface TaxBreakdown {
  taxableBase: number;
  exemptBase: number;
  subtotalBeforeTax: number;
  taxAmount: number;
  total: number;
  taxRate: number;
  taxInclusive: boolean;
}

/**
 * Computes VAT over taxable and exempt amounts.
 * `taxableGross` and `exemptGross` represent the net line totals after discount
 * (inclusive of tax if `inclusive` is true, exclusive if false).
 */
export function computeTaxBreakdown(params: {
  taxableAmount: number;
  exemptAmount?: number;
  serviceAndFees?: number;
  enabled: boolean;
  rate: number;
  inclusive: boolean;
}): TaxBreakdown {
  const taxable = Math.max(0, roundMoney(finiteOr(params.taxableAmount)));
  const exempt = Math.max(0, roundMoney(finiteOr(params.exemptAmount)));
  const fees = Math.max(0, roundMoney(finiteOr(params.serviceAndFees)));
  const combinedTaxable = roundMoney(taxable + fees);
  const rate = params.enabled ? Math.max(0, Math.min(50, finiteOr(params.rate))) : 0;

  if (!params.enabled || rate <= 0) {
    const total = roundMoney(combinedTaxable + exempt);
    return {
      taxableBase: combinedTaxable,
      exemptBase: exempt,
      subtotalBeforeTax: total,
      taxAmount: 0,
      total,
      taxRate: 0,
      taxInclusive: params.inclusive,
    };
  }

  if (params.inclusive) {
    const taxableBeforeTax = roundMoney(combinedTaxable / (1 + rate / 100));
    const taxAmount = roundMoney(combinedTaxable - taxableBeforeTax);
    const total = roundMoney(combinedTaxable + exempt);
    return {
      taxableBase: taxableBeforeTax,
      exemptBase: exempt,
      subtotalBeforeTax: roundMoney(taxableBeforeTax + exempt),
      taxAmount,
      total,
      taxRate: rate,
      taxInclusive: true,
    };
  }

  const taxAmount = roundMoney(combinedTaxable * (rate / 100));
  const subtotalBeforeTax = roundMoney(combinedTaxable + exempt);
  const total = roundMoney(subtotalBeforeTax + taxAmount);
  return {
    taxableBase: combinedTaxable,
    exemptBase: exempt,
    subtotalBeforeTax,
    taxAmount,
    total,
    taxRate: rate,
    taxInclusive: false,
  };
}


export interface DiscountTaxAllocation extends TaxBreakdown {
  discount: number;
  taxableAfterDiscount: number;
  exemptAfterDiscount: number;
  feesAfterDiscount: number;
}

/**
 * Canonical invoice discount + tax allocation, shared by Sales preview,
 * Tables preview/checkout and ETA so they can never diverge: the discount is
 * allocated proportionally across taxable/exempt lines first; only the part
 * exceeding the lines subtotal reduces (taxable) service/delivery fees.
 */
export function allocateInvoiceDiscountTax(params: {
  taxableAmount: number;
  exemptAmount?: number;
  serviceAndFees?: number;
  discount?: number;
  enabled: boolean;
  rate: number;
  inclusive: boolean;
}): DiscountTaxAllocation {
  const taxable = Math.max(0, roundMoney(finiteOr(params.taxableAmount)));
  const exempt = Math.max(0, roundMoney(finiteOr(params.exemptAmount)));
  const fees = Math.max(0, roundMoney(finiteOr(params.serviceAndFees)));
  const subtotal = roundMoney(taxable + exempt);
  const discount = roundMoney(
    Math.max(0, Math.min(finiteOr(params.discount), subtotal + fees)),
  );
  const lineDiscount = Math.min(discount, subtotal);
  const ratio = subtotal > 0 ? lineDiscount / subtotal : 0;
  const exemptAfterDiscount = roundMoney(Math.max(0, exempt * (1 - ratio)));
  const taxableAfterDiscount = roundMoney(
    Math.max(0, subtotal - lineDiscount - exemptAfterDiscount),
  );
  const feesAfterDiscount = roundMoney(Math.max(0, fees - (discount - lineDiscount)));
  const breakdown = computeTaxBreakdown({
    taxableAmount: taxableAfterDiscount,
    exemptAmount: exemptAfterDiscount,
    serviceAndFees: feesAfterDiscount,
    enabled: params.enabled,
    rate: params.rate,
    inclusive: params.inclusive,
  });
  return { ...breakdown, discount, taxableAfterDiscount, exemptAfterDiscount, feesAfterDiscount };
}

/**
 * Purchase cost excluding recoverable input VAT. Only an inclusive price on a
 * taxable item for a VAT-registered shop carries recoverable VAT; exclusive
 * prices are already net, exempt items and unregistered shops keep full cost.
 */
export function purchaseCostExclVat(
  amount: number,
  params: { taxExempt?: boolean; enabled: boolean; rate: number; inclusive: boolean },
): number {
  const value = Math.max(0, finiteOr(amount));
  const rate = Math.max(0, Math.min(50, finiteOr(params.rate)));
  if (!params.enabled || params.taxExempt || !params.inclusive || rate <= 0) {
    return roundMoney(value);
  }
  return roundMoney(value / (1 + rate / 100));
}

export function getInvoiceTaxAmount(inv: { taxAmount?: number }): number {
  // Negative on return documents (مرتجع): tax reverses proportionally and
  // must net in VAT reports instead of being clamped away.
  return typeof inv.taxAmount === 'number' && Number.isFinite(inv.taxAmount) && inv.taxAmount !== 0
    ? roundMoney(inv.taxAmount)
    : 0;
}

export function getInvoiceNetBeforeTax(inv: {
  total: number;
  subtotalBeforeTax?: number;
  taxAmount?: number;
}): number {
  const tax = getInvoiceTaxAmount(inv);
  if (
    typeof inv.subtotalBeforeTax === 'number' &&
    Number.isFinite(inv.subtotalBeforeTax) &&
    Math.abs(roundMoney(inv.subtotalBeforeTax + tax) - roundMoney(inv.total)) <= 0.05
  ) {
    return roundMoney(inv.subtotalBeforeTax);
  }
  return roundMoney(inv.total - tax);
}

export function getSaleGrossProfit(sale: {
  total: number;
  totalCost: number;
  subtotalBeforeTax?: number;
  taxAmount?: number;
}): number {
  return roundMoney(getInvoiceNetBeforeTax(sale) - (sale.totalCost || 0));
}

/**
 * Net revenue of one sale line, excluding VAT and after allocating the
 * invoice-level discount across lines in proportion to their line totals.
 * Line totals are stored before the invoice discount, so without this
 * allocation item-profit tables overstate revenue/profit versus the
 * invoice summary whenever a discount was given.
 */
export function getSaleLineNetRevenue(
  sale: {
    items: { lineTotal: number; taxExempt?: boolean }[];
    discount?: number;
    serviceFee?: number;
    deliveryFee?: number;
    taxAmount?: number;
    taxRate?: number;
    taxInclusive?: boolean;
  },
  line: { lineTotal: number; taxExempt?: boolean },
): number {
  // Return documents carry negative line totals/discount/tax: run the same
  // allocation on absolute values and re-apply the sign at the end.
  const sign = finiteOr(line.lineTotal) < 0 ? -1 : 1;
  const linesTotal = sale.items.reduce(
    (acc, l) => acc + (Number.isFinite(l.lineTotal) ? Math.abs(l.lineTotal) : 0),
    0,
  );
  const discount =
    typeof sale.discount === 'number' && Number.isFinite(sale.discount)
      ? Math.abs(sale.discount)
      : 0;
  const discountRatio = linesTotal > 0 ? Math.min(1, discount / linesTotal) : 0;
  const discountedLineTotal = roundMoney(
    Math.abs(finiteOr(line.lineTotal)) * (1 - discountRatio),
  );

  const vat = Math.abs(getInvoiceTaxAmount(sale));
  if (vat <= 0 || line.taxExempt || sale.taxInclusive === false) {
    return sign * discountedLineTotal;
  }
  const rate = typeof sale.taxRate === 'number' && sale.taxRate > 0 ? sale.taxRate : 0;
  if (rate > 0) {
    return sign * roundMoney(discountedLineTotal / (1 + rate / 100));
  }
  // Stored VAT also covers taxable fees (after any discount exceeding the
  // lines), so the fallback ratio must include them or line revenue is
  // understated whenever a fee was charged.
  const fees = Math.abs(finiteOr(sale.serviceFee)) + Math.abs(finiteOr(sale.deliveryFee));
  const feesAfterDiscount = Math.max(0, fees - Math.max(0, discount - linesTotal));
  const taxableSum =
    sale.items
      .filter((l) => !l.taxExempt)
      .reduce((acc, l) => acc + Math.abs(finiteOr(l.lineTotal)), 0) *
      (1 - discountRatio) +
    feesAfterDiscount;
  if (taxableSum <= 0) return sign * discountedLineTotal;
  const ratio = Math.max(0, taxableSum - vat) / taxableSum;
  return sign * roundMoney(discountedLineTotal * ratio);
}

function encodeTlvField(tag: number, value: string): Uint8Array | null {
  const valueBytes = new TextEncoder().encode(value);
  // TLV length is one byte; never silently truncate (a cut seller name or a
  // split UTF-8 sequence makes the QR invalid) — refuse to encode instead.
  if (valueBytes.length > 255) return null;
  const out = new Uint8Array(2 + valueBytes.length);
  out[0] = tag;
  out[1] = valueBytes.length;
  out.set(valueBytes, 2);
  return out;
}

/** Saudi VAT registration number: 15 digits, starting and ending with 3. */
export function normalizeSaudiVatNumber(raw: string | null | undefined): string {
  return (raw || '')
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\s-]/g, '');
}

export function isValidSaudiVatNumber(raw: string | null | undefined): boolean {
  return /^3\d{13}3$/.test(normalizeSaudiVatNumber(raw));
}

/**
 * Encodes a ZATCA Phase 1 simplified tax invoice QR payload in TLV + Base64.
 * Tags: 1=Seller, 2=VAT Number, 3=Timestamp ISO-8601, 4=Invoice Total, 5=VAT Total.
 */
export function encodeZatcaQr(params: {
  sellerName: string;
  vatNumber: string;
  timestampIso: string;
  totalWithVat: number;
  vatTotal: number;
}): string {
  const vatNumber = normalizeSaudiVatNumber(params.vatNumber);
  const sellerName = params.sellerName.trim();
  if (!sellerName || !isValidSaudiVatNumber(vatNumber)) return '';
  if (!Number.isFinite(params.totalWithVat) || !Number.isFinite(params.vatTotal)) return '';
  if (params.totalWithVat < 0 || params.vatTotal < 0 || params.vatTotal > params.totalWithVat + 0.001) {
    return '';
  }
  if (!params.timestampIso || Number.isNaN(Date.parse(params.timestampIso))) return '';
  const fields = [
    encodeTlvField(1, sellerName),
    encodeTlvField(2, vatNumber),
    encodeTlvField(3, params.timestampIso),
    encodeTlvField(4, roundMoney(params.totalWithVat).toFixed(2)),
    encodeTlvField(5, roundMoney(params.vatTotal).toFixed(2)),
  ];
  if (fields.some((f) => f === null)) return '';
  const totalLen = fields.reduce((acc, f) => acc + (f as Uint8Array).length, 0);
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const f of fields as Uint8Array[]) {
    merged.set(f, offset);
    offset += f.length;
  }
  let binary = '';
  for (let i = 0; i < merged.length; i++) {
    binary += String.fromCharCode(merged[i]);
  }
  return typeof btoa === 'function' ? btoa(binary) : '';
}

export interface LegacyInvoiceSnapshot {
  currency: string;
  market?: MarketCode;
}

/**
 * Infers a one-time currency/market snapshot for legacy invoices that were saved
 * before currency snapshots existed. Returns `null` if the invoice already carries
 * a non-empty `currency` so historical snapshots are never overwritten.
 */
export function inferLegacyInvoiceSnapshot(
  inv: { currency?: string; market?: MarketCode; taxRate?: number },
  fallbackCurrency?: string,
  fallbackMarket?: MarketCode,
): LegacyInvoiceSnapshot | null {
  if (typeof inv.currency === 'string' && inv.currency.trim().length > 0) {
    return null;
  }

  const trimmedFallback = (fallbackCurrency || '').trim();

  if (inv.market === 'EG' || inv.market === 'SA') {
    return { currency: MARKET_PRESETS[inv.market].currency, market: inv.market };
  }
  if (inv.market === 'OTHER') {
    return {
      currency: trimmedFallback || MARKET_PRESETS.OTHER.currency,
      market: 'OTHER',
    };
  }

  if (typeof inv.taxRate === 'number' && Number.isFinite(inv.taxRate)) {
    if (Math.abs(inv.taxRate - MARKET_PRESETS.SA.defaultTaxRate) < 0.01) {
      return { currency: MARKET_PRESETS.SA.currency, market: 'SA' };
    }
    if (Math.abs(inv.taxRate - MARKET_PRESETS.EG.defaultTaxRate) < 0.01) {
      return { currency: MARKET_PRESETS.EG.currency, market: 'EG' };
    }
  }

  const resolvedCurrency =
    trimmedFallback ||
    (fallbackMarket ? MARKET_PRESETS[fallbackMarket].currency : '') ||
    MARKET_PRESETS.EG.currency;
  const resolvedMarket: MarketCode | undefined =
    fallbackMarket ||
    (resolvedCurrency === MARKET_PRESETS.SA.currency
      ? 'SA'
      : resolvedCurrency === MARKET_PRESETS.EG.currency
        ? 'EG'
        : undefined);

  return resolvedMarket
    ? { currency: resolvedCurrency, market: resolvedMarket }
    : { currency: resolvedCurrency };
}

export interface CurrencyAmount {
  currency: string;
  amount: number;
}

export function getInvoiceCurrency(
  inv: { currency?: string } | null | undefined,
  fallbackCurrency = 'ج.م',
): string {
  const cur = typeof inv?.currency === 'string' ? inv.currency.trim() : '';
  return cur || (fallbackCurrency || '').trim() || 'ج.م';
}

export function sortCurrencyCodes(codes: Iterable<string>, preferredCurrency = 'ج.م'): string[] {
  const unique = Array.from(new Set(codes)).filter((c) => c.trim().length > 0);
  const preferred = (preferredCurrency || '').trim();
  return unique.sort((a, b) => {
    if (a === preferred && b !== preferred) return -1;
    if (b === preferred && a !== preferred) return 1;
    return a.localeCompare(b, 'ar');
  });
}

export function collectCurrencies(
  items: { currency?: string }[],
  preferredCurrency = 'ج.م',
): string[] {
  const set = new Set<string>();
  for (const item of items) {
    set.add(getInvoiceCurrency(item, preferredCurrency));
  }
  return sortCurrencyCodes(set, preferredCurrency);
}

export function sumByCurrency<T extends { currency?: string }>(
  items: T[],
  fallbackCurrency: string,
  getter: (item: T) => number,
  preferredCurrency?: string,
): CurrencyAmount[] {
  const totals = new Map<string, number>();
  for (const item of items) {
    const cur = getInvoiceCurrency(item, fallbackCurrency);
    const val = getter(item);
    totals.set(cur, (totals.get(cur) || 0) + (Number.isFinite(val) ? val : 0));
  }
  return sortCurrencyCodes(totals.keys(), preferredCurrency ?? fallbackCurrency).map((currency) => ({
    currency,
    amount: roundMoney(totals.get(currency) || 0),
  }));
}

export function amountForCurrency(entries: CurrencyAmount[], currency: string): number {
  const found = entries.find((e) => e.currency === currency);
  return found ? found.amount : 0;
}

export function formatMoneyByCurrencyText(
  entries: CurrencyAmount[],
  fallbackCurrency = 'ج.م',
  separator = ' | ',
): string {
  if (entries.length === 0) return formatMoney(0, fallbackCurrency);
  return entries.map((e) => formatMoney(e.amount, e.currency)).join(separator);
}

export interface LegacySellerSnapshotPatch {
  sellerName?: string;
  sellerPhone?: string;
  sellerAddress?: string;
  sellerTaxNumber?: string;
}

export interface ShopIdentitySnapshot {
  shopName?: string;
  phone?: string;
  address?: string;
  taxRegistrationNumber?: string;
  marketTaxNumbers?: Partial<Record<MarketCode, string>>;
  currency?: string;
  market?: MarketCode;
}

export function sanitizeMarketTaxNumbers(
  raw: Partial<Record<MarketCode, unknown>> | null | undefined,
  maxLen = 40,
): Partial<Record<MarketCode, string>> {
  const out: Partial<Record<MarketCode, string>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const code of ['EG', 'SA', 'OTHER'] as const) {
    const val = raw[code];
    if (typeof val === 'string') {
      const trimmed = val.trim().slice(0, maxLen);
      if (trimmed) out[code] = trimmed;
    }
  }
  return out;
}

export function resolveInvoiceMarket(
  inv: { market?: MarketCode; currency?: string; taxRate?: number },
  fallbackMarket: MarketCode = 'EG',
): MarketCode {
  if (inv.market === 'EG' || inv.market === 'SA' || inv.market === 'OTHER') {
    return inv.market;
  }
  const cur = (inv.currency || '').trim();
  if (cur === MARKET_PRESETS.SA.currency) return 'SA';
  if (cur === MARKET_PRESETS.EG.currency) return 'EG';
  if (typeof inv.taxRate === 'number' && Number.isFinite(inv.taxRate)) {
    if (Math.abs(inv.taxRate - MARKET_PRESETS.SA.defaultTaxRate) < 0.01) return 'SA';
    if (Math.abs(inv.taxRate - MARKET_PRESETS.EG.defaultTaxRate) < 0.01) return 'EG';
  }
  return fallbackMarket;
}

export function collectMarketTaxNumbersFromSales(
  sales: {
    market?: MarketCode;
    currency?: string;
    taxRate?: number;
    sellerTaxNumber?: string;
    invoiceDate?: string;
  }[],
  fallbackMarket: MarketCode = 'EG',
): Map<MarketCode, string> {
  const best = new Map<MarketCode, { date: string; vat: string }>();
  for (const s of sales) {
    const vat = typeof s.sellerTaxNumber === 'string' ? s.sellerTaxNumber.trim().slice(0, 40) : '';
    if (!vat) continue;
    const mkt = resolveInvoiceMarket(s, fallbackMarket);
    const date = s.invoiceDate || '';
    const prev = best.get(mkt);
    if (!prev || date >= prev.date) {
      best.set(mkt, { date, vat });
    }
  }
  const out = new Map<MarketCode, string>();
  best.forEach((v, k) => out.set(k, v.vat));
  return out;
}

export function getMarketTaxRegistrationNumber(
  shopSnapshot: ShopIdentitySnapshot | null | undefined,
  market: MarketCode,
  fallbackByMarket?: ReadonlyMap<MarketCode, string>,
): string {
  if (shopSnapshot) {
    const shopCur = (shopSnapshot.currency || '').trim() || 'ج.م';
    const shopMkt: MarketCode = shopSnapshot.market || (shopCur === 'ر.س' ? 'SA' : 'EG');
    const currentReg = (shopSnapshot.taxRegistrationNumber || '').trim();
    if (shopMkt === market && currentReg) {
      return currentReg.slice(0, 40);
    }
    const savedForMarket = (shopSnapshot.marketTaxNumbers?.[market] || '').trim();
    if (savedForMarket) {
      return savedForMarket.slice(0, 40);
    }
  }
  const inferred = (fallbackByMarket?.get(market) || '').trim();
  return inferred ? inferred.slice(0, 40) : '';
}

export function resolveInvoiceSellerTaxNumber(
  sale: { sellerTaxNumber?: string; market?: MarketCode; currency?: string; taxRate?: number },
  shopSnapshot: ShopIdentitySnapshot | null | undefined,
  fallbackByMarket?: ReadonlyMap<MarketCode, string>,
): string {
  const direct = typeof sale.sellerTaxNumber === 'string' ? sale.sellerTaxNumber.trim() : '';
  if (direct) return direct;
  const shopCur = (shopSnapshot?.currency || '').trim() || 'ج.م';
  const shopMkt: MarketCode = shopSnapshot?.market || (shopCur === 'ر.س' ? 'SA' : 'EG');
  const invMkt = resolveInvoiceMarket(sale, shopMkt);
  return getMarketTaxRegistrationNumber(shopSnapshot, invMkt, fallbackByMarket);
}

/**
 * Produces a strictly write-once patch of missing seller identity fields for
 * legacy sale invoices. Never overwrites non-empty `sellerTaxNumber` or any
 * already-defined identity field. Never stamps an empty string for
 * `sellerTaxNumber`, and resolves `sellerTaxNumber` strictly within the
 * invoice's own market (current shop if same market, saved `marketTaxNumbers`,
 * or another invoice from the same market) so cross-market VAT numbers never leak.
 */
export function inferLegacySellerSnapshot(
  sale: {
    currency?: string;
    market?: MarketCode;
    taxRate?: number;
    sellerName?: string;
    sellerPhone?: string;
    sellerAddress?: string;
    sellerTaxNumber?: string;
  },
  shopSnapshot?: ShopIdentitySnapshot | null,
  resolvedCurrency?: string,
  resolvedMarket?: MarketCode,
  knownTaxByMarket?: ReadonlyMap<MarketCode, string>,
): LegacySellerSnapshotPatch | null {
  if (!shopSnapshot) return null;
  const shopName = (shopSnapshot.shopName || '').trim().slice(0, 100);
  if (!shopName) return null;

  const shopCur = (shopSnapshot.currency || '').trim() || 'ج.م';
  const shopMkt: MarketCode = shopSnapshot.market || (shopCur === 'ر.س' ? 'SA' : 'EG');
  const invMkt = resolveInvoiceMarket(
    {
      market: resolvedMarket || sale.market,
      currency: resolvedCurrency || sale.currency,
      taxRate: sale.taxRate,
    },
    shopMkt,
  );

  const patch: LegacySellerSnapshotPatch = {};
  if (sale.sellerName === undefined) {
    patch.sellerName = shopName;
  }
  if (sale.sellerPhone === undefined) {
    patch.sellerPhone = (shopSnapshot.phone || '').trim().slice(0, 30);
  }
  if (sale.sellerAddress === undefined) {
    patch.sellerAddress = (shopSnapshot.address || '').trim().slice(0, 150);
  }
  const existingTax = typeof sale.sellerTaxNumber === 'string' ? sale.sellerTaxNumber.trim() : '';
  if (!existingTax) {
    const inferredTax = getMarketTaxRegistrationNumber(shopSnapshot, invMkt, knownTaxByMarket);
    if (inferredTax) {
      patch.sellerTaxNumber = inferredTax;
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

export function resolveTreasuryCurrency(
  tx: {
    currency?: string;
    referenceType?: 'sale' | 'purchase' | 'party' | 'manual';
    referenceId?: string;
  },
  saleCurrencyMap?: ReadonlyMap<string, string>,
  purchaseCurrencyMap?: ReadonlyMap<string, string>,
  fallbackCurrency = 'ج.م',
): string {
  const direct = typeof tx.currency === 'string' ? tx.currency.trim() : '';
  if (direct) return direct;
  const refId = (tx.referenceId || '').trim();
  if (refId) {
    if (tx.referenceType === 'sale') {
      const fromSale = saleCurrencyMap?.get(refId)?.trim();
      if (fromSale) return fromSale;
    } else if (tx.referenceType === 'purchase') {
      const fromPurchase = purchaseCurrencyMap?.get(refId)?.trim();
      if (fromPurchase) return fromPurchase;
    }
  }
  return (fallbackCurrency || '').trim() || 'ج.م';
}

/**
 * Stable chronological order for treasury running balances:
 * txDate first, then the movement's original creation time
 * (createdAt timestamp, or createdAtMs preserved through backup
 * export/restore), then movement id as a deterministic tie-breaker.
 * The same stored movements therefore always produce the same
 * running balance per movement, before and after a backup restore,
 * regardless of display order or restore time.
 */
export function treasuryCreatedAtMs(tx: {
  createdAt?: { toMillis?: () => number } | null;
  createdAtMs?: number;
}): number {
  const fromTs = tx.createdAt?.toMillis?.();
  if (typeof fromTs === 'number' && Number.isFinite(fromTs) && fromTs > 0) return fromTs;
  const ms = Number(tx.createdAtMs);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function compareTreasuryChronological(
  a: { id: string; txDate: string; createdAt?: { toMillis?: () => number } | null; createdAtMs?: number },
  b: { id: string; txDate: string; createdAt?: { toMillis?: () => number } | null; createdAtMs?: number },
): number {
  const byDate = (a.txDate || '').localeCompare(b.txDate || '');
  if (byDate !== 0) return byDate;
  const byCreated = treasuryCreatedAtMs(a) - treasuryCreatedAtMs(b);
  if (byCreated !== 0) return byCreated;
  return (a.id || '').localeCompare(b.id || '');
}

export function sortTreasuryChronological<
  T extends { id: string; txDate: string; createdAt?: { toMillis?: () => number } | null; createdAtMs?: number },
>(txs: readonly T[]): T[] {
  return [...txs].sort(compareTreasuryChronological);
}

/**
 * Computes chronological running balance independently per currency.
 * Input must already be sorted in chronological ascending order
 * (see compareTreasuryChronological).
 */
export function computeTreasuryRunningBalances<
  T extends { id: string; type: 'وارد' | 'منصرف'; amount: number; currency: string },
>(
  chronological: T[],
  preferredCurrency = 'ج.م',
): { runningById: Map<string, number>; balancesByCur: CurrencyAmount[] } {
  const runningByCur = new Map<string, number>();
  const runningById = new Map<string, number>();
  for (const tx of chronological) {
    const prev = runningByCur.get(tx.currency) || 0;
    const next = roundMoney(prev + (tx.type === 'وارد' ? tx.amount : -tx.amount));
    runningByCur.set(tx.currency, next);
    runningById.set(tx.id, next);
  }
  const balancesByCur = sortCurrencyCodes(runningByCur.keys(), preferredCurrency).map(
    (currency) => ({
      currency,
      amount: roundMoney(runningByCur.get(currency) || 0),
    }),
  );
  return { runningById, balancesByCur };
}


export type TreasuryChannel = 'cash' | 'bank';

const BANK_METHOD_HINTS = ['تحويل بنكي', 'بنكي', 'بنك', 'شبكة', 'بطاقة', 'مدى', 'bank', 'card'];

/**
 * Classifies a treasury movement as cash-drawer money or bank money.
 * Treasury rows carry no payment method of their own, so the channel is
 * derived from the linked sale/purchase invoice's payment method, then
 * from an explicit bank hint in the description (manual movements).
 * Anything else (manual cash, credit collections with no recorded method)
 * is treated as cash drawer money; callers should disclose that.
 */
export function classifyTreasuryChannel(
  tx: {
    paymentMethod?: string;
    referenceType?: 'sale' | 'purchase' | 'party' | 'manual';
    referenceId?: string;
    description?: string;
  },
  salePaymentMethodMap?: ReadonlyMap<string, string>,
  purchasePaymentMethodMap?: ReadonlyMap<string, string>,
): TreasuryChannel {
  const direct = (tx.paymentMethod || '').trim();
  if (direct) {
    return BANK_METHOD_HINTS.some((hint) => direct.toLowerCase().includes(hint))
      ? 'bank'
      : 'cash';
  }
  const refId = (tx.referenceId || '').trim();
  let linkedMethod = '';
  if (refId && tx.referenceType === 'sale') {
    linkedMethod = (salePaymentMethodMap?.get(refId) || '').trim();
  } else if (refId && tx.referenceType === 'purchase') {
    linkedMethod = (purchasePaymentMethodMap?.get(refId) || '').trim();
  }
  if (linkedMethod === 'تحويل بنكي') return 'bank';
  if (linkedMethod === 'نقدي') return 'cash';
  const description = (tx.description || '').toLowerCase();
  if (BANK_METHOD_HINTS.some((hint) => description.includes(hint))) return 'bank';
  return 'cash';
}

export function treasuryChannelLabel(channel: TreasuryChannel): string {
  return channel === 'bank' ? 'بنكي / تحويل' : 'نقدي (الدرج)';
}

/**
 * Signed balances split by channel and currency. Cash + bank always
 * reconciles to the total treasury balance for each currency.
 */
export function sumTreasuryByChannelCurrency(
  txs: { type: 'وارد' | 'منصرف'; amount: number; currency?: string; channel: TreasuryChannel }[],
  fallbackCurrency: string,
): { cashByCur: CurrencyAmount[]; bankByCur: CurrencyAmount[]; totalByCur: CurrencyAmount[] } {
  const signed = (tx: (typeof txs)[number]) => (tx.type === 'وارد' ? tx.amount : -tx.amount);
  return {
    cashByCur: sumByCurrency(
      txs.filter((tx) => tx.channel === 'cash'),
      fallbackCurrency,
      signed,
    ),
    bankByCur: sumByCurrency(
      txs.filter((tx) => tx.channel === 'bank'),
      fallbackCurrency,
      signed,
    ),
    totalByCur: sumByCurrency(txs, fallbackCurrency, signed),
  };
}
