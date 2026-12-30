import { Timestamp } from 'firebase/firestore';
import {
  clampStr,
  collapseDuplicateTablePrefix,
  formatInvoiceSeq,
  generateId,
  isCustomerNameSameAsTable,
  roundMoney,
  roundQty,
  stripTablePrefix,
  todayDateStr,
} from '../lib/format';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_OWNER_ADMIN_ID,
  sanitizePermissionsForStorage,
} from '../lib/staffAuth';
import { computeSaleReversal } from '../lib/saleReversal';
import {
  computePurchaseReturn,
  computeSaleReturn,
  nextReturnNumber,
  returnedTotalAbs,
  returnsFor,
  type ReturnLineRequest,
} from '../lib/returns';
import {
  computePurchaseReversal,
  validatePurchaseCancelStock,
  validatePurchaseEditStock,
} from '../lib/purchaseReversal';
import { journalStorage } from '../lib/storageJournal';
import {
  clampCommissionPercent, clampFixedCommission,
  sanitizeDeliveryPlatforms,
  type DeliveryPlatform,
} from '../lib/deliveryPlatforms';
import {
  computePeriodClosingPreview,
  findLockedClosingForDate,
  formatLockedPeriodError,
} from '../lib/closingUtils';
import {
  collectMarketTaxNumbersFromSales,
  inferLegacyInvoiceSnapshot,
  inferLegacySellerSnapshot,
  purchaseCostExclVat,
  resolveTreasuryCurrency,
  sanitizeMarketTaxNumbers,
  treasuryCreatedAtMs,
  type ShopIdentitySnapshot,
} from '../lib/taxUtils';
import {
  getBusinessTypeConfig,
  getSampleItemsForBusiness,
  isValidBusinessType,
  resolveBusinessType,
  sanitizeCategory,
} from '../lib/businessTypes';
import {
  ACCOUNT_CLASSIFICATIONS,
  FISH_UNITS,
  PARTY_TYPES,
  PAYMENT_METHODS,
  SCHEMA_LIMITS,
  sanitizeInvoiceFooterMessage,
  sanitizeShopLogoUrl,
  STAFF_ROLES,
  type AccountClassification,
  type AuditActionType,
  type AuditActor,
  type AuditEntityType,
  type AuditLogEntry,
  type Branch,
  type BranchStockEntry,
  type ChequeRecord,
  type BusinessType,
  type ClosingRecord,
  type FishCategory,
  type FishItem,
  type FishUnit,
  type FoodCostMethod,
  type ItemKind,
  type MarketCode,
  type OrderType,
  type PartyAccount,
  type PartyType,
  type PaymentMethod,
  type PrintPaperSize,
  type PurchaseInvoice,
  type PurchaseLineItem,
  type SaleInvoice,
  type SaleLineItem,
  type ShopProfile,
  type StaffPermissions,
  type StaffRole,
  type StaffUser,
  type StocktakeLineItem,
  type StocktakeRecord,
  type StocktakeType,
  type TreasuryCategory,
  type TreasuryTransaction,
  type TreasuryType,
} from '../types/shop';
import type { ShopBackupPayload } from './shopService';
import { computePartyLedger } from '../lib/partyBalance';
import {
  normalizeChequeInput,
  nextVoucherNumber,
  planChequeTransition,
  sanitizeRestoredCheque,
  type ChequeInput,
} from '../lib/cheques';
import { normalizeInvoiceNumberKey } from '../lib/invoiceNumbers';
import { assertNotReadOnly } from '../lib/readOnlyGuard';
import { sanitizeSupportPhone } from '../lib/supportContact';
import {
  duplicateBarcodeErrorMessage,
  findDuplicateBarcodeItem,
} from '../lib/barcodeUtils';
import {
  assertCancelDoesNotCreateFractionalStock,
  assertResultingStockQty,
  assertUnitQty,
} from '../lib/qtyRules';
import {
  assertOrResolvePieceMigration,
  buildMigrationAdjustmentRecords,
  makeBranchMigrationKey,
  makeItemMigrationKey,
  resolveRestoredItemFieldFromMain,
  type PieceMigrationApproval,
} from '../lib/backupMigration';
import {
  isConcreteBranchId,
  MAIN_BRANCH_ID,
  makeBranchStockDocId,
  getActiveWriteBranchSelection,
  resolveWriteBranchId,
} from '../lib/branches';

export const LOCAL_OFFLINE_UID = 'local_offline_shop';
// ---------- Shared write-time validation (also used by shopService) ----------
// Validation runs on write only; loading legacy records is never blocked.
export const MAX_UNIT_PRICE = 10_000_000;

export function normalizeDuplicateNameKey(name: string): string {
  return (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function assertValidUnitPrice(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} لا يمكن أن يكون سالباً.`);
  }
  if (value > MAX_UNIT_PRICE) {
    throw new Error(`${label} (${value}) يتجاوز الحد الأقصى المسموح (${MAX_UNIT_PRICE}).`);
  }
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
    throw new Error(`${label} يجب ألا يتجاوز منزلتين عشريتين.`);
  }
}

export function assertValidStockQty(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} لا يمكن أن تكون سالبة.`);
  }
  if (Math.abs(value * 1000 - Math.round(value * 1000)) > 1e-6) {
    throw new Error(`${label} يجب ألا تتجاوز ثلاث منازل عشرية.`);
  }
}

export function assertInvoiceDateNotFuture(
  dateStr: string | undefined,
  label = 'تاريخ الفاتورة',
): void {
  if (!dateStr) return;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) throw new Error(`${label} غير صالح. يرجى إدخال تاريخ صحيح.`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
    throw new Error(`${label} غير صالح. يرجى إدخال تاريخ صحيح.`);
  }
  if (dateStr.trim() > todayDateStr()) {
    throw new Error(`${label} (${dateStr.trim()}) لا يمكن أن يكون في المستقبل.`);
  }
}

export function assertPaidAmountWithinTotal(
  paymentMethod: PaymentMethod,
  paidAmount: number,
  total: number,
): void {
  if (!Number.isFinite(paidAmount) || paidAmount < 0) {
    throw new Error('المبلغ المدفوع لا يمكن أن يكون سالباً.');
  }
  // A credit deposit larger than the invoice total must never be silently
  // capped to the total: reject it so the excess is handled explicitly.
  if (paymentMethod === 'آجل' && roundMoney(paidAmount) > roundMoney(total) + 0.005) {
    throw new Error(
      `المبلغ المدفوع/المقدم (${roundMoney(paidAmount)}) أكبر من إجمالي الفاتورة (${roundMoney(total)}). يرجى تصحيح المبلغ؛ لا يتم قصّ الزيادة تلقائياً.`,
    );
  }
}

export function assertCollectionWithinRemaining(
  amount: number,
  remaining: number,
  label: string,
): number {
  const clean = roundMoney(amount);
  if (!Number.isFinite(clean) || clean <= 0) {
    throw new Error(`يجب أن يكون ${label} أكبر من صفر.`);
  }
  if (clean > roundMoney(remaining) + 0.005) {
    throw new Error(
      `${label} (${clean}) أكبر من المتبقي على الفاتورة (${roundMoney(remaining)}). لا يمكن تحصيل/سداد مبلغ أكبر من المتبقي.`,
    );
  }
  return clean;
}

export interface PartySettlementAllocation {
  invoiceId: string;
  amount: number;
  newPaidAmount: number;
  newStatus: 'مكتملة' | 'آجل';
}

/**
 * Plans a customers/suppliers-screen settlement against the party's open
 * invoices (oldest first) so invoice paidAmount/remaining stays the single
 * source of truth. Throws (Arabic) when the amount exceeds what the party
 * actually owes / is owed, instead of recording an over-collection that a
 * second collection from the invoice screen could then duplicate.
 */
export function planPartySettlement(params: {
  party: PartyAccount;
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  amount: number;
  isCollect: boolean;
  /** Settlement currency: only invoices in this currency may be allocated. */
  currency?: string;
  /** Settlement branch: only invoices of this branch may be allocated. */
  branchId?: string;
  shopCurrency?: string;
  parties?: PartyAccount[];
}): { allocations: PartySettlementAllocation[]; allocatedAmount: number; outstanding: number } {
  const amount = roundMoney(params.amount);
  // Scoped ledger: a settlement in one currency/branch must never close
  // invoices of another at face value, and a shared party name must not
  // let the same name-only invoice be collected under two parties.
  const ledger = computePartyLedger(params.party, params.sales, params.purchases, params.treasury, {
    currency: params.currency,
    branchId: params.branchId,
    shopCurrency: params.shopCurrency || params.currency,
    parties: params.parties,
  });
  const outstanding = roundMoney(
    params.isCollect ? ledger.receivableBalance : ledger.payableBalance,
  );
  if (amount > outstanding + 0.005) {
    throw new Error(
      params.isCollect
        ? `مبلغ التحصيل (${amount}) أكبر من المستحق على «${params.party.name}» (${outstanding}) بعملة التسوية وفي فرعها. لا يمكن تحصيل مبلغ أكبر من المتبقي، ولا تُقفل فواتير عملة أو فرع آخر بهذه التسوية.`
        : `مبلغ السداد (${amount}) أكبر من المستحق لـ«${params.party.name}» (${outstanding}) بعملة التسوية وفي فرعها. لا يمكن سداد مبلغ أكبر من المتبقي، ولا تُقفل فواتير عملة أو فرع آخر بهذه التسوية.`,
    );
  }
  const allDocs = params.isCollect ? params.sales : params.purchases;
  const netRemaining = (inv: SaleInvoice | PurchaseInvoice) =>
    roundMoney(inv.total - returnedTotalAbs(inv.id, allDocs) - inv.paidAmount);
  const invoices = (params.isCollect ? ledger.matchingSales : ledger.matchingPurchases)
    .filter((inv) => !inv.isReturn && netRemaining(inv) > 0.005)
    .sort(
      (a, b) =>
        (a.invoiceDate || '').localeCompare(b.invoiceDate || '') || a.id.localeCompare(b.id),
    );
  const allocations: PartySettlementAllocation[] = [];
  let left = amount;
  for (const inv of invoices) {
    if (left <= 0.005) break;
    const remaining = netRemaining(inv);
    const take = roundMoney(Math.min(left, remaining));
    if (take <= 0) continue;
    const newPaidAmount = roundMoney(inv.paidAmount + take);
    allocations.push({
      invoiceId: inv.id,
      amount: take,
      newPaidAmount,
      newStatus: newPaidAmount >= roundMoney(inv.total - returnedTotalAbs(inv.id, allDocs)) - 0.005 ? 'مكتملة' : 'آجل',
    });
    left = roundMoney(left - take);
  }
  return { allocations, allocatedAmount: roundMoney(amount - left), outstanding };
}

const LOCAL_MODE_KEY = 'mersaa_local_offline_mode';
export const LOCAL_DB_KEY = 'mersaa_offline_db_v1';
export const LOCAL_COUNTERS_KEY = 'mersaa_invoice_counters_v1';
const LOCAL_BRANCHES_KEY_NAME = 'mersaa_local_branches_v1';
const LEGACY_LOCAL_BRANCH_STOCK_KEY = 'mersaa_local_branch_stock_v1';

interface LocalInvoiceCounters {
  nextSaleSeq: number;
  nextPurchaseSeq: number;
}

function sanitizeSeq(raw: unknown): number {
  const n = Math.round(Number(raw) || 0);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(10_000_000, n);
}

function parseInvoiceSeqNumber(prefix: 'INV' | 'PUR', invoiceNumber?: string): number {
  if (!invoiceNumber) return 0;
  const match = new RegExp(`^${prefix}-(\\d+)$`, 'i').exec(invoiceNumber.trim());
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isSafeInteger(n) && n > 0 && n <= 10_000_000 ? n : 0;
}

function computeNextSeqFromRecords(
  prefix: 'INV' | 'PUR',
  records: ReadonlyArray<{ invoiceNumber?: string }>,
): number {
  let maxSeq = 0;
  for (const r of records) {
    const n = parseInvoiceSeqNumber(prefix, r.invoiceNumber);
    if (n > maxSeq) maxSeq = n;
  }
  return maxSeq + 1;
}

function readDurableCounters(): LocalInvoiceCounters {
  try {
    const raw = localStorage.getItem(LOCAL_COUNTERS_KEY);
    if (!raw) return { nextSaleSeq: 1, nextPurchaseSeq: 1 };
    const parsed = JSON.parse(raw) as Partial<LocalInvoiceCounters>;
    return {
      nextSaleSeq: sanitizeSeq(parsed.nextSaleSeq),
      nextPurchaseSeq: sanitizeSeq(parsed.nextPurchaseSeq),
    };
  } catch {
    return { nextSaleSeq: 1, nextPurchaseSeq: 1 };
  }
}

export function writeDurableCounters(counters: LocalInvoiceCounters): void {
  const next: LocalInvoiceCounters = {
    nextSaleSeq: sanitizeSeq(counters.nextSaleSeq),
    nextPurchaseSeq: sanitizeSeq(counters.nextPurchaseSeq),
  };
  try {
    const serialized = JSON.stringify(next);
    localStorage.setItem(LOCAL_COUNTERS_KEY, serialized);
    if (localStorage.getItem(LOCAL_COUNTERS_KEY) !== serialized) {
      throw new Error('لم يطابق العداد المحفوظ القيمة المكتوبة.');
    }
  } catch (err) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(`تعذّر حفظ عداد ترقيم الفواتير محلياً.${detail}`);
  }
}

/**
 * Reserve the next seq from this device's durable counter (cloud-offline /
 * branch fallback numbering). Monotonic per device, so a tagged number
 * INV-<branch>-<device>-<seq> cannot repeat on this device.
 */
export function allocateOfflineSeq(kind: 'sale' | 'purchase'): number {
  const counters = readDurableCounters();
  const seq = kind === 'sale' ? counters.nextSaleSeq : counters.nextPurchaseSeq;
  writeDurableCounters(
    kind === 'sale'
      ? { ...counters, nextSaleSeq: seq + 1 }
      : { ...counters, nextPurchaseSeq: seq + 1 },
  );
  return seq;
}

function resolveMonotonicCounters(
  state: Pick<LocalDbState, 'shop' | 'sales' | 'purchases'>,
): LocalInvoiceCounters {
  const durable = readDurableCounters();
  return {
    nextSaleSeq: Math.max(
      sanitizeSeq(state.shop.nextSaleSeq),
      durable.nextSaleSeq,
      computeNextSeqFromRecords('INV', state.sales),
    ),
    nextPurchaseSeq: Math.max(
      sanitizeSeq(state.shop.nextPurchaseSeq),
      durable.nextPurchaseSeq,
      computeNextSeqFromRecords('PUR', state.purchases),
    ),
  };
}

export function isLocalOfflineUid(uid: string): boolean {
  return uid === LOCAL_OFFLINE_UID;
}

export function isLocalOfflineModeEnabled(): boolean {
  try {
    return localStorage.getItem(LOCAL_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setLocalOfflineModeEnabled(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(LOCAL_MODE_KEY, '1');
    } else {
      localStorage.removeItem(LOCAL_MODE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

interface LocalDbState {
  shop: ShopProfile;
  items: FishItem[];
  branchStock: BranchStockEntry[];
  parties: PartyAccount[];
  stocktakes: StocktakeRecord[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  cheques: ChequeRecord[];
  staff: StaffUser[];
  auditLogs: AuditLogEntry[];
  closings: ClosingRecord[];
}

function nowTs(): Timestamp {
  return Timestamp.fromMillis(Date.now());
}

function buildDefaultOwnerAdmin(ts: Timestamp): StaffUser {
  return {
    id: DEFAULT_OWNER_ADMIN_ID,
    ownerId: LOCAL_OFFLINE_UID,
    name: 'المدير العام',
    role: 'مدير',
    pinHash: '',
    hasPin: false,
    active: true,
    isOwnerAdmin: true,
    permissions: { ...DEFAULT_ADMIN_PERMISSIONS },
    createdAt: ts,
    updatedAt: ts,
  };
}

function defaultState(): LocalDbState {
  const ts = nowTs();
  return {
    shop: {
      ownerId: LOCAL_OFFLINE_UID,
      shopName: 'نشار',
      currency: 'ج.م',
      businessType: 'general',
      phone: '',
      address: '',
      nextSaleSeq: 1,
      nextPurchaseSeq: 1,
      idleLockMinutes: 5,
      onboardingCompleted: false,
      market: 'EG',
      taxEnabled: true, // matches EG preset; wizard market choice overwrites
      taxRate: 14,
      taxInclusive: true,
      taxRegistrationNumber: '',
      foodCostAlertPercent: 35,
      foodCostMethod: 'lastPurchase',
      requireOpenShift: false,
      createdAt: ts,
      updatedAt: ts,
    },
    items: [],
    branchStock: [],
    parties: [],
    stocktakes: [],
    sales: [],
    purchases: [],
    treasury: [],
    cheques: [],
    staff: [buildDefaultOwnerAdmin(ts)],
    auditLogs: [],
    closings: [],
  };
}

function reviveTimestamps<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => reviveTimestamps(item)) as unknown as T;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.__tsMillis === 'number') {
    return Timestamp.fromMillis(obj.__tsMillis) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = reviveTimestamps(v);
  }
  return out as T;
}

function serializeTimestamps<T>(value: T): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Timestamp) {
    return { __tsMillis: value.toMillis() };
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeTimestamps(item));
  }
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = serializeTimestamps(v);
    }
  }
  return out;
}

function readLegacyBranchStockOnce(): BranchStockEntry[] {
  try {
    const raw = localStorage.getItem(LEGACY_LOCAL_BRANCH_STOCK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as BranchStockEntry[]) : [];
  } catch {
    return [];
  }
}

function getLocalBranchStockQty(
  state: LocalDbState,
  branchId: string,
  item: FishItem,
): number {
  const docId = makeBranchStockDocId(branchId, item.id);
  const entry = state.branchStock.find(
    (e) => e.id === docId || (e.branchId === branchId && e.itemId === item.id),
  );
  if (entry && Number.isFinite(entry.stockQty)) {
    return roundQty(entry.stockQty);
  }
  return branchId === MAIN_BRANCH_ID ? roundQty(item.stockQty) : 0;
}

function setLocalBranchStockQty(
  state: LocalDbState,
  branchId: string,
  item: FishItem,
  newQty: number,
  ts: Timestamp,
): void {
  const cleanQty = roundQty(Math.max(0, newQty));
  const docId = makeBranchStockDocId(branchId, item.id);
  const entry: BranchStockEntry = {
    id: docId,
    ownerId: LOCAL_OFFLINE_UID,
    branchId,
    itemId: item.id,
    itemName: item.name.slice(0, 100),
    unit: item.unit,
    stockQty: cleanQty,
    minStock: Math.max(0, Number(item.minStock) || 0),
  };
  const idx = state.branchStock.findIndex(
    (e) => e.id === docId || (e.branchId === branchId && e.itemId === item.id),
  );
  if (idx >= 0) {
    state.branchStock = state.branchStock.map((e, i) => (i === idx ? entry : e));
  } else {
    state.branchStock = [...state.branchStock, entry];
  }
  if (branchId === MAIN_BRANCH_ID) {
    state.items = state.items.map((it) =>
      it.id === item.id ? { ...it, stockQty: cleanQty, updatedAt: ts } : it,
    );
  }
}

function loadState(): LocalDbState {
  try {
    const raw = localStorage.getItem(LOCAL_DB_KEY);
    if (!raw) {
      const fresh = defaultState();
      const counters = resolveMonotonicCounters(fresh);
      fresh.shop = {
        ...fresh.shop,
        nextSaleSeq: counters.nextSaleSeq,
        nextPurchaseSeq: counters.nextPurchaseSeq,
      };
      saveState(fresh, false);
      return fresh;
    }
    const parsed = reviveTimestamps(JSON.parse(raw)) as Partial<LocalDbState>;
    const fresh = defaultState();
    const hasEmbeddedBranchStock = Array.isArray(parsed.branchStock);
    const state: LocalDbState = {
      shop: parsed.shop || fresh.shop,
      items: Array.isArray(parsed.items) ? parsed.items : [],
      branchStock: hasEmbeddedBranchStock
        ? parsed.branchStock!
        : readLegacyBranchStockOnce(),
      parties: Array.isArray(parsed.parties) ? parsed.parties : [],
      stocktakes: Array.isArray(parsed.stocktakes) ? parsed.stocktakes : [],
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
      treasury: Array.isArray(parsed.treasury) ? parsed.treasury : [],
      cheques: Array.isArray(parsed.cheques) ? parsed.cheques : [],
      staff: Array.isArray(parsed.staff) ? parsed.staff : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      closings: Array.isArray(parsed.closings) ? parsed.closings : [],
    };
    const backfilled = applyLocalCurrencyBackfill(state);
    const resolvedCounters = resolveMonotonicCounters(state);
    const seqRepaired =
      state.shop.nextSaleSeq !== resolvedCounters.nextSaleSeq ||
      state.shop.nextPurchaseSeq !== resolvedCounters.nextPurchaseSeq;
    if (seqRepaired) {
      state.shop = {
        ...state.shop,
        nextSaleSeq: resolvedCounters.nextSaleSeq,
        nextPurchaseSeq: resolvedCounters.nextPurchaseSeq,
      };
    }
    if (backfilled > 0 || seqRepaired || (!hasEmbeddedBranchStock && state.branchStock.length > 0)) {
      saveState(state, false);
    }
    return state;
  } catch (err) {
    // Existing data that cannot be read must fail loud and stay untouched:
    // returning a fresh default here let the next save silently wipe the
    // whole shop (sales, counter, everything).
    if (err instanceof Error && err.message.startsWith('تعذّر')) throw err;
    throw new Error('تعذّرت قراءة البيانات المحلية المحفوظة، ولم يتم حذف أي شيء. أعد فتح التطبيق، وإن تكرر الخطأ استعد نسخة احتياطية.');
  }
}

function applyLocalCurrencyBackfill(
  state: LocalDbState,
  shopSnapshot?: ShopIdentitySnapshot | null,
): number {
  const effectiveShop: ShopIdentitySnapshot = {
    shopName: shopSnapshot?.shopName ?? state.shop.shopName,
    phone: shopSnapshot?.phone ?? state.shop.phone,
    address: shopSnapshot?.address ?? state.shop.address,
    taxRegistrationNumber: shopSnapshot?.taxRegistrationNumber ?? state.shop.taxRegistrationNumber,
    marketTaxNumbers: shopSnapshot?.marketTaxNumbers ?? state.shop.marketTaxNumbers,
    currency: shopSnapshot?.currency ?? state.shop.currency,
    market: shopSnapshot?.market ?? state.shop.market,
  };
  const cur = (effectiveShop.currency || '').trim() || 'ج.م';
  const mkt = effectiveShop.market;
  const fallbackMkt: MarketCode = mkt || (cur === 'ر.س' ? 'SA' : 'EG');
  const knownTaxByMarket = collectMarketTaxNumbersFromSales(state.sales, fallbackMkt);
  let updated = 0;

  const saleCurrencyMap = new Map<string, string>();
  for (let i = 0; i < state.sales.length; i++) {
    const inv = state.sales[i];
    const snap = inferLegacyInvoiceSnapshot(inv, cur, mkt);
    const resolvedCur =
      snap
        ? clampStr(snap.currency, SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م'
        : clampStr(inv.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) || cur;
    const resolvedMkt = snap?.market && !inv.market ? snap.market : inv.market;
    saleCurrencyMap.set(inv.id, resolvedCur);

    const sellerPatch = inferLegacySellerSnapshot(
      inv,
      effectiveShop,
      resolvedCur,
      resolvedMkt,
      knownTaxByMarket,
    );
    if (!snap && !sellerPatch) continue;
    state.sales[i] = {
      ...inv,
      ...(snap
        ? {
            currency: resolvedCur,
            ...(snap.market && !inv.market ? { market: snap.market } : {}),
          }
        : {}),
      ...(sellerPatch || {}),
    };
    updated++;
  }

  const purchaseCurrencyMap = new Map<string, string>();
  for (let i = 0; i < state.purchases.length; i++) {
    const inv = state.purchases[i];
    const snap = inferLegacyInvoiceSnapshot(inv, cur, mkt);
    const resolvedCur =
      snap
        ? clampStr(snap.currency, SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م'
        : clampStr(inv.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) || cur;
    purchaseCurrencyMap.set(inv.id, resolvedCur);
    if (!snap) continue;
    state.purchases[i] = {
      ...inv,
      currency: resolvedCur,
      ...(snap.market && !inv.market ? { market: snap.market } : {}),
    };
    updated++;
  }

  for (let i = 0; i < state.treasury.length; i++) {
    const tx = state.treasury[i];
    if (typeof tx.currency === 'string' && tx.currency.trim().length > 0) continue;
    const txCur =
      clampStr(
        resolveTreasuryCurrency(tx, saleCurrencyMap, purchaseCurrencyMap, cur),
        SCHEMA_LIMITS.CURRENCY_MAX,
      ) || 'ج.م';
    state.treasury[i] = {
      ...tx,
      currency: txCur,
    };
    updated++;
  }

  return updated;
}

export function backfillLocalLegacyInvoiceCurrencies(
  shopSnapshot?: ShopIdentitySnapshot | null,
): number {
  const state = loadState();
  const updated = applyLocalCurrencyBackfill(state, shopSnapshot);
  if (updated > 0) {
    saveState(state);
  }
  return updated;
}

const listeners = new Set<(state: LocalDbState) => void>();

function notifyListeners(state: LocalDbState): void {
  listeners.forEach((cb) => cb(state));
}

export function notifyLocalDbState(state: LocalDbState): void {
  notifyListeners(state);
}

export function notifyLocalDbFromStorage(): void {
  try {
    const raw = localStorage.getItem(LOCAL_DB_KEY);
    if (!raw) return;
    const parsed = reviveTimestamps(JSON.parse(raw)) as Partial<LocalDbState>;
    const fresh = defaultState();
    notifyListeners({
      shop: parsed.shop || fresh.shop,
      items: Array.isArray(parsed.items) ? parsed.items : [],
      branchStock: Array.isArray(parsed.branchStock) ? parsed.branchStock : [],
      parties: Array.isArray(parsed.parties) ? parsed.parties : [],
      stocktakes: Array.isArray(parsed.stocktakes) ? parsed.stocktakes : [],
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
      treasury: Array.isArray(parsed.treasury) ? parsed.treasury : [],
      cheques: Array.isArray(parsed.cheques) ? parsed.cheques : [],
      staff: Array.isArray(parsed.staff) ? parsed.staff : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      closings: Array.isArray(parsed.closings) ? parsed.closings : [],
    });
  } catch {
    // Keep silent during rollback notifications so caller's error stays primary.
  }
}

export function serializeLocalDbState(state: LocalDbState): string {
  return JSON.stringify(serializeTimestamps(state));
}

function peekLocalState(): LocalDbState {
  const raw = localStorage.getItem(LOCAL_DB_KEY);
  const fresh = defaultState();
  if (!raw) return fresh;
  try {
    const parsed = reviveTimestamps(JSON.parse(raw)) as Partial<LocalDbState>;
    return {
      shop: parsed.shop || fresh.shop,
      items: Array.isArray(parsed.items) ? parsed.items : [],
      branchStock: Array.isArray(parsed.branchStock)
        ? parsed.branchStock
        : readLegacyBranchStockOnce(),
      parties: Array.isArray(parsed.parties) ? parsed.parties : [],
      stocktakes: Array.isArray(parsed.stocktakes) ? parsed.stocktakes : [],
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
      treasury: Array.isArray(parsed.treasury) ? parsed.treasury : [],
      cheques: Array.isArray(parsed.cheques) ? parsed.cheques : [],
      staff: Array.isArray(parsed.staff) ? parsed.staff : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      closings: Array.isArray(parsed.closings) ? parsed.closings : [],
    };
  } catch {
    throw new Error('تعذّرت قراءة البيانات المحلية المحفوظة، ولم يتم حذف أي شيء. أعد فتح التطبيق، وإن تكرر الخطأ استعد نسخة احتياطية.');
  }
}

export function applyMonotonicCounters(
  state: LocalDbState,
  allowCounterReset?: boolean,
): { nextState: LocalDbState; counters: LocalInvoiceCounters } {
  const counters = allowCounterReset
    ? { nextSaleSeq: sanitizeSeq(state.shop.nextSaleSeq), nextPurchaseSeq: sanitizeSeq(state.shop.nextPurchaseSeq) }
    : resolveMonotonicCounters(state);
  const nextState =
    state.shop.nextSaleSeq !== counters.nextSaleSeq || state.shop.nextPurchaseSeq !== counters.nextPurchaseSeq
      ? { ...state, shop: { ...state.shop, ...counters } }
      : state;
  return { nextState, counters };
}

function saveState(state: LocalDbState, emit = true, opts?: { allowCounterReset?: boolean }): void {
  const { nextState, counters } = applyMonotonicCounters(state, opts?.allowCounterReset);
  try {
    const raw = JSON.stringify(serializeTimestamps(nextState));
    localStorage.setItem(LOCAL_DB_KEY, raw);
    journalStorage('save', LOCAL_DB_KEY, raw);
    if (localStorage.getItem(LOCAL_DB_KEY) !== raw) {
      throw new Error('لم تطابق البيانات المحفوظة ما تم إرساله.');
    }
  } catch (err) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(`تعذّر حفظ البيانات محلياً على هذا الجهاز. يرجى التحقق من مساحة التخزين وإعادة المحاولة.${detail}`);
  }
  const prev = readDurableCounters();
  if (opts?.allowCounterReset || counters.nextSaleSeq > prev.nextSaleSeq || counters.nextPurchaseSeq > prev.nextPurchaseSeq) {
    writeDurableCounters(counters);
  }
  if (emit) notifyListeners(nextState);
}

export function readLocalBranchStockEntries(): BranchStockEntry[] {
  return loadState().branchStock;
}

export function subscribeLocalBranchStockEntries(
  onData: (entries: BranchStockEntry[]) => void,
): () => void {
  return subscribeLocal((s) => s.branchStock, onData);
}

export function setLocalBranchStockEntry(params: {
  branchId: string;
  item: Pick<FishItem, 'id' | 'name' | 'unit' | 'minStock'>;
  stockQty: number;
}): void {
  assertNotReadOnly();
  const safeBranchId = resolveWriteBranchId(params.branchId);
  const safeQty = Math.max(0, Math.min(1_000_000, roundQty(Number(params.stockQty) || 0)));
  const state = loadState();
  const ts = nowTs();
  const fullItem = state.items.find((i) => i.id === params.item.id);
  const docId = makeBranchStockDocId(safeBranchId, params.item.id);
  const entry: BranchStockEntry = {
    id: docId,
    ownerId: LOCAL_OFFLINE_UID,
    branchId: safeBranchId,
    itemId: params.item.id,
    itemName: (fullItem?.name || params.item.name).slice(0, 100),
    unit: (fullItem?.unit || params.item.unit) as FishUnit,
    stockQty: safeQty,
    minStock: Math.max(0, Number(fullItem?.minStock ?? params.item.minStock) || 0),
  };
  const idx = state.branchStock.findIndex(
    (e) => e.id === docId || (e.branchId === safeBranchId && e.itemId === params.item.id),
  );
  if (idx >= 0) {
    state.branchStock = state.branchStock.map((e, i) => (i === idx ? entry : e));
  } else {
    state.branchStock = [...state.branchStock, entry];
  }
  if (safeBranchId === MAIN_BRANCH_ID && fullItem) {
    state.items = state.items.map((it) =>
      it.id === fullItem.id ? { ...it, stockQty: safeQty, updatedAt: ts } : it,
    );
  }
  saveState(state);
}

export function syncLocalMainBranchStock(items: FishItem[]): void {
  if (items.length === 0) return;
  const state = loadState();
  const map = new Map(state.branchStock.map((e) => [e.id, e]));
  let changed = false;
  for (const item of items) {
    const id = makeBranchStockDocId(MAIN_BRANCH_ID, item.id);
    const nextEntry: BranchStockEntry = {
      id,
      ownerId: LOCAL_OFFLINE_UID,
      branchId: MAIN_BRANCH_ID,
      itemId: item.id,
      itemName: item.name.slice(0, 100),
      unit: item.unit,
      stockQty: Math.max(0, roundQty(Number(item.stockQty) || 0)),
      minStock: Math.max(0, Number(item.minStock) || 0),
    };
    const prev = map.get(id);
    if (
      !prev ||
      prev.stockQty !== nextEntry.stockQty ||
      prev.itemName !== nextEntry.itemName ||
      prev.unit !== nextEntry.unit ||
      prev.minStock !== nextEntry.minStock
    ) {
      map.set(id, nextEntry);
      changed = true;
    }
  }
  if (changed) {
    state.branchStock = Array.from(map.values());
    saveState(state);
  }
}

export function restoreLocalBranchStockDelta(
  branchId: string,
  addByItemId: Map<string, number>,
): void {
  if (addByItemId.size === 0) return;
  const safeBranchId = resolveWriteBranchId(branchId);
  const state = loadState();
  const ts = nowTs();
  for (const [itemId, add] of addByItemId.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item || !Number.isFinite(add) || add <= 0) continue;
    const prevQty = getLocalBranchStockQty(state, safeBranchId, item);
    setLocalBranchStockQty(state, safeBranchId, item, roundQty(prevQty + add), ts);
  }
  saveState(state);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === LOCAL_DB_KEY) {
      notifyListeners(loadState());
    }
  });
}

function subscribeLocal<T>(selector: (state: LocalDbState) => T, onData: (val: T) => void): () => void {
  onData(selector(loadState()));
  const handler = (state: LocalDbState) => {
    onData(selector(state));
  };
  listeners.add(handler);
  return () => {
    listeners.delete(handler);
  };
}

export function ensureLocalShopProfile(): ShopProfile {
  return loadState().shop;
}

export function ensureLocalDefaultOwnerAdmin(): StaffUser {
  const state = loadState();
  const existing = state.staff.find((u) => u.id === DEFAULT_OWNER_ADMIN_ID || u.isOwnerAdmin);
  if (existing) return existing;
  const admin = buildDefaultOwnerAdmin(nowTs());
  state.staff = [admin, ...state.staff];
  saveState(state);
  return admin;
}

export function logLocalAuditEvent(params: {
  actor?: AuditActor;
  action: AuditActionType;
  entityType: AuditEntityType;
  entityId: string;
  entityLabel: string;
  details: string;
  branchId?: string;
}): void {
  const state = loadState();
  pushLocalAuditLog(state, nowTs(), params);
  saveState(state);
}

function pushLocalAuditLog(
  state: LocalDbState,
  ts: Timestamp,
  params: {
    actor?: AuditActor;
    action: AuditActionType;
    entityType: AuditEntityType;
    entityId: string;
    entityLabel: string;
    details: string;
    branchId?: string;
  },
): void {
  const actorId = clampStr(params.actor?.id || 'owner', 128) || 'owner';
  const actorName = clampStr(params.actor?.name || 'المدير العام', SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام';
  const actorRole = clampStr(params.actor?.role || 'مدير', 30) || 'مدير';
  const entityLabel = clampStr(params.entityLabel || 'سجل', SCHEMA_LIMITS.AUDIT_LABEL_MAX) || 'سجل';
  const details = clampStr(params.details || params.action, SCHEMA_LIMITS.AUDIT_DETAILS_MAX) || params.action;
  const activeSelection = getActiveWriteBranchSelection();
  const cleanBranchId =
    params.branchId && isConcreteBranchId(params.branchId)
      ? params.branchId
      : isConcreteBranchId(activeSelection)
        ? activeSelection
        : MAIN_BRANCH_ID;

  state.auditLogs.push({
    id: generateId('aud'),
    ownerId: LOCAL_OFFLINE_UID,
    branchId: cleanBranchId,
    actorId,
    actorName,
    actorRole,
    action: params.action,
    entityType: params.entityType,
    entityId: clampStr(params.entityId || '', 128),
    entityLabel,
    details,
    eventDate: todayDateStr(),
    createdAt: ts,
  });
}

export function updateLocalShopProfile(
  updates: {
    shopName?: string;
    currency?: string;
    phone?: string;
    address?: string;
    idleLockMinutes?: number;
    onboardingCompleted?: boolean;
    market?: MarketCode;
    businessType?: BusinessType;
    taxEnabled?: boolean;
    taxRate?: number;
    taxInclusive?: boolean;
    taxRegistrationNumber?: string;
    marketTaxNumbers?: Partial<Record<MarketCode, string>>;
    foodCostAlertPercent?: number;
    foodCostMethod?: FoodCostMethod;
    requireOpenShift?: boolean;
    maxDiscountWithoutPin?: number;
    printPaperSize?: PrintPaperSize;
    logoUrl?: string;
    showKitchenPreview?: boolean;
    showMenuQrOnInvoice?: boolean;
    invoiceFooterMessage?: string;
    supportPhone?: string;
    deliveryPlatforms?: DeliveryPlatform[];
    etaEnabled?: boolean;
    etaEnvironment?: 'preprod' | 'prod';
    etaActivityCode?: string;
    etaBranchId?: string;
    etaDocumentTypeVersion?: '0.9' | '1.0';
    etaDefaultItemType?: 'EGS' | 'GS1';
    etaDefaultItemCode?: string;
    etaIssuerGovernorate?: string;
    etaIssuerRegionCity?: string;
    etaIssuerStreet?: string;
    etaIssuerBuildingNumber?: string;
  },
  actor?: AuditActor,
  options?: { skipAudit?: boolean },
): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const prevShop = state.shop;
  const prevMarket: MarketCode = prevShop.market || (prevShop.currency === 'ر.س' ? 'SA' : 'EG');
  const nextCurrency =
    updates.currency !== undefined
      ? clampStr(updates.currency, SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م'
      : prevShop.currency;
  const nextMarket: MarketCode =
    updates.market !== undefined
      ? updates.market
      : prevShop.market && updates.currency === undefined
        ? prevShop.market
        : nextCurrency === 'ر.س'
          ? 'SA'
          : nextCurrency === 'ج.م'
            ? 'EG'
            : prevMarket;
  const nextTaxReg =
    updates.taxRegistrationNumber !== undefined
      ? clampStr(updates.taxRegistrationNumber, SCHEMA_LIMITS.TAX_REG_MAX)
      : prevShop.taxRegistrationNumber || '';

  let nextMarketTaxNumbers = prevShop.marketTaxNumbers;
  if (
    updates.taxRegistrationNumber !== undefined ||
    updates.marketTaxNumbers !== undefined ||
    updates.market !== undefined
  ) {
    const merged = sanitizeMarketTaxNumbers(prevShop.marketTaxNumbers, SCHEMA_LIMITS.TAX_REG_MAX);
    const prevReg = (prevShop.taxRegistrationNumber || '').trim().slice(0, SCHEMA_LIMITS.TAX_REG_MAX);
    if (prevReg && !merged[prevMarket]) {
      merged[prevMarket] = prevReg;
    }
    if (updates.marketTaxNumbers !== undefined) {
      const incomingMap = sanitizeMarketTaxNumbers(updates.marketTaxNumbers, SCHEMA_LIMITS.TAX_REG_MAX);
      for (const code of ['EG', 'SA', 'OTHER'] as const) {
        if (incomingMap[code]) {
          merged[code] = incomingMap[code];
        } else if (Object.prototype.hasOwnProperty.call(updates.marketTaxNumbers, code)) {
          delete merged[code];
        }
      }
    }
    if (updates.taxRegistrationNumber !== undefined) {
      if (nextTaxReg) {
        merged[nextMarket] = nextTaxReg;
      } else {
        delete merged[nextMarket];
      }
    }
    nextMarketTaxNumbers = merged;
  }

  const identityTouched =
    updates.currency !== undefined ||
    updates.market !== undefined ||
    updates.shopName !== undefined ||
    updates.phone !== undefined ||
    updates.address !== undefined ||
    updates.taxRegistrationNumber !== undefined ||
    updates.marketTaxNumbers !== undefined;
  if (identityTouched) {
    applyLocalCurrencyBackfill(state, prevShop);
  }
  const nextShop: ShopProfile = {
    ...state.shop,
    ...(updates.shopName !== undefined
      ? { shopName: clampStr(updates.shopName, SCHEMA_LIMITS.SHOP_NAME_MAX) || 'نشار' }
      : {}),
    ...(updates.currency !== undefined ? { currency: nextCurrency } : {}),
    ...(updates.phone !== undefined ? { phone: clampStr(updates.phone, SCHEMA_LIMITS.PHONE_MAX) } : {}),
    ...(updates.address !== undefined ? { address: clampStr(updates.address, SCHEMA_LIMITS.ADDRESS_MAX) } : {}),
    ...(updates.idleLockMinutes !== undefined
      ? { idleLockMinutes: Math.max(1, Math.min(120, Math.round(Number(updates.idleLockMinutes) || 5))) }
      : {}),
    ...(updates.onboardingCompleted !== undefined
      ? { onboardingCompleted: Boolean(updates.onboardingCompleted) }
      : {}),
    ...(updates.market !== undefined ? { market: updates.market } : {}),
    ...(isValidBusinessType(updates.businessType) ? { businessType: updates.businessType } : {}),
    ...(updates.taxEnabled !== undefined ? { taxEnabled: Boolean(updates.taxEnabled) } : {}),
    ...(updates.taxRate !== undefined
      ? { taxRate: roundMoney(Math.max(0, Math.min(50, Number(updates.taxRate) || 0))) }
      : {}),
    ...(updates.taxInclusive !== undefined ? { taxInclusive: Boolean(updates.taxInclusive) } : {}),
    ...(updates.taxRegistrationNumber !== undefined ? { taxRegistrationNumber: nextTaxReg } : {}),
    ...(nextMarketTaxNumbers !== undefined ? { marketTaxNumbers: nextMarketTaxNumbers } : {}),
    ...(updates.foodCostAlertPercent !== undefined
      ? { foodCostAlertPercent: roundMoney(Math.max(1, Math.min(100, Number(updates.foodCostAlertPercent) || 35))) }
      : {}),
    ...(updates.foodCostMethod !== undefined ? { foodCostMethod: updates.foodCostMethod } : {}),
    ...(updates.requireOpenShift !== undefined ? { requireOpenShift: Boolean(updates.requireOpenShift) } : {}),
    ...(updates.maxDiscountWithoutPin !== undefined
      ? { maxDiscountWithoutPin: roundMoney(Math.max(0, Math.min(100, Number(updates.maxDiscountWithoutPin) || 0))) }
      : {}),
    ...(updates.printPaperSize === '80mm' || updates.printPaperSize === '58mm' || updates.printPaperSize === 'a4'
      ? { printPaperSize: updates.printPaperSize }
      : {}),
    ...(updates.logoUrl !== undefined ? { logoUrl: sanitizeShopLogoUrl(updates.logoUrl) } : {}),
    ...(updates.showKitchenPreview !== undefined ? { showKitchenPreview: Boolean(updates.showKitchenPreview) } : {}),
    ...(updates.showMenuQrOnInvoice !== undefined ? { showMenuQrOnInvoice: Boolean(updates.showMenuQrOnInvoice) } : {}),
    ...(updates.invoiceFooterMessage !== undefined ? { invoiceFooterMessage: sanitizeInvoiceFooterMessage(updates.invoiceFooterMessage) } : {}),
    ...(updates.supportPhone !== undefined ? { supportPhone: sanitizeSupportPhone(updates.supportPhone, updates.market ?? prevShop.market) } : {}),
    ...(updates.deliveryPlatforms !== undefined ? { deliveryPlatforms: sanitizeDeliveryPlatforms(updates.deliveryPlatforms) } : {}),
    ...(updates.etaEnabled !== undefined ? { etaEnabled: Boolean(updates.etaEnabled) } : {}),
    ...(updates.etaEnvironment === 'preprod' || updates.etaEnvironment === 'prod'
      ? { etaEnvironment: updates.etaEnvironment }
      : {}),
    ...(updates.etaActivityCode !== undefined ? { etaActivityCode: clampStr(updates.etaActivityCode, 20) } : {}),
    ...(updates.etaBranchId !== undefined ? { etaBranchId: clampStr(updates.etaBranchId, 20) } : {}),
    ...(updates.etaDocumentTypeVersion === '0.9' || updates.etaDocumentTypeVersion === '1.0'
      ? { etaDocumentTypeVersion: updates.etaDocumentTypeVersion }
      : {}),
    ...(updates.etaDefaultItemType === 'EGS' || updates.etaDefaultItemType === 'GS1'
      ? { etaDefaultItemType: updates.etaDefaultItemType }
      : {}),
    ...(updates.etaDefaultItemCode !== undefined ? { etaDefaultItemCode: clampStr(updates.etaDefaultItemCode, 64) } : {}),
    ...(updates.etaIssuerGovernorate !== undefined ? { etaIssuerGovernorate: clampStr(updates.etaIssuerGovernorate, 60) } : {}),
    ...(updates.etaIssuerRegionCity !== undefined ? { etaIssuerRegionCity: clampStr(updates.etaIssuerRegionCity, 60) } : {}),
    ...(updates.etaIssuerStreet !== undefined ? { etaIssuerStreet: clampStr(updates.etaIssuerStreet, 120) } : {}),
    ...(updates.etaIssuerBuildingNumber !== undefined ? { etaIssuerBuildingNumber: clampStr(updates.etaIssuerBuildingNumber, 30) } : {}),
    updatedAt: ts,
  };

  state.shop = nextShop;
  if (
    identityTouched &&
    (nextTaxReg.trim() || Object.keys(nextShop.marketTaxNumbers || {}).length > 0)
  ) {
    applyLocalCurrencyBackfill(state, nextShop);
  }

  if (!options?.skipAudit) {
    pushLocalAuditLog(state, ts, {
      actor,
      action: 'تعديل',
      entityType: 'النظام',
      entityId: LOCAL_OFFLINE_UID,
      entityLabel: nextShop.shopName,
      details: `تعديل إعدادات المحل (${nextShop.shopName} · العملة: ${nextShop.currency})`,
    });
  }
  saveState(state);
}

/** One-shot read of the whole local DB (for additive local→cloud upload). */
export function readLocalDbSnapshot(): LocalDbState {
  return loadState();
}

export function subscribeLocalShopProfile(onData: (profile: ShopProfile | null) => void): () => void {
  return subscribeLocal((s) => s.shop, onData);
}

export function subscribeLocalItems(onData: (items: FishItem[]) => void): () => void {
  return subscribeLocal(
    (s) => [...s.items].sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    onData,
  );
}

export function subscribeLocalParties(onData: (parties: PartyAccount[]) => void): () => void {
  return subscribeLocal(
    (s) => [...s.parties].sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    onData,
  );
}

export function subscribeLocalStocktakes(onData: (records: StocktakeRecord[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.stocktakes].sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      ),
    onData,
  );
}

export function subscribeLocalSales(onData: (sales: SaleInvoice[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.sales].sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      ),
    onData,
  );
}

export function subscribeLocalPurchases(onData: (purchases: PurchaseInvoice[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.purchases].sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      ),
    onData,
  );
}

export function subscribeLocalTreasury(onData: (txs: TreasuryTransaction[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.treasury].sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      ),
    onData,
  );
}

export function subscribeLocalCheques(onData: (cheques: ChequeRecord[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.cheques].sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      ),
    onData,
  );
}

export function subscribeLocalStaff(onData: (staff: StaffUser[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.staff].sort((a, b) => {
        if (a.isOwnerAdmin !== b.isOwnerAdmin) return a.isOwnerAdmin ? -1 : 1;
        return a.name.localeCompare(b.name, 'ar');
      }),
    onData,
  );
}

export function subscribeLocalAuditLogs(onData: (logs: AuditLogEntry[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.auditLogs].sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      ),
    onData,
  );
}

export function subscribeLocalClosings(onData: (closings: ClosingRecord[]) => void): () => void {
  return subscribeLocal(
    (s) =>
      [...s.closings].sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      ),
    onData,
  );
}

export function saveLocalFishItem(
  input: {
    id?: string;
    name: string;
    category: FishCategory;
    unit: FishUnit;
    buyPrice: number;
    sellPrice: number;
    openingStock?: number;
    stockQty: number;
    minStock: number;
    imageUrl?: string;
    barcode?: string;
    active: boolean;
    itemKind?: ItemKind;
    taxExempt?: boolean;
    showInMenu?: boolean;
    businessType?: BusinessType | null;
    isDemo?: boolean;
    offerPrice?: number;
    offerStartsAt?: string;
    offerEndsAt?: string;
  },
  actor?: AuditActor,
): string {
  assertNotReadOnly();
  const sanitizedName = clampStr(input.name, SCHEMA_LIMITS.ITEM_NAME_MAX);
  if (!sanitizedName) throw new Error('يرجى إدخال اسم الصنف.');

  assertValidUnitPrice(input.buyPrice, 'سعر الشراء');
  assertValidUnitPrice(input.sellPrice, 'سعر البيع');
  assertValidStockQty(input.stockQty, 'كمية المخزون');
  assertUnitQty(input.stockQty, input.unit, 'كمية المخزون', { allowZero: true });
  if (input.openingStock !== undefined) {
    assertValidStockQty(input.openingStock, 'رصيد أول المدة');
    assertUnitQty(input.openingStock, input.unit, 'رصيد أول المدة', { allowZero: true });
  }
  assertValidStockQty(input.minStock, 'الحد الأدنى للمخزون');
  assertUnitQty(input.minStock, input.unit, 'الحد الأدنى للمخزون', { allowZero: true });

  const state = loadState();
  const ts = nowTs();
  const nameKey = normalizeDuplicateNameKey(sanitizedName);
  const prevItem = input.id ? state.items.find((i) => i.id === input.id) : undefined;
  // Legacy duplicates may already exist: only block creating a new duplicate
  // or renaming into one, so editing an old record unchanged still works.
  if (!prevItem || normalizeDuplicateNameKey(prevItem.name) !== nameKey) {
    const dupItem = state.items.find(
      (i) => i.id !== input.id && normalizeDuplicateNameKey(i.name) === nameKey,
    );
    if (dupItem) {
      throw new Error(`يوجد بالفعل صنف بنفس الاسم («${dupItem.name}»). يرجى اختيار اسم مختلف.`);
    }
  }
  const cleanBarcode =
    input.barcode !== undefined ? clampStr(input.barcode, SCHEMA_LIMITS.BARCODE_MAX) : undefined;
  if (cleanBarcode !== undefined && cleanBarcode !== '') {
    const dupBarcode = findDuplicateBarcodeItem(state.items, cleanBarcode, input.id);
    if (dupBarcode) {
      throw new Error(duplicateBarcodeErrorMessage(cleanBarcode, dupBarcode.name));
    }
  }
  const cleanCategory = sanitizeCategory(input.category);
  const cleanStock = roundQty(input.stockQty);
  const cleanOpening = roundQty(
    input.openingStock !== undefined ? input.openingStock : cleanStock,
  );
  const cleanBuy = roundMoney(input.buyPrice);
  const cleanSell = roundMoney(input.sellPrice);
  const cleanMin = roundQty(input.minStock);
  const cleanImageUrl = clampStr(input.imageUrl || '', SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX);
  const itemId = input.id || generateId('fish');
  const shouldClearBusinessType =
    Object.prototype.hasOwnProperty.call(input, 'businessType') && !isValidBusinessType(input.businessType);
  const optionalFields = {
    ...(cleanBarcode !== undefined ? { barcode: cleanBarcode } : {}),
    ...(input.itemKind !== undefined ? { itemKind: input.itemKind } : {}),
    ...(input.taxExempt !== undefined ? { taxExempt: Boolean(input.taxExempt) } : {}),
    ...(input.showInMenu !== undefined ? { showInMenu: Boolean(input.showInMenu) } : {}),
    ...(isValidBusinessType(input.businessType) ? { businessType: input.businessType } : {}),
    ...(input.isDemo !== undefined ? { isDemo: Boolean(input.isDemo) } : {}),
    ...(input.offerPrice !== undefined ? { offerPrice: roundMoney(Math.max(0, Number(input.offerPrice) || 0)) } : {}),
    ...(input.offerStartsAt !== undefined ? { offerStartsAt: /^\d{4}-\d{2}-\d{2}$/.test(input.offerStartsAt) ? input.offerStartsAt : '' } : {}),
    ...(input.offerEndsAt !== undefined ? { offerEndsAt: /^\d{4}-\d{2}-\d{2}$/.test(input.offerEndsAt) ? input.offerEndsAt : '' } : {}),
  };

  if (input.id) {
    const prev = state.items.find((i) => i.id === itemId);
    state.items = state.items.map((item) => {
      if (item.id !== itemId) return item;
      const updated: FishItem = {
        ...item,
        name: sanitizedName,
        category: cleanCategory,
        unit: input.unit,
        buyPrice: cleanBuy,
        sellPrice: cleanSell,
        openingStock: cleanOpening,
        stockQty: cleanStock,
        minStock: cleanMin,
        imageUrl: cleanImageUrl,
        active: Boolean(input.active),
        ...optionalFields,
        updatedAt: ts,
      };
      if (shouldClearBusinessType) {
        delete updated.businessType;
      }
      return updated;
    });

    const changes: string[] = [];
    if (prev) {
      if (prev.name !== sanitizedName) changes.push(`الاسم: ${prev.name} ← ${sanitizedName}`);
      if (prev.buyPrice !== cleanBuy) changes.push(`سعر الشراء: ${prev.buyPrice} ← ${cleanBuy}`);
      if (prev.sellPrice !== cleanSell) changes.push(`سعر البيع: ${prev.sellPrice} ← ${cleanSell}`);
      if (prev.stockQty !== cleanStock) changes.push(`الرصيد: ${prev.stockQty} ← ${cleanStock}`);
      if ((prev.imageUrl || '') !== cleanImageUrl) changes.push(cleanImageUrl ? 'تحديث صورة الصنف' : 'إزالة صورة الصنف');
      if (prev.active !== Boolean(input.active)) changes.push(input.active ? 'تفعيل الصنف' : 'إيقاف الصنف');
    }
    pushLocalAuditLog(state, ts, {
      actor,
      action: 'تعديل',
      entityType: 'صنف',
      entityId: itemId,
      entityLabel: sanitizedName,
      details: changes.length > 0 ? changes.join(' · ') : `تعديل بيانات الصنف "${sanitizedName}"`,
    });
  } else {
    state.items.push({
      id: itemId,
      ownerId: LOCAL_OFFLINE_UID,
      name: sanitizedName,
      category: cleanCategory,
      unit: input.unit,
      buyPrice: cleanBuy,
      sellPrice: cleanSell,
      openingStock: cleanOpening,
      stockQty: cleanStock,
      minStock: cleanMin,
      imageUrl: cleanImageUrl,
      active: Boolean(input.active),
      ...optionalFields,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  saveState(state);
  return itemId;
}

export function batchUpdateLocalItemImages(
  updates: Array<{ itemId: string; imageUrl: string }>,
  actor?: AuditActor,
): number {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const byId = new Map<string, string>();
  for (const u of updates) {
    if (u.itemId) {
      byId.set(u.itemId, clampStr(u.imageUrl || '', SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX));
    }
  }
  let count = 0;
  state.items = state.items.map((item) => {
    const nextUrl = byId.get(item.id);
    if (nextUrl === undefined) return item;
    count += 1;
    return { ...item, imageUrl: nextUrl, updatedAt: ts };
  });
  if (count > 0) {
    pushLocalAuditLog(state, ts, {
      actor,
      action: 'تعديل',
      entityType: 'صنف',
      entityId: 'batch-images',
      entityLabel: `صور الأصناف (${count} صنف)`,
      details: `تعيين صور مشابهة بالذكاء الاصطناعي لـ ${count} صنف`,
    });
    saveState(state);
  }
  return count;
}

/**
 * Pre-validates a local stock increment (item exists + resulting branch
 * balance obeys unit rules) without writing anything. Callers that save
 * other records alongside the stock change must call this first so a
 * rejection leaves no partial trace.
 */
export function assertLocalItemStockIncrement(itemId: string, delta: number, branchId?: string): number {
  const state = loadState();
  const item = state.items.find((i) => i.id === itemId);
  if (!item) throw new Error('الصنف المختار غير موجود بالمخزون.');
  const branch = resolveWriteBranchId(branchId);
  const nextQty = assertResultingStockQty(
    getLocalBranchStockQty(state, branch, item),
    delta,
    item.unit,
    `كمية الصنف «${item.name}»`,
  );
  assertValidStockQty(nextQty, 'كمية المخزون');
  return nextQty;
}

export function incrementLocalItemStock(itemId: string, delta: number, branchId?: string): void {
  const state = loadState();
  const item = state.items.find((i) => i.id === itemId);
  if (!item) throw new Error('الصنف المختار غير موجود بالمخزون.');
  const branch = resolveWriteBranchId(branchId);
  adjustLocalItemStock(itemId, roundQty(getLocalBranchStockQty(state, branch, item) + delta), undefined, { skipAudit: true, branchId: branch });
}

export function adjustLocalItemStock(
  itemId: string,
  newStockQty: number,
  actor?: AuditActor,
  options?: { skipAudit?: boolean; customReason?: string; branchId?: string },
): void {
  assertNotReadOnly();
  assertValidStockQty(newStockQty, 'كمية المخزون');
  const branchId = resolveWriteBranchId(options?.branchId);
  const state = loadState();
  const ts = nowTs();
  const cleanQty = roundQty(newStockQty);
  const prev = state.items.find((i) => i.id === itemId);
  if (!prev) {
    throw new Error('الصنف المختار غير موجود بالمخزون.');
  }
  assertUnitQty(newStockQty, prev.unit, `كمية الصنف «${prev.name}»`, { allowZero: true });
  const prevQty = getLocalBranchStockQty(state, branchId, prev);
  setLocalBranchStockQty(state, branchId, prev, cleanQty, ts);

  if (!options?.skipAudit) {
    pushLocalAuditLog(state, ts, {
      actor,
      branchId,
      action: 'تسوية مخزون',
      entityType: 'صنف',
      entityId: itemId,
      entityLabel: prev.name,
      details:
        options?.customReason ||
        `تسوية سريعة لرصيد المخزون: ${prevQty} ← ${cleanQty} ${prev.unit}`,
    });
  }
  saveState(state);
}

export function deleteLocalFishItem(itemId: string, actor?: AuditActor): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const prev = state.items.find((i) => i.id === itemId);
  state.items = state.items.filter((i) => i.id !== itemId);

  pushLocalAuditLog(state, ts, {
    actor,
    action: 'حذف',
    entityType: 'صنف',
    entityId: itemId,
    entityLabel: prev?.name || 'صنف محذوف',
    details: prev
      ? `حذف الصنف "${prev.name}" (الرصيد وقت الحذف: ${prev.stockQty} ${prev.unit})`
      : 'حذف صنف من القائمة',
  });
  saveState(state);
}

export function saveLocalPartyAccount(
  input: {
    id?: string;
    name: string;
    phone: string;
    type: PartyType;
    accountType: AccountClassification;
    openingBalance: number;
    notes: string;
  },
  actor?: AuditActor,
): string {
  assertNotReadOnly();
  const sanitizedName = clampStr(input.name, SCHEMA_LIMITS.PARTY_NAME_MAX);
  if (!sanitizedName) throw new Error('يرجى إدخال الاسم.');

  if (!Number.isFinite(input.openingBalance) || input.openingBalance < 0) {
    throw new Error('الرصيد الافتتاحي لا يمكن أن يكون سالباً.');
  }
  const state = loadState();
  const ts = nowTs();
  const partyId = input.id || generateId('pty');
  const partyNameKey = normalizeDuplicateNameKey(sanitizedName);
  const prevParty = input.id ? state.parties.find((p) => p.id === input.id) : undefined;
  if (!prevParty || normalizeDuplicateNameKey(prevParty.name) !== partyNameKey) {
    const dupParty = state.parties.find(
      (p) => p.id !== input.id && normalizeDuplicateNameKey(p.name) === partyNameKey,
    );
    if (dupParty) {
      throw new Error(
        `يوجد بالفعل حساب بنفس الاسم («${dupParty.name}» — ${dupParty.type}). يرجى اختيار اسم مختلف أو استخدام الحساب الموجود.`,
      );
    }
  }
  const cleanOpening = roundMoney(input.openingBalance);
  const cleanPhone = clampStr(input.phone, SCHEMA_LIMITS.PHONE_MAX);
  const cleanNotes = clampStr(input.notes, SCHEMA_LIMITS.NOTES_MAX);

  if (input.id) {
    const prev = state.parties.find((p) => p.id === partyId);
    state.parties = state.parties.map((p) =>
      p.id === partyId
        ? {
            ...p,
            name: sanitizedName,
            phone: cleanPhone,
            type: input.type,
            accountType: input.accountType,
            openingBalance: cleanOpening,
            notes: cleanNotes,
            updatedAt: ts,
          }
        : p,
    );

    const changes: string[] = [];
    if (prev) {
      if (prev.name !== sanitizedName) changes.push(`الاسم: ${prev.name} ← ${sanitizedName}`);
      if (prev.type !== input.type) changes.push(`النوع: ${prev.type} ← ${input.type}`);
      if (prev.accountType !== input.accountType) changes.push(`التصنيف: ${prev.accountType} ← ${input.accountType}`);
      if (prev.openingBalance !== cleanOpening) changes.push(`أول المدة: ${prev.openingBalance} ← ${cleanOpening}`);
    }
    pushLocalAuditLog(state, ts, {
      actor,
      action: 'تعديل',
      entityType: 'عميل/مورد',
      entityId: partyId,
      entityLabel: sanitizedName,
      details: changes.length > 0 ? changes.join(' · ') : `تعديل بيانات الحساب "${sanitizedName}"`,
    });
  } else {
    state.parties.push({
      id: partyId,
      ownerId: LOCAL_OFFLINE_UID,
      name: sanitizedName,
      phone: cleanPhone,
      type: input.type,
      accountType: input.accountType,
      openingBalance: cleanOpening,
      notes: cleanNotes,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  saveState(state);
  return partyId;
}

export function deleteLocalPartyAccount(partyId: string, actor?: AuditActor): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const prev = state.parties.find((p) => p.id === partyId);
  state.parties = state.parties.filter((p) => p.id !== partyId);

  pushLocalAuditLog(state, ts, {
    actor,
    action: 'حذف',
    entityType: 'عميل/مورد',
    entityId: partyId,
    entityLabel: prev?.name || 'حساب محذوف',
    details: prev
      ? `حذف حساب (${prev.type}): "${prev.name}"`
      : 'حذف حساب عميل/مورد',
  });
  saveState(state);
}

export function recordLocalPartySettlement(
  party: PartyAccount,
  amount: number,
  txDate: string,
  notes: string,
  direction?: 'collect' | 'pay',
  currency?: string,
  paymentMethod?: PaymentMethod,
  branchIdOverride?: string,
): string {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(branchIdOverride);
  const cleanAmount = roundMoney(amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error('يجب أن يكون المبلغ أكبر من صفر.');
  }

  const state = loadState();
  const storedParty = state.parties.find((p) => p.id === party.id);
  if (!storedParty) throw new Error('الحساب غير موجود.');

  const txId = generateId('tx');
  const isCollect = direction ? direction === 'collect' : party.type !== 'مورد';
  // Allocate to the party's open invoices so their paidAmount/remaining is
  // updated in the same write; blocks over-collection beyond the outstanding.
  const plan = planPartySettlement({
    party: storedParty,
    sales: state.sales,
    purchases: state.purchases,
    treasury: state.treasury,
    amount: cleanAmount,
    isCollect,
    currency: clampStr(currency || '', SCHEMA_LIMITS.CURRENCY_MAX) || state.shop.currency,
    branchId,
    shopCurrency: state.shop.currency,
    parties: state.parties,
  });
  const allocByInvoice = new Map(plan.allocations.map((a) => [a.invoiceId, a]));
  const allocTs = nowTs();
  if (isCollect) {
    state.sales = state.sales.map((inv) => {
      const alloc = allocByInvoice.get(inv.id);
      return alloc
        ? { ...inv, paidAmount: alloc.newPaidAmount, status: alloc.newStatus, updatedAt: allocTs }
        : inv;
    });
  } else {
    state.purchases = state.purchases.map((inv) => {
      const alloc = allocByInvoice.get(inv.id);
      return alloc
        ? { ...inv, paidAmount: alloc.newPaidAmount, status: alloc.newStatus, updatedAt: allocTs }
        : inv;
    });
  }
  const noteSuffix = clampStr(notes, 80);
  const desc = clampStr(
    `${isCollect ? 'تحصيل من' : 'سداد إلى'} (${party.type}): ${party.name}${noteSuffix ? ` (${noteSuffix})` : ''}`,
    SCHEMA_LIMITS.TX_DESC_MAX,
  );

  state.treasury.push({
    id: txId,
    ownerId: LOCAL_OFFLINE_UID,
    branchId,
    type: isCollect ? 'وارد' : 'منصرف',
    category: isCollect ? 'تحصيل آجل' : 'سداد مورد',
    amount: cleanAmount,
    description: desc,
    referenceType: 'party',
    referenceId: party.id,
    txDate: txDate || todayDateStr(),
    currency: clampStr(currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م',
    createdAt: nowTs(),
    // Extra fields (ignored by legacy readers): the allocated part already
    // reduced invoice balances, so partyBalance must not count it again.
    allocatedAmount: plan.allocatedAmount,
    allocations: plan.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount })),
    paymentMethod: paymentMethod || 'نقدي',
  } as TreasuryTransaction);

  saveState(state);
  return txId;
}

export function commitLocalInventoryStocktake(
  payload: {
    type: StocktakeType;
    stocktakeDate: string;
    notes: string;
    lines: { itemId: string; actualQty: number }[];
    branchId?: string;
  },
  actor?: AuditActor,
): string {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(payload.branchId);
  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_STOCKTAKE_LINES) {
    throw new Error('يجب أن يحتوي الجرد على صنف واحد على الأقل وبحد أقصى 200 صنف.');
  }

  const state = loadState();
  const ts = nowTs();
  const itemMap = new Map(state.items.map((i) => [i.id, i]));
  const builtLines: StocktakeLineItem[] = [];
  let totalDiffValue = 0;

  const seenStocktakeItems = new Set<string>();
  for (const l of payload.lines) {
    const item = itemMap.get(l.itemId);
    if (!item) throw new Error('أحد الأصناف المختارة غير موجود بالمخزون.');
    if (seenStocktakeItems.has(l.itemId)) {
      throw new Error(`الصنف «${item.name}» مكرر في الجرد. يرجى إدخاله مرة واحدة.`);
    }
    seenStocktakeItems.add(l.itemId);
    if (!Number.isFinite(l.actualQty) || l.actualQty < 0) {
      throw new Error(`الكمية الفعلية للصنف «${item.name}» لا يمكن أن تكون سالبة.`);
    }
    assertUnitQty(l.actualQty, item.unit, `الكمية الفعلية للصنف «${item.name}»`, { allowZero: true });
    const bookQty = getLocalBranchStockQty(state, branchId, item);
    const actualQty = roundQty(l.actualQty);
    const diffQty = roundQty(actualQty - bookQty);
    const diffValue = roundMoney(diffQty * item.buyPrice);
    totalDiffValue = roundMoney(totalDiffValue + diffValue);

    builtLines.push({
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      bookQty,
      actualQty,
      diffQty,
      unitCost: item.buyPrice,
      diffValue,
    });
  }

  for (const l of builtLines) {
    const item = itemMap.get(l.itemId);
    if (!item) continue;
    setLocalBranchStockQty(state, branchId, item, l.actualQty, ts);
    if (branchId === MAIN_BRANCH_ID && payload.type === 'رصيد أول المدة') {
      state.items = state.items.map((it) =>
        it.id === item.id ? { ...it, openingStock: l.actualQty, updatedAt: ts } : it,
      );
    }
  }

  const stocktakeId = generateId('stk');
  const changedCount = builtLines.filter((l) => Math.abs(l.diffQty) > 0.0001).length;
  state.stocktakes.push({
    id: stocktakeId,
    ownerId: LOCAL_OFFLINE_UID,
    branchId,
    stocktakeDate: payload.stocktakeDate || todayDateStr(),
    type: payload.type,
    items: builtLines,
    totalDiffValue,
    notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
    createdAt: ts,
  });

  pushLocalAuditLog(state, ts, {
    actor,
    branchId,
    action: 'تسوية مخزون',
    entityType: 'جرد ومخزون',
    entityId: stocktakeId,
    entityLabel: `${payload.type} (${payload.stocktakeDate || todayDateStr()})`,
    details: `اعتماد ${payload.type} لعدد ${builtLines.length} صنف (${changedCount} أصناف بها فروقات، صافي فرق القيمة ${totalDiffValue})`,
  });

  saveState(state);
  return stocktakeId;
}

export function createLocalSaleInvoice(payload: {
  invoiceNumber?: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  lines: {
    itemId: string;
    qty: number;
    unitPrice: number;
    lineTotal?: number;
    costPrice?: number;
    sizeName?: string;
    sizeMultiplier?: number;
    taxExempt?: boolean;
    grossWeight?: number;
    tareWeight?: number;
    netWeight?: number;
    cleaningYieldPercent?: number;
  }[];
  serviceFee: number;
  discount: number;
  paymentMethod: PaymentMethod;
  paidAmount: number;
  notes: string;
  invoiceDate: string;
  skipStockCheckItemIds?: string[];
  overrideCostByItemId?: Record<string, number>;
  shiftId?: string;
  orderType?: OrderType;
  tableName?: string;
  subtotalBeforeTax?: number;
  taxAmount?: number;
  taxRate?: number;
  taxInclusive?: boolean;
  deliveryFee?: number;
  deliveryPlatformName?: string;
  deliveryCommissionPercent?: number;
  deliveryCommissionType?: 'percent' | 'fixed';
  deliveryCommissionFixedAmount?: number;
  deliveryCommissionAmount?: number;
  currency?: string;
  market?: MarketCode;
  sellerName?: string;
  sellerPhone?: string;
  sellerAddress?: string;
  sellerTaxNumber?: string;
  createdIso?: string;
  cashierName?: string;
  overrideReason?: string;
  approvedByName?: string;
  branchId?: string;
}, actor?: AuditActor): { saleId: string; invoiceNumber: string } {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(payload.branchId);
  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }
  if (!Number.isFinite(payload.serviceFee) || payload.serviceFee < 0) {
    throw new Error('رسوم الخدمة لا يمكن أن تكون قيمة سالبة.');
  }
  if (!Number.isFinite(payload.discount) || payload.discount < 0) {
    throw new Error('قيمة الخصم لا يمكن أن تكون سالبة.');
  }
  if (payload.deliveryFee !== undefined && (!Number.isFinite(payload.deliveryFee) || payload.deliveryFee < 0)) {
    throw new Error('رسوم التوصيل لا يمكن أن تكون قيمة سالبة.');
  }
  if (
    payload.deliveryCommissionPercent !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionPercent) ||
      payload.deliveryCommissionPercent < 0 ||
      payload.deliveryCommissionPercent > 100)
  ) {
    throw new Error('نسبة عمولة شركة التوصيل يجب أن تكون بين 0 و 100.');
  }
  if (
    payload.deliveryCommissionAmount !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionAmount) || payload.deliveryCommissionAmount < 0)
  ) {
    throw new Error('قيمة عمولة شركة التوصيل لا يمكن أن تكون سالبة.');
  }
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitPrice, 'سعر الصنف');
  }

  assertInvoiceDateNotFuture(payload.invoiceDate);
  const state = loadState();
  const txDate = payload.invoiceDate || todayDateStr();
  const locked = findLockedClosingForDate(txDate, state.closings);
  if (locked) throw new Error(formatLockedPeriodError(locked.toDate));

  const ts = nowTs();
  const itemMap = new Map(state.items.map((i) => [i.id, i]));
  const skipStockSet = new Set(payload.skipStockCheckItemIds || []);

  const neededByItem = new Map<string, number>();
  for (const line of payload.lines) {
    if (skipStockSet.has(line.itemId)) continue;
    neededByItem.set(line.itemId, roundQty((neededByItem.get(line.itemId) || 0) + line.qty));
  }

  for (const line of payload.lines) {
    const item = itemMap.get(line.itemId);
    if (!item) throw new Error('الصنف غير موجود في المخزون.');
    assertUnitQty(line.qty, item.unit, `كمية الصنف «${item.name}»`);
  }

  for (const [itemId, totalNeeded] of neededByItem.entries()) {
    const item = itemMap.get(itemId)!;
    const availQty = getLocalBranchStockQty(state, branchId, item);
    if (availQty < totalNeeded) {
      throw new Error(
        `الكمية المتوفرة من "${item.name}" (${availQty} ${item.unit}) أقل من المطلوب (${totalNeeded}).`,
      );
    }
  }

  const builtLines: SaleLineItem[] = [];
  let subtotal = 0;
  let totalCost = 0;

  for (const line of payload.lines) {
    const item = itemMap.get(line.itemId)!;
    const qty = roundQty(Math.max(0.001, line.qty));
    const hasExplicitTotal =
      typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
    const lineTotal = hasExplicitTotal
      ? roundMoney(line.lineTotal!)
      : roundMoney(qty * Math.max(0, line.unitPrice));
    const unitPrice = hasExplicitTotal
      ? roundMoney(lineTotal / qty)
      : roundMoney(Math.max(0, line.unitPrice));
    const effectiveCost =
      typeof line.costPrice === 'number' && Number.isFinite(line.costPrice) && line.costPrice >= 0
        ? roundMoney(line.costPrice)
        : payload.overrideCostByItemId && typeof payload.overrideCostByItemId[item.id] === 'number'
          ? roundMoney(Math.max(0, payload.overrideCostByItemId[item.id]))
          : item.buyPrice;
    subtotal = roundMoney(subtotal + lineTotal);
    totalCost = roundMoney(totalCost + qty * effectiveCost);
    builtLines.push({
      itemId: item.id,
      itemName: line.sizeName ? `${item.name} (${line.sizeName})` : item.name,
      unit: item.unit,
      qty,
      unitPrice,
      costPrice: effectiveCost,
      lineTotal,
      ...(line.sizeName ? { sizeName: line.sizeName } : {}),
      ...(line.sizeMultiplier ? { sizeMultiplier: line.sizeMultiplier } : {}),
      ...(line.taxExempt !== undefined ? { taxExempt: Boolean(line.taxExempt) } : item.taxExempt ? { taxExempt: true } : {}),
      ...(skipStockSet.has(item.id) ? { skipStock: true } : {}),
      ...(typeof line.grossWeight === 'number' && Number.isFinite(line.grossWeight) && line.grossWeight >= 0
        ? { grossWeight: roundQty(line.grossWeight) }
        : {}),
      ...(typeof line.tareWeight === 'number' && Number.isFinite(line.tareWeight) && line.tareWeight >= 0
        ? { tareWeight: roundQty(line.tareWeight) }
        : {}),
      ...(typeof line.netWeight === 'number' && Number.isFinite(line.netWeight) && line.netWeight >= 0
        ? { netWeight: roundQty(line.netWeight) }
        : {}),
      ...(typeof line.cleaningYieldPercent === 'number' &&
      Number.isFinite(line.cleaningYieldPercent) &&
      line.cleaningYieldPercent >= 0 &&
      line.cleaningYieldPercent <= 100
        ? { cleaningYieldPercent: roundMoney(line.cleaningYieldPercent) }
        : {}),
    });
  }

  const counters = resolveMonotonicCounters(state);
  const customInvoiceNumber = clampStr(payload.invoiceNumber || '', 40);
  const useAutoSeq = !customInvoiceNumber;
  if (customInvoiceNumber && state.sales.some((s) => normalizeInvoiceNumberKey(s.invoiceNumber) === normalizeInvoiceNumberKey(customInvoiceNumber))) {
    throw new Error(`رقم الفاتورة ${customInvoiceNumber} مستخدم بالفعل في فاتورة أخرى. اختر رقماً مختلفاً أو اتركه فارغاً للترقيم التلقائي.`);
  }
  const invoiceNumber = customInvoiceNumber || formatInvoiceSeq('INV', counters.nextSaleSeq);

  const serviceFee = roundMoney(Math.max(0, payload.serviceFee));
  const deliveryFee = roundMoney(Math.max(0, payload.deliveryFee || 0));
  if (payload.discount > subtotal + serviceFee + deliveryFee + 0.001) {
    throw new Error('قيمة الخصم لا يمكن أن تتجاوز إجمالي الفاتورة.');
  }
  const discount = roundMoney(Math.max(0, Math.min(payload.discount, subtotal + serviceFee + deliveryFee)));
  const hasExplicitTax = typeof payload.taxAmount === 'number' && Number.isFinite(payload.taxAmount) && payload.taxAmount > 0;
  const taxInclusive = payload.taxInclusive !== undefined ? Boolean(payload.taxInclusive) : true;
  const taxAmount = hasExplicitTax ? roundMoney(Math.max(0, payload.taxAmount!)) : 0;
  const taxRate =
    typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
      ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
      : 0;
  const baseAfterDiscount = roundMoney(Math.max(0, subtotal + serviceFee + deliveryFee - discount));
  const total = hasExplicitTax && !taxInclusive ? roundMoney(baseAfterDiscount + taxAmount) : baseAfterDiscount;
  const subtotalBeforeTax =
    typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
      ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
      : hasExplicitTax && taxInclusive
        ? roundMoney(Math.max(0, total - taxAmount))
        : baseAfterDiscount;

  assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, total);
  const paidAmount =
    payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : total;
  const status = paidAmount >= total ? 'مكتملة' : 'آجل';

  for (const [itemId, deduct] of neededByItem.entries()) {
    const item = itemMap.get(itemId);
    if (!item || !deduct) continue;
    const availQty = getLocalBranchStockQty(state, branchId, item);
    setLocalBranchStockQty(state, branchId, item, roundQty(Math.max(0, availQty - deduct)), ts);
  }

  const nextSaleSeq = useAutoSeq
    ? counters.nextSaleSeq + 1
    : Math.max(counters.nextSaleSeq, parseInvoiceSeqNumber('INV', customInvoiceNumber) + 1);
  if (nextSaleSeq !== state.shop.nextSaleSeq) {
    state.shop = {
      ...state.shop,
      nextSaleSeq,
      updatedAt: ts,
    };
  }

  const saleId = generateId('sale');
  const cleanTableName = payload.tableName
    ? clampStr(stripTablePrefix(payload.tableName), 60)
    : '';
  const collapsedCustomer = collapseDuplicateTablePrefix(payload.customerName);
  const defaultCustomer =
    payload.orderType === 'توصيل'
      ? 'عميل توصيل'
      : payload.orderType === 'صالة'
        ? 'عميل صالة'
        : 'عميل نقدي';
  const customerName =
    clampStr(
      cleanTableName && isCustomerNameSameAsTable(collapsedCustomer, cleanTableName)
        ? defaultCustomer
        : collapsedCustomer,
      SCHEMA_LIMITS.PARTY_NAME_MAX,
    ) || defaultCustomer;
  const customerId = clampStr(payload.customerId || '', 128);
  let cleanShiftId = payload.shiftId ? clampStr(payload.shiftId, 128) : '';
  if (cleanShiftId) {
    try {
      const rest = JSON.parse(localStorage.getItem('mersaa_restaurant_db_v1') || '{}');
      const shift = (rest.shifts || []).find((x: { id?: string }) => x.id === cleanShiftId);
      if (!shift || shift.status !== 'مفتوحة') cleanShiftId = '';
    } catch { /* keep shiftId */ }
  }
  const invoiceCurrency =
    clampStr(payload.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
  const invoiceMarket: MarketCode | undefined =
    payload.market ||
    state.shop.market ||
    (invoiceCurrency === 'ر.س' ? 'SA' : invoiceCurrency === 'ج.م' ? 'EG' : undefined);
  const sellerName =
    clampStr(
      payload.sellerName !== undefined ? payload.sellerName : state.shop.shopName,
      SCHEMA_LIMITS.SHOP_NAME_MAX,
    ) || state.shop.shopName;
  const sellerPhone = clampStr(
    payload.sellerPhone !== undefined ? payload.sellerPhone : state.shop.phone || '',
    SCHEMA_LIMITS.PHONE_MAX,
  );
  const sellerAddress = clampStr(
    payload.sellerAddress !== undefined ? payload.sellerAddress : state.shop.address || '',
    SCHEMA_LIMITS.ADDRESS_MAX,
  );
  const sellerTaxNumber = clampStr(
    payload.sellerTaxNumber !== undefined
      ? payload.sellerTaxNumber
      : state.shop.taxRegistrationNumber || '',
    SCHEMA_LIMITS.TAX_REG_MAX,
  );

  state.sales.push({
    id: saleId,
    ownerId: LOCAL_OFFLINE_UID,
    branchId,
    invoiceNumber,
    customerId,
    customerName,
    customerPhone: clampStr(payload.customerPhone, SCHEMA_LIMITS.PHONE_MAX),
    items: builtLines,
    subtotal,
    serviceFee,
    discount,
    total,
    totalCost,
    paidAmount,
    paymentMethod: payload.paymentMethod,
    status,
    notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
    invoiceDate: txDate,
    ...(cleanShiftId ? { shiftId: cleanShiftId } : { noShift: true }),
    ...(payload.orderType ? { orderType: payload.orderType } : {}),
    ...(cleanTableName ? { tableName: cleanTableName } : {}),
    ...(deliveryFee > 0 ? { deliveryFee } : {}),
    ...(() => {
      const cleanPlatform = clampStr(payload.deliveryPlatformName || '', 40);
      if (!cleanPlatform) return {};
      return {
        deliveryPlatformName: cleanPlatform,
        deliveryCommissionPercent: clampCommissionPercent(Number(payload.deliveryCommissionPercent) || 0),
          deliveryCommissionType: payload.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent',
          deliveryCommissionFixedAmount: clampFixedCommission(Number(payload.deliveryCommissionFixedAmount) || 0),
        deliveryCommissionAmount: roundMoney(
          Math.max(0, Math.min(10000000, Number(payload.deliveryCommissionAmount) || 0)),
        ),
      };
    })(),
    subtotalBeforeTax,
    taxAmount,
    taxRate,
    taxInclusive,
    currency: invoiceCurrency,
    ...(invoiceMarket ? { market: invoiceMarket } : {}),
    sellerName,
    sellerPhone,
    sellerAddress,
    sellerTaxNumber,
    createdIso: payload.createdIso || new Date().toISOString(),
    ...(payload.cashierName ? { cashierName: clampStr(payload.cashierName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
    ...(payload.overrideReason ? { overrideReason: clampStr(payload.overrideReason, SCHEMA_LIMITS.OVERRIDE_REASON_MAX) } : {}),
    ...(payload.approvedByName ? { approvedByName: clampStr(payload.approvedByName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
    createdAt: ts,
    updatedAt: ts,
  });

  if (paidAmount > 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId,
      type: 'وارد',
      category: 'مبيعات',
      amount: paidAmount,
      description: clampStr(
        `فاتورة مبيعات ${invoiceNumber} - ${customerName}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'sale',
      referenceId: saleId,
      txDate,
      ...(cleanShiftId ? { shiftId: cleanShiftId } : {}),
      currency: invoiceCurrency,
      createdAt: ts,
      paymentMethod: payload.paymentMethod,
    } as TreasuryTransaction);
  }

  if (payload.overrideReason || payload.approvedByName) {
    pushLocalAuditLog(state, ts, {
      actor,
      branchId,
      action: 'تجاوز خصم/سعر',
      entityType: 'فاتورة مبيعات',
      entityId: saleId,
      entityLabel: `${invoiceNumber} — ${customerName}`,
      details: clampStr(
        `تجاوز سعر/خصم على ${invoiceNumber} · السبب: ${payload.overrideReason || 'غير محدد'} · الموافق: ${payload.approvedByName || 'المدير'} · الخصم: ${discount} · الإجمالي: ${total}`,
        SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
      ),
    });
  }

  saveState(state);
  return { saleId, invoiceNumber };
}

export function updateLocalSaleInvoice(
  saleId: string,
  payload: {
    invoiceNumber?: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    lines: {
      itemId: string;
      qty: number;
      unitPrice: number;
      lineTotal?: number;
      costPrice?: number;
      sizeName?: string;
      sizeMultiplier?: number;
      taxExempt?: boolean;
      skipStock?: boolean;
      grossWeight?: number;
      tareWeight?: number;
      netWeight?: number;
      cleaningYieldPercent?: number;
    }[];
    serviceFee: number;
    discount: number;
    paymentMethod: PaymentMethod;
    paidAmount: number;
    notes: string;
    invoiceDate: string;
    subtotalBeforeTax?: number;
    taxAmount?: number;
    taxRate?: number;
    taxInclusive?: boolean;
    deliveryFee?: number;
    deliveryPlatformName?: string;
    deliveryCommissionPercent?: number;
    deliveryCommissionType?: 'percent' | 'fixed';
    deliveryCommissionFixedAmount?: number;
    deliveryCommissionAmount?: number;
    cashierName?: string;
    overrideReason?: string;
    approvedByName?: string;
  },
  actor?: AuditActor,
): { saleId: string; invoiceNumber: string } {
  assertNotReadOnly();
  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }
  if (!Number.isFinite(payload.serviceFee) || payload.serviceFee < 0) {
    throw new Error('رسوم الخدمة لا يمكن أن تكون قيمة سالبة.');
  }
  if (!Number.isFinite(payload.discount) || payload.discount < 0) {
    throw new Error('قيمة الخصم لا يمكن أن تكون سالبة.');
  }
  if (
    payload.deliveryCommissionPercent !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionPercent) ||
      payload.deliveryCommissionPercent < 0 ||
      payload.deliveryCommissionPercent > 100)
  ) {
    throw new Error('نسبة عمولة شركة التوصيل يجب أن تكون بين 0 و 100.');
  }
  if (
    payload.deliveryCommissionAmount !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionAmount) || payload.deliveryCommissionAmount < 0)
  ) {
    throw new Error('قيمة عمولة شركة التوصيل لا يمكن أن تكون سالبة.');
  }
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitPrice, 'سعر الصنف');
  }

  const state = loadState();
  const ts = nowTs();
  const saleIdx = state.sales.findIndex((s) => s.id === saleId);
  if (saleIdx === -1) throw new Error('الفاتورة غير موجودة.');
  const current = state.sales[saleIdx];
  if (current.isReturn) throw new Error('لا يمكن تعديل مستند مرتجع مبيعات.');
  if (returnsFor(current.id, state.sales).length > 0) throw new Error('لا يمكن تعديل فاتورة عليها مرتجعات؛ المرتجع مرتبط بكمياتها وأسعارها الأصلية.');
  if (current.status === 'ملغاة') throw new Error('لا يمكن تعديل فاتورة ملغاة.');
  const lockedCurr = findLockedClosingForDate(current.invoiceDate, state.closings);
  if (lockedCurr) throw new Error(formatLockedPeriodError(lockedCurr.toDate));
  assertInvoiceDateNotFuture(payload.invoiceDate || current.invoiceDate);
  const lockedNext = findLockedClosingForDate(payload.invoiceDate || current.invoiceDate, state.closings);
  if (lockedNext) throw new Error(formatLockedPeriodError(lockedNext.toDate));

  const itemMap = new Map(state.items.map((i) => [i.id, i]));
  const isSkipStockLine = (itemId: string, flag?: boolean) =>
    Boolean(flag) || itemMap.get(itemId)?.itemKind === 'طبق بيع';
  const oldQtyMap = new Map<string, number>();
  const oldLineSnapMap = new Map<string, SaleLineItem>();
  for (const oldLine of current.items) {
    if (!isSkipStockLine(oldLine.itemId, oldLine.skipStock)) {
      oldQtyMap.set(oldLine.itemId, roundQty((oldQtyMap.get(oldLine.itemId) || 0) + oldLine.qty));
    }
    if (!oldLineSnapMap.has(oldLine.itemId)) oldLineSnapMap.set(oldLine.itemId, oldLine);
  }

  const newQtyMap = new Map<string, number>();
  for (const line of payload.lines) {
    const skip = line.skipStock ?? oldLineSnapMap.get(line.itemId)?.skipStock;
    if (isSkipStockLine(line.itemId, skip)) continue;
    const q = roundQty(Math.max(0.001, line.qty));
    newQtyMap.set(line.itemId, roundQty((newQtyMap.get(line.itemId) || 0) + q));
  }

  const allItemIds = Array.from(
    new Set([
      ...current.items.map((l) => l.itemId),
      ...payload.lines.map((l) => l.itemId),
    ]),
  );
  const nextStockByItem = new Map<string, number>();

  const saleBranchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId
    : MAIN_BRANCH_ID;
  for (const itemId of allItemIds) {
    const oldQty = oldQtyMap.get(itemId) || 0;
    const newQty = newQtyMap.get(itemId) || 0;
    const delta = roundQty(newQty - oldQty);
    const catalogItem = itemMap.get(itemId);
    if (!catalogItem) {
      if (newQty > 0 && (delta > 0 || !oldLineSnapMap.has(itemId))) {
        throw new Error('أحد الأصناف المختارة غير موجود في المخزون.');
      }
      continue;
    }
    if (delta !== 0) {
      const currentBranchQty = getLocalBranchStockQty(state, saleBranchId, catalogItem);
      const nextStock = roundQty(currentBranchQty - delta);
      if (nextStock < 0) {
        throw new Error(
          `الكمية المتوفرة من "${catalogItem.name}" (${currentBranchQty} ${catalogItem.unit}) لا تكفي لتعديل الكمية المطلوبة.`,
        );
      }
      nextStockByItem.set(itemId, nextStock);
    }
  }

  const builtLines: SaleLineItem[] = [];
  let subtotal = 0;
  let totalCost = 0;

  for (const line of payload.lines) {
    const catalogItem = itemMap.get(line.itemId);
    const oldSnap = oldLineSnapMap.get(line.itemId);
    const sizeName = line.sizeName ?? oldSnap?.sizeName;
    const itemName =
      line.sizeName && catalogItem
        ? `${catalogItem.name} (${line.sizeName})`
        : (oldSnap?.itemName ?? catalogItem?.name ?? 'صنف');
    const unit = catalogItem?.unit ?? oldSnap?.unit ?? 'كجم';
    assertUnitQty(line.qty, unit, `كمية الصنف «${itemName}»`);
    const costPrice =
      typeof line.costPrice === 'number' && Number.isFinite(line.costPrice) && line.costPrice >= 0
        ? roundMoney(line.costPrice)
        : (oldSnap?.costPrice ?? catalogItem?.buyPrice ?? 0);
    const taxExempt = line.taxExempt ?? oldSnap?.taxExempt ?? catalogItem?.taxExempt;
    const skipStock = isSkipStockLine(line.itemId, line.skipStock ?? oldSnap?.skipStock);

    const qty = roundQty(Math.max(0.001, line.qty));
    const hasExplicitTotal =
      typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
    const lineTotal = hasExplicitTotal
      ? roundMoney(line.lineTotal!)
      : roundMoney(qty * Math.max(0, line.unitPrice));
    const unitPrice = hasExplicitTotal
      ? roundMoney(lineTotal / qty)
      : roundMoney(Math.max(0, line.unitPrice));

    subtotal = roundMoney(subtotal + lineTotal);
    totalCost = roundMoney(totalCost + qty * costPrice);
    builtLines.push({
      itemId: line.itemId,
      itemName,
      unit,
      qty,
      unitPrice,
      costPrice,
      lineTotal,
      ...(sizeName ? { sizeName } : {}),
      ...((line.sizeMultiplier ?? oldSnap?.sizeMultiplier)
        ? { sizeMultiplier: line.sizeMultiplier ?? oldSnap?.sizeMultiplier }
        : {}),
      ...(taxExempt !== undefined ? { taxExempt: Boolean(taxExempt) } : {}),
      ...(skipStock ? { skipStock: true } : {}),
      ...(typeof line.grossWeight === 'number' && Number.isFinite(line.grossWeight) && line.grossWeight >= 0
        ? { grossWeight: roundQty(line.grossWeight) }
        : {}),
      ...(typeof line.tareWeight === 'number' && Number.isFinite(line.tareWeight) && line.tareWeight >= 0
        ? { tareWeight: roundQty(line.tareWeight) }
        : {}),
      ...(typeof line.netWeight === 'number' && Number.isFinite(line.netWeight) && line.netWeight >= 0
        ? { netWeight: roundQty(line.netWeight) }
        : {}),
      ...(typeof line.cleaningYieldPercent === 'number' &&
      Number.isFinite(line.cleaningYieldPercent) &&
      line.cleaningYieldPercent >= 0 &&
      line.cleaningYieldPercent <= 100
        ? { cleaningYieldPercent: roundMoney(line.cleaningYieldPercent) }
        : {}),
    });
  }

  const invoiceNumber = clampStr(payload.invoiceNumber || '', 40) || current.invoiceNumber;
  if (state.sales.some((s) => s.id !== current.id && normalizeInvoiceNumberKey(s.invoiceNumber) === normalizeInvoiceNumberKey(invoiceNumber))) {
    throw new Error(`رقم الفاتورة ${invoiceNumber} مستخدم بالفعل في فاتورة أخرى. اختر رقماً مختلفاً.`);
  }
  const serviceFee = roundMoney(Math.max(0, payload.serviceFee));
  if (payload.deliveryFee !== undefined && (!Number.isFinite(payload.deliveryFee) || payload.deliveryFee < 0)) {
    throw new Error('رسوم التوصيل لا يمكن أن تكون قيمة سالبة.');
  }
  const deliveryFee =
    payload.deliveryFee !== undefined
      ? roundMoney(Math.max(0, payload.deliveryFee))
      : roundMoney(Math.max(0, current.deliveryFee || 0));
  if (payload.discount > subtotal + serviceFee + deliveryFee + 0.001) {
    throw new Error('قيمة الخصم لا يمكن أن تتجاوز إجمالي الفاتورة.');
  }
  const discount = roundMoney(
    Math.max(0, Math.min(payload.discount, subtotal + serviceFee + deliveryFee)),
  );
  const baseAfterDiscount = roundMoney(
    Math.max(0, subtotal + serviceFee + deliveryFee - discount),
  );
  const hasTaxPayload = typeof payload.taxRate === 'number' || typeof payload.taxAmount === 'number';
  const taxInclusive = payload.taxInclusive !== undefined ? Boolean(payload.taxInclusive) : current.taxInclusive !== false;
  const taxRate =
    typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
      ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
      : typeof current.taxRate === 'number'
        ? current.taxRate
        : 0;
  const taxAmount = hasTaxPayload ? roundMoney(Math.max(0, Number(payload.taxAmount) || 0)) : 0;
  const total = hasTaxPayload && !taxInclusive ? roundMoney(baseAfterDiscount + taxAmount) : baseAfterDiscount;
  const subtotalBeforeTax = hasTaxPayload
    ? typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
      ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
      : taxInclusive
        ? roundMoney(Math.max(0, total - taxAmount))
        : baseAfterDiscount
    : total;
  assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, total);
  const paidAmount =
    payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : total;
  const status = paidAmount >= total ? 'مكتملة' : 'آجل';
  const collapsedCustomer = collapseDuplicateTablePrefix(payload.customerName);
  const defaultCustomer =
    current.orderType === 'توصيل'
      ? 'عميل توصيل'
      : current.orderType === 'صالة'
        ? 'عميل صالة'
        : 'عميل نقدي';
  const customerName =
    clampStr(
      current.tableName && isCustomerNameSameAsTable(collapsedCustomer, current.tableName)
        ? defaultCustomer
        : collapsedCustomer,
      SCHEMA_LIMITS.PARTY_NAME_MAX,
    ) || defaultCustomer;
  const customerId = clampStr(payload.customerId || '', 128);
  const txDate = payload.invoiceDate || current.invoiceDate || todayDateStr();

  for (const [itemId, nextQty] of nextStockByItem.entries()) {
    const catalogItem = itemMap.get(itemId);
    if (!catalogItem) continue;
    setLocalBranchStockQty(state, saleBranchId, catalogItem, nextQty, ts);
  }

  state.sales[saleIdx] = {
    ...current,
    invoiceNumber,
    customerId,
    customerName,
    customerPhone: clampStr(payload.customerPhone, SCHEMA_LIMITS.PHONE_MAX),
    items: builtLines,
    subtotal,
    serviceFee,
    discount,
    total,
    totalCost,
    paidAmount,
    paymentMethod: payload.paymentMethod,
    status,
    notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
    invoiceDate: txDate,
    deliveryFee,
    ...(hasTaxPayload ? { subtotalBeforeTax, taxAmount, taxRate, taxInclusive } : {}),
    ...(payload.deliveryPlatformName !== undefined
      ? (() => {
          const cleanPlatform = clampStr(payload.deliveryPlatformName || '', 40);
          return {
            deliveryPlatformName: cleanPlatform,
            deliveryCommissionPercent: cleanPlatform
              ? clampCommissionPercent(Number(payload.deliveryCommissionPercent) || 0)
              : 0,
              deliveryCommissionType: cleanPlatform && payload.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent',
              deliveryCommissionFixedAmount: cleanPlatform ? clampFixedCommission(Number(payload.deliveryCommissionFixedAmount) || 0) : 0,
            deliveryCommissionAmount: cleanPlatform
              ? roundMoney(Math.max(0, Math.min(10000000, Number(payload.deliveryCommissionAmount) || 0)))
              : 0,
          };
        })()
      : {}),
    ...(payload.cashierName ? { cashierName: clampStr(payload.cashierName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
    ...(payload.overrideReason ? { overrideReason: clampStr(payload.overrideReason, SCHEMA_LIMITS.OVERRIDE_REASON_MAX) } : {}),
    ...(payload.approvedByName ? { approvedByName: clampStr(payload.approvedByName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
    updatedAt: ts,
  };

  const saleCurrency =
    clampStr(current.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
  const paidDiff = roundMoney(paidAmount - current.paidAmount);
  if (paidDiff > 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId: saleBranchId,
      type: 'وارد',
      category: 'مبيعات',
      amount: paidDiff,
      description: clampStr(
        `تعديل فاتورة مبيعات ${invoiceNumber} - ${customerName}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'sale',
      referenceId: saleId,
      txDate,
      currency: saleCurrency,
      createdAt: ts,
      paymentMethod: payload.paymentMethod,
    } as TreasuryTransaction);
  } else if (paidDiff < 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId: saleBranchId,
      type: 'منصرف',
      category: 'استرداد',
      amount: roundMoney(Math.abs(paidDiff)),
      description: clampStr(
        `فرق تعديل فاتورة مبيعات ${invoiceNumber} - ${customerName}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'sale',
      referenceId: saleId,
      txDate,
      currency: saleCurrency,
      createdAt: ts,
      paymentMethod: payload.paymentMethod,
    } as TreasuryTransaction);
  }

  pushLocalAuditLog(state, ts, {
    actor,
    branchId: saleBranchId,
    action: 'تعديل',
    entityType: 'فاتورة مبيعات',
    entityId: saleId,
    entityLabel: `${invoiceNumber} — ${customerName}`,
    details: `تعديل فاتورة مبيعات ${invoiceNumber}: الإجمالي ${current.total} ← ${total} (المدفوع ${current.paidAmount} ← ${paidAmount})`,
  });

  if (payload.overrideReason || payload.approvedByName) {
    pushLocalAuditLog(state, ts, {
      actor,
      branchId: saleBranchId,
      action: 'تجاوز خصم/سعر',
      entityType: 'فاتورة مبيعات',
      entityId: saleId,
      entityLabel: `${invoiceNumber} — ${customerName}`,
      details: clampStr(
        `تجاوز سعر/خصم عند تعديل ${invoiceNumber} · السبب: ${payload.overrideReason || 'غير محدد'} · الموافق: ${payload.approvedByName || 'المدير'}`,
        SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
      ),
    });
  }

  saveState(state);
  return { saleId, invoiceNumber };
}

export function saveLocalSaleEtaResult(
  saleId: string,
  patch: {
    etaStatus: 'pending' | 'submitted' | 'valid' | 'invalid' | 'rejected' | 'error';
    etaUuid?: string;
    etaSubmissionId?: string;
    etaLongId?: string;
    etaSubmittedAt?: string;
    etaResponseMessage?: string;
  },
): void {
  assertNotReadOnly();
  const validStatuses = ['pending', 'submitted', 'valid', 'invalid', 'rejected', 'error'] as const;
  if (!validStatuses.includes(patch.etaStatus)) return;
  const state = loadState();
  const idx = state.sales.findIndex((s) => s.id === saleId);
  if (idx === -1) return;
  const ts = nowTs();
  state.sales[idx] = {
    ...state.sales[idx],
    etaStatus: patch.etaStatus,
    ...(patch.etaUuid !== undefined ? { etaUuid: clampStr(String(patch.etaUuid), 100) } : {}),
    ...(patch.etaSubmissionId !== undefined ? { etaSubmissionId: clampStr(String(patch.etaSubmissionId), 100) } : {}),
    ...(patch.etaLongId !== undefined ? { etaLongId: clampStr(String(patch.etaLongId), 150) } : {}),
    ...(patch.etaSubmittedAt !== undefined ? { etaSubmittedAt: clampStr(String(patch.etaSubmittedAt), 40) } : {}),
    ...(patch.etaResponseMessage !== undefined ? { etaResponseMessage: clampStr(String(patch.etaResponseMessage), 300) } : {}),
    updatedAt: ts,
  };
  saveState(state);
}

export function collectLocalSalePayment(
  sale: SaleInvoice,
  amountToCollect: number,
  options?: { paymentMethod?: PaymentMethod; platformSettlement?: boolean; shiftId?: string },
): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const idx = state.sales.findIndex((s) => s.id === sale.id);
  if (idx === -1) throw new Error('الفاتورة غير موجودة.');
  const current = state.sales[idx];
  if (current.isReturn) throw new Error('مستند المرتجع لا يُحصَّل منه؛ التحصيل يكون على الفاتورة الأصلية.');
  if (current.status === 'ملغاة') throw new Error('لا يمكن تحصيل فاتورة ملغاة.');
  const remaining = roundMoney(Math.max(0, current.total - returnedTotalAbs(current.id, state.sales) - current.paidAmount));
  const commission = options?.platformSettlement ? roundMoney(Math.max(0, current.deliveryCommissionAmount || 0)) : 0;
  if (options?.platformSettlement && commission <= 0) throw new Error('تسوية المنصة تتطلب عمولة توصيل أكبر من صفر.');
  if (remaining <= 0.001) throw new Error('هذه الفاتورة مسددة بالكامل؛ لا يمكن تسويتها مرة أخرى.');
  // Commission may cap at/above the remaining (zero net transfer): apply
  // only what closes the debt, collect 0, record no bank/cash movement.
  const commissionApplied = options?.platformSettlement ? Math.min(commission, remaining) : 0;
  const collect = commissionApplied >= remaining - 0.001 && options?.platformSettlement
    ? 0
    : assertCollectionWithinRemaining(amountToCollect, remaining - commissionApplied, 'مبلغ التحصيل');
  if (options?.platformSettlement && Math.abs(collect + commissionApplied - remaining) > 0.001) throw new Error('صافي تحويل المنصة + العمولة يجب أن يساوي المتبقي.');
  const newPaid = roundMoney(current.paidAmount + collect + commissionApplied);
  const newStatus = newPaid >= current.total ? 'مكتملة' : 'آجل';

  const saleBranchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId
    : MAIN_BRANCH_ID;
  state.sales[idx] = { ...current, paidAmount: newPaid, status: newStatus,
    ...(options?.platformSettlement ? { platformCommissionSettled: roundMoney(Math.max(0, current.platformCommissionSettled || 0) + commissionApplied) } : {}),
    updatedAt: ts };
  if (collect > 0) state.treasury.push({
    id: generateId('tx'),
    ownerId: LOCAL_OFFLINE_UID,
    branchId: saleBranchId,
    type: 'وارد',
    category: 'تحصيل آجل',
    amount: collect,
    description: clampStr(
      `تحصيل آجل فاتورة ${current.invoiceNumber} - ${current.customerName}`,
      SCHEMA_LIMITS.TX_DESC_MAX,
    ),
    referenceType: 'sale',
    referenceId: sale.id,
    txDate: todayDateStr(),
    ...(options?.shiftId ? { shiftId: clampStr(options.shiftId, 128) } : {}),
    currency:
      clampStr(current.currency || sale.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) ||
      'ج.م',
    createdAt: ts,
    paymentMethod: options?.platformSettlement ? 'تحويل بنكي' : options?.paymentMethod || 'نقدي',
  } as TreasuryTransaction);
  saveState(state);
}

/**
 * Pre-validates local sale cancellation before any FEFO batch or stock mutation runs.
 * Throws if restoring a historical fractional 'قطعة' line would produce fractional stock.
 */
export function assertLocalSaleCancelSafeForPieceUnits(sale: SaleInvoice): void {
  const state = loadState();
  const current = state.sales.find((s) => s.id === sale.id);
  if (!current || current.status === 'ملغاة') return;
  const restoreMap = new Map<string, number>();
  for (const line of current.items) {
    const catalog = state.items.find((i) => i.id === line.itemId);
    if (line.skipStock || catalog?.itemKind === 'طبق بيع') continue;
    restoreMap.set(line.itemId, roundQty((restoreMap.get(line.itemId) || 0) + line.qty));
  }
  const saleBranchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId
    : MAIN_BRANCH_ID;
  const changes = [];
  for (const [itemId, addQty] of restoreMap.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item || !addQty) continue;
    changes.push({
      itemName: item.name,
      unit: item.unit,
      prevQty: getLocalBranchStockQty(state, saleBranchId, item),
      deltaQty: addQty,
    });
  }
  assertCancelDoesNotCreateFractionalStock(changes, 'فاتورة البيع');
}

export function cancelLocalSaleInvoice(sale: SaleInvoice, actor?: AuditActor, options?: { shiftId?: string }): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const idx = state.sales.findIndex((s) => s.id === sale.id);
  if (idx === -1) throw new Error('الفاتورة غير موجودة.');
  const current = state.sales[idx];
  if (current.isReturn) throw new Error('لا يمكن إلغاء مستند مرتجع مبيعات.');
  if (returnsFor(current.id, state.sales).length > 0) {
    throw new Error('لا يمكن إلغاء فاتورة عليها مرتجعات؛ أكمل الإرجاع بمرتجع مبيعات بدلاً من الإلغاء حتى لا يتضاعف رد المخزون والمال.');
  }
  if (current.status === 'ملغاة') return;
  const locked = findLockedClosingForDate(current.invoiceDate, state.closings);
  if (locked) throw new Error(formatLockedPeriodError(locked.toDate));

  const restoreMap = new Map<string, number>();
  for (const line of current.items) {
    const catalog = state.items.find((i) => i.id === line.itemId);
    if (line.skipStock || catalog?.itemKind === 'طبق بيع') continue;
    restoreMap.set(line.itemId, roundQty((restoreMap.get(line.itemId) || 0) + line.qty));
  }

  const saleBranchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId
    : MAIN_BRANCH_ID;
  const pieceCancelChanges = [];
  for (const [itemId, addQty] of restoreMap.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item || !addQty) continue;
    pieceCancelChanges.push({
      itemName: item.name,
      unit: item.unit,
      prevQty: getLocalBranchStockQty(state, saleBranchId, item),
      deltaQty: addQty,
    });
  }
  assertCancelDoesNotCreateFractionalStock(pieceCancelChanges, 'فاتورة البيع');

  for (const [itemId, addQty] of restoreMap.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item || !addQty) continue;
    const prevQty = getLocalBranchStockQty(state, saleBranchId, item);
    setLocalBranchStockQty(state, saleBranchId, item, roundQty(prevQty + addQty), ts);
  }

  state.sales[idx] = { ...current, status: 'ملغاة', updatedAt: ts };
  for (const reversal of computeSaleReversal(current, state.treasury)) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId: saleBranchId,
      type: 'منصرف',
      category: 'استرداد',
      amount: reversal.amount,
      paymentMethod: reversal.paymentMethod,
      description: clampStr(
        `مرتجع / إلغاء فاتورة مبيعات ${current.invoiceNumber}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'sale',
      referenceId: sale.id,
      txDate: todayDateStr(),
      ...(options?.shiftId ? { shiftId: clampStr(options.shiftId, 128) } : {}),
      currency:
        clampStr(current.currency || sale.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) ||
        'ج.م',
      createdAt: ts,
    });
  }

  pushLocalAuditLog(state, ts, {
    actor,
    branchId: saleBranchId,
    action: 'إلغاء',
    entityType: 'فاتورة مبيعات',
    entityId: current.id,
    entityLabel: `${current.invoiceNumber} — ${current.customerName}`,
    details: `إلغاء فاتورة مبيعات بقيمة ${current.total} واسترجاع كميات الأصناف للمخزون`,
  });

  saveState(state);
}

export function createLocalPurchaseInvoice(payload: {
  invoiceNumber?: string;
  supplierId?: string;
  supplierName: string;
  supplierPhone: string;
  lines: {
    itemId: string;
    qty: number;
    unitCost: number;
    lineTotal?: number;
    updateItemBuyPrice: boolean;
    expiryDate?: string;
  }[];
  paymentMethod: PaymentMethod;
  paidAmount: number;
  notes: string;
  invoiceDate: string;
  subtotalBeforeTax?: number;
  taxAmount?: number;
  taxRate?: number;
  taxInclusive?: boolean;
  currency?: string;
  market?: MarketCode;
  branchId?: string;
  shiftId?: string;
}): { purchaseId: string; invoiceNumber: string } {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(payload.branchId);
  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }
  assertInvoiceDateNotFuture(payload.invoiceDate, 'تاريخ فاتورة المشتريات');
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitCost, 'سعر شراء الصنف');
  }

  const state = loadState();
  const txDate = payload.invoiceDate || todayDateStr();
  const locked = findLockedClosingForDate(txDate, state.closings);
  if (locked) throw new Error(formatLockedPeriodError(locked.toDate));

  const ts = nowTs();
  const itemMap = new Map(state.items.map((i) => [i.id, i]));

  const qtyAddMap = new Map<string, number>();
  const newBuyPriceMap = new Map<string, number>();
  const builtLines: PurchaseLineItem[] = [];
  let linesSum = 0;

  for (const line of payload.lines) {
    const item = itemMap.get(line.itemId);
    if (!item) throw new Error('أحد الأصناف المختارة غير موجود.');
    assertUnitQty(line.qty, item.unit, `كمية الصنف «${item.name}»`);
    const qty = roundQty(Math.max(0.01, line.qty));
    const hasExplicitTotal =
      typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
    const lineTotal = hasExplicitTotal
      ? roundMoney(line.lineTotal!)
      : roundMoney(qty * Math.max(0, line.unitCost));
    const unitCost = hasExplicitTotal
      ? roundMoney(lineTotal / qty)
      : roundMoney(Math.max(0, line.unitCost));
    linesSum = roundMoney(linesSum + lineTotal);

    qtyAddMap.set(item.id, roundQty((qtyAddMap.get(item.id) || 0) + qty));
    if (line.updateItemBuyPrice) {
      newBuyPriceMap.set(item.id, purchaseCostExclVat(unitCost, {
        taxExempt: item.taxExempt,
        enabled: typeof payload.taxRate === 'number' && payload.taxRate > 0,
        rate: payload.taxRate || 0,
        inclusive: payload.taxInclusive !== false,
      }));
    }

    builtLines.push({
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      qty,
      unitCost,
      lineTotal,
      ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}),
    });
  }

  const hasExplicitTax = typeof payload.taxAmount === 'number' && Number.isFinite(payload.taxAmount) && payload.taxAmount > 0;
  const taxInclusive = payload.taxInclusive !== undefined ? Boolean(payload.taxInclusive) : true;
  const taxAmount = hasExplicitTax ? roundMoney(Math.max(0, payload.taxAmount!)) : 0;
  const taxRate =
    typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
      ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
      : 0;
  const total = hasExplicitTax && !taxInclusive ? roundMoney(linesSum + taxAmount) : linesSum;
  const subtotalBeforeTax =
    typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
      ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
      : hasExplicitTax && taxInclusive
        ? roundMoney(Math.max(0, total - taxAmount))
        : linesSum;

  const counters = resolveMonotonicCounters(state);
  const customInvoiceNumber = clampStr(payload.invoiceNumber || '', 40);
  const useAutoSeq = !customInvoiceNumber;
  if (customInvoiceNumber && state.purchases.some((p) => normalizeInvoiceNumberKey(p.invoiceNumber) === normalizeInvoiceNumberKey(customInvoiceNumber))) {
    throw new Error(`رقم فاتورة الشراء ${customInvoiceNumber} مستخدم بالفعل في فاتورة أخرى. اختر رقماً مختلفاً أو اتركه فارغاً للترقيم التلقائي.`);
  }
  const invoiceNumber = customInvoiceNumber || formatInvoiceSeq('PUR', counters.nextPurchaseSeq);

  assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, total);
  const paidAmount =
    payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : total;
  const status = paidAmount >= total ? 'مكتملة' : 'آجل';

  for (const [itemId, qtyToAdd] of qtyAddMap.entries()) {
    const item = itemMap.get(itemId);
    if (!item || !qtyToAdd) continue;
    const prevQty = getLocalBranchStockQty(state, branchId, item);
    setLocalBranchStockQty(state, branchId, item, roundQty(prevQty + qtyToAdd), ts);
  }
  if (newBuyPriceMap.size > 0) {
    state.items = state.items.map((item) =>
      newBuyPriceMap.has(item.id)
        ? { ...item, buyPrice: newBuyPriceMap.get(item.id)!, updatedAt: ts }
        : item,
    );
  }

  const nextPurchaseSeq = useAutoSeq
    ? counters.nextPurchaseSeq + 1
    : Math.max(counters.nextPurchaseSeq, parseInvoiceSeqNumber('PUR', customInvoiceNumber) + 1);
  if (nextPurchaseSeq !== state.shop.nextPurchaseSeq) {
    state.shop = {
      ...state.shop,
      nextPurchaseSeq,
      updatedAt: ts,
    };
  }

  const purchaseId = generateId('pur');
  const supplierName =
    clampStr(payload.supplierName, SCHEMA_LIMITS.PARTY_NAME_MAX) ||
    getBusinessTypeConfig(state.shop.businessType).defaultSupplierName;
  const supplierId = clampStr(payload.supplierId || '', 128);
  const invoiceCurrency =
    clampStr(payload.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
  const invoiceMarket: MarketCode | undefined = payload.market || state.shop.market;

  state.purchases.push({
    id: purchaseId,
    ownerId: LOCAL_OFFLINE_UID,
    branchId,
    invoiceNumber,
    supplierId,
    supplierName,
    supplierPhone: clampStr(payload.supplierPhone, SCHEMA_LIMITS.PHONE_MAX),
    items: builtLines,
    total,
    paidAmount,
    paymentMethod: payload.paymentMethod,
    status,
    notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
    invoiceDate: txDate,
    subtotalBeforeTax,
    taxAmount,
    taxRate,
    taxInclusive,
    currency: invoiceCurrency,
    ...(invoiceMarket ? { market: invoiceMarket } : {}),
    createdAt: ts,
    updatedAt: ts,
  });

  if (paidAmount > 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId,
      type: 'منصرف',
      category: 'مشتريات',
      amount: paidAmount,
      description: clampStr(
        `فاتورة مشتريات ${invoiceNumber} - ${supplierName}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'purchase',
      referenceId: purchaseId,
      txDate,
      currency: invoiceCurrency,
      createdAt: ts,
      paymentMethod: payload.paymentMethod,
      ...(payload.shiftId ? { shiftId: clampStr(payload.shiftId,128) } : {}),
    } as TreasuryTransaction);
  }

  saveState(state);
  return { purchaseId, invoiceNumber };
}

export function updateLocalPurchaseInvoice(
  purchaseId: string,
  payload: {
    invoiceNumber?: string;
    supplierId?: string;
    supplierName: string;
    supplierPhone: string;
    lines: {
      itemId: string;
      qty: number;
      unitCost: number;
      lineTotal?: number;
      updateItemBuyPrice: boolean;
      expiryDate?: string;
    }[];
    paymentMethod: PaymentMethod;
    paidAmount: number;
    notes: string;
    invoiceDate: string;
    subtotalBeforeTax?: number;
    taxAmount?: number;
    taxRate?: number;
    taxInclusive?: boolean;
  },
  actor?: AuditActor,
): { purchaseId: string; invoiceNumber: string } {
  assertNotReadOnly();
  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }

  const state = loadState();
  const ts = nowTs();
  const purIdx = state.purchases.findIndex((p) => p.id === purchaseId);
  if (purIdx === -1) throw new Error('فاتورة الشراء غير موجودة.');
  const current = state.purchases[purIdx];
  if (current.isReturn) throw new Error('لا يمكن تعديل مستند مرتجع مشتريات.');
  if (returnsFor(current.id, state.purchases).length > 0) throw new Error('لا يمكن تعديل فاتورة عليها مرتجعات؛ المرتجع مرتبط بكمياتها وأسعارها الأصلية.');
  if (current.status === 'ملغاة') throw new Error('لا يمكن تعديل فاتورة شراء ملغاة.');
  const lockedCurr = findLockedClosingForDate(current.invoiceDate, state.closings);
  if (lockedCurr) throw new Error(formatLockedPeriodError(lockedCurr.toDate));
  assertInvoiceDateNotFuture(payload.invoiceDate || current.invoiceDate, 'تاريخ فاتورة المشتريات');
  const lockedNext = findLockedClosingForDate(payload.invoiceDate || current.invoiceDate, state.closings);
  if (lockedNext) throw new Error(formatLockedPeriodError(lockedNext.toDate));
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitCost, 'سعر شراء الصنف');
  }

  const oldQtyMap = new Map<string, number>();
  const oldLineSnapMap = new Map<string, PurchaseLineItem>();
  for (const oldLine of current.items) {
    oldQtyMap.set(oldLine.itemId, roundQty((oldQtyMap.get(oldLine.itemId) || 0) + oldLine.qty));
    if (!oldLineSnapMap.has(oldLine.itemId)) oldLineSnapMap.set(oldLine.itemId, oldLine);
  }

  const newQtyMap = new Map<string, number>();
  for (const line of payload.lines) {
    const q = roundQty(Math.max(0.01, line.qty));
    newQtyMap.set(line.itemId, roundQty((newQtyMap.get(line.itemId) || 0) + q));
  }

  const itemMap = new Map(state.items.map((i) => [i.id, i]));
  const allItemIds = Array.from(new Set([...oldQtyMap.keys(), ...newQtyMap.keys()]));
  for (const itemId of allItemIds) {
    const oldQty = oldQtyMap.get(itemId) || 0;
    const newQty = newQtyMap.get(itemId) || 0;
    if (!itemMap.has(itemId) && newQty > 0 && (newQty !== oldQty || !oldLineSnapMap.has(itemId))) {
      throw new Error('أحد الأصناف المختارة غير موجود.');
    }
  }

  const newBuyPriceMap = new Map<string, number>();
  const builtLines: PurchaseLineItem[] = [];
  let total = 0;

  for (const line of payload.lines) {
    const catalogItem = itemMap.get(line.itemId);
    const oldSnap = oldLineSnapMap.get(line.itemId);
    const itemName = catalogItem?.name ?? oldSnap?.itemName ?? 'صنف';
    const unit = catalogItem?.unit ?? oldSnap?.unit ?? 'كجم';
    assertUnitQty(line.qty, unit, `كمية الصنف «${itemName}»`);

    const qty = roundQty(Math.max(0.01, line.qty));
    const hasExplicitTotal =
      typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
    const lineTotal = hasExplicitTotal
      ? roundMoney(line.lineTotal!)
      : roundMoney(qty * Math.max(0, line.unitCost));
    const unitCost = hasExplicitTotal
      ? roundMoney(lineTotal / qty)
      : roundMoney(Math.max(0, line.unitCost));
    total = roundMoney(total + lineTotal);

    if (line.updateItemBuyPrice && catalogItem) {
      newBuyPriceMap.set(line.itemId, purchaseCostExclVat(unitCost, {
        taxExempt: catalogItem.taxExempt,
        enabled: (typeof payload.taxRate === 'number' ? payload.taxRate : current.taxRate || 0) > 0,
        rate: typeof payload.taxRate === 'number' ? payload.taxRate : current.taxRate || 0,
        inclusive:
          payload.taxInclusive !== undefined ? payload.taxInclusive : current.taxInclusive !== false,
      }));
    }

    builtLines.push({ itemId: line.itemId, itemName, unit, qty, unitCost, lineTotal, ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}) });
  }

  const invoiceNumber = clampStr(payload.invoiceNumber || '', 40) || current.invoiceNumber;
  if (state.purchases.some((p) => p.id !== current.id && normalizeInvoiceNumberKey(p.invoiceNumber) === normalizeInvoiceNumberKey(invoiceNumber))) {
    throw new Error(`رقم فاتورة الشراء ${invoiceNumber} مستخدم بالفعل في فاتورة أخرى. اختر رقماً مختلفاً.`);
  }
  const hasTaxPayload = typeof payload.taxRate === 'number' || typeof payload.taxAmount === 'number';
  const oldLinesSum = current.items.reduce((acc, l) => acc + (l.lineTotal || 0), 0);
  const taxInclusive =
    payload.taxInclusive !== undefined
      ? Boolean(payload.taxInclusive)
      : current.taxInclusive !== undefined
        ? current.taxInclusive
        : !((current.taxAmount || 0) > 0 && current.total > oldLinesSum + 0.001);
  const taxRate =
    typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
      ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
      : typeof current.taxRate === 'number'
        ? current.taxRate
        : 0;
  const taxAmount = hasTaxPayload ? roundMoney(Math.max(0, Number(payload.taxAmount) || 0)) : 0;
  total = hasTaxPayload && !taxInclusive ? roundMoney(total + taxAmount) : total;
  const subtotalBeforeTax = hasTaxPayload
    ? typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
      ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
      : roundMoney(Math.max(0, total - taxAmount))
    : total;
  assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, total);
  const paidAmount =
    payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : total;
  const status = paidAmount >= total ? 'مكتملة' : 'آجل';
  const supplierName =
    clampStr(payload.supplierName, SCHEMA_LIMITS.PARTY_NAME_MAX) ||
    getBusinessTypeConfig(state.shop.businessType).defaultSupplierName;
  const supplierId = clampStr(payload.supplierId || '', 128);
  const txDate = payload.invoiceDate || current.invoiceDate || todayDateStr();

  const purchaseBranchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId
    : MAIN_BRANCH_ID;
  const editStockCheck = validatePurchaseEditStock(
    allItemIds
      .filter((itemId) => itemMap.has(itemId))
      .map((itemId) => ({
        itemId,
        itemName: itemMap.get(itemId)!.name,
        requiredQty: Math.max(0, (oldQtyMap.get(itemId) || 0) - (newQtyMap.get(itemId) || 0)),
        availableQty: getLocalBranchStockQty(state, purchaseBranchId, itemMap.get(itemId)!),
      })),
  );
  if (!editStockCheck.ok) throw new Error(editStockCheck.message);
  for (const itemId of allItemIds) {
    const delta = roundQty((newQtyMap.get(itemId) || 0) - (oldQtyMap.get(itemId) || 0));
    const item = itemMap.get(itemId);
    if (!item || delta === 0) continue;
    const prevQty = getLocalBranchStockQty(state, purchaseBranchId, item);
    setLocalBranchStockQty(state, purchaseBranchId, item, roundQty(prevQty + delta), ts);
  }
  if (newBuyPriceMap.size > 0) {
    state.items = state.items.map((item) =>
      newBuyPriceMap.has(item.id)
        ? { ...item, buyPrice: newBuyPriceMap.get(item.id)!, updatedAt: ts }
        : item,
    );
  }

  state.purchases[purIdx] = {
    ...current,
    invoiceNumber,
    supplierId,
    supplierName,
    supplierPhone: clampStr(payload.supplierPhone, SCHEMA_LIMITS.PHONE_MAX),
    items: builtLines,
    total,
    paidAmount,
    paymentMethod: payload.paymentMethod,
    status,
    notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
    invoiceDate: txDate,
    ...(hasTaxPayload ? { subtotalBeforeTax, taxAmount, taxRate } : {}),
    taxInclusive,
    updatedAt: ts,
  };

  const purchaseCurrency =
    clampStr(current.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
  const paidDiff = roundMoney(paidAmount - current.paidAmount);
  if (paidDiff > 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId: purchaseBranchId,
      type: 'منصرف',
      category: 'مشتريات',
      amount: paidDiff,
      description: clampStr(
        `تعديل فاتورة مشتريات ${invoiceNumber} - ${supplierName}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'purchase',
      referenceId: purchaseId,
      txDate,
      currency: purchaseCurrency,
      createdAt: ts,
      paymentMethod: payload.paymentMethod,
    } as TreasuryTransaction);
  } else if (paidDiff < 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId: purchaseBranchId,
      type: 'وارد',
      category: 'استرداد',
      amount: roundMoney(Math.abs(paidDiff)),
      description: clampStr(
        `فرق تعديل فاتورة مشتريات ${invoiceNumber} - ${supplierName}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'purchase',
      referenceId: purchaseId,
      txDate,
      currency: purchaseCurrency,
      createdAt: ts,
      paymentMethod: payload.paymentMethod,
    } as TreasuryTransaction);
  }

  pushLocalAuditLog(state, ts, {
    actor,
    branchId: purchaseBranchId,
    action: 'تعديل',
    entityType: 'فاتورة مشتريات',
    entityId: purchaseId,
    entityLabel: `${invoiceNumber} — ${supplierName}`,
    details: `تعديل فاتورة مشتريات ${invoiceNumber}: الإجمالي ${current.total} ← ${total} (المدفوع ${current.paidAmount} ← ${paidAmount})`,
  });

  saveState(state);
  return { purchaseId, invoiceNumber };
}

export function payLocalPurchaseBalance(
  purchase: PurchaseInvoice,
  amountToPay: number,
  options?: { txDate?: string; notes?: string; paymentMethod?: PaymentMethod },
): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const idx = state.purchases.findIndex((p) => p.id === purchase.id);
  if (idx === -1) throw new Error('فاتورة الشراء غير موجودة.');
  const current = state.purchases[idx];
  if (current.isReturn) throw new Error('مستند المرتجع لا يُسدَّد؛ السداد يكون على الفاتورة الأصلية.');
  if (current.status === 'ملغاة') throw new Error('لا يمكن سداد فاتورة ملغاة.');
  const remaining = roundMoney(Math.max(0, current.total - returnedTotalAbs(current.id, state.purchases) - current.paidAmount));
  const pay = assertCollectionWithinRemaining(amountToPay, remaining, 'مبلغ السداد');

  const newPaid = roundMoney(current.paidAmount + pay);
  const newStatus = newPaid >= current.total ? 'مكتملة' : 'آجل';
  const noteSuffix = clampStr(options?.notes || '', 60);

  const purchaseBranchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId
    : MAIN_BRANCH_ID;
  state.purchases[idx] = { ...current, paidAmount: newPaid, status: newStatus, updatedAt: ts };
  state.treasury.push({
    id: generateId('tx'),
    ownerId: LOCAL_OFFLINE_UID,
    branchId: purchaseBranchId,
    type: 'منصرف',
    category: 'سداد مورد',
    amount: pay,
    description: clampStr(
      `سداد آجل فاتورة ${current.invoiceNumber} - ${current.supplierName}${noteSuffix ? ` (${noteSuffix})` : ''}`,
      SCHEMA_LIMITS.TX_DESC_MAX,
    ),
    referenceType: 'purchase',
    referenceId: purchase.id,
    txDate: options?.txDate || todayDateStr(),
    currency:
      clampStr(
        current.currency || purchase.currency || state.shop.currency || 'ج.م',
        SCHEMA_LIMITS.CURRENCY_MAX,
      ) || 'ج.م',
    createdAt: ts,
    paymentMethod: options?.paymentMethod || 'نقدي',
  } as TreasuryTransaction);

  saveState(state);
}

export function cancelLocalPurchaseInvoice(
  purchase: PurchaseInvoice,
  actor?: AuditActor,
): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const idx = state.purchases.findIndex((p) => p.id === purchase.id);
  if (idx === -1) throw new Error('فاتورة الشراء غير موجودة.');
  const current = state.purchases[idx];
  if (current.isReturn) throw new Error('لا يمكن إلغاء مستند مرتجع مشتريات.');
  if (returnsFor(current.id, state.purchases).length > 0) {
    throw new Error('لا يمكن إلغاء فاتورة عليها مرتجعات؛ أكمل الإرجاع بمرتجع مشتريات بدلاً من الإلغاء حتى لا يتضاعف خصم المخزون والمال.');
  }
  if (current.status === 'ملغاة') return;
  const locked = findLockedClosingForDate(current.invoiceDate, state.closings);
  if (locked) throw new Error(formatLockedPeriodError(locked.toDate));

  const deductMap = new Map<string, number>();
  const lineNameMap = new Map<string, string>();
  for (const line of current.items) {
    deductMap.set(line.itemId, roundQty((deductMap.get(line.itemId) || 0) + line.qty));
    if (!lineNameMap.has(line.itemId) && line.itemName) lineNameMap.set(line.itemId, line.itemName);
  }

  const purchaseBranchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId
    : MAIN_BRANCH_ID;

  // Validate sufficient stock and whole-number piece safety before mutating any record.
  const stockChecks = [];
  const pieceCancelChanges = [];
  for (const [itemId, subQty] of deductMap.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item || !subQty) continue;
    const prevQty = getLocalBranchStockQty(state, purchaseBranchId, item);
    stockChecks.push({
      itemId,
      itemName: item.name || lineNameMap.get(itemId) || itemId,
      requiredQty: subQty,
      availableQty: prevQty,
    });
    pieceCancelChanges.push({
      itemName: item.name || lineNameMap.get(itemId) || itemId,
      unit: item.unit,
      prevQty,
      deltaQty: -subQty,
    });
  }
  assertCancelDoesNotCreateFractionalStock(pieceCancelChanges, 'فاتورة الشراء');
  const stockCheck = validatePurchaseCancelStock(stockChecks);
  if (!stockCheck.ok) {
    throw new Error(stockCheck.message);
  }

  for (const [itemId, subQty] of deductMap.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item || !subQty) continue;
    const prevQty = getLocalBranchStockQty(state, purchaseBranchId, item);
    setLocalBranchStockQty(state, purchaseBranchId, item, roundQty(prevQty - subQty), ts);
  }

  state.purchases[idx] = { ...current, status: 'ملغاة', updatedAt: ts };
  const reversals = computePurchaseReversal(current, state.treasury);
  if (reversals.length > 0) {
    const purchaseCurrency =
      clampStr(
        current.currency || purchase.currency || state.shop.currency || 'ج.م',
        SCHEMA_LIMITS.CURRENCY_MAX,
      ) || 'ج.م';
    const txDate = todayDateStr();
    for (const entry of reversals) {
      state.treasury.push({
        id: generateId('tx'),
        ownerId: LOCAL_OFFLINE_UID,
        branchId: purchaseBranchId,
        type: 'وارد',
        category: 'استرداد',
        amount: entry.amount,
        description: clampStr(
          `استرداد إلغاء فاتورة مشتريات ${current.invoiceNumber} (${entry.paymentMethod})`,
          SCHEMA_LIMITS.TX_DESC_MAX,
        ),
        referenceType: 'purchase',
        referenceId: purchase.id,
        txDate,
        currency: purchaseCurrency,
        paymentMethod: entry.paymentMethod,
        createdAt: ts,
      });
    }
  }

  pushLocalAuditLog(state, ts, {
    actor,
    branchId: purchaseBranchId,
    action: 'إلغاء',
    entityType: 'فاتورة مشتريات',
    entityId: current.id,
    entityLabel: `${current.invoiceNumber} — ${current.supplierName}`,
    details: `إلغاء فاتورة مشتريات بقيمة ${current.total} وخصم الكميات المضافة من المخزون`,
  });

  saveState(state);
}


export interface LocalReturnResult {
  returnId: string;
  returnNumber: string;
  refund: number;
  balanceReduction: number;
  totalAbs: number;
}

/**
 * Local sales return. Direct-line stock is restored here; FEFO batches and
 * recipe-ingredient stock are restored by the caller first
 * (restoreBatchesForCancelledSale with a partial cap), mirroring cancel.
 */
export function createLocalSaleReturn(params: {
  saleId: string;
  lines: ReturnLineRequest[];
  reason?: string;
  refundMethod?: PaymentMethod;
  shiftId?: string;
  actor?: AuditActor;
  returnId?: string;
  returnNumber?: string;
}): LocalReturnResult {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const current = state.sales.find((x) => x.id === params.saleId);
  if (!current) throw new Error('الفاتورة الأصلية غير موجودة.');
  const existing = returnsFor(current.id, state.sales);
  const comp = computeSaleReturn(current, existing, params.lines);
  const branchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId : MAIN_BRANCH_ID;

  // Validate resulting stock (fractional piece guard) before any mutation.
  const restoreMap = new Map<string, number>();
  for (const line of comp.lines) {
    const catalog = state.items.find((i) => i.id === line.itemId);
    if (line.skipStock || catalog?.itemKind === 'طبق بيع') continue;
    restoreMap.set(line.itemId, roundQty((restoreMap.get(line.itemId) || 0) + line.qty));
  }
  assertCancelDoesNotCreateFractionalStock(
    [...restoreMap.entries()].flatMap(([itemId, addQty]) => {
      const item = state.items.find((i) => i.id === itemId);
      return item ? [{
        itemName: item.name, unit: item.unit,
        prevQty: getLocalBranchStockQty(state, branchId, item), deltaQty: addQty,
      }] : [];
    }),
    'مرتجع المبيعات',
  );
  for (const [itemId, addQty] of restoreMap.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item) continue;
    setLocalBranchStockQty(state, branchId, item,
      roundQty(getLocalBranchStockQty(state, branchId, item) + addQty), ts);
  }

  const returnId = params.returnId || generateId('sret');
  const returnNumber = params.returnNumber || nextReturnNumber('SR', state.sales);
  const currency = clampStr(current.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
  state.sales.push({
    id: returnId,
    ownerId: LOCAL_OFFLINE_UID,
    invoiceNumber: returnNumber,
    ...(current.customerId ? { customerId: current.customerId } : {}),
    customerName: current.customerName,
    customerPhone: current.customerPhone,
    items: comp.lines,
    subtotal: comp.subtotal,
    serviceFee: comp.serviceFee,
    discount: comp.discount,
    total: comp.total,
    totalCost: comp.totalCost,
    paidAmount: comp.paidAmount,
    paymentMethod: comp.refund > 0 ? (params.refundMethod || 'نقدي') : 'آجل',
    status: 'مكتملة',
    notes: clampStr(params.reason || `مرتجع من فاتورة ${current.invoiceNumber}`, SCHEMA_LIMITS.NOTES_MAX),
    invoiceDate: todayDateStr(),
    branchId,
    ...(params.shiftId ? { shiftId: clampStr(params.shiftId, 128) } : { noShift: true }),
    subtotalBeforeTax: comp.subtotalBeforeTax,
    taxAmount: comp.taxAmount,
    ...(current.taxRate !== undefined ? { taxRate: current.taxRate } : {}),
    ...(current.taxInclusive !== undefined ? { taxInclusive: current.taxInclusive } : {}),
    deliveryFee: comp.deliveryFee,
    currency,
    ...(current.market ? { market: current.market } : {}),
    isReturn: true,
    originalInvoiceId: current.id,
    originalInvoiceNumber: current.invoiceNumber,
    createdIso: new Date().toISOString(),
    ...(params.actor?.name ? { cashierName: clampStr(params.actor.name, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
    createdAt: ts,
    updatedAt: ts,
  });
  if (comp.refund > 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId,
      type: 'منصرف',
      category: 'استرداد',
      amount: comp.refund,
      description: clampStr(`مرتجع مبيعات ${returnNumber} من فاتورة ${current.invoiceNumber} - ${current.customerName}`, SCHEMA_LIMITS.TX_DESC_MAX),
      referenceType: 'sale',
      referenceId: returnId,
      txDate: todayDateStr(),
      ...(params.shiftId ? { shiftId: clampStr(params.shiftId, 128) } : {}),
      currency,
      paymentMethod: params.refundMethod || 'نقدي',
      createdAt: ts,
    });
  }
  pushLocalAuditLog(state, ts, {
    actor: params.actor,
    branchId,
    action: 'إلغاء',
    entityType: 'فاتورة مبيعات',
    entityId: returnId,
    entityLabel: `${returnNumber} — مرتجع من ${current.invoiceNumber}`,
    details: `مرتجع مبيعات بقيمة ${Math.abs(comp.total)} (رد نقدي/بنكي ${comp.refund} وتخفيض مستحق ${comp.receivableReduction}) واسترجاع الكميات للمخزون`,
  });
  saveState(state);
  return {
    returnId, returnNumber, refund: comp.refund,
    balanceReduction: comp.receivableReduction, totalAbs: Math.abs(comp.total),
  };
}

/**
 * Local purchase return. Stock is deducted here after the caller deducted
 * the original purchase's FEFO batches; stock sufficiency is validated
 * before any mutation in this function too.
 */
export function createLocalPurchaseReturn(params: {
  purchaseId: string;
  lines: ReturnLineRequest[];
  reason?: string;
  refundMethod?: PaymentMethod;
  actor?: AuditActor;
  returnId?: string;
  returnNumber?: string;
}): LocalReturnResult {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const current = state.purchases.find((x) => x.id === params.purchaseId);
  if (!current) throw new Error('فاتورة الشراء الأصلية غير موجودة.');
  const existing = returnsFor(current.id, state.purchases);
  const comp = computePurchaseReturn(current, existing, params.lines);
  const branchId = current.branchId && isConcreteBranchId(current.branchId)
    ? current.branchId : MAIN_BRANCH_ID;

  const stockChecks = [];
  const pieceChanges = [];
  for (const [itemId, subQty] of comp.qtyByItem.entries()) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item) {
      throw new Error('أحد أصناف المرتجع غير موجود بالمخزون الحالي؛ لا يمكن إرجاعه. لم يتم حفظ أي شيء.');
    }
    const prevQty = getLocalBranchStockQty(state, branchId, item);
    stockChecks.push({ itemId, itemName: item.name, requiredQty: subQty, availableQty: prevQty });
    pieceChanges.push({ itemName: item.name, unit: item.unit, prevQty, deltaQty: -subQty });
  }
  assertCancelDoesNotCreateFractionalStock(pieceChanges, 'مرتجع المشتريات');
  const stockCheck = validatePurchaseCancelStock(stockChecks);
  if (!stockCheck.ok) {
    throw new Error(stockCheck.message.replace('إلغاء فاتورة الشراء', 'مرتجع المشتريات'));
  }
  for (const [itemId, subQty] of comp.qtyByItem.entries()) {
    const item = state.items.find((i) => i.id === itemId)!;
    setLocalBranchStockQty(state, branchId, item,
      roundQty(getLocalBranchStockQty(state, branchId, item) - subQty), ts);
  }

  const returnId = params.returnId || generateId('pret');
  const returnNumber = params.returnNumber || nextReturnNumber('PR', state.purchases);
  const currency = clampStr(current.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
  state.purchases.push({
    id: returnId,
    ownerId: LOCAL_OFFLINE_UID,
    invoiceNumber: returnNumber,
    ...(current.supplierId ? { supplierId: current.supplierId } : {}),
    supplierName: current.supplierName,
    supplierPhone: current.supplierPhone,
    items: comp.lines,
    total: comp.total,
    paidAmount: comp.paidAmount,
    paymentMethod: comp.refund > 0 ? (params.refundMethod || 'نقدي') : 'آجل',
    status: 'مكتملة',
    notes: clampStr(params.reason || `مرتجع من فاتورة ${current.invoiceNumber}`, SCHEMA_LIMITS.NOTES_MAX),
    invoiceDate: todayDateStr(),
    branchId,
    subtotalBeforeTax: comp.subtotalBeforeTax,
    taxAmount: comp.taxAmount,
    ...(current.taxRate !== undefined ? { taxRate: current.taxRate } : {}),
    ...(current.taxInclusive !== undefined ? { taxInclusive: current.taxInclusive } : {}),
    currency,
    ...(current.market ? { market: current.market } : {}),
    isReturn: true,
    originalInvoiceId: current.id,
    originalInvoiceNumber: current.invoiceNumber,
    createdAt: ts,
    updatedAt: ts,
  });
  if (comp.refund > 0) {
    state.treasury.push({
      id: generateId('tx'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId,
      type: 'وارد',
      category: 'استرداد',
      amount: comp.refund,
      description: clampStr(`مرتجع مشتريات ${returnNumber} من فاتورة ${current.invoiceNumber} - ${current.supplierName}`, SCHEMA_LIMITS.TX_DESC_MAX),
      referenceType: 'purchase',
      referenceId: returnId,
      txDate: todayDateStr(),
      currency,
      paymentMethod: params.refundMethod || 'نقدي',
      createdAt: ts,
    });
  }
  pushLocalAuditLog(state, ts, {
    actor: params.actor,
    branchId,
    action: 'إلغاء',
    entityType: 'فاتورة مشتريات',
    entityId: returnId,
    entityLabel: `${returnNumber} — مرتجع من ${current.invoiceNumber}`,
    details: `مرتجع مشتريات بقيمة ${Math.abs(comp.total)} (استرداد ${comp.refund} وتخفيض مستحق للمورد ${comp.payableReduction}) وخصم الكميات من المخزون`,
  });
  saveState(state);
  return {
    returnId, returnNumber, refund: comp.refund,
    balanceReduction: comp.payableReduction, totalAbs: Math.abs(comp.total),
  };
}

export function addLocalManualTreasuryTx(payload: {
  type: TreasuryType;
  category: TreasuryCategory;
  amount: number;
  description: string;
  txDate: string;
  shiftId?: string;
  currency?: string;
  paymentMethod?: PaymentMethod;
  branchId?: string;
}): string {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(payload.branchId);
  const cleanAmount = roundMoney(payload.amount);
  const cleanDesc = clampStr(payload.description, SCHEMA_LIMITS.TX_DESC_MAX);
  if (cleanAmount <= 0) throw new Error('يجب أن يكون المبلغ أكبر من صفر.');
  if (!cleanDesc) throw new Error('يرجى كتابة بيان الحركة المالية.');

  const state = loadState();
  const txDate = payload.txDate || todayDateStr();
  const locked = findLockedClosingForDate(txDate, state.closings);
  if (locked) throw new Error(formatLockedPeriodError(locked.toDate));

  const txId = generateId('tx');
  state.treasury.push({
    id: txId,
    ownerId: LOCAL_OFFLINE_UID,
    branchId,
    type: payload.type,
    category: payload.category,
    amount: cleanAmount,
    description: cleanDesc,
    referenceType: 'manual',
    referenceId: '',
    txDate,
    ...(payload.shiftId ? { shiftId: clampStr(payload.shiftId, 128) } : {}),
    currency:
      clampStr(payload.currency || state.shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) ||
      'ج.م',
    createdAt: nowTs(),
    paymentMethod: payload.paymentMethod || 'نقدي',
  } as TreasuryTransaction);

  saveState(state);
  return txId;
}

export function createLocalCheque(input: ChequeInput): ChequeRecord {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(input.branchId);
  const state = loadState();
  const clean = normalizeChequeInput({ ...input, branchId }, state.shop.currency);
  if (clean.partyId && !state.parties.some((p) => p.id === clean.partyId)) {
    throw new Error('الحساب المرتبط بالشيك غير موجود.');
  }
  const ts = nowTs();
  const cheque: ChequeRecord = {
    id: generateId('chq'),
    ownerId: LOCAL_OFFLINE_UID,
    branchId,
    direction: clean.direction,
    voucherNumber: nextVoucherNumber(clean.direction, state.cheques),
    amount: clean.amount,
    currency: clean.currency,
    bankName: clean.bankName,
    chequeNumber: clean.chequeNumber,
    ...(clean.partyId ? { partyId: clean.partyId } : {}),
    partyName: clean.partyName,
    issueDate: clean.issueDate,
    dueDate: clean.dueDate,
    status: 'قيد التحصيل',
    notes: clean.notes,
    ...(clean.photoUrl ? { photoUrl: clean.photoUrl } : {}),
    createdAt: ts,
    updatedAt: ts,
  };
  state.cheques.push(cheque);
  saveState(state);
  return cheque;
}

export function setLocalChequeStatus(
  chequeId: string,
  action: 'clear' | 'bounce' | 'cancel',
): ChequeRecord {
  assertNotReadOnly();
  const state = loadState();
  const cheque = state.cheques.find((c) => c.id === chequeId);
  if (!cheque) throw new Error('الشيك غير موجود.');
  const plan = planChequeTransition({
    cheque,
    action,
    today: todayDateStr(),
    party: cheque.partyId ? state.parties.find((p) => p.id === cheque.partyId) || null : null,
    parties: state.parties,
    sales: state.sales,
    purchases: state.purchases,
    treasury: state.treasury,
    shopCurrency: state.shop.currency,
  });
  if (plan.alreadyDone) return cheque;
  if (plan.treasury) {
    const locked = findLockedClosingForDate(plan.treasury.txDate, state.closings);
    if (locked) throw new Error(formatLockedPeriodError(locked.toDate));
    // Deterministic id: a repeated clear/bounce can never duplicate the
    // bank movement even if the status write is retried.
    if (!state.treasury.some((t) => t.id === plan.treasury!.id)) {
      state.treasury.push({
        ...plan.treasury,
        ownerId: LOCAL_OFFLINE_UID,
        createdAt: nowTs(),
      } as TreasuryTransaction);
      const ts = nowTs();
      for (const upd of plan.invoiceUpdates) {
        const list = upd.collection === 'sales' ? state.sales : state.purchases;
        const idx = list.findIndex((inv) => inv.id === upd.invoiceId);
        if (idx >= 0) {
          list[idx] = { ...list[idx], paidAmount: upd.newPaidAmount, status: upd.newStatus, updatedAt: ts };
        }
      }
    }
  }
  const updated: ChequeRecord = {
    ...cheque,
    status: plan.status,
    ...(plan.clearedDate ? { clearedDate: plan.clearedDate } : {}),
    ...(plan.treasuryTxId ? { treasuryTxId: plan.treasuryTxId } : {}),
    ...(plan.reversalTxId ? { reversalTxId: plan.reversalTxId } : {}),
    updatedAt: nowTs(),
  };
  state.cheques = state.cheques.map((c) => (c.id === chequeId ? updated : c));
  saveState(state);
  return updated;
}

export function seedLocalSampleFishCatalog(
  actor?: AuditActor,
  overrideBusinessType?: BusinessType,
): void {
  assertNotReadOnly();
  const state = loadState();
  if (
    state.items.length > 0 ||
    state.sales.length > 0 ||
    state.purchases.length > 0 ||
    state.parties.length > 0 ||
    state.treasury.length > 0
  ) {
    throw new Error('يمكن تحميل البيانات التجريبية في مساحة عمل فارغة فقط لحماية بياناتك الفعلية.');
  }
  const ts = nowTs();
  const targetType = isValidBusinessType(overrideBusinessType)
    ? overrideBusinessType
    : state.shop.businessType;
  const sampleItems = getSampleItemsForBusiness(targetType);
  const cfg = getBusinessTypeConfig(targetType);

  const resolvedSeedType = resolveBusinessType(targetType);
  for (const item of sampleItems) {
    state.items.push({
      id: generateId('fish'),
      ownerId: LOCAL_OFFLINE_UID,
      ...item,
      businessType: resolvedSeedType,
      openingStock: item.stockQty,
      active: true,
      isDemo: true,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  // No demo opening capital: a fake 15000 treasury balance misled reports.

  pushLocalAuditLog(state, ts, {
    actor,
    action: 'بيانات تجريبية',
    entityType: 'النظام',
    entityId: 'demo-seed',
    entityLabel: 'وضع التجربة',
    details: `إضافة أصناف تجريبية لنشاط ${cfg.shortLabel} (8 أصناف)`,
  });

  saveState(state);
}

export function clearLocalDemoData(actor?: AuditActor): { itemsRemoved: number; txRemoved: number } {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const beforeItems = state.items.length;
  const beforeTx = state.treasury.length;
  state.items = state.items.filter((i) => !i.isDemo);
  state.treasury = state.treasury.filter((t) => !t.isDemo);
  const itemsRemoved = beforeItems - state.items.length;
  const txRemoved = beforeTx - state.treasury.length;
  if (itemsRemoved > 0 || txRemoved > 0) {
    pushLocalAuditLog(state, ts, {
      actor,
      action: 'بيانات تجريبية',
      entityType: 'النظام',
      entityId: 'demo-clear',
      entityLabel: 'حذف البيانات التجريبية',
      details: `تم حذف ${itemsRemoved} صنف تجريبي و ${txRemoved} حركة خزينة تجريبية`,
    });
    saveState(state);
  }
  return { itemsRemoved, txRemoved };
}

export interface LocalShopRestoreCounts {
  itemsRestored: number;
  partiesRestored: number;
  stocktakesRestored: number;
  salesRestored: number;
  purchasesRestored: number;
  treasuryRestored: number;
  chequesRestored: number;
  staffRestored: number;
  auditLogsRestored: number;
  closingsRestored: number;
  migrationStocktakesCreated?: number;
  migrationAdjustedCount?: number;
}

export interface LocalShopRestoreBundle {
  state: LocalDbState;
  counters: LocalInvoiceCounters;
  shouldWriteCounters: boolean;
  branchesToSave: Branch[] | null;
  counts: LocalShopRestoreCounts;
  migrationWarning?: string;
}

/**
 * Builds and validates the full local shop + branch directory restore payload
 * purely in memory without touching localStorage.
 */
export function buildLocalShopRestoreBundle(
  backup: ShopBackupPayload,
  actor?: AuditActor,
  migrationApproval?: PieceMigrationApproval,
): LocalShopRestoreBundle {
  const migration = assertOrResolvePieceMigration(backup, migrationApproval);
  const prevState = peekLocalState();
  const ts = nowTs();
  const validIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
  const cleanId = (raw: unknown, prefix: string): string =>
    typeof raw === 'string' && validIdRe.test(raw) ? raw : generateId(prefix);
  const validDateRe = /^\d{4}-\d{2}-\d{2}$/;
  const cleanDate = (raw: unknown): string =>
    typeof raw === 'string' && validDateRe.test(raw) ? raw : todayDateStr();

  const bShop = backup.shop || ({} as ShopBackupPayload['shop']);
  const nextMarketTaxNumbers = bShop.marketTaxNumbers
    ? sanitizeMarketTaxNumbers(bShop.marketTaxNumbers, SCHEMA_LIMITS.TAX_REG_MAX)
    : undefined;
  const nextShop: ShopProfile = {
    ownerId: LOCAL_OFFLINE_UID,
    shopName: clampStr(String(bShop.shopName || ''), SCHEMA_LIMITS.SHOP_NAME_MAX) || 'نشار',
    currency: clampStr(String(bShop.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م',
    phone: clampStr(String(bShop.phone || ''), SCHEMA_LIMITS.PHONE_MAX),
    address: clampStr(String(bShop.address || ''), SCHEMA_LIMITS.ADDRESS_MAX),
    nextSaleSeq: Math.max(1, Math.min(10_000_000, Math.round(Number(bShop.nextSaleSeq) || 1))),
    nextPurchaseSeq: Math.max(1, Math.min(10_000_000, Math.round(Number(bShop.nextPurchaseSeq) || 1))),
    ...(bShop.idleLockMinutes !== undefined
      ? { idleLockMinutes: Math.max(1, Math.min(120, Math.round(Number(bShop.idleLockMinutes) || 5))) }
      : {}),
    ...(bShop.onboardingCompleted !== undefined ? { onboardingCompleted: Boolean(bShop.onboardingCompleted) } : {}),
    ...(bShop.market === 'EG' || bShop.market === 'SA' || bShop.market === 'OTHER' ? { market: bShop.market } : {}),
    ...(isValidBusinessType(bShop.businessType) ? { businessType: bShop.businessType } : {}),
    ...(bShop.taxEnabled !== undefined ? { taxEnabled: Boolean(bShop.taxEnabled) } : {}),
    ...(bShop.taxRate !== undefined
      ? { taxRate: roundMoney(Math.max(0, Math.min(50, Number(bShop.taxRate) || 0))) }
      : {}),
    ...(bShop.taxInclusive !== undefined ? { taxInclusive: Boolean(bShop.taxInclusive) } : {}),
    ...(bShop.taxRegistrationNumber !== undefined
      ? { taxRegistrationNumber: clampStr(String(bShop.taxRegistrationNumber), SCHEMA_LIMITS.TAX_REG_MAX) }
      : {}),
    ...(nextMarketTaxNumbers ? { marketTaxNumbers: nextMarketTaxNumbers } : {}),
    ...(bShop.foodCostAlertPercent !== undefined
      ? { foodCostAlertPercent: roundMoney(Math.max(1, Math.min(100, Number(bShop.foodCostAlertPercent) || 35))) }
      : {}),
    ...(bShop.foodCostMethod === 'lastPurchase' || bShop.foodCostMethod === 'weightedAvg'
      ? { foodCostMethod: bShop.foodCostMethod }
      : {}),
    ...(bShop.requireOpenShift !== undefined ? { requireOpenShift: Boolean(bShop.requireOpenShift) } : {}),
    ...(bShop.maxDiscountWithoutPin !== undefined
      ? { maxDiscountWithoutPin: roundMoney(Math.max(0, Math.min(100, Number(bShop.maxDiscountWithoutPin) || 0))) }
      : {}),
    ...(bShop.printPaperSize === '80mm' || bShop.printPaperSize === '58mm' || bShop.printPaperSize === 'a4'
      ? { printPaperSize: bShop.printPaperSize }
      : {}),
    ...(bShop.logoUrl !== undefined ? { logoUrl: sanitizeShopLogoUrl(bShop.logoUrl) } : {}),
    ...(bShop.showKitchenPreview !== undefined ? { showKitchenPreview: Boolean(bShop.showKitchenPreview) } : {}),
    ...(bShop.showMenuQrOnInvoice !== undefined ? { showMenuQrOnInvoice: Boolean(bShop.showMenuQrOnInvoice) } : {}),
    ...(bShop.invoiceFooterMessage !== undefined ? { invoiceFooterMessage: sanitizeInvoiceFooterMessage(bShop.invoiceFooterMessage) } : {}),
    ...(bShop.supportPhone !== undefined ? { supportPhone: sanitizeSupportPhone(String(bShop.supportPhone), bShop.market) } : {}),
    ...(bShop.deliveryPlatforms !== undefined ? { deliveryPlatforms: sanitizeDeliveryPlatforms(bShop.deliveryPlatforms) } : {}),
    ...(bShop.etaEnabled !== undefined ? { etaEnabled: Boolean(bShop.etaEnabled) } : {}),
    ...(bShop.etaEnvironment === 'preprod' || bShop.etaEnvironment === 'prod'
      ? { etaEnvironment: bShop.etaEnvironment }
      : {}),
    ...(bShop.etaActivityCode !== undefined ? { etaActivityCode: clampStr(String(bShop.etaActivityCode), 20) } : {}),
    ...(bShop.etaBranchId !== undefined ? { etaBranchId: clampStr(String(bShop.etaBranchId), 20) } : {}),
    ...(bShop.etaDocumentTypeVersion === '0.9' || bShop.etaDocumentTypeVersion === '1.0'
      ? { etaDocumentTypeVersion: bShop.etaDocumentTypeVersion }
      : {}),
    ...(bShop.etaDefaultItemType === 'EGS' || bShop.etaDefaultItemType === 'GS1'
      ? { etaDefaultItemType: bShop.etaDefaultItemType }
      : {}),
    ...(bShop.etaDefaultItemCode !== undefined ? { etaDefaultItemCode: clampStr(String(bShop.etaDefaultItemCode), 64) } : {}),
    ...(bShop.etaIssuerGovernorate !== undefined ? { etaIssuerGovernorate: clampStr(String(bShop.etaIssuerGovernorate), 60) } : {}),
    ...(bShop.etaIssuerRegionCity !== undefined ? { etaIssuerRegionCity: clampStr(String(bShop.etaIssuerRegionCity), 60) } : {}),
    ...(bShop.etaIssuerStreet !== undefined ? { etaIssuerStreet: clampStr(String(bShop.etaIssuerStreet), 120) } : {}),
    ...(bShop.etaIssuerBuildingNumber !== undefined ? { etaIssuerBuildingNumber: clampStr(String(bShop.etaIssuerBuildingNumber), 30) } : {}),
    createdAt: prevState.shop.createdAt || ts,
    updatedAt: ts,
  };

  // Resolve deduplicated branchStock FIRST so main-branch entries serve as the
  // authoritative source from which item-level stockQty/minStock mirrors are derived.
  const rawItemUnitByOrigId = new Map<string, FishUnit>();
  const rawItemNameByOrigId = new Map<string, string>();
  for (const rawItem of backup.items || []) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const origId = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : '';
    const name = clampStr(String(rawItem.name || ''), SCHEMA_LIMITS.ITEM_NAME_MAX);
    if (!name || !origId) continue;
    rawItemUnitByOrigId.set(origId, FISH_UNITS.includes(rawItem.unit) ? rawItem.unit : 'كجم');
    rawItemNameByOrigId.set(origId, name);
  }

  const nextBranchStockByDocId = new Map<string, BranchStockEntry>();
  const resolvedMainBranchValues = new Map<string, { stockQty: number; minStock: number }>();
  if (Array.isArray(backup.branchStock)) {
    for (const e of backup.branchStock) {
      if (!e || !isConcreteBranchId(e.branchId) || typeof e.itemId !== 'string' || !e.itemId) continue;
      const docId = makeBranchStockDocId(e.branchId, e.itemId);
      const resolvedUnit = rawItemUnitByOrigId.get(e.itemId) || e.unit;
      const rawStock = Math.max(0, Number(e.stockQty) || 0);
      const rawMin = Math.max(0, Number(e.minStock) || 0);
      const brStockKey = makeBranchMigrationKey(e.branchId, e.itemId, 'stockQty');
      const brMinKey = makeBranchMigrationKey(e.branchId, e.itemId, 'minStock');
      const resolvedStock =
        brStockKey in migration.valuesByKey ? migration.valuesByKey[brStockKey] : rawStock;
      const resolvedMin =
        brMinKey in migration.valuesByKey ? migration.valuesByKey[brMinKey] : rawMin;
      const labelName = clampStr(String(e.itemName || rawItemNameByOrigId.get(e.itemId) || e.itemId), 120);
      assertUnitQty(resolvedStock, resolvedUnit, `رصيد الفرع للصنف «${labelName}» في النسخة الاحتياطية`, { allowZero: true });
      assertUnitQty(resolvedMin, resolvedUnit, `حد النقص في الفرع للصنف «${labelName}» في النسخة الاحتياطية`, { allowZero: true });
      const cleanStock = roundQty(resolvedStock);
      const cleanMin = Math.max(0, roundQty(resolvedMin));
      nextBranchStockByDocId.set(docId, {
        id: docId,
        ownerId: LOCAL_OFFLINE_UID,
        branchId: e.branchId,
        itemId: e.itemId,
        itemName: clampStr(String(e.itemName || ''), 120),
        unit: e.unit,
        stockQty: cleanStock,
        minStock: cleanMin,
      });
      if (e.branchId === MAIN_BRANCH_ID) {
        resolvedMainBranchValues.set(e.itemId, { stockQty: cleanStock, minStock: cleanMin });
      }
    }
  }

  const nextItems: FishItem[] = [];
  const seenItemIds = new Set<string>();
  for (const rawItem of backup.items || []) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    let id = cleanId(rawItem.id, 'fish');
    if (seenItemIds.has(id)) id = generateId('fish');
    const name = clampStr(String(rawItem.name || ''), SCHEMA_LIMITS.ITEM_NAME_MAX);
    if (!name) continue;
    seenItemIds.add(id);
    const unit = FISH_UNITS.includes(rawItem.unit) ? rawItem.unit : 'كجم';
    const origId = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : '';
    const rawStockNum = Math.max(0, Number(rawItem.stockQty) || 0);
    const rawOpeningNum = Math.max(
      0,
      rawItem.openingStock !== undefined ? Number(rawItem.openingStock) || 0 : rawStockNum,
    );
    const rawMinNum = Math.max(0, Number(rawItem.minStock) || 0);
    const openingKey = origId ? makeItemMigrationKey(origId, 'openingStock') : '';
    const resolvedStockNum = resolveRestoredItemFieldFromMain(
      origId,
      'stockQty',
      rawStockNum,
      resolvedMainBranchValues,
      migration.valuesByKey,
    );
    const resolvedOpeningNum =
      openingKey && openingKey in migration.valuesByKey ? migration.valuesByKey[openingKey] : rawOpeningNum;
    const resolvedMinNum = resolveRestoredItemFieldFromMain(
      origId,
      'minStock',
      rawMinNum,
      resolvedMainBranchValues,
      migration.valuesByKey,
    );
    assertUnitQty(resolvedStockNum, unit, `رصيد الصنف «${name}» في النسخة الاحتياطية`, { allowZero: true });
    assertUnitQty(resolvedOpeningNum, unit, `رصيد أول المدة للصنف «${name}» في النسخة الاحتياطية`, { allowZero: true });
    assertUnitQty(resolvedMinNum, unit, `حد النقص للصنف «${name}» في النسخة الاحتياطية`, { allowZero: true });
    const stockQty = roundQty(resolvedStockNum);
    const openingStockVal = roundQty(resolvedOpeningNum);
    const minStockVal = roundQty(resolvedMinNum);
    const barcode = rawItem.barcode !== undefined ? clampStr(String(rawItem.barcode), SCHEMA_LIMITS.BARCODE_MAX) : undefined;
    nextItems.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      name,
      category: sanitizeCategory(rawItem.category),
      unit,
      buyPrice: roundMoney(Math.max(0, Number(rawItem.buyPrice) || 0)),
      sellPrice: roundMoney(Math.max(0, Number(rawItem.sellPrice) || 0)),
      openingStock: openingStockVal,
      stockQty,
      minStock: minStockVal,
      imageUrl: clampStr(String(rawItem.imageUrl || ''), SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX),
      ...(barcode !== undefined ? { barcode } : {}),
      active: rawItem.active !== false,
      ...(rawItem.isDemo !== undefined ? { isDemo: Boolean(rawItem.isDemo) } : {}),
      ...(rawItem.itemKind === 'عادي' || rawItem.itemKind === 'طبق بيع' || rawItem.itemKind === 'خام ومخزون'
        ? { itemKind: rawItem.itemKind }
        : {}),
      ...(rawItem.taxExempt !== undefined ? { taxExempt: Boolean(rawItem.taxExempt) } : {}),
      ...(rawItem.showInMenu !== undefined ? { showInMenu: Boolean(rawItem.showInMenu) } : {}),
      ...(typeof rawItem.offerPrice === 'number' && Number.isFinite(rawItem.offerPrice) ? { offerPrice: Math.max(0, Math.min(1000000, rawItem.offerPrice)) } : {}),
      ...(typeof rawItem.offerStartsAt === 'string' ? { offerStartsAt: /^\d{4}-\d{2}-\d{2}$/.test(rawItem.offerStartsAt) ? rawItem.offerStartsAt : '' } : {}),
      ...(typeof rawItem.offerEndsAt === 'string' ? { offerEndsAt: /^\d{4}-\d{2}-\d{2}$/.test(rawItem.offerEndsAt) ? rawItem.offerEndsAt : '' } : {}),
      ...(isValidBusinessType(rawItem.businessType) ? { businessType: rawItem.businessType } : {}),
      createdAt: ts,
      updatedAt: ts,
    });
  }

  const nextParties: PartyAccount[] = [];
  const seenPartyIds = new Set<string>();
  for (const rawParty of backup.parties || []) {
    if (!rawParty || typeof rawParty !== 'object') continue;
    let id = cleanId(rawParty.id, 'pty');
    if (seenPartyIds.has(id)) id = generateId('pty');
    const name = clampStr(String(rawParty.name || ''), SCHEMA_LIMITS.PARTY_NAME_MAX);
    if (!name) continue;
    seenPartyIds.add(id);
    nextParties.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      name,
      phone: clampStr(String(rawParty.phone || ''), SCHEMA_LIMITS.PHONE_MAX),
      type: PARTY_TYPES.includes(rawParty.type) ? rawParty.type : 'عميل',
      accountType: ACCOUNT_CLASSIFICATIONS.includes(rawParty.accountType) ? rawParty.accountType : 'مختلط',
      openingBalance: roundMoney(Math.max(0, Number(rawParty.openingBalance) || 0)),
      notes: clampStr(String(rawParty.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
      createdAt: ts,
      updatedAt: ts,
    });
  }

  const nextStocktakes: StocktakeRecord[] = [];
  const seenStkIds = new Set<string>();
  for (const rawStk of backup.stocktakes || []) {
    if (!rawStk || typeof rawStk !== 'object') continue;
    if (!Array.isArray(rawStk.items) || rawStk.items.length === 0) continue;
    let id = cleanId(rawStk.id, 'stk');
    if (seenStkIds.has(id)) id = generateId('stk');
    seenStkIds.add(id);
    nextStocktakes.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof rawStk.branchId === 'string' && isConcreteBranchId(rawStk.branchId)
        ? { branchId: rawStk.branchId }
        : {}),
      stocktakeDate: cleanDate(rawStk.stocktakeDate),
      type: rawStk.type === 'رصيد أول المدة' ? 'رصيد أول المدة' : 'جرد دوري',
      items: rawStk.items.slice(0, SCHEMA_LIMITS.MAX_STOCKTAKE_LINES),
      totalDiffValue: roundMoney(Number(rawStk.totalDiffValue) || 0),
      notes: clampStr(String(rawStk.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
      createdAt: ts,
    });
  }

  const backupFallbackCur = nextShop.currency || 'ج.م';
  const validOrderTypes: OrderType[] = ['صالة', 'سفري', 'توصيل', 'مباشر'];
  const nextSales: SaleInvoice[] = [];
  const seenSaleIds = new Set<string>();
  const restoredSaleIdMap = new Map<string, string>();
  for (const rawSale of backup.sales || []) {
    if (!rawSale || typeof rawSale !== 'object') continue;
    if (!Array.isArray(rawSale.items) || rawSale.items.length === 0) continue;
    let id = cleanId(rawSale.id, 'sale');
    if (seenSaleIds.has(id)) id = generateId('sale');
    seenSaleIds.add(id);
    if (rawSale.id) restoredSaleIdMap.set(String(rawSale.id), id);
    const saleIsReturn = rawSale.isReturn === true;
    const saleMoney = (v: unknown) => {
      const n = roundMoney(Number(v) || 0);
      return saleIsReturn ? Math.max(-10000000, Math.min(0, n)) : Math.max(0, n);
    };
    const rawCur = clampStr(String(rawSale.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX);
    const rawMkt: MarketCode | undefined =
      rawSale.market === 'EG' || rawSale.market === 'SA' || rawSale.market === 'OTHER'
        ? rawSale.market
        : undefined;
    nextSales.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof rawSale.branchId === 'string' && isConcreteBranchId(rawSale.branchId)
        ? { branchId: rawSale.branchId }
        : {}),
      invoiceNumber: clampStr(String(rawSale.invoiceNumber || id), 40) || id,
      customerId: clampStr(String(rawSale.customerId || ''), 128),
      customerName: clampStr(String(rawSale.customerName || ''), SCHEMA_LIMITS.PARTY_NAME_MAX) || 'عميل نقدي',
      customerPhone: clampStr(String(rawSale.customerPhone || ''), SCHEMA_LIMITS.PHONE_MAX),
      items: rawSale.items.slice(0, SCHEMA_LIMITS.MAX_INVOICE_LINES),
      subtotal: saleMoney(rawSale.subtotal),
      serviceFee: saleMoney(rawSale.serviceFee),
      discount: saleMoney(rawSale.discount),
      total: saleMoney(rawSale.total),
      totalCost: saleMoney(rawSale.totalCost),
      paidAmount: saleMoney(rawSale.paidAmount),
      paymentMethod: PAYMENT_METHODS.includes(rawSale.paymentMethod) ? rawSale.paymentMethod : 'نقدي',
      status: rawSale.status === 'ملغاة' ? 'ملغاة' : rawSale.status === 'آجل' ? 'آجل' : 'مكتملة',
      notes: clampStr(String(rawSale.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: cleanDate(rawSale.invoiceDate),
      ...(rawSale.shiftId ? { shiftId: clampStr(String(rawSale.shiftId), 128) } : {}),
      ...(validOrderTypes.includes(rawSale.orderType as OrderType) ? { orderType: rawSale.orderType } : {}),
      ...(rawSale.tableName !== undefined ? { tableName: clampStr(String(rawSale.tableName), 60) } : {}),
      ...(rawSale.subtotalBeforeTax !== undefined
        ? { subtotalBeforeTax: saleMoney(rawSale.subtotalBeforeTax) }
        : {}),
      ...(rawSale.taxAmount !== undefined ? { taxAmount: saleMoney(rawSale.taxAmount) } : {}),
      ...(rawSale.taxRate !== undefined
        ? { taxRate: roundMoney(Math.max(0, Math.min(50, Number(rawSale.taxRate) || 0))) }
        : {}),
      ...(rawSale.taxInclusive !== undefined ? { taxInclusive: Boolean(rawSale.taxInclusive) } : {}),
      ...(rawSale.deliveryFee !== undefined
        ? { deliveryFee: saleMoney(rawSale.deliveryFee) }
        : {}),
      ...(rawSale.deliveryPlatformName !== undefined
        ? { deliveryPlatformName: clampStr(String(rawSale.deliveryPlatformName || ''), 40) }
        : {}),
      ...(rawSale.deliveryCommissionPercent !== undefined
        ? { deliveryCommissionPercent: clampCommissionPercent(Number(rawSale.deliveryCommissionPercent) || 0), deliveryCommissionType: rawSale.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent', deliveryCommissionFixedAmount: clampFixedCommission(Number(rawSale.deliveryCommissionFixedAmount) || 0) }
        : {}),
      ...(rawSale.deliveryCommissionAmount !== undefined
        ? {
            deliveryCommissionAmount: roundMoney(
              Math.max(0, Math.min(10000000, Number(rawSale.deliveryCommissionAmount) || 0)),
            ),
          }
        : {}),
      ...(rawSale.platformCommissionSettled !== undefined
        ? { platformCommissionSettled: roundMoney(Math.max(0, Math.min(10000000, Number(rawSale.platformCommissionSettled) || 0))) }
        : {}),
      ...(rawCur ? { currency: rawCur } : {}),
      ...(rawMkt ? { market: rawMkt } : {}),
      ...(rawSale.sellerName !== undefined
        ? { sellerName: clampStr(String(rawSale.sellerName), SCHEMA_LIMITS.SHOP_NAME_MAX) }
        : {}),
      ...(rawSale.sellerPhone !== undefined
        ? { sellerPhone: clampStr(String(rawSale.sellerPhone), SCHEMA_LIMITS.PHONE_MAX) }
        : {}),
      ...(rawSale.sellerAddress !== undefined
        ? { sellerAddress: clampStr(String(rawSale.sellerAddress), SCHEMA_LIMITS.ADDRESS_MAX) }
        : {}),
      ...(rawSale.sellerTaxNumber !== undefined
        ? { sellerTaxNumber: clampStr(String(rawSale.sellerTaxNumber), SCHEMA_LIMITS.TAX_REG_MAX) }
        : {}),
      ...(rawSale.createdIso ? { createdIso: clampStr(String(rawSale.createdIso), 40) } : {}),
      ...(rawSale.cashierName ? { cashierName: clampStr(String(rawSale.cashierName), SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
      ...(rawSale.overrideReason
        ? { overrideReason: clampStr(String(rawSale.overrideReason), SCHEMA_LIMITS.OVERRIDE_REASON_MAX) }
        : {}),
      ...(rawSale.approvedByName
        ? { approvedByName: clampStr(String(rawSale.approvedByName), SCHEMA_LIMITS.STAFF_NAME_MAX) }
        : {}),
      ...(rawSale.etaStatus === 'pending' ||
      rawSale.etaStatus === 'submitted' ||
      rawSale.etaStatus === 'valid' ||
      rawSale.etaStatus === 'invalid' ||
      rawSale.etaStatus === 'rejected' ||
      rawSale.etaStatus === 'error'
        ? { etaStatus: rawSale.etaStatus }
        : {}),
      ...(rawSale.etaUuid ? { etaUuid: clampStr(String(rawSale.etaUuid), 100) } : {}),
      ...(rawSale.etaSubmissionId ? { etaSubmissionId: clampStr(String(rawSale.etaSubmissionId), 100) } : {}),
      ...(rawSale.etaLongId ? { etaLongId: clampStr(String(rawSale.etaLongId), 150) } : {}),
      ...(rawSale.etaSubmittedAt ? { etaSubmittedAt: clampStr(String(rawSale.etaSubmittedAt), 40) } : {}),
      ...(rawSale.etaResponseMessage
        ? { etaResponseMessage: clampStr(String(rawSale.etaResponseMessage), 300) }
        : {}),
      ...(saleIsReturn
        ? {
            isReturn: true,
            originalInvoiceId: clampStr(String(rawSale.originalInvoiceId || ''), 128),
            originalInvoiceNumber: clampStr(String(rawSale.originalInvoiceNumber || ''), 40),
          }
        : {}),
      createdAt: ts,
      updatedAt: ts,
    });
  }

  for (const sale of nextSales) {
    if (sale.isReturn && sale.originalInvoiceId) {
      sale.originalInvoiceId = restoredSaleIdMap.get(sale.originalInvoiceId) || sale.originalInvoiceId;
    }
  }
  const nextPurchases: PurchaseInvoice[] = [];
  const restoredPurchaseIdMap = new Map<string, string>();
  const seenPurIds = new Set<string>();
  for (const rawPur of backup.purchases || []) {
    if (!rawPur || typeof rawPur !== 'object') continue;
    if (!Array.isArray(rawPur.items) || rawPur.items.length === 0) continue;
    let id = cleanId(rawPur.id, 'pur');
    if (seenPurIds.has(id)) id = generateId('pur');
    seenPurIds.add(id);
    if (rawPur.id) restoredPurchaseIdMap.set(String(rawPur.id), id);
    const purIsReturn = rawPur.isReturn === true;
    const purMoney = (v: unknown) => {
      const n = roundMoney(Number(v) || 0);
      return purIsReturn ? Math.max(-10000000, Math.min(0, n)) : Math.max(0, n);
    };
    const rawCur = clampStr(String(rawPur.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX);
    const rawMkt: MarketCode | undefined =
      rawPur.market === 'EG' || rawPur.market === 'SA' || rawPur.market === 'OTHER'
        ? rawPur.market
        : undefined;
    nextPurchases.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof rawPur.branchId === 'string' && isConcreteBranchId(rawPur.branchId)
        ? { branchId: rawPur.branchId }
        : {}),
      invoiceNumber: clampStr(String(rawPur.invoiceNumber || id), 40) || id,
      supplierId: clampStr(String(rawPur.supplierId || ''), 128),
      supplierName: clampStr(String(rawPur.supplierName || ''), SCHEMA_LIMITS.PARTY_NAME_MAX) || 'مورد',
      supplierPhone: clampStr(String(rawPur.supplierPhone || ''), SCHEMA_LIMITS.PHONE_MAX),
      items: rawPur.items.slice(0, SCHEMA_LIMITS.MAX_INVOICE_LINES),
      total: purMoney(rawPur.total),
      paidAmount: purMoney(rawPur.paidAmount),
      paymentMethod: PAYMENT_METHODS.includes(rawPur.paymentMethod) ? rawPur.paymentMethod : 'نقدي',
      status: rawPur.status === 'ملغاة' ? 'ملغاة' : rawPur.status === 'آجل' ? 'آجل' : 'مكتملة',
      notes: clampStr(String(rawPur.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: cleanDate(rawPur.invoiceDate),
      ...(rawPur.subtotalBeforeTax !== undefined
        ? { subtotalBeforeTax: purMoney(rawPur.subtotalBeforeTax) }
        : {}),
      ...(rawPur.taxAmount !== undefined ? { taxAmount: purMoney(rawPur.taxAmount) } : {}),
      ...(rawPur.taxRate !== undefined
        ? { taxRate: roundMoney(Math.max(0, Math.min(50, Number(rawPur.taxRate) || 0))) }
        : {}),
      ...(rawPur.taxInclusive !== undefined ? { taxInclusive: Boolean(rawPur.taxInclusive) } : {}),
      ...(rawCur ? { currency: rawCur } : {}),
      ...(rawMkt ? { market: rawMkt } : {}),
      ...(purIsReturn
        ? {
            isReturn: true,
            originalInvoiceId: clampStr(String(rawPur.originalInvoiceId || ''), 128),
            originalInvoiceNumber: clampStr(String(rawPur.originalInvoiceNumber || ''), 40),
          }
        : {}),
      createdAt: ts,
      updatedAt: ts,
    });
  }
  for (const pur of nextPurchases) {
    if (pur.isReturn && pur.originalInvoiceId) {
      pur.originalInvoiceId = restoredPurchaseIdMap.get(pur.originalInvoiceId) || pur.originalInvoiceId;
    }
  }

  const restoreSaleCurMap = new Map<string, string>();
  for (const s of nextSales) {
    if (s.currency) restoreSaleCurMap.set(s.id, s.currency);
  }
  const restorePurchaseCurMap = new Map<string, string>();
  for (const p of nextPurchases) {
    if (p.currency) restorePurchaseCurMap.set(p.id, p.currency);
  }

  const validCats: TreasuryCategory[] = [
    'مبيعات', 'مشتريات', 'تحصيل آجل', 'سداد مورد', 'مصروف تشغيل', 'رأس مال', 'مسحوبات', 'استرداد',
  ];
  const nextTreasury: TreasuryTransaction[] = [];
  const seenTxIds = new Set<string>();
  for (const rawTx of backup.treasury || []) {
    if (!rawTx || typeof rawTx !== 'object') continue;
    const amount = roundMoney(Number(rawTx.amount) || 0);
    if (amount <= 0) continue;
    let id = cleanId(rawTx.id, 'tx');
    if (seenTxIds.has(id)) id = generateId('tx');
    seenTxIds.add(id);
    const type: TreasuryType = rawTx.type === 'وارد' ? 'وارد' : 'منصرف';
    const rawRefType =
      rawTx.referenceType === 'sale' || rawTx.referenceType === 'purchase' || rawTx.referenceType === 'party'
        ? rawTx.referenceType
        : 'manual';
    const rawRefId = clampStr(String(rawTx.referenceId || ''), 128);
    const refExists =
      rawRefType === 'manual' ||
      (rawRefType === 'sale' && seenSaleIds.has(rawRefId)) ||
      (rawRefType === 'purchase' && seenPurIds.has(rawRefId)) ||
      (rawRefType === 'party' && seenPartyIds.has(rawRefId));
    const txCur =
      clampStr(
        resolveTreasuryCurrency(
          { currency: rawTx.currency, referenceType: rawRefType, referenceId: rawRefId },
          restoreSaleCurMap,
          restorePurchaseCurMap,
          backupFallbackCur,
        ),
        SCHEMA_LIMITS.CURRENCY_MAX,
      ) || 'ج.م';
    // Preserve the movement's own payment method and original creation
    // time; old backups without paymentMethod recover it from the
    // linked invoice so bank money is not reclassified as cash.
    const restoredPaymentMethod =
      clampStr(String(rawTx.paymentMethod || ''), 64) ||
      (rawRefType === 'sale'
        ? nextSales.find((s) => s.id === rawRefId)?.paymentMethod || ''
        : rawRefType === 'purchase'
          ? nextPurchases.find((p) => p.id === rawRefId)?.paymentMethod || ''
          : '');
    const restoredCreatedAtMs = treasuryCreatedAtMs({
      createdAtMs: Number(rawTx.createdAtMs),
    });
    const restoredAllocations = Array.isArray(rawTx.allocations)
      ? rawTx.allocations
          .filter(
            (a) =>
              a &&
              typeof a === 'object' &&
              String(a.invoiceId || '') &&
              Number.isFinite(Number(a.amount)),
          )
          .map((a) => ({
            invoiceId: clampStr(String(a.invoiceId), 128),
            amount: roundMoney(Number(a.amount)),
          }))
      : undefined;
    nextTreasury.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof rawTx.branchId === 'string' && isConcreteBranchId(rawTx.branchId)
        ? { branchId: rawTx.branchId }
        : {}),
      type,
      category: validCats.includes(rawTx.category) ? rawTx.category : type === 'وارد' ? 'رأس مال' : 'مصروف تشغيل',
      amount,
      description: clampStr(String(rawTx.description || 'حركة مستعادة'), SCHEMA_LIMITS.TX_DESC_MAX) || 'حركة مستعادة',
      referenceType: refExists ? rawRefType : 'manual',
      referenceId: refExists ? rawRefId : '',
      txDate: cleanDate(rawTx.txDate),
      ...(rawTx.isDemo !== undefined ? { isDemo: Boolean(rawTx.isDemo) } : {}),
      ...(rawTx.shiftId ? { shiftId: clampStr(String(rawTx.shiftId), 128) } : {}),
      currency: txCur,
      ...(restoredPaymentMethod ? { paymentMethod: restoredPaymentMethod } : {}),
      ...(rawTx.allocatedAmount !== undefined && Number.isFinite(Number(rawTx.allocatedAmount))
        ? { allocatedAmount: roundMoney(Number(rawTx.allocatedAmount)) }
        : {}),
      ...(restoredAllocations && restoredAllocations.length > 0
        ? { allocations: restoredAllocations }
        : {}),
      ...(restoredCreatedAtMs > 0 ? { createdAtMs: restoredCreatedAtMs } : {}),
      createdAt: restoredCreatedAtMs > 0 ? Timestamp.fromMillis(restoredCreatedAtMs) : ts,
    });
  }

  const nextCheques: ChequeRecord[] = [];
  const seenChequeIds = new Set<string>();
  const restoredPartyIdMap = new Map([...seenPartyIds].map((id) => [id, id]));
  for (const rawCheque of backup.cheques || []) {
    const clean = sanitizeRestoredCheque(rawCheque, LOCAL_OFFLINE_UID, backupFallbackCur, restoredPartyIdMap);
    if (!clean) continue;
    let id = cleanId(clean.id, 'chq');
    if (seenChequeIds.has(id)) id = generateId('chq');
    seenChequeIds.add(id);
    nextCheques.push({ ...clean, id, createdAt: ts, updatedAt: ts });
  }

  const nextStaff: StaffUser[] = [];
  const seenStaffIds = new Set<string>();
  const rawStaffList = Array.isArray(backup.staff) ? backup.staff : [];
  for (const rawUser of rawStaffList) {
    if (!rawUser || typeof rawUser !== 'object') continue;
    let id = cleanId(rawUser.id, 'usr');
    if (seenStaffIds.has(id)) id = generateId('usr');
    const name = clampStr(String(rawUser.name || ''), SCHEMA_LIMITS.STAFF_NAME_MAX);
    if (!name) continue;
    seenStaffIds.add(id);
    const role: StaffRole = STAFF_ROLES.includes(rawUser.role) ? rawUser.role : 'كاشير';
    const isOwnerAdmin = Boolean(rawUser.isOwnerAdmin);
    nextStaff.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      name,
      role: isOwnerAdmin ? 'مدير' : role,
      pinHash: clampStr(String(rawUser.pinHash || ''), 128),
      hasPin: Boolean(rawUser.hasPin && rawUser.pinHash),
      active: isOwnerAdmin ? true : rawUser.active !== false,
      isOwnerAdmin,
      permissions: sanitizePermissionsForStorage(rawUser.permissions, role, isOwnerAdmin),
      createdAt: ts,
      updatedAt: ts,
    });
  }
  const staffRestored = nextStaff.length;
  // Legacy backup without staff array: keep existing owner admin so account is not locked out
  if (rawStaffList.length === 0 && !Array.isArray(backup.staff)) {
    const existingOwner = prevState.staff.find((u) => u.isOwnerAdmin);
    if (existingOwner) nextStaff.push(existingOwner);
  }

  const validAuditActions: AuditActionType[] = [
    'تعديل', 'حذف', 'إلغاء', 'تسوية مخزون', 'إقفال فترة', 'فك إقفال فترة',
    'إعادة ضبط المصنع', 'محاولة دخول خاطئة', 'بيانات تجريبية', 'إضافة دفعة', 'إتلاف مخزون',
    'فتح وردية', 'إقفال وردية', 'استعادة نسخة احتياطية', 'تجاوز خصم/سعر', 'إدارة التراخيص',
  ];
  const validAuditEntities: AuditEntityType[] = [
    'فاتورة مبيعات', 'فاتورة مشتريات', 'صنف', 'عميل/مورد', 'جرد ومخزون',
    'إقفال فترة', 'النظام', 'مستخدم', 'وصفة', 'دفعة مخزون', 'وردية', 'طاولة/طلب', 'ترخيص/كود',
  ];
  const nextAuditLogs: AuditLogEntry[] = [];
  const seenAuditIds = new Set<string>();
  for (const rawLog of backup.auditLogs || []) {
    if (!rawLog || typeof rawLog !== 'object') continue;
    let id = cleanId(rawLog.id, 'aud');
    if (seenAuditIds.has(id)) id = generateId('aud');
    seenAuditIds.add(id);
    nextAuditLogs.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof rawLog.branchId === 'string' && isConcreteBranchId(rawLog.branchId)
        ? { branchId: rawLog.branchId }
        : {}),
      actorId: clampStr(String(rawLog.actorId || 'owner'), 128) || 'owner',
      actorName: clampStr(String(rawLog.actorName || 'المدير العام'), SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام',
      actorRole: clampStr(String(rawLog.actorRole || 'مدير'), 30) || 'مدير',
      action: validAuditActions.includes(rawLog.action) ? rawLog.action : 'تعديل',
      entityType: validAuditEntities.includes(rawLog.entityType) ? rawLog.entityType : 'النظام',
      entityId: clampStr(String(rawLog.entityId || ''), 128),
      entityLabel: clampStr(String(rawLog.entityLabel || 'سجل'), SCHEMA_LIMITS.AUDIT_LABEL_MAX) || 'سجل',
      details: clampStr(String(rawLog.details || 'عملية مستعادة'), SCHEMA_LIMITS.AUDIT_DETAILS_MAX) || 'عملية مستعادة',
      eventDate: cleanDate(rawLog.eventDate),
      createdAt: ts,
    });
  }

  const nextClosings: ClosingRecord[] = [];
  const seenClosingIds = new Set<string>();
  for (const rawClosing of backup.closings || []) {
    if (!rawClosing || typeof rawClosing !== 'object') continue;
    let id = cleanId(rawClosing.id, 'cls');
    if (seenClosingIds.has(id)) id = generateId('cls');
    seenClosingIds.add(id);
    nextClosings.push({
      id,
      ownerId: LOCAL_OFFLINE_UID,
      branchId: typeof rawClosing.branchId === 'string' && isConcreteBranchId(rawClosing.branchId) ? rawClosing.branchId : MAIN_BRANCH_ID,
      fromDate: cleanDate(rawClosing.fromDate),
      toDate: cleanDate(rawClosing.toDate),
      salesCount: Math.max(0, Math.round(Number(rawClosing.salesCount) || 0)),
      cancelledSalesCount: Math.max(0, Math.round(Number(rawClosing.cancelledSalesCount) || 0)),
      salesRevenue: Math.max(0, roundMoney(Number(rawClosing.salesRevenue) || 0)),
      ...(rawClosing.salesRevenueExclTax !== undefined
        ? { salesRevenueExclTax: Math.max(0, roundMoney(Number(rawClosing.salesRevenueExclTax) || 0)) }
        : {}),
      ...(rawClosing.salesTaxTotal !== undefined
        ? { salesTaxTotal: Math.max(0, roundMoney(Number(rawClosing.salesTaxTotal) || 0)) }
        : {}),
      ...(rawClosing.purchasesTaxTotal !== undefined
        ? { purchasesTaxTotal: Math.max(0, roundMoney(Number(rawClosing.purchasesTaxTotal) || 0)) }
        : {}),
      ...(rawClosing.vatPayable !== undefined ? { vatPayable: roundMoney(Number(rawClosing.vatPayable) || 0) } : {}),
      salesCogs: Math.max(0, roundMoney(Number(rawClosing.salesCogs) || 0)),
      grossProfit: roundMoney(Number(rawClosing.grossProfit) || 0),
      operatingExpenses: Math.max(0, roundMoney(Number(rawClosing.operatingExpenses) || 0)),
      netProfit: roundMoney(Number(rawClosing.netProfit) || 0),
      purchasesCount: Math.max(0, Math.round(Number(rawClosing.purchasesCount) || 0)),
      purchasesTotal: Math.max(0, roundMoney(Number(rawClosing.purchasesTotal) || 0)),
      treasuryIn: Math.max(0, roundMoney(Number(rawClosing.treasuryIn) || 0)),
      treasuryOut: Math.max(0, roundMoney(Number(rawClosing.treasuryOut) || 0)),
      carriedTreasuryBalance: roundMoney(Number(rawClosing.carriedTreasuryBalance) || 0),
      openCreditSalesKept: Math.max(0, Math.round(Number(rawClosing.openCreditSalesKept) || 0)),
      openCreditPurchasesKept: Math.max(0, Math.round(Number(rawClosing.openCreditPurchasesKept) || 0)),
      purgedRecordsCount: Math.max(0, Math.round(Number(rawClosing.purgedRecordsCount) || 0)),
      freedBytes: Math.max(0, Math.round(Number(rawClosing.freedBytes) || 0)),
      purgeArchivedRecords: Boolean(rawClosing.purgeArchivedRecords),
      notes: clampStr(String(rawClosing.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
      closedByName: clampStr(String(rawClosing.closedByName || 'المدير العام'), SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام',
      ...(rawClosing.isUnlocked !== undefined ? { isUnlocked: Boolean(rawClosing.isUnlocked) } : {}),
      ...(rawClosing.unlockedByName
        ? { unlockedByName: clampStr(String(rawClosing.unlockedByName), SCHEMA_LIMITS.STAFF_NAME_MAX) }
        : {}),
      createdAt: ts,
    });
  }

  const nextState: LocalDbState = {
    shop: nextShop,
    items: nextItems,
    branchStock: Array.from(nextBranchStockByDocId.values()),
    parties: nextParties,
    stocktakes: nextStocktakes,
    sales: nextSales,
    purchases: nextPurchases,
    treasury: nextTreasury,
    cheques: nextCheques,
    staff: nextStaff,
    auditLogs: nextAuditLogs,
    closings: nextClosings,
  };

  const auditLogsRestored = nextAuditLogs.length;

  const migrationBundle = buildMigrationAdjustmentRecords({
    preview: migration.preview,
    valuesByKey: migration.valuesByKey,
    backupExportedAt: backup.exportedAt,
    userNote: migrationApproval?.note,
  });
  if (migrationBundle) {
    for (const rec of migrationBundle.records) {
      nextState.stocktakes.push({
        id: generateId('st'),
        ownerId: LOCAL_OFFLINE_UID,
        stocktakeDate: rec.stocktakeDate,
        type: rec.type,
        items: rec.items,
        totalDiffValue: rec.totalDiffValue,
        notes: rec.notes,
        ...(rec.branchId ? { branchId: rec.branchId } : {}),
        createdAt: ts,
      });
    }
    pushLocalAuditLog(nextState, ts, {
      actor,
      action: 'تسوية مخزون',
      entityType: 'جرد ومخزون',
      entityId: LOCAL_OFFLINE_UID,
      entityLabel: nextShop.shopName,
      details: migrationBundle.auditDetails,
    });
  }

  pushLocalAuditLog(nextState, ts, {
    actor,
    action: 'استعادة نسخة احتياطية',
    entityType: 'النظام',
    entityId: LOCAL_OFFLINE_UID,
    entityLabel: nextShop.shopName,
    details: clampStr(
      `استعادة كاملة (استبدال) من نسخة ${backup.exportedAt || ''} · أصناف: ${nextItems.length} · مبيعات: ${nextSales.length} · مشتريات: ${nextPurchases.length} · خزينة: ${nextTreasury.length}`,
      SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
    ),
  });

  const { nextState: stateWithCounters, counters } = applyMonotonicCounters(nextState);
  const prevCounters = readDurableCounters();
  const shouldWriteCounters =
    counters.nextSaleSeq > prevCounters.nextSaleSeq ||
    counters.nextPurchaseSeq > prevCounters.nextPurchaseSeq;

  let branchesToSave: Branch[] | null = null;
  if (Array.isArray(backup.branches)) {
    const clean = backup.branches
      .filter((b) => b && isConcreteBranchId(b.id))
      .map((b) => ({
        ...b,
        ownerId: LOCAL_OFFLINE_UID,
        name: clampStr(String(b.name || b.id), 80),
        code: clampStr(String(b.code || ''), 20),
        address: clampStr(String(b.address || ''), 200),
        phone: clampStr(String(b.phone || ''), 30),
        linkedEmail: clampStr(String(b.linkedEmail || ''), 120),
        isMain: b.id === MAIN_BRANCH_ID,
        active: b.active !== false,
      }));
    branchesToSave = clean.length
      ? clean
      : [
          {
            id: MAIN_BRANCH_ID,
            ownerId: LOCAL_OFFLINE_UID,
            name: 'الفرع الرئيسي',
            code: 'MAIN',
            address: '',
            phone: '',
            linkedEmail: '',
            isMain: true,
            active: true,
          },
        ];
  }

  return {
    state: stateWithCounters,
    counters,
    shouldWriteCounters,
    branchesToSave,
    ...(migrationBundle ? { migrationWarning: migrationBundle.summaryWarning } : {}),
    counts: {
      itemsRestored: nextItems.length,
      partiesRestored: nextParties.length,
      stocktakesRestored: nextStocktakes.length,
      salesRestored: nextSales.length,
      purchasesRestored: nextPurchases.length,
      treasuryRestored: nextTreasury.length,
      chequesRestored: nextCheques.length,
      staffRestored,
      auditLogsRestored,
      closingsRestored: nextClosings.length,
      ...(migrationBundle
        ? {
            migrationStocktakesCreated: migrationBundle.records.length,
            migrationAdjustedCount: migrationBundle.adjustedCount,
          }
        : {}),
    },
  };
}

export function verifyLocalShopRestoreStored(
  rawExpectedDb: string,
  expectedState: LocalDbState,
  rawExpectedBranches: string | null,
  expectedBranches: Branch[] | null,
): void {
  const storedDbRaw = localStorage.getItem(LOCAL_DB_KEY);
  if (storedDbRaw !== rawExpectedDb) {
    throw new Error('لم تطابق قاعدة البيانات المحلية المحفوظة البيانات المستعادة.');
  }
  const parsedDb = JSON.parse(storedDbRaw) as Partial<LocalDbState>;
  const assertLen = (label: string, actual: unknown, expectedLen: number) => {
    if (!Array.isArray(actual) || actual.length !== expectedLen) {
      throw new Error(`عدم تطابق عدد سجلات ${label} بعد الاستعادة.`);
    }
  };
  assertLen('الأصناف', parsedDb.items, expectedState.items.length);
  assertLen('العملاء والموردين', parsedDb.parties, expectedState.parties.length);
  assertLen('الجرد', parsedDb.stocktakes, expectedState.stocktakes.length);
  assertLen('المبيعات', parsedDb.sales, expectedState.sales.length);
  assertLen('المشتريات', parsedDb.purchases, expectedState.purchases.length);
  assertLen('الخزينة', parsedDb.treasury, expectedState.treasury.length);
  assertLen('الشيكات', parsedDb.cheques ?? [], expectedState.cheques.length);
  assertLen('المستخدمين', parsedDb.staff, expectedState.staff.length);
  assertLen('سجل التدقيق', parsedDb.auditLogs, expectedState.auditLogs.length);
  assertLen('الإقفالات', parsedDb.closings, expectedState.closings.length);
  assertLen('أرصدة الفروع', parsedDb.branchStock, expectedState.branchStock.length);

  // Verify branchStock IDs, branchIds, and quantities match exactly.
  const actualStockById = new Map<string, { branchId?: string; itemId?: string; stockQty?: number }>();
  for (const entry of parsedDb.branchStock || []) {
    if (entry && typeof entry === 'object' && typeof entry.id === 'string') {
      actualStockById.set(entry.id, entry);
    }
  }
  for (const exp of expectedState.branchStock) {
    const act = actualStockById.get(exp.id);
    if (
      !act ||
      act.branchId !== exp.branchId ||
      act.itemId !== exp.itemId ||
      Math.abs((Number(act.stockQty) || 0) - exp.stockQty) > 0.0001
    ) {
      throw new Error(`عدم تطابق رصيد الفرع (${exp.branchId}/${exp.itemId}) بعد الاستعادة.`);
    }
  }

  // Verify branch links on sales, purchases, treasury, and stocktakes.
  const assertBranchLinks = <T extends { id: string; branchId?: string }>(
    label: string,
    expectedArr: T[],
    actualArr: unknown,
  ) => {
    const actualById = new Map<string, { branchId?: string }>();
    if (Array.isArray(actualArr)) {
      for (const entry of actualArr) {
        if (entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string') {
          actualById.set((entry as { id: string }).id, entry as { branchId?: string });
        }
      }
    }
    for (const exp of expectedArr) {
      const act = actualById.get(exp.id);
      if (!act || (act.branchId || '') !== (exp.branchId || '')) {
        throw new Error(`فُقد ارتباط الفرع في سجل ${label} (${exp.id}) أثناء الاستعادة.`);
      }
    }
  };
  assertBranchLinks('المبيعات', expectedState.sales, parsedDb.sales);
  assertBranchLinks('المشتريات', expectedState.purchases, parsedDb.purchases);
  assertBranchLinks('الخزينة', expectedState.treasury, parsedDb.treasury);
  assertBranchLinks('الشيكات', expectedState.cheques, parsedDb.cheques ?? []);
  assertBranchLinks('الجرد', expectedState.stocktakes, parsedDb.stocktakes);

  if (expectedBranches !== null && rawExpectedBranches !== null) {
    const storedBranchesRaw = localStorage.getItem(LOCAL_BRANCHES_KEY_NAME);
    if (storedBranchesRaw !== rawExpectedBranches) {
      throw new Error('لم يطابق دليل الفروع المحفوظ النسخة المستعادة.');
    }
    const parsedBranches = JSON.parse(storedBranchesRaw) as unknown;
    if (!Array.isArray(parsedBranches) || parsedBranches.length !== expectedBranches.length) {
      throw new Error('عدم تطابق عدد الفروع في دليل الفروع بعد الاستعادة.');
    }
    const branchById = new Map<string, { name?: string; isMain?: boolean; active?: boolean }>();
    for (const b of parsedBranches) {
      if (b && typeof b === 'object' && typeof (b as { id?: unknown }).id === 'string') {
        branchById.set((b as { id: string }).id, b as { name?: string; isMain?: boolean; active?: boolean });
      }
    }
    for (const exp of expectedBranches) {
      const act = branchById.get(exp.id);
      if (
        !act ||
        act.name !== exp.name ||
        Boolean(act.isMain) !== Boolean(exp.isMain) ||
        Boolean(act.active) !== Boolean(exp.active)
      ) {
        throw new Error(`عدم تطابق بيانات الفرع (${exp.id}) في دليل الفروع بعد الاستعادة.`);
      }
    }
    for (const stock of expectedState.branchStock) {
      if (isConcreteBranchId(stock.branchId) && stock.branchId !== MAIN_BRANCH_ID && !branchById.has(stock.branchId)) {
        throw new Error(`رصيد الفرع (${stock.branchId}/${stock.itemId}) غير مرتبط بأي فرع في دليل الفروع.`);
      }
    }
  }
}

function restoreRawKey(key: string, prevValue: string | null): void {
  if (prevValue === null) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, prevValue);
  }
}

export function restoreLocalShopBackup(
  backup: ShopBackupPayload,
  actor?: AuditActor,
): LocalShopRestoreCounts {
  assertNotReadOnly();
  const prevDbRaw = localStorage.getItem(LOCAL_DB_KEY);
  const prevCountersRaw = localStorage.getItem(LOCAL_COUNTERS_KEY);
  const prevBranchesRaw = localStorage.getItem(LOCAL_BRANCHES_KEY_NAME);

  const bundle = buildLocalShopRestoreBundle(backup, actor);
  const rawDb = serializeLocalDbState(bundle.state);
  const rawBranches = bundle.branchesToSave ? JSON.stringify(bundle.branchesToSave) : null;

  try {
    localStorage.setItem(LOCAL_DB_KEY, rawDb);
    journalStorage('save', LOCAL_DB_KEY, rawDb);
    if (localStorage.getItem(LOCAL_DB_KEY) !== rawDb) {
      throw new Error('لم تطابق قاعدة البيانات المحلية المحفوظة ما تم إرساله.');
    }

    if (bundle.shouldWriteCounters) {
      writeDurableCounters(bundle.counters);
    }

    if (bundle.branchesToSave !== null && rawBranches !== null) {
      localStorage.setItem(LOCAL_BRANCHES_KEY_NAME, rawBranches);
      if (localStorage.getItem(LOCAL_BRANCHES_KEY_NAME) !== rawBranches) {
        throw new Error('لم يطابق دليل الفروع المحفوظ ما تم إرساله.');
      }
    }

    verifyLocalShopRestoreStored(rawDb, bundle.state, rawBranches, bundle.branchesToSave);
  } catch (err) {
    let rollbackFailed = false;
    try {
      restoreRawKey(LOCAL_DB_KEY, prevDbRaw);
      restoreRawKey(LOCAL_COUNTERS_KEY, prevCountersRaw);
      restoreRawKey(LOCAL_BRANCHES_KEY_NAME, prevBranchesRaw);
    } catch {
      rollbackFailed = true;
    }
    notifyLocalDbFromStorage();
    const detail = err instanceof Error && err.message ? err.message : 'رفض التخزين المحلي عملية الحفظ.';
    throw new Error(
      rollbackFailed
        ? `فشلت استعادة النسخة الاحتياطية (${detail}) وتعذّر التراجع الكامل عن بعض التغييرات. أعد التحميل وتحقق من البيانات قبل المتابعة.`
        : `فشلت استعادة النسخة الاحتياطية (${detail}) وتم التراجع عن جميع التغييرات وإرجاع الحالة السابقة بالكامل.`,
    );
  }

  notifyListeners(bundle.state);
  return bundle.counts;
}

export function executeLocalPeriodClosing(
  params: {
    toDate: string;
    purgeArchivedRecords?: boolean;
    purgeLogsAndStocktakes?: boolean;
    notes: string;
  },
  actor?: AuditActor,
): ClosingRecord {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const preview = computePeriodClosingPreview({
    toDate: params.toDate,
    sales: state.sales,
    purchases: state.purchases,
    treasury: state.treasury,
    stocktakes: state.stocktakes,
    auditLogs: state.auditLogs,
  });

  const closedByName =
    clampStr(actor?.name || 'المدير العام', SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام';
  const closingRecord: ClosingRecord = {
    id: generateId('cls'),
    ownerId: LOCAL_OFFLINE_UID,
    branchId: isConcreteBranchId(getActiveWriteBranchSelection())
      ? getActiveWriteBranchSelection()
      : MAIN_BRANCH_ID,
    fromDate: preview.fromDate,
    toDate: preview.toDate,
    salesCount: preview.salesCount,
    cancelledSalesCount: preview.cancelledSalesCount,
    salesRevenue: preview.salesRevenue,
    salesRevenueExclTax: preview.salesRevenueExclTax,
    salesTaxTotal: preview.salesTaxTotal,
    purchasesTaxTotal: preview.purchasesTaxTotal,
    vatPayable: preview.vatPayable,
    salesCogs: preview.salesCogs,
    grossProfit: preview.grossProfit,
    operatingExpenses: preview.operatingExpenses,
    netProfit: preview.netProfit,
    purchasesCount: preview.purchasesCount,
    purchasesTotal: preview.purchasesTotal,
    treasuryIn: preview.treasuryIn,
    treasuryOut: preview.treasuryOut,
    carriedTreasuryBalance: preview.carriedTreasuryBalance,
    openCreditSalesKept: preview.openCreditSalesKept,
    openCreditPurchasesKept: preview.openCreditPurchasesKept,
    purgedRecordsCount: 0,
    freedBytes: 0,
    purgeArchivedRecords: false,
    notes: clampStr(params.notes || '', SCHEMA_LIMITS.NOTES_MAX),
    closedByName,
    isUnlocked: false,
    createdAt: ts,
  };

  state.closings.push(closingRecord);

  pushLocalAuditLog(state, ts, {
    actor,
    action: 'إقفال فترة',
    entityType: 'إقفال فترة',
    entityId: closingRecord.id,
    entityLabel: `إقفال حتى ${preview.toDate}`,
    details: `قفل فترة (${preview.fromDate} ← ${preview.toDate}) دون حذف أي سجل · صافي الربح ${preview.netProfit}`,
  });

  saveState(state);
  return closingRecord;
}

export function unlockLocalPeriodClosing(closingId: string, actor?: AuditActor): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const target = state.closings.find((c) => c.id === closingId);
  if (!target) throw new Error('سجل الإقفال غير موجود.');
  if (target.isUnlocked) return;
  const unlockedByName =
    clampStr(actor?.name || 'المدير العام', SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام';
  state.closings = state.closings.map((c) =>
    c.id === closingId ? { ...c, isUnlocked: true, unlockedByName, unlockedAt: ts } : c,
  );
  pushLocalAuditLog(state, ts, {
    actor,
    action: 'فك إقفال فترة',
    entityType: 'إقفال فترة',
    entityId: closingId,
    entityLabel: `إقفال حتى ${target.toDate}`,
    details: `فك إقفال الفترة (${target.fromDate} ← ${target.toDate}) بواسطة ${unlockedByName}`,
  });
  saveState(state);
}

export function saveLocalStaffUser(input: {
  id?: string;
  name: string;
  role: StaffRole;
  pinHash?: string;
  hasPin?: boolean;
  allowEmptyPin?: boolean;
  active: boolean;
  isOwnerAdmin: boolean;
  assignedBranchId?: string | null;
  permissions: StaffPermissions;
}): string {
  assertNotReadOnly();
  const sanitizedName = clampStr(input.name, SCHEMA_LIMITS.STAFF_NAME_MAX);
  if (!sanitizedName) throw new Error('يرجى إدخال اسم المستخدم.');

  const state = loadState();
  const ts = nowTs();
  const staffId = input.id || generateId('usr');
  const effectivePerms = sanitizePermissionsForStorage(
    input.permissions,
    input.role,
    input.isOwnerAdmin,
  );

  const existing = state.staff.find((u) => u.id === staffId);
  const nextPinHash =
    input.pinHash !== undefined && input.pinHash.trim()
      ? clampStr(input.pinHash, 128)
      : existing?.pinHash || '';
  if (!existing && !nextPinHash && !input.allowEmptyPin) {
    throw new Error('رمز الدخول (PIN) إلزامي عند إنشاء مستخدم جديد (4 أرقام على الأقل).');
  }
  const nextHasPin = Boolean(nextPinHash);
  // undefined = preserve existing (PIN-change callers); null/'' = all branches.
  const assignedBranchId = input.isOwnerAdmin
    ? ''
    : input.assignedBranchId === undefined
      ? existing?.assignedBranchId || ''
      : clampStr(input.assignedBranchId || '', 128);

  if (existing) {
    state.staff = state.staff.map((u) =>
      u.id === staffId
        ? {
            ...u,
            name: sanitizedName,
            role: input.isOwnerAdmin ? 'مدير' : input.role,
            pinHash: nextPinHash,
            hasPin: nextHasPin,
            active: input.isOwnerAdmin ? true : Boolean(input.active),
            isOwnerAdmin: input.isOwnerAdmin,
            assignedBranchId: assignedBranchId || undefined,
            permissions: effectivePerms,
            updatedAt: ts,
          }
        : u,
    );
  } else {
    state.staff.push({
      id: staffId,
      ownerId: LOCAL_OFFLINE_UID,
      name: sanitizedName,
      role: input.isOwnerAdmin ? 'مدير' : input.role,
      pinHash: nextPinHash,
      hasPin: nextHasPin,
      active: input.isOwnerAdmin ? true : Boolean(input.active),
      isOwnerAdmin: input.isOwnerAdmin,
      ...(assignedBranchId ? { assignedBranchId } : {}),
      permissions: effectivePerms,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  saveState(state);
  return staffId;
}

export function deleteLocalStaffUser(staffId: string): void {
  assertNotReadOnly();
  const state = loadState();
  const target = state.staff.find((u) => u.id === staffId);
  if (target?.isOwnerAdmin) {
    throw new Error('لا يمكن حذف حساب المدير الرئيسي للبرنامج.');
  }
  state.staff = state.staff.filter((u) => u.id !== staffId);
  saveState(state);
}

export function factoryResetLocalShop(options?: { wipeStaff?: boolean }): void {
  assertNotReadOnly();
  const state = loadState();
  const ts = nowTs();
  const resetState: LocalDbState = {
    shop: {
      ...state.shop,
      // Counters never roll back: issued numbers must not be reused even
      // after a factory reset (the wipe may miss records beyond list caps).
      onboardingCompleted: false,
      updatedAt: ts,
    },
    items: [],
    branchStock: [],
    parties: [],
    stocktakes: [],
    sales: [],
    purchases: [],
    treasury: [],
    cheques: [],
    staff: options?.wipeStaff ? [buildDefaultOwnerAdmin(ts)] : state.staff,
    auditLogs: [],
    closings: [],
  };
  saveState(resetState, true, { allowCounterReset: true });
}
