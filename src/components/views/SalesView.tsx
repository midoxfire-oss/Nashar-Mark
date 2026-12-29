import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Lock,
  Mic,
  Plus,
  Printer,
  ReceiptText,
  Camera,
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  Undo2,
  Wallet,
  X,
} from 'lucide-react';
import { findBarcodeMatches, parseScannedBarcode } from '../../lib/barcodeUtils';
import {
  defaultQtyForUnit,
  isWholeNumberUnit,
  quickQuantitiesForUnit,
  validateUnitQty,
} from '../../lib/qtyRules';
import { BarcodeScannerModal } from '../BarcodeScannerModal';
import { VoiceOrderModal, type ParsedVoiceOrderResult } from '../VoiceOrderModal';
import { findLockedClosingForDate, formatLockedPeriodError } from '../../lib/closingUtils';
import { commissionLabel, computeDeliveryCommission, getDeliveryPlatformOptions, type CommissionType } from '../../lib/deliveryPlatforms';
import { validateSalePricing } from '../../lib/discountGuard';
import { effectiveSellPrice } from '../../lib/offers';
import {
  collapseDuplicateTablePrefix,
  exportCsv,
  formatInvoiceSeq,
  formatMoney,
  formatQty,
  formatTableLabel,
  isCustomerNameSameAsTable,
  roundMoney,
  roundQty,
  stripTablePrefix,
  todayDateStr,
} from '../../lib/format';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import { getBusinessTypeConfig, togglePrepNote } from '../../lib/businessTypes';
import { computePartyLedger, isCustomerRole } from '../../lib/partyBalance';
import { computeRecipeCost, computeWeightedAverageCosts } from '../../lib/recipeUtils';
import {
  collectMarketTaxNumbersFromSales,
  allocateInvoiceDiscountTax,
  getShopTaxConfig,
  resolveInvoiceMarket,
} from '../../lib/taxUtils';
import { applyPostSaleInventoryEffects, assertRecipeDeductionsAvailable } from '../../services/restaurantService';
import {
  adjustItemStock,
  cancelSaleInvoice,
  collectSalePayment,
  createSaleInvoice,
  createSaleReturn,
  updateSaleInvoice,
} from '../../services/shopService';
import { ReturnInvoiceModal } from '../ReturnInvoiceModal';
import { returnedTotalAbs, returnsFor, type ReturnLineRequest } from '../../lib/returns';
import {
  PAYMENT_METHODS,
  SCHEMA_LIMITS,
  type AppTab,
  type AuditActor,
  type CashierShift,
  type ClosingRecord,
  type DishRecipe,
  type FishItem,
  type PartyAccount,
  type PaymentMethod,
  type PurchaseInvoice,
  type SaleInvoice,
  type ShopProfile,
  type StaffUser,
  type StockBatch,
  type TreasuryTransaction,
} from '../../types/shop';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from '../BranchTargetBanner';
import { BRANCH_CHANGED_ERROR_MESSAGE, MAIN_BRANCH_ID } from '../../lib/branches';
import { ManagerOverrideModal } from '../ManagerOverrideModal';
import { PrintReceiptModal } from '../PrintReceiptModal';

interface SalesViewProps {
  uid: string;
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  sales: SaleInvoice[];
  treasury: TreasuryTransaction[];
  closings?: ClosingRecord[];
  activeShift?: CashierShift | null;
  recipes?: DishRecipe[];
  batches?: StockBatch[];
  purchases?: PurchaseInvoice[];
  staff?: StaffUser[];
  permissions: EffectiveStaffPermissions;
  actor: AuditActor;
  branchContext?: BranchWriteContext;
  onNavigate: (tab: AppTab) => void;
}

interface CartLine {
  lineKey: string;
  item: FishItem;
  sizeId?: string;
  sizeName?: string;
  sizeMultiplier?: number;
  qtyInput: string;
  unitPriceInput: string;
  lineTotalInput: string;
  lastEdited: 'price' | 'total';
  grossWeight?: number;
  tareWeight?: number;
  netWeight?: number;
  cleaningYieldPercent?: number;
}

const MAX_UNIT_PRICE = 10_000_000;

// Accept Arabic-Indic digits (٠١٢٣), Eastern digits, Arabic decimal/thousands
// separators and comma decimals so a typed quantity is never read as empty.
function normalizeNumericInput(raw: string): string {
  let out = String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/٬/g, '')
    .replace(/[\s_]/g, '');
  if (out.includes(',') && !out.includes('.')) out = out.replace(',', '.');
  else out = out.replace(/,/g, '');
  return out;
}

function parseNumberInput(raw: string): number {
  const normalized = normalizeNumericInput(raw);
  return normalized === '' ? NaN : Number(normalized);
}

function parsePositive(raw: string): number {
  const n = parseNumberInput(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseNonNegative(raw: string): number {
  const n = parseNumberInput(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function normalizeNameKey(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

// Never surface a raw English service/Firestore message to the user.
function arabicErrorMessage(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if (/[\u0600-\u06FF]/.test(msg)) return msg;
  const lower = msg.toLowerCase();
  if (lower.includes('negative')) return 'لا يمكن أن تكون القيمة سالبة. راجع المبلغ أو السعر المدخل.';
  if (lower.includes('permission') || lower.includes('unauthorized'))
    return 'ليس لديك صلاحية تنفيذ هذه العملية.';
  if (lower.includes('network') || lower.includes('offline') || lower.includes('unavailable'))
    return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
  if (lower.includes('not found')) return 'السجل المطلوب غير موجود أو تم حذفه.';
  return fallback;
}

export function SalesView({
  uid,
  shop,
  items,
  parties,
  sales,
  treasury,
  closings = [],
  activeShift = null,
  recipes = [],
  batches = [],
  purchases = [],
  staff = [],
  permissions,
  actor,
  branchContext,
  onNavigate,
}: SalesViewProps) {
  const canEditSales = permissions.canEditSales;
  const canExportSales = permissions.canExportSales;
  const canViewCostProfit = permissions.canViewCostProfit;
  const canCollect = permissions.canEditTreasury;
  const canManageShifts = permissions.canManageShifts;
  const canViewItems = permissions.canViewItems;
  const canViewCustomers = permissions.canViewCustomers;

  const [subTab, setSubTab] = useState<'pos' | 'history'>('pos');
  const [itemSearch, setItemSearch] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [pendingOverride, setPendingOverride] = useState<{
    andPrint: boolean;
    reasons: string[];
  } | null>(null);
  const [pendingZeroConfirm, setPendingZeroConfirm] = useState<{
    andPrint: boolean;
    override?: { reason: string; approvedByName: string; approvedById: string };
  } | null>(null);
  // Optimistic collections recorded in this session, keyed by sale id, so the
  // log reflects a collection immediately even before the sales prop refreshes.
  // `basePaid` is paidAmount at collection time; once the prop catches up the
  // extra amount naturally drops to zero (no double counting).
  const [localCollections, setLocalCollections] = useState<
    Record<string, { basePaid: number; amount: number }>
  >({});

  const [cart, setCart] = useState<CartLine[]>([]);
  const [saleBranchId, setSaleBranchId] = useState<string>(
    branchContext?.selectedBranchId || MAIN_BRANCH_ID,
  );
  const [saleBranchConfirmed, setSaleBranchConfirmed] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [draftSizeId, setDraftSizeId] = useState('');
  const [draftQty, setDraftQty] = useState('1');
  const [draftPrice, setDraftPrice] = useState('');
  const [draftTotal, setDraftTotal] = useState('');
  const [draftLastEdited, setDraftLastEdited] = useState<'price' | 'total'>('price');

  const [customInvoiceNumber, setCustomInvoiceNumber] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('عميل نقدي');
  const [customerPhone, setCustomerPhone] = useState('');
  const [serviceFee, setServiceFee] = useState('0');
  const [discount, setDiscount] = useState('0');
  const [deliveryPlatformName, setDeliveryPlatformName] = useState('');
  const [deliveryCommissionPercent, setDeliveryCommissionPercent] = useState('0');
  const [deliveryCommissionType, setDeliveryCommissionType] = useState<CommissionType>('percent');
  const [deliveryCommissionFixed, setDeliveryCommissionFixed] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('نقدي');
  const [paidInput, setPaidInput] = useState('0');
  const [notes, setNotes] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayDateStr());

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // History filters & modals
  const [historySearch, setHistorySearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'مكتملة' | 'آجل' | 'ملغاة'>('all');
  const [receiptSale, setReceiptSale] = useState<SaleInvoice | null>(null);
  const [collectSale, setCollectSale] = useState<SaleInvoice | null>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [platformSettlement, setPlatformSettlement] = useState(false);
  const [collectError, setCollectError] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [returnSale, setReturnSale] = useState<SaleInvoice | null>(null);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [editingSale, setEditingSale] = useState<SaleInvoice | null>(null);
  const [voiceOrderOpen, setVoiceOrderOpen] = useState(false);

  useEffect(() => {
    if (!editingSale && cart.length === 0) {
      setSaleBranchId(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
      setSaleBranchConfirmed(false);
    }
  }, [editingSale, cart.length, branchContext?.selectedBranchId]);

  const autoNextInvoiceNumber = formatInvoiceSeq('INV', shop.nextSaleSeq || 1);

  const itemById = useMemo(() => {
    const map = new Map<string, FishItem>();
    items.forEach((i) => map.set(i.id, i));
    return map;
  }, [items]);

  const recipeByDishId = useMemo(() => {
    const map = new Map<string, DishRecipe>();
    recipes.forEach((r) => {
      if (r.ingredients.length > 0) map.set(r.dishItemId, r);
    });
    return map;
  }, [recipes]);

  const weightedCostMap = useMemo(
    () =>
      shop.foodCostMethod === 'weightedAvg'
        ? computeWeightedAverageCosts(items, purchases)
        : undefined,
    [shop.foodCostMethod, items, purchases],
  );

  const taxCfg = useMemo(() => getShopTaxConfig(shop), [shop]);
  const platformOptions = useMemo(
    () => getDeliveryPlatformOptions(shop.deliveryPlatforms),
    [shop.deliveryPlatforms],
  );
  const formCurrency = editingSale?.currency || shop.currency;
  const effectiveTaxCfg = useMemo(() => {
    if (!editingSale) return taxCfg;
    const rate = typeof editingSale.taxRate === 'number' ? editingSale.taxRate : 0;
    const amt = typeof editingSale.taxAmount === 'number' ? editingSale.taxAmount : 0;
    const editMarket = resolveInvoiceMarket(editingSale, taxCfg.market);
    return {
      market: editMarket,
      enabled: rate > 0 || amt > 0,
      rate,
      inclusive: editingSale.taxInclusive !== false,
      registrationNumber:
        (editingSale.sellerTaxNumber || '').trim() ||
        (editMarket === taxCfg.market
          ? taxCfg.registrationNumber
          : (shop.marketTaxNumbers?.[editMarket] || '').trim()),
    };
  }, [editingSale, taxCfg, shop.marketTaxNumbers]);

  function getLineUnitCost(item: FishItem, sizeName?: string, sizeId?: string): number {
    const recipe = recipeByDishId.get(item.id);
    if (!recipe) return item.buyPrice;
    const matchedSize = sizeId
      ? recipe.sizes.find((s) => s.id === sizeId)
      : sizeName
        ? recipe.sizes.find((s) => s.name === sizeName)
        : undefined;
    return computeRecipeCost({
      recipe,
      itemMap: itemById,
      method: shop.foodCostMethod || 'lastPurchase',
      weightedMap: weightedCostMap,
      sizeId: matchedSize?.id,
    }).unitCost;
  }

  const editingOldQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!editingSale) return map;
    for (const line of editingSale.items) {
      map.set(line.itemId, roundQty((map.get(line.itemId) || 0) + line.qty));
    }
    return map;
  }, [editingSale]);

  function getEffectiveStock(item: FishItem): number {
    const live = itemById.get(item.id) || item;
    return roundQty(live.stockQty + (editingOldQtyMap.get(item.id) || 0));
  }

  const customerParties = useMemo(
    () => parties.filter((p) => isCustomerRole(p.type)),
    [parties],
  );

  // Legacy collections recorded against a customer account (PartiesView
  // settlements without allocatedAmount) never updated sale.paidAmount, so
  // allocate only their unallocated remainder FIFO over that customer's
  // unpaid invoices (after any opening balance) for display purposes.
  // New settlements already update invoice paidAmount and carry
  // allocatedAmount; counting that part again would double-count.
  const partyAllocatedBySaleId = useMemo(() => {
    const allocated = new Map<string, number>();
    for (const party of customerParties) {
      const settlements = treasury.filter(
        (t) => t.referenceType === 'party' && t.referenceId === party.id,
      );
      if (settlements.length === 0) continue;
      let available = roundMoney(
        settlements.reduce((acc, t) => {
          const unallocated = Math.max(0, t.amount - (t.allocatedAmount || 0));
          return acc + (t.type === 'وارد' ? unallocated : -unallocated);
        }, 0) - Math.max(0, party.openingBalance || 0),
      );
      if (available <= 0) continue;
      const partyKey = normalizeNameKey(party.name);
      const unpaid = sales
        .filter(
          (sale) =>
            sale.status !== 'ملغاة' &&
            sale.total - sale.paidAmount > 0.001 &&
            (sale.customerId === party.id ||
              (!sale.customerId && normalizeNameKey(sale.customerName) === partyKey)),
        )
        .sort(
          (a, b) =>
            (a.invoiceDate || '').localeCompare(b.invoiceDate || '') ||
            (a.createdIso || '').localeCompare(b.createdIso || ''),
        );
      for (const sale of unpaid) {
        if (available <= 0.001) break;
        const take = roundMoney(Math.min(available, sale.total - sale.paidAmount));
        if (take > 0) {
          allocated.set(sale.id, roundMoney((allocated.get(sale.id) || 0) + take));
          available = roundMoney(available - take);
        }
      }
    }
    return allocated;
  }, [customerParties, sales, treasury]);

  function getEffectivePaid(sale: SaleInvoice): number {
    const local = localCollections[sale.id];
    const localExtra = local
      ? Math.max(0, roundMoney(local.basePaid + local.amount - sale.paidAmount))
      : 0;
    return roundMoney(
      Math.min(
        sale.total,
        sale.paidAmount + (partyAllocatedBySaleId.get(sale.id) || 0) + localExtra,
      ),
    );
  }

  function getEffectiveRemaining(sale: SaleInvoice): number {
    if (sale.isReturn) return 0;
    return roundMoney(
      Math.max(0, sale.total - returnedTotalAbs(sale.id, sales) - getEffectivePaid(sale)),
    );
  }

  function getEffectiveStatus(sale: SaleInvoice): SaleInvoice['status'] {
    if (sale.status === 'ملغاة') return sale.status;
    return getEffectiveRemaining(sale) > 0.001 ? 'آجل' : 'مكتملة';
  }

  const selectedCustomerLedger = useMemo(() => {
    if (!selectedCustomerId) return null;
    const found = customerParties.find((p) => p.id === selectedCustomerId);
    if (!found) return null;
    return computePartyLedger(found, sales, [], treasury, { currency: shop.currency, shopCurrency: shop.currency, parties });
  }, [selectedCustomerId, customerParties, sales, treasury, shop.currency, parties]);

  const activeItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (!item.active) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q) &&
        !(item.barcode || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, itemSearch]);

  const totals = useMemo(() => {
    let taxableSubtotal = 0;
    let exemptSubtotal = 0;
    let totalCost = 0;
    for (const line of cart) {
      const q = parsePositive(line.qtyInput);
      if (q <= 0) continue;
      const lineAmt =
        line.lastEdited === 'total'
          ? parseNonNegative(line.lineTotalInput)
          : q * parseNonNegative(line.unitPriceInput);
      if (line.item.taxExempt) {
        exemptSubtotal += lineAmt;
      } else {
        taxableSubtotal += lineAmt;
      }
      totalCost += q * getLineUnitCost(line.item, line.sizeName, line.sizeId);
    }
    const subtotal = roundMoney(taxableSubtotal + exemptSubtotal);
    totalCost = roundMoney(totalCost);
    const fee = roundMoney(Math.max(0, parseNumberInput(serviceFee) || 0));
    const disc = roundMoney(Math.max(0, Math.min(parseNumberInput(discount) || 0, subtotal + fee)));

    const commissionBase = roundMoney(Math.max(0, subtotal - Math.min(subtotal, disc)));
    const hasPlatform = Boolean(deliveryPlatformName.trim());
    const parsedCommissionPct = parseNonNegative(deliveryCommissionPercent);

    if (!effectiveTaxCfg.enabled || effectiveTaxCfg.rate <= 0) {
      const total = roundMoney(Math.max(0, subtotal + fee - disc));
      const comm = hasPlatform
        ? computeDeliveryCommission(commissionBase, parsedCommissionPct, deliveryCommissionType, parseNonNegative(deliveryCommissionFixed))
        : { commissionPercent: 0, commissionType: 'percent' as const, commissionFixedAmount: 0, commissionAmount: 0, netAfterCommission: total };
      const netAfterCommission = roundMoney(Math.max(0, total - comm.commissionAmount));
      const profit = roundMoney(total - totalCost);
      return {
        subtotal,
        fee,
        disc,
        total,
        totalCost,
        profit,
        subtotalBeforeTax: total,
        taxAmount: 0,
        taxRate: 0,
        taxInclusive: effectiveTaxCfg.inclusive,
        deliveryCommissionPercent: comm.commissionPercent,
        deliveryCommissionType: comm.commissionType,
        deliveryCommissionFixedAmount: comm.commissionFixedAmount,
        deliveryCommissionAmount: comm.commissionAmount,
        netAfterCommission,
      };
    }

    const breakdown = allocateInvoiceDiscountTax({
      taxableAmount: taxableSubtotal,
      exemptAmount: exemptSubtotal,
      serviceAndFees: fee,
      discount: disc,
      enabled: effectiveTaxCfg.enabled,
      rate: effectiveTaxCfg.rate,
      inclusive: effectiveTaxCfg.inclusive,
    });
    const comm = hasPlatform
      ? computeDeliveryCommission(commissionBase, parsedCommissionPct, deliveryCommissionType, parseNonNegative(deliveryCommissionFixed))
      : { commissionPercent: 0, commissionType: 'percent' as const, commissionFixedAmount: 0, commissionAmount: 0, netAfterCommission: breakdown.total };
    const netAfterCommission = roundMoney(Math.max(0, breakdown.total - comm.commissionAmount));
    const profit = roundMoney(breakdown.subtotalBeforeTax - totalCost);
    return {
      subtotal,
      fee,
      disc,
      total: breakdown.total,
      totalCost,
      profit,
      subtotalBeforeTax: breakdown.subtotalBeforeTax,
      taxAmount: breakdown.taxAmount,
      taxRate: breakdown.taxRate,
      taxInclusive: breakdown.taxInclusive,
      deliveryCommissionPercent: comm.commissionPercent,
      deliveryCommissionType: comm.commissionType,
      deliveryCommissionFixedAmount: comm.commissionFixedAmount,
      deliveryCommissionAmount: comm.commissionAmount,
      netAfterCommission,
    };
  }, [cart, serviceFee, discount, deliveryPlatformName, deliveryCommissionPercent, deliveryCommissionType, deliveryCommissionFixed, effectiveTaxCfg, recipeByDishId, itemById, shop.foodCostMethod, weightedCostMap]);

  function handleSelectDraftItem(id: string) {
    setSelectedItemId(id);
    setDraftSizeId('');
    setErrorMsg(null);
    setSuccessMsg(null);
    const found = itemById.get(id);
    if (found) {
      const nextQtyStr = String(defaultQtyForUnit(found.unit));
      setDraftQty(nextQtyStr);
      setDraftPrice(String(effectiveSellPrice(found)));
      setDraftLastEdited('price');
      setDraftTotal(String(roundMoney(Number(nextQtyStr) * effectiveSellPrice(found))));
      setTimeout(() => {
        const el = document.getElementById('sale-draft-qty') as HTMLInputElement | null;
        el?.focus();
      }, 20);
    } else {
      setDraftPrice('');
      setDraftTotal('');
    }
  }

  function handleSelectDraftSize(sizeId: string) {
    setDraftSizeId(sizeId);
    const found = itemById.get(selectedItemId);
    if (!found) return;
    const recipe = recipeByDishId.get(found.id);
    const size = recipe?.sizes.find((s) => s.id === sizeId);
    const nextPrice = size ? size.sellPrice : effectiveSellPrice(found);
    setDraftPrice(String(nextPrice));
    setDraftLastEdited('price');
    const q = parsePositive(draftQty);
    setDraftTotal(q > 0 ? String(roundMoney(q * nextPrice)) : '');
  }

  function handleDraftQtyChange(rawQty: string) {
    setErrorMsg(null);
    setDraftQty(rawQty);
    const q = parsePositive(rawQty);
    if (q <= 0) {
      if (draftLastEdited === 'price') setDraftTotal('');
      return;
    }
    if (draftLastEdited === 'total') {
      const t = parseNonNegative(draftTotal);
      if (t > 0) {
        setDraftPrice(roundMoney(t / q).toFixed(2));
      }
    } else {
      const p = parseNonNegative(draftPrice);
      setDraftTotal(String(roundMoney(q * p)));
    }
  }

  function handleDraftPriceChange(rawPrice: string) {
    setErrorMsg(null);
    setDraftLastEdited('price');
    setDraftPrice(rawPrice);
    const q = parsePositive(draftQty);
    const p = parseNonNegative(rawPrice);
    setDraftTotal(q > 0 ? String(roundMoney(q * p)) : '');
  }

  function handleDraftTotalChange(rawTotal: string) {
    setErrorMsg(null);
    setDraftLastEdited('total');
    setDraftTotal(rawTotal);
    const q = parsePositive(draftQty);
    const t = parseNonNegative(rawTotal);
    if (q > 0 && rawTotal !== '') {
      setDraftPrice(roundMoney(t / q).toFixed(2));
    }
  }

  function handleAddDraftLine(): boolean {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!selectedItemId) {
      setErrorMsg('اختر صنفاً من القائمة أولاً.');
      return false;
    }
    const item = itemById.get(selectedItemId);
    if (!item) return false;

    const hasRecipe = recipeByDishId.has(item.id);
    const effectiveStock = getEffectiveStock(item);
    if (!hasRecipe && effectiveStock <= 0) {
      setErrorMsg(`الصنف "${item.name}" غير متوفر حالياً بالمخزون.`);
      return false;
    }

    const q = parsePositive(draftQty);
    if (q <= 0) {
      setErrorMsg(
        draftQty.trim() === ''
          ? `يرجى كتابة الكمية للصنف "${item.name}" أولاً.`
          : `كمية الصنف "${item.name}" غير صحيحة؛ اكتب رقماً أكبر من صفر.`,
      );
      return false;
    }

    const qtyErr = validateUnitQty(q, item.unit, `كمية الصنف "${item.name}"`);
    if (qtyErr) {
      setErrorMsg(qtyErr);
      return false;
    }

    if (!hasRecipe) {
      const existingInCartQty = cart
        .filter((c) => c.item.id === item.id)
        .reduce((acc, c) => acc + parsePositive(c.qtyInput), 0);

      if (roundQty(existingInCartQty + q) > effectiveStock) {
        setErrorMsg(
          `المتوفر من "${item.name}" هو ${formatQty(effectiveStock)} ${item.unit} فقط.`,
        );
        return false;
      }
    }

    const recipe = recipeByDishId.get(item.id);
    const selectedSize = draftSizeId ? recipe?.sizes.find((s) => s.id === draftSizeId) : undefined;
    const lineKey = `${item.id}::${selectedSize?.name || ''}`;

    const existing = cart.find((c) => c.lineKey === lineKey);
    if (existing) {
      const combinedQty = roundQty(parsePositive(existing.qtyInput) + q);
      updateCartQtyInput(lineKey, String(combinedQty));
      setSelectedItemId('');
      setDraftSizeId('');
      setDraftQty('1');
      setDraftPrice('');
      setDraftTotal('');
      setDraftLastEdited('price');
      return true;
    }

    if (cart.length >= SCHEMA_LIMITS.MAX_INVOICE_LINES) {
      setErrorMsg('الحد الأقصى للأصناف في الفاتورة الواحدة هو 30 صنفاً.');
      return false;
    }

    const rawPriceNum = draftPrice.trim() === '' ? (selectedSize ? selectedSize.sellPrice : effectiveSellPrice(item)) : parseNumberInput(draftPrice);
    if (!Number.isFinite(rawPriceNum) || rawPriceNum < 0) {
      setErrorMsg('سعر البيع يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.');
      return false;
    }
    if (rawPriceNum > MAX_UNIT_PRICE) {
      setErrorMsg(
        `سعر البيع كبير جداً (${formatMoney(rawPriceNum, shop.currency)}). الحد الأقصى لسعر الوحدة ${formatMoney(MAX_UNIT_PRICE, shop.currency)}؛ راجع الرقم قبل الإضافة.`,
      );
      return false;
    }
    if (draftLastEdited === 'total' && draftTotal.trim() !== '') {
      const rawTotalNum = parseNumberInput(draftTotal);
      if (!Number.isFinite(rawTotalNum) || rawTotalNum < 0) {
        setErrorMsg('إجمالي الصنف يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.');
        return false;
      }
      if (rawTotalNum / q > MAX_UNIT_PRICE) {
        setErrorMsg(
          `إجمالي الصنف كبير جداً؛ سعر الوحدة الناتج يتجاوز الحد الأقصى ${formatMoney(MAX_UNIT_PRICE, shop.currency)}. راجع الكمية والإجمالي.`,
        );
        return false;
      }
    }

    const p = rawPriceNum;
    const t =
      draftLastEdited === 'total' && draftTotal.trim() !== ''
        ? draftTotal
        : String(roundMoney(q * p));

    setCart((prev) => [
      ...prev,
      {
        lineKey,
        item,
        sizeId: selectedSize?.id,
        sizeName: selectedSize?.name,
        sizeMultiplier: selectedSize?.multiplier,
        qtyInput: draftQty,
        unitPriceInput: draftPrice !== '' ? draftPrice : String(selectedSize ? selectedSize.sellPrice : effectiveSellPrice(item)),
        lineTotalInput: t,
        lastEdited: draftLastEdited,
      },
    ]);
    setSelectedItemId('');
    setDraftSizeId('');
    setDraftQty('1');
    setDraftPrice('');
    setDraftTotal('');
    setDraftLastEdited('price');
    return true;
  }

  function handleBarcodeScan(e: React.FormEvent) {
    e.preventDefault();
    processBarcode(barcodeInput);
  }

  function processBarcode(input: string) {
    const raw = input.trim();
    if (!raw) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    const parsed = parseScannedBarcode(raw);
    const strippedPlu = parsed.itemCode ? parsed.itemCode.replace(/^0+/, '') : undefined;
    const candidates = new Set<string>(
      [parsed.raw, parsed.prefixAndCode, parsed.itemCode, strippedPlu]
        .filter((x): x is string => Boolean(x))
        .map((x) => x.toLowerCase()),
    );
    const matches = findBarcodeMatches(items, candidates, true);
    if (matches.length === 0) {
      setErrorMsg(`لم يتم العثور على صنف بالباركود "${raw}".`);
      setBarcodeInput('');
      return;
    }
    if (matches.length > 1) {
      const names = matches.map((m) => `«${m.name}»`).join('، ');
      setErrorMsg(
        `الباركود "${raw}" مكرر ومرتبط بأكثر من صنف (${names}). تم منع الإضافة التلقائية — افتح شاشة الأصناف لتعديل الباركود المكرر أو اختر الصنف يدوياً.`,
      );
      setBarcodeInput('');
      return;
    }
    const matched = matches[0];
    const isWeight = Boolean(parsed.isWeightBarcode && parsed.weightKg && parsed.weightKg > 0);
    if (isWeight && isWholeNumberUnit(matched.unit)) {
      setErrorMsg(
        `الصنف «${matched.name}» وحدته «قطعة» ولا يقبل باركود وزن كسري (${formatQty(parsed.weightKg!)}).`,
      );
      setBarcodeInput('');
      return;
    }
    const qtyToAdd = isWeight ? roundQty(parsed.weightKg!) : defaultQtyForUnit(matched.unit);
    const hasRecipe = recipeByDishId.has(matched.id);
    const effectiveStock = getEffectiveStock(matched);
    const existingQty = cart
      .filter((c) => c.item.id === matched.id)
      .reduce((acc, c) => acc + parsePositive(c.qtyInput), 0);
    if (!hasRecipe && roundQty(existingQty + qtyToAdd) > effectiveStock) {
      setErrorMsg(
        `المتوفر من "${matched.name}" هو ${formatQty(effectiveStock)} ${matched.unit} فقط.`,
      );
      setBarcodeInput('');
      return;
    }
    const lineKey = `${matched.id}::`;
    const existing = cart.find((c) => c.lineKey === lineKey);
    if (existing) {
      const nextQty = roundQty(parsePositive(existing.qtyInput) + qtyToAdd);
      updateCartQtyInput(lineKey, String(nextQty));
      if (isWeight) {
        setCart((prev) =>
          prev.map((c) =>
            c.lineKey === lineKey
              ? {
                  ...c,
                  grossWeight: roundQty((c.grossWeight ?? parsePositive(existing.qtyInput)) + qtyToAdd),
                  netWeight: nextQty,
                }
              : c,
          ),
        );
      }
    } else {
      if (cart.length >= SCHEMA_LIMITS.MAX_INVOICE_LINES) {
        setErrorMsg('الحد الأقصى للأصناف في الفاتورة الواحدة هو 30 صنفاً.');
        setBarcodeInput('');
        return;
      }
      setCart((prev) => [
        ...prev,
        {
          lineKey,
          item: matched,
          qtyInput: String(qtyToAdd),
          unitPriceInput: String(effectiveSellPrice(matched)),
          lineTotalInput: String(roundMoney(qtyToAdd * effectiveSellPrice(matched))),
          lastEdited: 'price',
          ...(isWeight ? { grossWeight: qtyToAdd, netWeight: qtyToAdd } : {}),
        },
      ]);
    }
    setSuccessMsg(
      parsed.isWeightBarcode
        ? `تمت إضافة ${matched.name} (${formatQty(qtyToAdd)} ${matched.unit}) عبر باركود الوزن.`
        : `تمت إضافة ${matched.name} (${formatQty(qtyToAdd)}).`,
    );
    setBarcodeInput('');
  }

  function handleApplyVoiceOrder(parsed: ParsedVoiceOrderResult) {
    setErrorMsg(null);
    const warnings: string[] = [];
    const addedPrepNotes: string[] = [];
    const nextCart = [...cart];
    let addedCount = 0;

    for (const ln of parsed.lines) {
      const matched = itemById.get(ln.itemId);
      if (!matched || matched.active === false) {
        warnings.push(`«${ln.itemName}» غير متاح`);
        continue;
      }
      const recipe = recipeByDishId.get(matched.id);
      const matchedSize = recipe?.sizes?.find(
        (s) => (ln.sizeId && s.id === ln.sizeId) || (ln.sizeName && s.name === ln.sizeName),
      );
      const qtyToAdd = roundQty(ln.qty > 0 ? ln.qty : defaultQtyForUnit(matched.unit));
      const voiceQtyErr = validateUnitQty(qtyToAdd, matched.unit, `كمية «${matched.name}»`);
      if (voiceQtyErr) {
        warnings.push(voiceQtyErr);
        continue;
      }
      const sizeId = matchedSize?.id;
      const sizeName = matchedSize?.name;
      const sizeMultiplier = matchedSize?.multiplier;
      const unitPrice = matchedSize?.sellPrice ?? effectiveSellPrice(matched);
      const hasRecipe = Boolean(recipe);
      const effectiveStock = getEffectiveStock(matched);
      const existingTotalQty = nextCart
        .filter((c) => c.item.id === matched.id)
        .reduce((acc, c) => acc + parsePositive(c.qtyInput) * (c.sizeMultiplier || 1), 0);
      const neededStock = qtyToAdd * (sizeMultiplier || 1);
      if (!hasRecipe && roundQty(existingTotalQty + neededStock) > effectiveStock) {
        warnings.push(`«${matched.name}» المتوفر ${formatQty(effectiveStock)} ${matched.unit} فقط`);
        continue;
      }
      const lineKey = `${matched.id}::${sizeId || ''}`;
      const existingIdx = nextCart.findIndex((c) => c.lineKey === lineKey);
      if (existingIdx >= 0) {
        const cur = nextCart[existingIdx];
        const nextQty = roundQty(parsePositive(cur.qtyInput) + qtyToAdd);
        const curPrice = parseNonNegative(cur.unitPriceInput);
        nextCart[existingIdx] = {
          ...cur,
          qtyInput: String(nextQty),
          lineTotalInput: String(roundMoney(nextQty * curPrice)),
        };
      } else {
        if (nextCart.length >= SCHEMA_LIMITS.MAX_INVOICE_LINES) {
          warnings.push('تم الوصول للحد الأقصى لعدد سطور الفاتورة (30)');
          break;
        }
        nextCart.push({
          lineKey,
          item: matched,
          sizeId,
          sizeName,
          sizeMultiplier,
          qtyInput: String(qtyToAdd),
          unitPriceInput: String(unitPrice),
          lineTotalInput: String(roundMoney(qtyToAdd * unitPrice)),
          lastEdited: 'price',
        });
      }
      if (ln.prepNote) {
        addedPrepNotes.push(`${matched.name}: ${ln.prepNote}`);
      }
      addedCount += 1;
    }

    if (addedCount > 0) setCart(nextCart);
    if (parsed.customerName) setCustomerName(parsed.customerName);
    if (parsed.customerPhone) setCustomerPhone(parsed.customerPhone);
    if (
      parsed.paymentMethod &&
      (PAYMENT_METHODS as readonly string[]).includes(parsed.paymentMethod)
    ) {
      setPaymentMethod(parsed.paymentMethod as PaymentMethod);
    }
    if (parsed.discountAmount && parsed.discountAmount > 0) {
      setDiscount(String(roundMoney(parsed.discountAmount)));
    }
    const noteParts = [parsed.notes?.trim() || '', ...addedPrepNotes].filter(Boolean);
    if (noteParts.length > 0) {
      setNotes((prev) => {
        const joined = [prev.trim(), ...noteParts].filter(Boolean).join(' | ');
        return joined.slice(0, SCHEMA_LIMITS.NOTES_MAX);
      });
    }
    if (parsed.unmatchedItems.length > 0) {
      warnings.push(`غير مطابق: ${parsed.unmatchedItems.join('، ')}`);
    }
    if (warnings.length > 0) {
      setErrorMsg(warnings.join(' — '));
    }
    if (addedCount > 0 || noteParts.length > 0) {
      setSuccessMsg(`تمت إضافة ${addedCount} صنف بالأمر الصوتي — راجع الفاتورة قبل الحفظ.`);
    }
  }

  function removeCartLine(lineKey: string) {
    setCart((prev) => prev.filter((c) => c.lineKey !== lineKey));
  }

  function updateCartQtyInput(lineKey: string, rawQty: string) {
    setErrorMsg(null);
    setCart((prev) =>
      prev.map((c) => {
        if (c.lineKey !== lineKey) return c;
        const effectiveStock = getEffectiveStock(c.item);
        const q = parsePositive(rawQty);
        if (q > 0) {
          const qtyErr = validateUnitQty(q, c.item.unit, `كمية الصنف "${c.item.name}"`);
          if (qtyErr) {
            setErrorMsg(qtyErr);
          }
        }
        if (!recipeByDishId.has(c.item.id) && q > effectiveStock) {
          setErrorMsg(
            `المتوفر من "${c.item.name}" هو ${formatQty(effectiveStock)} ${c.item.unit} فقط.`,
          );
        }
        if (q <= 0) {
          return {
            ...c,
            qtyInput: rawQty,
            lineTotalInput: c.lastEdited === 'total' ? c.lineTotalInput : '',
          };
        }
        if (c.lastEdited === 'total') {
          const explicitTotal = parseNonNegative(c.lineTotalInput);
          const computedPrice = explicitTotal > 0 ? roundMoney(explicitTotal / q) : 0;
          return {
            ...c,
            qtyInput: rawQty,
            unitPriceInput: explicitTotal > 0 ? computedPrice.toFixed(2) : c.unitPriceInput,
          };
        }
        const price = parseNonNegative(c.unitPriceInput);
        return {
          ...c,
          qtyInput: rawQty,
          lineTotalInput: String(roundMoney(q * price)),
        };
      }),
    );
  }

  function updateCartPriceInput(lineKey: string, rawPrice: string) {
    setErrorMsg(null);
    setCart((prev) =>
      prev.map((c) => {
        if (c.lineKey !== lineKey) return c;
        const q = parsePositive(c.qtyInput);
        const p = parseNonNegative(rawPrice);
        return {
          ...c,
          lastEdited: 'price',
          unitPriceInput: rawPrice,
          lineTotalInput: q > 0 ? String(roundMoney(q * p)) : '',
        };
      }),
    );
  }

  function updateCartTotalInput(lineKey: string, rawTotal: string) {
    setErrorMsg(null);
    setCart((prev) =>
      prev.map((c) => {
        if (c.lineKey !== lineKey) return c;
        const q = parsePositive(c.qtyInput);
        const t = parseNonNegative(rawTotal);
        if (q > 0 && rawTotal !== '') {
          const computedPrice = roundMoney(t / q);
          return {
            ...c,
            lastEdited: 'total',
            lineTotalInput: rawTotal,
            unitPriceInput: computedPrice.toFixed(2),
          };
        }
        return {
          ...c,
          lastEdited: 'total',
          lineTotalInput: rawTotal,
        };
      }),
    );
  }

  function handleSelectCustomer(id: string) {
    setSelectedCustomerId(id);
    if (!id) {
      setCustomerName('عميل نقدي');
      setCustomerPhone('');
      setPaymentMethod('نقدي');
      return;
    }
    const found = customerParties.find((p) => p.id === id);
    if (found) {
      setCustomerName(found.name);
      setCustomerPhone(found.phone);
      setPaymentMethod(found.accountType === 'آجل' ? 'آجل' : 'نقدي');
    }
  }

  function clearCart() {
    setEditingSale(null);
    setCart([]);
    setSelectedItemId('');
    setDraftSizeId('');
    setDraftQty('1');
    setDraftPrice('');
    setDraftTotal('');
    setDraftLastEdited('price');
    setCustomInvoiceNumber('');
    setSelectedCustomerId('');
    setCustomerName('عميل نقدي');
    setCustomerPhone('');
    setServiceFee('0');
    setDiscount('0');
    setDeliveryPlatformName('');
    setDeliveryCommissionPercent('0');
    setPaymentMethod('نقدي');
    setPaidInput('0');
    setNotes('');
    setInvoiceDate(todayDateStr());
  }

  function startEditSale(saleInput: SaleInvoice) {
    const sale = sales.find((s) => s.id === saleInput.id) || saleInput;
    if (sale.status === 'ملغاة' || !canEditSales) {
      if (!canEditSales) setErrorMsg('ليس لديك صلاحية تعديل الفواتير.');
      return;
    }
    const locked = findLockedClosingForDate(sale.invoiceDate, closings);
    if (locked) {
      setErrorMsg(formatLockedPeriodError(locked.toDate));
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingSale(sale);
    setCustomInvoiceNumber(sale.invoiceNumber);
    setSelectedCustomerId(sale.customerId || '');
    setCustomerName(sale.customerName);
    setCustomerPhone(sale.customerPhone || '');
    setServiceFee(String(sale.serviceFee || 0));
    setDiscount(String(sale.discount || 0));
    setDeliveryPlatformName(sale.deliveryPlatformName || '');
    setDeliveryCommissionPercent(
      sale.deliveryPlatformName ? String(sale.deliveryCommissionPercent ?? 0) : '0',
    );
    setDeliveryCommissionType(sale.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent');
    setDeliveryCommissionFixed(String(sale.deliveryCommissionFixedAmount ?? 0));
    setPaymentMethod(sale.paymentMethod);
    setPaidInput(String(getEffectivePaid(sale) || 0));
    setNotes(sale.notes || '');
    setInvoiceDate(sale.invoiceDate || todayDateStr());

    const draftLines: CartLine[] = sale.items.map((l) => {
      const catalogItem = itemById.get(l.itemId);
      const fallbackItem: FishItem = catalogItem || {
        id: l.itemId,
        ownerId: uid,
        name: l.itemName,
        category: 'أصناف أخرى',
        unit: l.unit,
        buyPrice: l.costPrice,
        sellPrice: l.unitPrice,
        stockQty: 0,
        openingStock: 0,
        minStock: 0,
        active: true,
      };
      const isPriceExact = roundMoney(l.qty * l.unitPrice) === roundMoney(l.lineTotal);
      return {
        lineKey: `${l.itemId}::${l.sizeName || ''}`,
        item: fallbackItem,
        sizeName: l.sizeName,
        sizeMultiplier: l.sizeMultiplier,
        qtyInput: String(l.qty),
        unitPriceInput: String(l.unitPrice),
        lineTotalInput: String(l.lineTotal),
        lastEdited: isPriceExact ? 'price' : 'total',
      };
    });

    setCart(draftLines);
    setSubTab('pos');
  }

  async function handleCheckout(
    andPrint: boolean,
    override?: { reason: string; approvedByName: string; approvedById: string },
    skipZeroConfirm?: boolean,
  ) {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!editingSale) {
      const branchState = evaluateLockedBranch(branchContext, saleBranchId);
      if (!branchState.valid) {
        setErrorMsg(branchState.errorMessage);
        return;
      }
      if (branchState.changed && !saleBranchConfirmed) {
        setErrorMsg(BRANCH_CHANGED_ERROR_MESSAGE);
        return;
      }
    }
    if (!editingSale && !permissions.canViewSales) {
      setErrorMsg('ليس لديك صلاحية إصدار فواتير المبيعات.');
      return;
    }
    if (!editingSale && shop.requireOpenShift && !activeShift) {
      setErrorMsg('لا يمكن إصدار فاتورة جديدة قبل فتح وردية كاشير.');
      return;
    }
    const lockedTarget = findLockedClosingForDate(invoiceDate, closings);
    if (lockedTarget) {
      setErrorMsg(formatLockedPeriodError(lockedTarget.toDate));
      return;
    }
    if (editingSale) {
      if (!canEditSales) {
        setErrorMsg('ليس لديك صلاحية لتعديل الفواتير.');
        return;
      }
      const lockedOriginal = findLockedClosingForDate(editingSale.invoiceDate, closings);
      if (lockedOriginal) {
        setErrorMsg(formatLockedPeriodError(lockedOriginal.toDate));
        return;
      }
    }
    if (!invoiceDate || Number.isNaN(Date.parse(invoiceDate))) {
      setErrorMsg('يرجى اختيار تاريخ صحيح للفاتورة.');
      return;
    }
    if (invoiceDate > todayDateStr()) {
      setErrorMsg('لا يمكن إصدار فاتورة بتاريخ مستقبلي. اختر تاريخ اليوم أو تاريخاً سابقاً.');
      return;
    }
    // Quantity typed in the draft row but not yet added: add it instead of
    // claiming the quantity is missing. If the cart already has lines, warn
    // explicitly so the drafted line is not silently dropped.
    if (selectedItemId && parsePositive(draftQty) > 0) {
      if (cart.length === 0) {
        if (handleAddDraftLine()) {
          setErrorMsg(null);
          setSuccessMsg('تمت إضافة الصنف المكتوب في خانة الإضافة إلى الفاتورة؛ اضغط حفظ مرة أخرى لإصدارها.');
        }
        return;
      }
      const draftItem = itemById.get(selectedItemId);
      setErrorMsg(
        `يوجد صنف مكتوب في خانة الإضافة${draftItem ? ` (${draftItem.name})` : ''} لم يُضف بعد. اضغط «إضافة» لإدخاله في الفاتورة أو امسح كميته قبل الحفظ.`,
      );
      return;
    }
    if (cart.length === 0) {
      setErrorMsg('أضف صنفاً واحداً على الأقل إلى الفاتورة.');
      return;
    }

    const pricingLines = [];
    for (const line of cart) {
      const rawQ = parseNumberInput(line.qtyInput);
      const effectiveStock = getEffectiveStock(line.item);
      if (!Number.isFinite(rawQ) || rawQ <= 0) {
        setErrorMsg(
          line.qtyInput.trim() === ''
            ? `يرجى كتابة الكمية للصنف "${line.item.name}" أولاً.`
            : `كمية الصنف "${line.item.name}" غير صحيحة؛ اكتب رقماً أكبر من صفر.`,
        );
        return;
      }
      const unitQtyErr = validateUnitQty(rawQ, line.item.unit, `كمية الصنف "${line.item.name}"`);
      if (unitQtyErr) {
        setErrorMsg(unitQtyErr);
        return;
      }
      if (!recipeByDishId.has(line.item.id) && rawQ > effectiveStock) {
        setErrorMsg(
          `الكمية المطلوبة من "${line.item.name}" تتجاوز الرصيد المتوفر (${formatQty(effectiveStock)} ${line.item.unit}).`,
        );
        return;
      }
      const hasTotal = line.lastEdited === 'total' && line.lineTotalInput.trim() !== '';
      const rawLineTotal = hasTotal ? parseNumberInput(line.lineTotalInput) : NaN;
      if (hasTotal && (!Number.isFinite(rawLineTotal) || rawLineTotal < 0)) {
        setErrorMsg(`إجمالي الصنف "${line.item.name}" يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.`);
        return;
      }
      const rawUnitPrice = hasTotal ? rawLineTotal / rawQ : parseNumberInput(line.unitPriceInput);
      if (!Number.isFinite(rawUnitPrice) || rawUnitPrice < 0) {
        setErrorMsg(`سعر بيع الصنف "${line.item.name}" يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.`);
        return;
      }
      if (rawUnitPrice > MAX_UNIT_PRICE) {
        setErrorMsg(
          `سعر بيع الصنف "${line.item.name}" كبير جداً (${formatMoney(rawUnitPrice, formCurrency)}). الحد الأقصى لسعر الوحدة ${formatMoney(MAX_UNIT_PRICE, formCurrency)}؛ راجع الرقم قبل الحفظ.`,
        );
        return;
      }
      const recipe = recipeByDishId.get(line.item.id);
      const size = line.sizeId
        ? recipe?.sizes.find((s) => s.id === line.sizeId)
        : line.sizeName
          ? recipe?.sizes.find((s) => s.name === line.sizeName)
          : undefined;
      const catalogPrice = size ? size.sellPrice : effectiveSellPrice(line.item);
      pricingLines.push({
        itemId: line.item.id,
        itemName: line.item.name,
        qty: roundQty(rawQ),
        unitPrice: rawUnitPrice,
        costPrice: getLineUnitCost(line.item, line.sizeName, line.sizeId),
        catalogPrice,
      });
    }

    const rawServiceFee = serviceFee.trim() === '' ? 0 : parseNumberInput(serviceFee);
    const rawDiscount = discount.trim() === '' ? 0 : parseNumberInput(discount);
    if (!Number.isFinite(rawServiceFee) || rawServiceFee < 0) {
      setErrorMsg('رسوم الخدمة يجب أن تكون رقماً صفراً أو أكبر، ولا يمكن أن تكون سالبة.');
      return;
    }
    if (!Number.isFinite(rawDiscount) || rawDiscount < 0) {
      setErrorMsg('الخصم يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.');
      return;
    }
    const validation = validateSalePricing({
      lines: pricingLines,
      serviceFee: rawServiceFee,
      discount: rawDiscount,
      perms: permissions,
      maxDiscountWithoutPin: shop.maxDiscountWithoutPin,
    });
    if (validation.blockingError) {
      setErrorMsg(validation.blockingError);
      return;
    }
    if (validation.requiresManagerOverride && !override) {
      setPendingOverride({ andPrint, reasons: validation.reasons });
      return;
    }
    if (validation.isZeroInvoice && !skipZeroConfirm) {
      setPendingZeroConfirm({ andPrint, override });
      return;
    }

    const rawDeposit = paidInput.trim() === '' ? 0 : parseNumberInput(paidInput);
    if (paymentMethod === 'آجل' && (!Number.isFinite(rawDeposit) || rawDeposit < 0)) {
      setErrorMsg('الدفعة المقدمة يجب أن تكون رقماً صفراً أو أكبر، ولا يمكن أن تكون سالبة.');
      return;
    }
    if (paymentMethod === 'آجل' && rawDeposit > totals.total + 0.001) {
      setErrorMsg(
        `الدفعة المقدمة (${formatMoney(rawDeposit, formCurrency)}) أكبر من إجمالي الفاتورة (${formatMoney(totals.total, formCurrency)}) بمقدار ${formatMoney(roundMoney(rawDeposit - totals.total), formCurrency)}. لن تُخفّض الدفعة تلقائياً؛ عدّلها لتكون في حدود الإجمالي قبل الحفظ.`,
      );
      return;
    }
    // A credit sale with money still owed must belong to a registered
    // customer so the balance shows in receivables; auto-link by exact
    // (normalized) name match when possible.
    const matchedCustomer =
      customerParties.find((c) => c.id === selectedCustomerId) ||
      customerParties.find(
        (c) => normalizeNameKey(c.name) === normalizeNameKey(customerName),
      );
    const remainingAfterDeposit =
      paymentMethod === 'آجل' ? roundMoney(totals.total - rawDeposit) : 0;
    if (remainingAfterDeposit > 0.001 && !matchedCustomer) {
      setErrorMsg(
        'بيع آجل بمبلغ متبقٍ يتطلب عميلاً مسجلاً حتى يظهر المبلغ في المستحقات. اختر عميلاً مسجلاً من القائمة أو سجّل العميل أولاً من «إدارة العملاء»، أو اجعل الدفع نقدياً بالكامل.',
      );
      return;
    }
    const effectiveCustomerId = matchedCustomer ? matchedCustomer.id : selectedCustomerId;

    setSubmitting(true);
    try {
      const paidAmount = paymentMethod === 'آجل' ? rawDeposit : totals.total;

      const builtPayloadLines = cart.map((c) => {
        const qty = roundQty(parsePositive(c.qtyInput));
        const hasTotal = c.lastEdited === 'total' && c.lineTotalInput.trim() !== '';
        const explicitTotal = hasTotal ? roundMoney(parseNonNegative(c.lineTotalInput)) : undefined;
        const unitPrice = hasTotal
          ? roundMoney((explicitTotal || 0) / qty)
          : roundMoney(parseNonNegative(c.unitPriceInput));
        return {
          itemId: c.item.id,
          qty,
          unitPrice,
          lineTotal: explicitTotal,
          costPrice: getLineUnitCost(c.item, c.sizeName, c.sizeId),
          ...(c.sizeName ? { sizeName: c.sizeName, sizeMultiplier: c.sizeMultiplier } : {}),
          ...(c.item.taxExempt ? { taxExempt: true } : {}),
          ...(c.grossWeight !== undefined ? { grossWeight: c.grossWeight } : {}),
          ...(c.tareWeight !== undefined ? { tareWeight: c.tareWeight } : {}),
          ...(c.netWeight !== undefined ? { netWeight: c.netWeight } : {}),
          ...(c.cleaningYieldPercent !== undefined ? { cleaningYieldPercent: c.cleaningYieldPercent } : {}),
        };
      });

      const skipStockCheckItemIds = Array.from(
        new Set(cart.filter((c) => recipeByDishId.has(c.item.id)).map((c) => c.item.id)),
      );
      const createdIso = new Date().toISOString();

      const cleanPlatformName = deliveryPlatformName.trim();
      const wasEditing = Boolean(editingSale);
      // Recipe stock/unit problems block BEFORE the invoice is saved.
      if (!wasEditing) {
        assertRecipeDeductionsAvailable({ lines: builtPayloadLines, items, recipes });
      }
      const { saleId, invoiceNumber } = editingSale
        ? await updateSaleInvoice(
            uid,
            editingSale.id,
            {
              invoiceNumber: customInvoiceNumber.trim(),
              customerId: effectiveCustomerId,
              customerName,
              customerPhone,
              lines: builtPayloadLines,
              serviceFee: totals.fee,
              discount: totals.disc,
              deliveryFee: editingSale.deliveryFee || 0,
              deliveryPlatformName: cleanPlatformName,
              deliveryCommissionPercent: cleanPlatformName ? totals.deliveryCommissionPercent : 0,
              deliveryCommissionType: cleanPlatformName ? totals.deliveryCommissionType : 'percent',
              deliveryCommissionFixedAmount: cleanPlatformName ? totals.deliveryCommissionFixedAmount : 0,
              deliveryCommissionAmount: cleanPlatformName ? totals.deliveryCommissionAmount : 0,
              paymentMethod,
              paidAmount,
              notes,
              invoiceDate,
              subtotalBeforeTax: totals.subtotalBeforeTax,
              taxAmount: totals.taxAmount,
              taxRate: totals.taxRate,
              taxInclusive: totals.taxInclusive,
              cashierName: actor.name,
              ...(override
                ? { overrideReason: override.reason, approvedByName: override.approvedByName }
                : {}),
            },
            actor,
          )
        : await createSaleInvoice(
            uid,
            {
              invoiceNumber: customInvoiceNumber.trim(),
              customerId: effectiveCustomerId,
              customerName,
              customerPhone,
              lines: builtPayloadLines,
              serviceFee: totals.fee,
              discount: totals.disc,
              paymentMethod,
              paidAmount,
              notes,
              invoiceDate,
              branchId: saleBranchId,
              skipStockCheckItemIds,
              shiftId: activeShift?.id,
              orderType: cleanPlatformName ? 'توصيل' : 'مباشر',
              ...(cleanPlatformName
                ? {
                    deliveryPlatformName: cleanPlatformName,
                    deliveryCommissionPercent: totals.deliveryCommissionPercent,
                    deliveryCommissionType: totals.deliveryCommissionType,
                    deliveryCommissionFixedAmount: totals.deliveryCommissionFixedAmount,
                    deliveryCommissionAmount: totals.deliveryCommissionAmount,
                  }
                : {}),
              subtotalBeforeTax: totals.subtotalBeforeTax,
              taxAmount: totals.taxAmount,
              taxRate: totals.taxRate,
              taxInclusive: totals.taxInclusive,
              currency: shop.currency,
              market: taxCfg.market,
              sellerName: shop.shopName,
              sellerPhone: shop.phone || '',
              sellerAddress: shop.address || '',
              sellerTaxNumber: (shop.taxRegistrationNumber || '').trim(),
              createdIso,
              cashierName: actor.name,
              ...(override
                ? { overrideReason: override.reason, approvedByName: override.approvedByName }
                : {}),
            },
            actor,
          );

      if (!wasEditing) {
        await applyPostSaleInventoryEffects({
          uid,
          saleId,
          invoiceNumber,
          invoiceDate,
          branchId: saleBranchId,
          lines: builtPayloadLines,
          items,
          recipes,
          batches,
          purchases,
          method: shop.foodCostMethod || 'lastPurchase',
          actorName: actor.name,
          adjustItemStockFn: (itemId, newQty) =>
            adjustItemStock(uid, itemId, newQty, actor, {
              skipAudit: true,
              branchId: saleBranchId,
            }),
        });
      }

      const previewSale: SaleInvoice = {
        id: saleId,
        ownerId: uid,
        invoiceNumber,
        customerId: effectiveCustomerId,
        customerName: customerName.trim() || 'عميل نقدي',
        customerPhone: customerPhone.trim(),
        items: cart.map((c, idx) => {
          const pl = builtPayloadLines[idx];
          return {
            itemId: c.item.id,
            itemName: c.item.name,
            unit: c.item.unit,
            qty: pl.qty,
            unitPrice: pl.unitPrice,
            costPrice: pl.costPrice,
            lineTotal: pl.lineTotal !== undefined ? pl.lineTotal : roundMoney(pl.qty * pl.unitPrice),
            sizeName: pl.sizeName,
            sizeMultiplier: pl.sizeMultiplier,
            taxExempt: pl.taxExempt,
            grossWeight: pl.grossWeight,
            tareWeight: pl.tareWeight,
            netWeight: pl.netWeight,
            cleaningYieldPercent: pl.cleaningYieldPercent,
          };
        }),
        subtotal: totals.subtotal,
        serviceFee: totals.fee,
        discount: totals.disc,
        total: roundMoney(totals.total + (editingSale?.deliveryFee || 0)),
        totalCost: totals.totalCost,
        paidAmount:
          paymentMethod === 'آجل'
            ? paidAmount
            : roundMoney(totals.total + (editingSale?.deliveryFee || 0)),
        ...(editingSale?.deliveryFee ? { deliveryFee: editingSale.deliveryFee } : {}),
        paymentMethod,
        status:
          paidAmount >= totals.total + (editingSale?.deliveryFee || 0) ? 'مكتملة' : 'آجل',
        notes: notes.trim(),
        invoiceDate,
        orderType: editingSale?.orderType || (cleanPlatformName ? 'توصيل' : 'مباشر'),
        ...(cleanPlatformName
          ? {
              deliveryPlatformName: cleanPlatformName,
              deliveryCommissionPercent: totals.deliveryCommissionPercent,
              deliveryCommissionType: totals.deliveryCommissionType,
              deliveryCommissionFixedAmount: totals.deliveryCommissionFixedAmount,
              deliveryCommissionAmount: totals.deliveryCommissionAmount,
            }
          : {}),
        subtotalBeforeTax: totals.subtotalBeforeTax,
        taxAmount: totals.taxAmount,
        taxRate: totals.taxRate,
        taxInclusive: totals.taxInclusive,
        currency: editingSale?.currency || shop.currency,
        market: editingSale ? editingSale.market : taxCfg.market,
        sellerName: editingSale ? editingSale.sellerName : shop.shopName,
        sellerPhone: editingSale ? editingSale.sellerPhone : shop.phone || '',
        sellerAddress: editingSale ? editingSale.sellerAddress : shop.address || '',
        sellerTaxNumber: editingSale
          ? editingSale.sellerTaxNumber
          : (shop.taxRegistrationNumber || '').trim(),
        createdIso,
        cashierName: actor.name,
        ...(override
          ? { overrideReason: override.reason, approvedByName: override.approvedByName }
          : {}),
      };

      const activeBranchInfo = evaluateLockedBranch(
        branchContext,
        editingSale ? editingSale.branchId || MAIN_BRANCH_ID : saleBranchId,
      );
      const branchLabel = activeBranchInfo.targetBranchName
        ? ` — فرع «${activeBranchInfo.targetBranchName}»`
        : '';
      clearCart();
      setSaleBranchConfirmed(false);
      const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      const offlineSuffix = isOfflineNow
        ? ' (تم الحفظ محلياً بدون إنترنت — ستُزامَن تلقائياً عند عودة الاتصال)'
        : '';
      setSuccessMsg(
        (wasEditing
          ? `تم تعديل فاتورة المبيعات رقم ${invoiceNumber}${branchLabel} وتسوية المخزون والحساب.`
          : paidAmount > 0
            ? `تم حفظ فاتورة المبيعات رقم ${invoiceNumber}${branchLabel} وتحديث المخزون والخزينة.`
            : `تم حفظ فاتورة المبيعات الآجلة رقم ${invoiceNumber}${branchLabel} وتحديث المخزون.`) +
          offlineSuffix,
      );
      if (andPrint) {
        setReceiptSale(previewSale);
      }
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر حفظ الفاتورة. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  const filteredSales = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return sales.filter((s) => {
      if (statusFilter !== 'all' && getEffectiveStatus(s) !== statusFilter) return false;
      if (
        q &&
        !s.invoiceNumber.toLowerCase().includes(q) &&
        !s.customerName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [sales, historySearch, statusFilter, partyAllocatedBySaleId, localCollections]);

  function handleExportSalesCsv() {
    if (!canExportSales) {
      setErrorMsg('ليس لديك صلاحية تصدير سجل المبيعات.');
      return;
    }
    const headers = [
      'رقم الفاتورة',
      'التاريخ',
      'العميل',
      'المرجع',
      'الكاشير',
      'طريقة الدفع',
      'الإجمالي',
      'المدفوع',
      'العملة',
      'الحالة',
      ...(canViewCostProfit ? ['التكلفة', 'الربح'] : []),
      'سبب التجاوز',
      'موافقة المدير',
    ];
    const rows = filteredSales.map((s) => {
      const base = [
        s.invoiceNumber,
        s.invoiceDate,
        isCustomerNameSameAsTable(s.customerName, s.tableName)
          ? 'عميل مباشر'
          : collapseDuplicateTablePrefix(s.customerName),
        stripTablePrefix(s.tableName) || '',
        s.cashierName || '',
        s.paymentMethod,
        Number(s.total.toFixed(2)),
        Number(getEffectivePaid(s).toFixed(2)),
        s.currency || shop.currency,
        getEffectiveStatus(s),
      ];
      if (canViewCostProfit) {
        const netBeforeTax = typeof s.subtotalBeforeTax === 'number' ? s.subtotalBeforeTax : s.total;
        base.push(Number((s.totalCost || 0).toFixed(2)), Number((netBeforeTax - (s.totalCost || 0)).toFixed(2)));
      }
      base.push(s.overrideReason || '', s.approvedByName || '');
      return base;
    });
    exportCsv(`المبيعات-${todayDateStr()}.csv`, headers, rows);
  }

  async function handleCollectSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCollectError(null);
    if (!collectSale || !canCollect) {
      setCollectError('ليس لديك صلاحية تحصيل الدفعات في الخزينة.');
      return;
    }
    const liveSale = sales.find((s) => s.id === collectSale.id) || collectSale;
    const val = parseNumberInput(collectAmount);
    const remaining = getEffectiveRemaining(liveSale);
    const zeroNetSettlement = platformSettlement && (liveSale.deliveryCommissionAmount || 0) >= remaining - 0.001;
    if (!Number.isFinite(val) || val < 0 || (val <= 0 && !zeroNetSettlement)) {
      setCollectError('أدخل مبلغاً صحيحاً أكبر من صفر.');
      return;
    }
    if (remaining <= 0.001) {
      setCollectError('هذه الفاتورة مسددة بالكامل؛ لا يوجد مبلغ متبقٍ للتحصيل.');
      return;
    }
    if (val > remaining + 0.001) {
      setCollectError(
        `المبلغ المحصّل (${formatMoney(val, liveSale.currency || shop.currency)}) يتجاوز المبلغ المتبقي على الفاتورة (${formatMoney(remaining, liveSale.currency || shop.currency)}) بمقدار ${formatMoney(roundMoney(val - remaining), liveSale.currency || shop.currency)}. عدّل المبلغ ليكون في حدود المتبقي.`,
      );
      return;
    }
    setSubmitting(true);
    try {
      await collectSalePayment(uid, liveSale, val, { platformSettlement, shiftId: activeShift?.id });
      setLocalCollections((prev) => ({
        ...prev,
        [liveSale.id]: {
          basePaid: liveSale.paidAmount,
          amount: roundMoney((prev[liveSale.id]?.amount || 0) + val + (platformSettlement ? Math.min(liveSale.deliveryCommissionAmount || 0, remaining) : 0)),
        },
      }));
      setCollectSale(null);
      setCollectError(null);
      setSuccessMsg(
        platformSettlement ? (val > 0 ? `تمت تسوية المنصة: ${formatMoney(val, liveSale.currency || shop.currency)} للبنك وعمولة ${formatMoney(liveSale.deliveryCommissionAmount || 0, liveSale.currency || shop.currency)} أقفلت المستحق.` : 'تمت تسوية المنصة بالعمولة فقط: صافي التحويل صفر، وأُقفل المستحق من دون حركة بنك أو كاش.') : `تم تحصيل ${formatMoney(val, liveSale.currency || shop.currency)} من فاتورة ${liveSale.invoiceNumber}. المتبقي الآن ${formatMoney(roundMoney(remaining - val), liveSale.currency || shop.currency)}`,
      );
    } catch (err) {
      setCollectError(arabicErrorMessage(err, 'تعذر تسجيل الدفعة. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelSale(sale: SaleInvoice) {
    if (!permissions.canCancelInvoices) return;
    const locked = findLockedClosingForDate(sale.invoiceDate, closings);
    if (locked) {
      setErrorMsg(formatLockedPeriodError(locked.toDate));
      setConfirmCancelId(null);
      return;
    }
    setSubmitting(true);
    try {
      await cancelSaleInvoice(uid, sales.find((s) => s.id === sale.id) || sale, actor, { shiftId: activeShift?.id });
      setConfirmCancelId(null);
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر إلغاء الفاتورة. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaleReturn(
    lines: ReturnLineRequest[],
    reason: string,
    refundMethod: PaymentMethod,
  ) {
    if (!returnSale || !permissions.canCancelInvoices) return;
    setSubmitting(true);
    setReturnError(null);
    try {
      const result = await createSaleReturn(uid, {
        saleId: returnSale.id,
        lines,
        reason,
        refundMethod,
        shiftId: activeShift?.id,
        actor,
      });
      setReturnSale(null);
      setSuccessMsg(
        `تم حفظ مرتجع المبيعات ${result.returnNumber} بقيمة ${formatMoney(result.totalAbs, returnSale.currency || shop.currency)} من فاتورة ${returnSale.invoiceNumber}` +
          (result.refund > 0 ? `، ورُد ${formatMoney(result.refund, returnSale.currency || shop.currency)} للعميل` : '') +
          (result.balanceReduction > 0
            ? `، وخُصم ${formatMoney(result.balanceReduction, returnSale.currency || shop.currency)} من مستحقه الآجل`
            : '') +
          '، ورجعت الكميات للمخزون.',
      );
    } catch (err) {
      setReturnError(arabicErrorMessage(err, 'تعذر حفظ مرتجع المبيعات. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('pos')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'pos'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {editingSale
              ? `تعديل الفاتورة ${editingSale.invoiceNumber}`
              : 'نقطة البيع (فاتورة جديدة)'}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'history'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            سجل فواتير المبيعات ({sales.length})
          </button>
        </div>
      </div>

      {shop.requireOpenShift && !activeShift && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 flex-wrap text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>تنبيه الوردية:</strong> لا توجد وردية كاشير مفتوحة حالياً. يرجى فتح وردية قبل إصدار فواتير جديدة.
            </span>
          </div>
          {canManageShifts && (
            <button
              type="button"
              onClick={() => onNavigate('shifts')}
              className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer whitespace-nowrap"
            >
              فتح وردية الآن
            </button>
          )}
        </div>
      )}

      {subTab === 'pos' ? (
        items.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
            <ShoppingCart className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="text-sm font-bold text-slate-900">لا توجد أصناف للبيع بعد</div>
            <p className="text-xs text-slate-500">
              أضف الأصناف وأسعارها أولاً لتتمكن من إصدار فواتير المبيعات.
            </p>
            {canViewItems && (
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
              >
                الانتقال إلى الأصناف والأسعار
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
              <BranchTargetBanner
                branchContext={
                  editingSale && branchContext
                    ? { ...branchContext, selectedBranchId: editingSale.branchId || MAIN_BRANCH_ID }
                    : branchContext
                }
                lockedBranchId={editingSale ? editingSale.branchId || MAIN_BRANCH_ID : saleBranchId}
                compact
                onKeepOriginalBranch={
                  editingSale
                    ? undefined
                    : () => {
                        setSaleBranchConfirmed(true);
                        setErrorMsg(null);
                      }
                }
                onConfirmSwitchBranch={
                  editingSale
                    ? undefined
                    : (nextId) => {
                        setSaleBranchId(nextId);
                        setSaleBranchConfirmed(false);
                        setErrorMsg(null);
                      }
                }
              />
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-3">
                  <h3 className="font-display font-bold text-slate-900 text-sm">
                    {editingSale
                      ? `تعديل فاتورة المبيعات ${editingSale.invoiceNumber} (${cart.length})`
                      : `أصناف فاتورة المبيعات (${cart.length})`}
                  </h3>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={clearCart}
                      className="text-xs text-red-600 hover:text-red-700 font-semibold cursor-pointer"
                    >
                      {editingSale ? 'إلغاء التعديل' : 'إفراغ الفاتورة'}
                    </button>
                  )}
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                  <form noValidate onSubmit={handleBarcodeScan} className="relative w-full sm:w-52">
                    <ScanBarcode className="w-3.5 h-3.5 text-sky-600 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      dir="ltr"
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      placeholder="امسح باركود / وزن (Enter)"
                      aria-label="مسح الباركود"
                      className="w-full pr-8 pl-2.5 py-1 text-xs font-mono border border-sky-200 bg-sky-50/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </form>
                  <button
                    type="button"
                    onClick={() => setBarcodeScannerOpen(true)}
                    title="مسح الباركود بالكاميرا"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-4 h-4" />
                    كاميرا
                  </button>
                  <button
                    type="button"
                    onClick={() => setVoiceOrderOpen(true)}
                    title="إضافة الأصناف بالأمر الصوتي على السيرفر"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Mic className="w-4 h-4" />
                    مايك
                  </button>
                  <div className="relative w-full sm:w-52">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="تصفية قائمة الأصناف..."
                      className="w-full pr-8 pl-2.5 py-1 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {editingSale && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                  <span>
                    وضع تعديل الفاتورة — سيتم تسوية فروق الكميات بالمخزون وفروق السداد بالخزينة تلقائياً.
                  </span>
                  <button
                    type="button"
                    onClick={clearCart}
                    className="px-2 py-1 rounded bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 font-semibold cursor-pointer shrink-0"
                  >
                    إلغاء
                  </button>
                </div>
              )}

              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {errorMsg}
                </div>
              )}
              {successMsg && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {successMsg}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    الصنف المختار
                  </label>
                  <select
                    value={selectedItemId}
                    onChange={(e) => handleSelectDraftItem(e.target.value)}
                    className="w-full px-2 py-1.5 text-[10px] border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="" className="text-[10px]">-- اختر الصنف --</option>
                    {activeItems.map((item) => {
                      const effectiveStock = getEffectiveStock(item);
                      const hasRecipe = recipeByDishId.has(item.id);
                      const out = !hasRecipe && effectiveStock <= 0;
                      return (
                        <option key={item.id} value={item.id} disabled={out} className="text-[10px]">
                          {hasRecipe ? item.name : `${item.name} — ${formatQty(effectiveStock)}`}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    الكمية
                  </label>
                  <input
                    id="sale-draft-qty"
                    type="text"
                    inputMode={isWholeNumberUnit(itemById.get(selectedItemId)?.unit) ? 'numeric' : 'decimal'}
                    step={isWholeNumberUnit(itemById.get(selectedItemId)?.unit) ? 1 : 'any'}
                    min={isWholeNumberUnit(itemById.get(selectedItemId)?.unit) ? 1 : 0.001}
                    placeholder="1"
                    value={draftQty}
                    onChange={(e) => handleDraftQtyChange(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono font-bold tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    سعر البيع
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={draftPrice}
                    onChange={(e) => handleDraftPriceChange(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-sky-700 mb-1">
                    الإجمالي ({shop.currency})
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={draftTotal}
                    onChange={(e) => handleDraftTotalChange(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono font-bold tabular-nums border border-sky-300 rounded-lg bg-white"
                    title="اكتب الكمية والإجمالي لحساب سعر البيع تلقائياً"
                  />
                </div>

                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddDraftLine}
                    className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة</span>
                  </button>
                </div>

                {selectedItemId && (recipeByDishId.get(selectedItemId)?.sizes.length ?? 0) > 0 && (
                  <div className="md:col-span-12 flex items-center gap-2 flex-wrap pt-1">
                    <span className="text-[11px] font-semibold text-slate-600">حجم / نوع الصنف:</span>
                    <button
                      type="button"
                      onClick={() => handleSelectDraftSize('')}
                      className={`px-2.5 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                        !draftSizeId
                          ? 'bg-sky-700 text-white border-sky-700 font-semibold'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      افتراضي ({formatMoney(itemById.get(selectedItemId)?.sellPrice || 0, shop.currency)})
                    </button>
                    {recipeByDishId.get(selectedItemId)!.sizes.map((sz) => (
                      <button
                        key={sz.id}
                        type="button"
                        onClick={() => handleSelectDraftSize(sz.id)}
                        className={`px-2.5 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                          draftSizeId === sz.id
                            ? 'bg-sky-700 text-white border-sky-700 font-semibold'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {sz.name} ({formatMoney(sz.sellPrice, shop.currency)})
                      </button>
                    ))}
                  </div>
                )}

                {selectedItemId && (
                  <div className="md:col-span-12 flex items-center gap-1.5 flex-wrap pt-1">
                    <span className="text-[11px] text-slate-500">كمية سريعة:</span>
                    {quickQuantitiesForUnit(itemById.get(selectedItemId)?.unit).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => handleDraftQtyChange(String(w))}
                        className="px-2 py-0.5 text-[11px] font-mono rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                      >
                        {w} {itemById.get(selectedItemId)?.unit || 'كجم'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {cart.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  اختر الصنف من القائمة ثم اكتب الكمية والإجمالي (أو سعر البيع) وأضفه للفاتورة
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-2.5 text-right font-semibold">الصنف</th>
                        <th className="py-2 px-2.5 text-center font-semibold">الكمية</th>
                        <th className="py-2 px-2.5 text-left font-semibold">سعر البيع</th>
                        <th className="py-2 px-2.5 text-left font-semibold">الإجمالي</th>
                        <th className="py-2 px-2.5 text-center font-semibold">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cart.map((line) => {
                        const parsedQ = parsePositive(line.qtyInput);
                        const hasRecipe = recipeByDishId.has(line.item.id);
                        const effectiveStock = getEffectiveStock(line.item);
                        const overStock = !hasRecipe && parsedQ > effectiveStock;
                        return (
                          <tr key={line.lineKey}>
                            <td className="py-1.5 px-2">
                              <div className="font-semibold text-[10px] leading-tight text-slate-900">
                                {line.item.name}
                                {line.sizeName && (
                                  <span className="text-sky-700 font-semibold mr-1">
                                    ({line.sizeName})
                                  </span>
                                )}
                              </div>
                              {!hasRecipe && (
                                <div
                                  className={`text-[10px] font-mono tabular-nums leading-tight ${
                                    overStock ? 'text-red-600 font-semibold' : 'text-slate-500'
                                  }`}
                                >
                                  {formatQty(effectiveStock)}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <input
                                id={`sale-qty-${line.lineKey}`}
                                type="text"
                                inputMode={isWholeNumberUnit(line.item.unit) ? 'numeric' : 'decimal'}
                                step={isWholeNumberUnit(line.item.unit) ? 1 : 'any'}
                                min={isWholeNumberUnit(line.item.unit) ? 1 : 0.001}
                                placeholder="1"
                                value={line.qtyInput}
                                onChange={(e) => updateCartQtyInput(line.lineKey, e.target.value)}
                                className={`w-20 mx-auto px-1.5 py-1 text-center font-mono font-bold tabular-nums border rounded ${
                                  overStock
                                    ? 'border-red-400 bg-red-50 text-red-700'
                                    : 'border-slate-200 bg-white'
                                }`}
                              />
                            </td>
                            <td className="py-1.5 px-2 text-left">
                              <input
                                type="text" inputMode="decimal"
                                step="any"
                                min="0"
                                value={line.unitPriceInput}
                                onChange={(e) => updateCartPriceInput(line.lineKey, e.target.value)}
                                className="w-24 px-1.5 py-1 text-left font-mono tabular-nums border border-slate-200 rounded"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-left">
                              <input
                                type="text" inputMode="decimal"
                                step="any"
                                min="0"
                                placeholder="0.00"
                                value={line.lineTotalInput}
                                onChange={(e) => updateCartTotalInput(line.lineKey, e.target.value)}
                                className="w-24 px-1.5 py-1 text-left font-mono font-bold tabular-nums border border-sky-200 bg-sky-50/40 rounded"
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => removeCartLine(line.lineKey)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                aria-label="حذف"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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

            <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-3.5">
              <h3 className="font-display font-bold text-slate-900 text-sm border-b border-slate-100 pb-2.5">
                بيانات العميل والسداد
              </h3>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    رقم الفاتورة
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={customInvoiceNumber}
                    onChange={(e) => setCustomInvoiceNumber(e.target.value)}
                    placeholder={`تلقائي: ${autoNextInvoiceNumber}`}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">التاريخ</label>
                  <input
                    type="date"
                    max={todayDateStr()}
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full px-2 py-1.5 border border-slate-200 rounded-lg tabular-nums text-xs"
                  />
                </div>
              </div>

              {customerParties.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">عميل مسجل</label>
                    {canViewCustomers && (
                      <button
                        type="button"
                        onClick={() => onNavigate('parties')}
                        className="text-[11px] text-sky-700 hover:text-sky-800 font-semibold cursor-pointer"
                      >
                        إدارة العملاء
                      </button>
                    )}
                  </div>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => handleSelectCustomer(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="">عميل عابر / كتابة يدوية</option>
                    {customerParties.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.type === 'عميل ومورد' ? 'عميل ومورد · ' : ''}{c.accountType})
                      </option>
                    ))}
                  </select>
                  {selectedCustomerLedger && (
                    <div className="mt-1.5 flex items-center justify-between px-2.5 py-1 rounded bg-slate-50 border border-slate-200 text-[11px]">
                      <span className="text-slate-600">
                        تصنيف: <strong>{selectedCustomerLedger.party.accountType}</strong>
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          selectedCustomerLedger.balanceDirection === 'payable'
                            ? 'text-sky-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {selectedCustomerLedger.balanceDirection === 'payable'
                          ? 'مستحق له: '
                          : 'مستحق لنا: '}
                        {formatMoney(selectedCustomerLedger.remainingBalance, shop.currency)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    اسم العميل
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.PARTY_NAME_MAX}
                    value={customerName}
                    onChange={(e) => {
                      setCustomerName(e.target.value);
                      if (selectedCustomerId) setSelectedCustomerId('');
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    هاتف العميل
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.PHONE_MAX}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {getBusinessTypeConfig(shop.businessType).serviceFeeLabel}
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="1"
                    min="0"
                    value={serviceFee}
                    onChange={(e) => setServiceFee(e.target.value)}
                    className="w-full px-2 py-1.5 border border-slate-200 rounded-lg font-mono tabular-nums text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">خصم</label>
                  <input
                    type="text" inputMode="decimal"
                    step="1"
                    min="0"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                    className="w-full px-2 py-1.5 border border-slate-200 rounded-lg font-mono tabular-nums text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    طريقة الدفع
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full px-2 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    شركة التوصيل
                  </label>
                  <select
                    aria-label="شركة التوصيل"
                    value={deliveryPlatformName}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setDeliveryPlatformName(nextName);
                      if (!nextName) {
                        setDeliveryCommissionPercent('0');
                        setDeliveryCommissionType('percent');
                        setDeliveryCommissionFixed('0');
                        return;
                      }
                      const found = platformOptions.find((p) => p.name === nextName);
                      setDeliveryCommissionPercent(String(found ? found.commissionPercent : 0));
                      setDeliveryCommissionType(found?.commissionType === 'fixed' ? 'fixed' : 'percent');
                      setDeliveryCommissionFixed(String(found?.commissionFixedAmount ?? 0));
                    }}
                    className="w-full px-2 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="">بدون (بيع مباشر)</option>
                    {platformOptions.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name} ({commissionLabel(p, formCurrency)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {deliveryCommissionType === 'fixed' ? `العمولة الثابتة (${formCurrency})` : 'العمولة (%)'}
                  </label>
                  <div className="flex gap-1">
                    <select aria-label="نوع عمولة شركة التوصيل" disabled={!deliveryPlatformName} value={deliveryCommissionType} onChange={(e) => setDeliveryCommissionType(e.target.value as CommissionType)} className="px-1 py-1.5 border border-slate-200 rounded-lg bg-white text-xs">
                      <option value="percent">%</option>
                      <option value="fixed">ثابت</option>
                    </select>
                    <input
                      aria-label="عمولة شركة التوصيل"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      disabled={!deliveryPlatformName}
                      value={deliveryPlatformName ? (deliveryCommissionType === 'fixed' ? deliveryCommissionFixed : deliveryCommissionPercent) : '0'}
                      onChange={(e) => {
                        if (deliveryCommissionType === 'fixed') setDeliveryCommissionFixed(e.target.value);
                        else setDeliveryCommissionPercent(e.target.value);
                      }}
                      className="w-full px-2 py-1.5 border border-slate-200 rounded-lg font-mono tabular-nums text-xs disabled:bg-slate-50 disabled:text-slate-400"
                    />
                  </div>
                </div>
              </div>

              {paymentMethod === 'آجل' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    الدفعة المقدمة ({formCurrency})
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={paidInput}
                    onChange={(e) => setPaidInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono tabular-nums text-xs"
                  />
                  {(() => {
                    const dep = paidInput.trim() === '' ? 0 : parseNumberInput(paidInput);
                    const hasRegistered =
                      Boolean(selectedCustomerId) ||
                      customerParties.some(
                        (c) => normalizeNameKey(c.name) === normalizeNameKey(customerName),
                      );
                    return (
                      <>
                        {Number.isFinite(dep) && dep > totals.total + 0.001 && (
                          <p role="alert" className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                            تنبيه: الدفعة المقدمة ({formatMoney(dep, formCurrency)}) أكبر من إجمالي الفاتورة ({formatMoney(totals.total, formCurrency)}) بمقدار {formatMoney(roundMoney(dep - totals.total), formCurrency)}. لن تُخفّض تلقائياً ولن تُحفظ الفاتورة حتى تعدّلها لتكون في حدود الإجمالي.
                          </p>
                        )}
                        {(!Number.isFinite(dep) || dep < 0) && (
                          <p role="alert" className="mt-1.5 text-[11px] font-semibold text-red-700">
                            الدفعة المقدمة يجب أن تكون رقماً صفراً أو أكبر، ولا يمكن أن تكون سالبة.
                          </p>
                        )}
                        {!hasRegistered && totals.total - Math.min(Math.max(dep || 0, 0), totals.total) > 0.001 && (
                          <p role="alert" className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                            بيع آجل بمبلغ متبقٍ يتطلب عميلاً مسجلاً حتى يظهر في المستحقات. اختر عميلاً مسجلاً أو سجّله أولاً من «إدارة العملاء».
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات</label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={getBusinessTypeConfig(shop.businessType).saleNotesPlaceholder}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {getBusinessTypeConfig(shop.businessType).quickPrepNotes.map((chip) => {
                    const active = notes
                      .split(/[،,]+/)
                      .map((p) => p.trim())
                      .includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() =>
                          setNotes((prev) => togglePrepNote(prev, chip, SCHEMA_LIMITS.NOTES_MAX))
                        }
                        className={`px-2 py-0.5 rounded text-[11px] border transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-50 border-sky-400 text-sky-900 font-semibold'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>المجموع الفرعي</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(totals.subtotal, formCurrency)}
                  </span>
                </div>
                {effectiveTaxCfg.enabled && (
                  <div className="flex justify-between text-slate-600">
                    <span>
                      الضريبة ({totals.taxRate}%{totals.taxInclusive ? ' · شاملة' : ''})
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(totals.taxAmount, formCurrency)}
                    </span>
                  </div>
                )}
                {canViewCostProfit && (
                  <div className="flex justify-between text-slate-600">
                    <span>
                      الربح المتوقع من الفاتورة{effectiveTaxCfg.enabled ? ' (بدون الضريبة)' : ''}
                    </span>
                    <span className="font-mono tabular-nums text-emerald-700 font-semibold">
                      {formatMoney(totals.profit, formCurrency)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                  <span>{effectiveTaxCfg.enabled ? 'الإجمالي شامل الضريبة' : 'الصافي النهائي'}</span>
                  <span className="font-mono tabular-nums text-sky-700">
                    {formatMoney(totals.total, formCurrency)}
                  </span>
                </div>
                {deliveryPlatformName && (
                  <div className="pt-1.5 mt-1 border-t border-dashed border-slate-300 space-y-1">
                    <div className="flex justify-between text-red-700 font-semibold">
                      <span>
                        خصم شركة التوصيل ({deliveryPlatformName} · {commissionLabel({ commissionType: totals.deliveryCommissionType, commissionPercent: totals.deliveryCommissionPercent, commissionFixedAmount: totals.deliveryCommissionFixedAmount }, formCurrency)})
                      </span>
                      <span className="font-mono tabular-nums">
                        -{formatMoney(totals.deliveryCommissionAmount, formCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>صافي بعد عمولة التوصيل</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(totals.netAfterCommission, formCurrency)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={submitting || (cart.length === 0 && !(selectedItemId && parsePositive(draftQty) > 0))}
                  onClick={() => handleCheckout(true)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>{editingSale ? 'حفظ وطباعة' : 'حفظ وطباعة'}</span>
                </button>
                <button
                  type="button"
                  disabled={submitting || (cart.length === 0 && !(selectedItemId && parsePositive(draftQty) > 0))}
                  onClick={() => handleCheckout(false)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <ReceiptText className="w-4 h-4" />
                  <span>{editingSale ? 'حفظ التعديلات' : 'حفظ الفاتورة'}</span>
                </button>
              </div>
            </div>
          </div>
        )
      ) : (
        <div className="space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {successMsg}
            </div>
          )}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="ابحث برقم الفاتورة أو اسم العميل..."
                className="w-full pr-9 pl-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['all', 'مكتملة', 'آجل', 'ملغاة'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st === 'all' ? 'الكل' : st}
                  </button>
                ))}
              </div>
              {canExportSales && (
                <button
                  type="button"
                  onClick={handleExportSalesCsv}
                  disabled={filteredSales.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-sky-700" />
                  <span>تصدير CSV</span>
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredSales.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                لا توجد فواتير مبيعات مطابقة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">رقم الفاتورة</th>
                      <th className="py-3 px-4 text-right font-semibold">العميل</th>
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-right font-semibold">الدفع</th>
                      <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                      <th className="py-3 px-4 text-left font-semibold">المتبقي</th>
                      <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                      <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSales.map((sale) => {
                      const remaining = getEffectiveRemaining(sale);
                      const effectiveStatus = getEffectiveStatus(sale);
                      const isLocked = Boolean(findLockedClosingForDate(sale.invoiceDate, closings));
                      return (
                        <tr key={sale.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{sale.invoiceNumber}</span>
                              {sale.isReturn && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-sans text-[10px] font-semibold">
                                  مرتجع من {sale.originalInvoiceNumber || 'فاتورة أصلية'}
                                </span>
                              )}
                              {isLocked && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-sans text-[10px] font-semibold">
                                  <Lock className="w-2.5 h-2.5" />
                                  <span>مقفلة</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">
                              {isCustomerNameSameAsTable(sale.customerName, sale.tableName)
                                ? 'عميل مباشر'
                                : collapseDuplicateTablePrefix(sale.customerName)}
                            </div>
                            <div className="text-slate-500 flex items-center gap-1.5 flex-wrap">
                              <span>{sale.items.length} أصناف</span>
                              {sale.cashierName && <span>· {sale.cashierName}</span>}
                              {sale.deliveryPlatformName && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800 text-[10px] font-semibold">
                                  {sale.deliveryPlatformName}
                                  {typeof sale.deliveryCommissionAmount === 'number' &&
                                  sale.deliveryCommissionAmount > 0
                                    ? ` · عمولة -${formatMoney(sale.deliveryCommissionAmount, sale.currency || shop.currency)}`
                                    : ''}
                                </span>
                              )}
                              {sale.overrideReason && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-semibold">
                                  تجاوز: {sale.overrideReason}
                                  {sale.approvedByName ? ` · موافقة ${sale.approvedByName}` : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-600 whitespace-nowrap">
                            {sale.invoiceDate}
                          </td>
                          <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                            {sale.paymentMethod}
                          </td>
                          <td className="py-3 px-4 text-left font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(sale.total, sale.currency || shop.currency)}
                          </td>
                          <td className="py-3 px-4 text-left font-mono tabular-nums text-amber-700 whitespace-nowrap">
                            {remaining > 0 ? formatMoney(remaining, sale.currency || shop.currency) : '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {effectiveStatus === 'مكتملة' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>مكتملة</span>
                              </span>
                            )}
                            {effectiveStatus === 'آجل' && (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                                <Clock className="w-3.5 h-3.5" />
                                <span>آجل</span>
                              </span>
                            )}
                            {effectiveStatus === 'ملغاة' && (
                              <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                <Ban className="w-3.5 h-3.5" />
                                <span>ملغاة</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                title="معاينة وطباعة"
                                onClick={() => setReceiptSale(sale)}
                                className="p-1.5 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                              {sale.status !== 'ملغاة' && !sale.isReturn && canEditSales && (
                                <button
                                  type="button"
                                  disabled={isLocked}
                                  title={isLocked ? 'فاتورة ضمن فترة مقفلة' : 'تعديل الفاتورة'}
                                  onClick={() => startEditSale(sale)}
                                  className="p-1.5 rounded-lg text-slate-600 hover:text-amber-700 hover:bg-amber-50 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}
                              {effectiveStatus === 'آجل' && remaining > 0.001 && !sale.isReturn && canCollect && (
                                <button
                                  type="button"
                                  title="تحصيل المبلغ المتبقي"
                                  onClick={() => {
                                    setCollectSale(sale);
                                    setCollectAmount(String(remaining));
                                  }}
                                  className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                                >
                                  <Wallet className="w-4 h-4" />
                                </button>
                              )}
                              {sale.status !== 'ملغاة' && !sale.isReturn && permissions.canCancelInvoices && (
                                <button
                                  type="button"
                                  title="مرتجع مبيعات (جزئي أو كامل)"
                                  onClick={() => {
                                    setReturnSale(sale);
                                    setReturnError(null);
                                  }}
                                  className="p-1.5 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Undo2 className="w-4 h-4" />
                                </button>
                              )}
                              {sale.status !== 'ملغاة' && !sale.isReturn &&
                                permissions.canCancelInvoices &&
                                (confirmCancelId === sale.id && !isLocked ? (
                                  <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={() => handleCancelSale(sale)}
                                    className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    تأكيد الإلغاء
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isLocked}
                                    title={
                                      isLocked
                                        ? 'فاتورة ضمن فترة مقفلة'
                                        : 'إلغاء الفاتورة واسترجاع المخزون'
                                    }
                                    onClick={() => setConfirmCancelId(sale.id)}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                  >
                                    <Ban className="w-4 h-4" />
                                  </button>
                                ))}
                            </div>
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

      {returnSale && (
        <ReturnInvoiceModal
          kind="sale"
          original={sales.find((x) => x.id === returnSale.id) || returnSale}
          existingReturns={returnsFor(returnSale.id, sales)}
          currency={returnSale.currency || shop.currency}
          submitting={submitting}
          error={returnError}
          onClose={() => setReturnSale(null)}
          onSubmit={handleSaleReturn}
        />
      )}

      {receiptSale && (
        <PrintReceiptModal
          uid={uid}
          sale={sales.find((s) => s.id === receiptSale.id) || receiptSale}
          shop={shop}
          fallbackMarketTaxNumbers={collectMarketTaxNumbersFromSales(sales, taxCfg.market)}
          onClose={() => setReceiptSale(null)}
        />
      )}

      {collectSale && (() => {
        const liveCollectSale: SaleInvoice = sales.find((s) => s.id === collectSale.id) || collectSale;
        const liveRemaining = getEffectiveRemaining(liveCollectSale);
        const livePaid = getEffectivePaid(liveCollectSale);
        const enteredCollect = parseNumberInput(collectAmount);
        const collectOver =
          Number.isFinite(enteredCollect) && enteredCollect > liveRemaining + 0.001;
        return (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-slate-900 text-sm">
                تحصيل دفعة فاتورة {liveCollectSale.invoiceNumber}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setCollectSale(null);
                  setCollectError(null);
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form noValidate onSubmit={handleCollectSubmit} className="p-5 space-y-4">
              <div className="text-xs text-slate-600">
                العميل:{' '}
                <span className="font-bold text-slate-900">
                  {isCustomerNameSameAsTable(liveCollectSale.customerName, liveCollectSale.tableName)
                    ? 'عميل مباشر'
                    : collapseDuplicateTablePrefix(liveCollectSale.customerName)}
                </span>
                <br />
                المتبقي:{' '}
                <span className="font-mono font-bold text-amber-700">
                  {formatMoney(liveRemaining, liveCollectSale.currency || shop.currency)}
                </span>
                <span className="text-slate-500">
                  {' '}(المدفوع حتى الآن {formatMoney(livePaid, liveCollectSale.currency || shop.currency)} من {formatMoney(liveCollectSale.total, liveCollectSale.currency || shop.currency)})
                </span>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  المبلغ المحصّل ({liveCollectSale.currency || shop.currency})
                </label>
                <input
                  type="text" inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  max={liveRemaining}
                  required
                  aria-invalid={Boolean(collectError)}
                  value={collectAmount}
                  onChange={(e) => {
                    setCollectAmount(e.target.value);
                    if (collectError) setCollectError(null);
                  }}
                  className={`w-full px-3 py-2 text-sm font-mono tabular-nums border rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 ${
                    collectError ? 'border-red-400 bg-red-50/40' : 'border-slate-200'
                  }`}
                />
                {collectOver && !collectError && (
                  <p role="alert" className="text-[11px] font-semibold text-red-700 mt-1">
                    تنبيه: المبلغ المدخل يتجاوز المتبقي ({formatMoney(liveRemaining, liveCollectSale.currency || shop.currency)}) بمقدار {formatMoney(roundMoney(enteredCollect - liveRemaining), liveCollectSale.currency || shop.currency)}، ولن يُقبل التحصيل حتى تعدّله.
                  </p>
                )}
                {collectError && (
                  <p role="alert" className="text-[11px] font-medium text-red-600 mt-1">
                    {collectError}
                  </p>
                )}
              </div>
              {(liveCollectSale.deliveryCommissionAmount || 0) > 0 && (
                <label className="flex items-start gap-2 text-xs text-slate-700 bg-sky-50 border border-sky-200 rounded-lg p-3 cursor-pointer">
                  <input type="checkbox" checked={platformSettlement} onChange={(e)=>{setPlatformSettlement(e.target.checked); if(e.target.checked) setCollectAmount(String(Math.max(0, roundMoney(liveRemaining-(liveCollectSale.deliveryCommissionAmount||0)))));}} className="mt-0.5" />
                  <span>تسوية منصة توصيل: الصافي يتحول للبنك، والعمولة ({formatMoney(liveCollectSale.deliveryCommissionAmount||0, liveCollectSale.currency||shop.currency)}) تقفل باقي المستحق{(liveCollectSale.deliveryCommissionAmount||0) >= liveRemaining - 0.001 ? ' — صافي التحويل صفر، تُقفل بالعمولة فقط من دون حركة بنك أو كاش' : ''}</span>
                </label>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCollectSale(null);
                    setCollectError(null);
                  }}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  تأكيد التحصيل للخزينة
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}
      {pendingOverride && (
        <ManagerOverrideModal
          uid={uid}
          staff={staff}
          reasons={pendingOverride.reasons}
          onApproved={(approval) => {
            const target = pendingOverride;
            setPendingOverride(null);
            void handleCheckout(target.andPrint, approval);
          }}
          onCancel={() => setPendingOverride(null)}
        />
      )}
      {pendingZeroConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-labelledby="zero-invoice-confirm-title"
        >
          <div className="bg-white border border-amber-200 rounded-xl w-full max-w-sm overflow-hidden shadow-xl">
            <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <h3 id="zero-invoice-confirm-title" className="font-display font-bold text-sm text-amber-950">
                تأكيد حفظ فاتورة صفرية
              </h3>
            </div>
            <div className="p-5 space-y-4 text-xs text-slate-700 leading-relaxed">
              <p>
                إجمالي هذه الفاتورة يساوي <strong className="font-mono text-slate-900">0</strong>. سيتم
                تسجيل الفاتورة و<strong>خصم الكميات من المخزون</strong> فور التأكيد، مع إظهار تنبيه
                في التقارير.
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingZeroConfirm(null)}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const target = pendingZeroConfirm;
                    setPendingZeroConfirm(null);
                    void handleCheckout(target.andPrint, target.override, true);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  تأكيد حفظ الفاتورة الصفرية
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {barcodeScannerOpen && (
        <BarcodeScannerModal
          title="مسح باركود البيع بالكاميرا"
          onClose={() => setBarcodeScannerOpen(false)}
          onDetected={(code) => {
            setBarcodeScannerOpen(false);
            processBarcode(code);
          }}
        />
      )}
      {voiceOrderOpen && (
        <VoiceOrderModal
          title="إملاء فاتورة بيع بالعامية المصرية"
          businessType={shop.businessType}
          currency={shop.currency}
          items={activeItems}
          recipes={recipes}
          onClose={() => setVoiceOrderOpen(false)}
          onApply={handleApplyVoiceOrder}
        />
      )}
    </div>
  );
}
