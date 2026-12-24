import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChefHat,
  Merge,
  Mic,
  Minus,
  Pause,
  Play,
  Plus,
  Printer,
  ReceiptText,
  Camera,
  ScanBarcode,
  Search,
  Split,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { findBarcodeMatches, parseScannedBarcode } from '../../lib/barcodeUtils';
import {
  defaultQtyForUnit,
  isWholeNumberUnit,
  validateUnitQty,
} from '../../lib/qtyRules';
import { BarcodeScannerModal } from '../BarcodeScannerModal';
import { VoiceOrderModal, type ParsedVoiceOrderResult } from '../VoiceOrderModal';
import { findLockedClosingForDate, formatLockedPeriodError } from '../../lib/closingUtils';
import { commissionLabel, computeDeliveryCommission, getDeliveryPlatformOptions, type CommissionType } from '../../lib/deliveryPlatforms';
import { validateSalePricing } from '../../lib/discountGuard';
import {
  collapseDuplicateTablePrefix,
  formatMoney,
  formatQty,
  formatTableLabel,
  generateId,
  isCustomerNameSameAsTable,
  normalizeTableNameKey,
  roundMoney,
  roundQty,
  stripTablePrefix,
  todayDateStr,
} from '../../lib/format';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import { getBusinessTypeConfig, togglePrepNote } from '../../lib/businessTypes';
import { computeRecipeCost, computeWeightedAverageCosts } from '../../lib/recipeUtils';
import { allocateInvoiceDiscountTax, getShopTaxConfig } from '../../lib/taxUtils';
import {
  applyPostSaleInventoryEffects,
  assertRecipeDeductionsAvailable,
  deleteRestaurantTable,
  saveRestaurantOrder,
  saveRestaurantTable,
  updateTableStatus,
} from '../../services/restaurantService';
import { adjustItemStock, createSaleInvoice } from '../../services/shopService';
import {
  DRIVER_STATUSES,
  PAYMENT_METHODS,
  SCHEMA_LIMITS,
  type AuditActor,
  type CashierShift,
  type ClosingRecord,
  type DishRecipe,
  type DriverStatus,
  type FishItem,
  type OrderLineItem,
  type OrderType,
  type PaymentMethod,
  type PurchaseInvoice,
  type RestaurantOrder,
  type RestaurantTable,
  type ShopProfile,
  type StaffUser,
  type StockBatch,
  type TableStatus,
} from '../../types/shop';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from '../BranchTargetBanner';
import { BRANCH_CHANGED_ERROR_MESSAGE, MAIN_BRANCH_ID } from '../../lib/branches';
import { ManagerOverrideModal } from '../ManagerOverrideModal';
import { PrintKitchenTicketModal } from '../PrintKitchenTicketModal';

interface TablesPosViewProps {
  uid: string;
  shop: ShopProfile;
  items: FishItem[];
  recipes: DishRecipe[];
  batches: StockBatch[];
  purchases: PurchaseInvoice[];
  tables: RestaurantTable[];
  orders: RestaurantOrder[];
  closings: ClosingRecord[];
  activeShift: CashierShift | null;
  actor: AuditActor;
  staff?: StaffUser[];
  permissions: EffectiveStaffPermissions;
  branchContext?: BranchWriteContext;
  onSaleCreated?: (saleId: string) => void;
}

type ChannelTab = 'صالة' | 'سفري' | 'توصيل' | 'معلقة';

/** Shows service errors only when they are already Arabic; otherwise an Arabic fallback. */
function arabicErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && /[\u0600-\u06FF]/.test(err.message) ? err.message : fallback;
}

function arabicMessageOrFallback(message: string | null | undefined, fallback: string): string {
  return message && /[\u0600-\u06FF]/.test(message) ? message : fallback;
}

const TABLE_STATUS_STYLE: Record<TableStatus, string> = {
  فارغة: 'bg-white border-slate-200 text-slate-800 hover:border-sky-300',
  مشغولة: 'bg-sky-50 border-sky-300 text-sky-950',
  'طلب جاهز': 'bg-emerald-50 border-emerald-400 text-emerald-950',
  'طلب الحساب': 'bg-amber-100/90 border-amber-500 ring-1 ring-amber-400 text-amber-950',
};

const TABLE_BADGE_STYLE: Record<TableStatus, string> = {
  فارغة: 'bg-slate-100 text-slate-600 border-slate-200',
  مشغولة: 'bg-sky-700 text-white border-sky-700',
  'طلب جاهز': 'bg-emerald-700 text-white border-emerald-700',
  'طلب الحساب': 'bg-amber-600 text-white border-amber-600',
};

export function TablesPosView({
  uid,
  shop,
  items,
  recipes,
  batches,
  purchases,
  tables,
  orders,
  closings,
  activeShift,
  actor,
  staff = [],
  permissions,
  branchContext,
  onSaleCreated,
}: TablesPosViewProps) {
  const [channel, setChannel] = useState<ChannelTab>('صالة');
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [posBranchId, setPosBranchId] = useState<string>(
    branchContext?.selectedBranchId || MAIN_BRANCH_ID,
  );
  const [posBranchConfirmed, setPosBranchConfirmed] = useState(false);

  useEffect(() => {
    if (!activeOrderId) {
      setPosBranchId(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
      setPosBranchConfirmed(false);
    }
  }, [activeOrderId, branchContext?.selectedBranchId]);
  const [itemSearch, setItemSearch] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [voiceOrderOpen, setVoiceOrderOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('نقدي');
  const [busy, setBusy] = useState(false);
  const [tableStatusBusyId, setTableStatusBusyId] = useState<string | null>(null);
  const [confirmCancelOrder, setConfirmCancelOrder] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingOverride, setPendingOverride] = useState<{
    linesToPay: OrderLineItem[];
    isPartialSplit: boolean;
    reasons: string[];
  } | null>(null);
  const [pendingZeroConfirm, setPendingZeroConfirm] = useState<{
    linesToPay: OrderLineItem[];
    isPartialSplit: boolean;
    override?: { reason: string; approvedByName: string; approvedById: string };
  } | null>(null);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [focusedNoteLineId, setFocusedNoteLineId] = useState<string | null>(null);

  // Add table
  const [showAddTable, setShowAddTable] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [tableNameError, setTableNameError] = useState<string | null>(null);
  const [newTableSeats, setNewTableSeats] = useState('4');
  const [tableSeatsError, setTableSeatsError] = useState<string | null>(null);
  const [newTableSection, setNewTableSection] = useState('الصالة الرئيسية');

  // Modals
  const [printTicket, setPrintTicket] = useState<{
    order: RestaurantOrder;
    onlyLines?: OrderLineItem[];
  } | null>(null);
  const [transferMode, setTransferMode] = useState<'transfer' | 'merge' | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitTab, setSplitTab] = useState<'lines' | 'equal'>('lines');
  const [splitSelectedIds, setSplitSelectedIds] = useState<string[]>([]);
  const [splitPeople, setSplitPeople] = useState('2');

  const canManageTables = permissions.canManageSettings || permissions.canEditItems;
  const canDeleteTables = permissions.canDelete || permissions.canManageSettings;
  const taxCfg = useMemo(() => getShopTaxConfig(shop), [shop]);
  const platformOptions = useMemo(
    () => getDeliveryPlatformOptions(shop.deliveryPlatforms),
    [shop.deliveryPlatforms],
  );
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const recipeByDish = useMemo(() => new Map(recipes.map((r) => [r.dishItemId, r])), [recipes]);
  const weightedMap = useMemo(
    () =>
      shop.foodCostMethod === 'weightedAvg' ? computeWeightedAverageCosts(items, purchases) : undefined,
    [shop.foodCostMethod, items, purchases],
  );

  const sellableItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return items.filter(
      (i) =>
        i.active &&
        i.itemKind !== 'خام ومخزون' &&
        (!q ||
          i.name.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q) ||
          (i.barcode || '').toLowerCase().includes(q)),
    );
  }, [items, itemSearch]);

  const activeOrder = useMemo(
    () => orders.find((o) => o.id === activeOrderId && (o.status === 'مفتوح' || o.status === 'معلق')) || null,
    [orders, activeOrderId],
  );

  const activeTable = useMemo(
    () => (activeOrder?.tableId ? tables.find((t) => t.id === activeOrder.tableId) || null : null),
    [tables, activeOrder?.tableId],
  );

  const openOrdersByChannel = useMemo(() => {
    if (channel === 'معلقة') return orders.filter((o) => o.status === 'معلق');
    return orders.filter((o) => o.status === 'مفتوح' && o.orderType === channel);
  }, [orders, channel]);

  const orderTotals = useMemo(() => {
    if (!activeOrder) return null;
    const getLiveQty = (l: OrderLineItem) => {
      const raw = qtyDrafts[l.lineId];
      if (raw === undefined) return l.qty;
      const parsed = Number(raw);
      return Number.isFinite(parsed) && parsed > 0 ? roundQty(parsed) : l.qty;
    };
    const subtotal = roundMoney(
      activeOrder.lines.reduce((acc, l) => acc + getLiveQty(l) * l.unitPrice, 0),
    );
    const fees = (activeOrder.serviceFee || 0) + (activeOrder.deliveryFee || 0);
    const discount = Math.min(subtotal + fees, Math.max(0, activeOrder.discount || 0));
    let taxableRaw = 0;
    let exemptRaw = 0;
    for (const l of activeOrder.lines) {
      const it = itemMap.get(l.itemId);
      const lineNet = getLiveQty(l) * l.unitPrice;
      if (it?.taxExempt) exemptRaw += lineNet;
      else taxableRaw += lineNet;
    }
    const tax = allocateInvoiceDiscountTax({
      taxableAmount: taxableRaw,
      exemptAmount: exemptRaw,
      serviceAndFees: fees,
      discount,
      enabled: taxCfg.enabled,
      rate: taxCfg.rate,
      inclusive: taxCfg.inclusive,
    });
    const commissionBase = roundMoney(Math.max(0, subtotal - discount));
    const platformName = (activeOrder.deliveryPlatformName || '').trim();
    const comm = platformName
      ? computeDeliveryCommission(commissionBase, Number(activeOrder.deliveryCommissionPercent ?? 0), activeOrder.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent', Number(activeOrder.deliveryCommissionFixedAmount ?? 0))
      : { commissionPercent: 0, commissionType: 'percent' as const, commissionFixedAmount: 0, commissionAmount: 0, netAfterCommission: tax.total };
    const netAfterCommission = roundMoney(Math.max(0, tax.total - comm.commissionAmount));
    return {
      subtotal,
      ...tax,
      deliveryPlatformName: platformName,
      deliveryCommissionPercent: comm.commissionPercent,
      deliveryCommissionType: comm.commissionType,
      deliveryCommissionFixedAmount: comm.commissionFixedAmount,
      deliveryCommissionAmount: comm.commissionAmount,
      netAfterCommission,
    };
  }, [activeOrder, itemMap, taxCfg, qtyDrafts]);

  const duplicateNewTable = useMemo(() => {
    const key = normalizeTableNameKey(newTableName);
    if (!key) return undefined;
    return tables.find((t) => normalizeTableNameKey(t.name) === key);
  }, [newTableName, tables]);

  async function handleAddTable(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!canManageTables) {
      setFeedback({ type: 'err', text: 'ليس لديك صلاحية إضافة طاولات جديدة.' });
      return;
    }
    const trimmedName = newTableName.trim().replace(/\s+/g, ' ');
    if (!trimmedName) {
      setTableNameError('اكتب اسم الطاولة');
      return;
    }
    setTableNameError(null);
    const seatsRaw = newTableSeats.trim();
    const seatsValue = /^\d+$/.test(seatsRaw) ? Number(seatsRaw) : NaN;
    if (!Number.isSafeInteger(seatsValue) || seatsValue < 1 || seatsValue > 50) {
      setTableSeatsError('عدد المقاعد يجب أن يكون عدداً صحيحاً بين 1 و50 (بدون صفر أو كسور).');
      return;
    }
    setTableSeatsError(null);
    const targetKey = normalizeTableNameKey(trimmedName);
    const dup = tables.find((t) => normalizeTableNameKey(t.name) === targetKey);
    if (dup) {
      setFeedback({
        type: 'err',
        text: `يوجد بالفعل طاولة بنفس الاسم («${dup.name}»). يرجى اختيار اسم أو رقم مختلف.`,
      });
      return;
    }
    const branchState = evaluateLockedBranch(branchContext, posBranchId);
    if (!branchState.valid) {
      setFeedback({ type: 'err', text: branchState.errorMessage });
      return;
    }
    setBusy(true);
    try {
      await saveRestaurantTable(uid, {
        name: trimmedName,
        seats: seatsValue,
        section: newTableSection.trim() || 'الصالة الرئيسية',
        sortOrder: tables.length + 1,
        branchId: branchState.targetBranchId,
        existingTables: tables,
      });
      setNewTableName('');
      setTableNameError(null);
      setShowAddTable(false);
      setFeedback({ type: 'ok', text: `تمت إضافة الطاولة «${trimmedName}» في فرع «${branchState.targetBranchName}» بنجاح.` });
    } catch (err) {
      setFeedback({ type: 'err', text: arabicErrorMessage(err, 'تعذر إضافة الطاولة. يرجى المحاولة مرة أخرى.') });
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenTable(table: RestaurantTable) {
    setFeedback(null);
    setConfirmCancelOrder(false);
    if (table.activeOrderId) {
      const existing = orders.find(
        (o) => o.id === table.activeOrderId && (o.status === 'مفتوح' || o.status === 'معلق'),
      );
      if (existing) {
        setActiveOrderId(existing.id);
        return;
      }
    }
    setBusy(true);
    try {
      const id = await saveRestaurantOrder(uid, {
        orderType: 'صالة',
        branchId: table.branchId || posBranchId,
        tableId: table.id,
        tableName: table.name,
        status: 'مفتوح',
        kitchenStatus: 'جديد',
        lines: [],
        currentRound: 1,
        shiftId: activeShift?.id || '',
      });
      await updateTableStatus(uid, table.id, 'مشغولة', id);
      setActiveOrderId(id);
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestBill(
    tableId: string,
    orderId: string,
    tableName?: string,
    nextStatus: TableStatus = 'طلب الحساب',
  ) {
    if (!tableId) return;
    setFeedback(null);
    setTableStatusBusyId(tableId);
    try {
      await updateTableStatus(uid, tableId, nextStatus, orderId);
      const label = tableName ? ` «${tableName}»` : '';
      setFeedback({
        type: 'ok',
        text:
          nextStatus === 'طلب الحساب'
            ? `تم تغيير حالة الطاولة${label} إلى «طلب الحساب».`
            : `تمت إعادة حالة الطاولة${label} إلى «${nextStatus}».`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'تعذر تحديث حالة الطاولة. يرجى المحاولة مرة أخرى.' });
    } finally {
      setTableStatusBusyId(null);
    }
  }

  async function handleNewQuickOrder(type: Extract<OrderType, 'سفري' | 'توصيل'>) {
    setFeedback(null);
    setBusy(true);
    try {
      const id = await saveRestaurantOrder(uid, {
        orderType: type,
        status: 'مفتوح',
        kitchenStatus: 'جديد',
        lines: [],
        currentRound: 1,
        driverStatus: type === 'توصيل' ? 'قيد التجهيز' : '',
        shiftId: activeShift?.id || '',
      });
      setActiveOrderId(id);
    } finally {
      setBusy(false);
    }
  }

  async function patchOrder(patch: Partial<RestaurantOrder>) {
    if (!activeOrder) return;
    await saveRestaurantOrder(uid, {
      ...activeOrder,
      ...patch,
      id: activeOrder.id,
    });
  }

  async function handleCancelAndVacateOrder(
    order: RestaurantOrder,
    options?: { autoFromEmpty?: boolean },
  ) {
    setFeedback(null);
    setBusy(true);
    try {
      await saveRestaurantOrder(uid, {
        ...order,
        id: order.id,
        lines: [],
        status: 'ملغي',
        notes: options?.autoFromEmpty
          ? order.notes || 'أُلغي تلقائياً بعد إزالة جميع الأصناف'
          : order.notes || 'أُلغي الطلب يدوياً',
      });
      if (order.tableId) {
        await updateTableStatus(uid, order.tableId, 'فارغة', '');
      }
      if (activeOrderId === order.id) {
        setActiveOrderId(null);
      }
      setConfirmCancelOrder(false);
      setSplitOpen(false);
      setTransferMode(null);
      const tableLabel = order.tableName ? ` «${order.tableName}»` : '';
      setFeedback({
        type: 'ok',
        text: order.tableId
          ? options?.autoFromEmpty
            ? `تمت إزالة آخر صنف، وأُلغي الطلب وعادت الطاولة${tableLabel} إلى حالة «فارغة» تلقائياً.`
            : `تم إلغاء الطلب وإخلاء الطاولة${tableLabel} بنجاح.`
          : `تم إلغاء الطلب #${order.orderNumber} بنجاح.`,
      });
    } catch {
      setFeedback({
        type: 'err',
        text: 'تعذر إلغاء الطلب وإخلاء الطاولة. يرجى المحاولة مرة أخرى.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleVacateTable(table: RestaurantTable, ord?: RestaurantOrder) {
    if (ord) {
      await handleCancelAndVacateOrder(ord);
      return;
    }
    setFeedback(null);
    setTableStatusBusyId(table.id);
    try {
      await updateTableStatus(uid, table.id, 'فارغة', '');
      setFeedback({
        type: 'ok',
        text: `تم إخلاء الطاولة «${table.name}» وإعادتها إلى حالة «فارغة».`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'تعذر إخلاء الطاولة. يرجى المحاولة مرة أخرى.' });
    } finally {
      setTableStatusBusyId(null);
    }
  }

  async function handleUpdateOrderLines(nextLines: OrderLineItem[]) {
    if (!activeOrder || busy) return;
    if (activeOrder.tableId && activeOrder.lines.length > 0 && nextLines.length === 0) {
      await handleCancelAndVacateOrder(activeOrder, { autoFromEmpty: true });
      return;
    }
    await patchOrder({ lines: nextLines });
  }

  async function handleAddLine(
    item: FishItem,
    sizeName?: string,
    sizePrice?: number,
    sizeMult?: number,
    qtyToAdd = 1,
  ) {
    if (!activeOrder) return;
    const safeAdd = roundQty(qtyToAdd > 0 ? qtyToAdd : defaultQtyForUnit(item.unit));
    const unitErr = validateUnitQty(safeAdd, item.unit, `كمية الصنف "${item.name}"`);
    if (unitErr) {
      setFeedback({ type: 'err', text: unitErr });
      return;
    }
    const price = sizePrice !== undefined ? sizePrice : item.sellPrice;
    const existingUnsentIdx = activeOrder.lines.findIndex(
      (l) => !l.sentToKitchen && l.itemId === item.id && (l.sizeName || '') === (sizeName || '') && !l.kitchenNote,
    );
    let nextLines: OrderLineItem[];
    if (existingUnsentIdx >= 0) {
      nextLines = activeOrder.lines.map((l, idx) =>
        idx === existingUnsentIdx ? { ...l, qty: roundQty(l.qty + safeAdd) } : l,
      );
    } else {
      if (activeOrder.lines.length >= SCHEMA_LIMITS.MAX_ORDER_LINES) {
        setFeedback({ type: 'err', text: 'تم الوصول للحد الأقصى لعدد سطور الطلب (50).' });
        return;
      }
      nextLines = [
        ...activeOrder.lines,
        {
          lineId: generateId('ln'),
          itemId: item.id,
          itemName: item.name,
          unit: item.unit,
          qty: safeAdd,
          unitPrice: price,
          ...(sizeName ? { sizeName, sizeMultiplier: sizeMult || 1 } : {}),
          kitchenNote: '',
          roundNumber: activeOrder.currentRound,
          sentToKitchen: false,
          kitchenStatus: 'جديد',
        },
      ];
    }
    await patchOrder({ lines: nextLines });
  }

  async function handleApplyVoiceOrder(parsed: ParsedVoiceOrderResult) {
    if (!activeOrder) return;
    setFeedback(null);
    const warnings: string[] = [];
    let nextLines: OrderLineItem[] = [...activeOrder.lines];
    let addedCount = 0;

    for (const ln of parsed.lines) {
      const matched = itemMap.get(ln.itemId);
      if (!matched || matched.active === false) {
        warnings.push(`«${ln.itemName}» غير متاح`);
        continue;
      }
      const recipe = recipeByDish.get(matched.id);
      const matchedSize = recipe?.sizes?.find(
        (s) => (ln.sizeId && s.id === ln.sizeId) || (ln.sizeName && s.name === ln.sizeName),
      );
      const safeAdd = roundQty(ln.qty > 0 ? ln.qty : defaultQtyForUnit(matched.unit));
      const voiceErr = validateUnitQty(safeAdd, matched.unit, `كمية «${matched.name}»`);
      if (voiceErr) {
        warnings.push(voiceErr);
        continue;
      }
      const sizeName = matchedSize?.name || '';
      const sizeMult = matchedSize?.multiplier || 1;
      const unitPrice = matchedSize?.sellPrice ?? matched.sellPrice;
      const noteText = (ln.prepNote || '').trim();
      const existingUnsentIdx = nextLines.findIndex(
        (l) =>
          !l.sentToKitchen &&
          l.itemId === matched.id &&
          (l.sizeName || '') === sizeName &&
          (l.kitchenNote || '') === noteText,
      );
      if (existingUnsentIdx >= 0) {
        nextLines = nextLines.map((l, idx) =>
          idx === existingUnsentIdx ? { ...l, qty: roundQty(l.qty + safeAdd) } : l,
        );
      } else {
        if (nextLines.length >= SCHEMA_LIMITS.MAX_ORDER_LINES) {
          warnings.push('تم الوصول للحد الأقصى لعدد سطور الطلب (50).');
          break;
        }
        nextLines.push({
          lineId: generateId('ln'),
          itemId: matched.id,
          itemName: matched.name,
          unit: matched.unit,
          qty: safeAdd,
          unitPrice,
          ...(sizeName ? { sizeName, sizeMultiplier: sizeMult } : {}),
          kitchenNote: noteText,
          roundNumber: activeOrder.currentRound,
          sentToKitchen: false,
          kitchenStatus: 'جديد',
        });
      }
      addedCount += 1;
    }

    const patch: Partial<RestaurantOrder> = {};
    if (addedCount > 0) patch.lines = nextLines;
    if (parsed.customerName) patch.customerName = parsed.customerName;
    if (parsed.customerPhone) patch.customerPhone = parsed.customerPhone;
    if (parsed.discountAmount && parsed.discountAmount > 0) {
      patch.discount = roundMoney(parsed.discountAmount);
    }
    if (parsed.notes?.trim()) {
      const merged = [activeOrder.notes?.trim() || '', parsed.notes.trim()]
        .filter(Boolean)
        .join(' | ');
      patch.notes = merged.slice(0, SCHEMA_LIMITS.NOTES_MAX);
    }
    if (
      parsed.paymentMethod &&
      (PAYMENT_METHODS as readonly string[]).includes(parsed.paymentMethod)
    ) {
      setPaymentMethod(parsed.paymentMethod as PaymentMethod);
    }
    if (Object.keys(patch).length > 0) {
      await patchOrder(patch);
    }
    if (parsed.unmatchedItems.length > 0) {
      warnings.push(`غير مطابق: ${parsed.unmatchedItems.join('، ')}`);
    }
    setFeedback(
      warnings.length > 0
        ? { type: 'err', text: `${addedCount > 0 ? `تمت إضافة ${addedCount} صنف. ` : ''}${warnings.join(' — ')}` }
        : { type: 'ok', text: `تمت إضافة ${addedCount} صنف بالأمر الصوتي — راجع الطلب قبل الإرسال للمطبخ.` },
    );
  }

  async function handleBarcodeScan(e: React.FormEvent) {
    e.preventDefault();
    await processBarcode(barcodeInput);
  }

  async function processBarcode(input: string) {
    const raw = input.trim();
    if (!raw || !activeOrder) return;
    setFeedback(null);
    const parsed = parseScannedBarcode(raw);
    const strippedPlu = parsed.itemCode ? parsed.itemCode.replace(/^0+/, '') : undefined;
    const candidates = new Set<string>(
      [parsed.raw, parsed.prefixAndCode, parsed.itemCode, strippedPlu]
        .filter((x): x is string => Boolean(x))
        .map((x) => x.toLowerCase()),
    );
    const sellableItems = items.filter((i) => i.itemKind !== 'خام ومخزون');
    const matches = findBarcodeMatches(sellableItems, candidates, true);
    setBarcodeInput('');
    if (matches.length === 0) {
      setFeedback({ type: 'err', text: `لم يتم العثور على صنف بالباركود "${raw}".` });
      return;
    }
    if (matches.length > 1) {
      const names = matches.map((m) => `«${m.name}»`).join('، ');
      setFeedback({
        type: 'err',
        text: `الباركود "${raw}" مكرر ومرتبط بأكثر من صنف (${names}). افتح شاشة الأصناف لتعديل الباركود المكرر أو اختر الصنف يدوياً.`,
      });
      return;
    }
    const matched = matches[0];
    const isWeight = Boolean(parsed.isWeightBarcode && parsed.weightKg && parsed.weightKg > 0);
    if (isWeight && isWholeNumberUnit(matched.unit)) {
      setFeedback({
        type: 'err',
        text: `الصنف «${matched.name}» وحدته «قطعة» ولا يقبل باركود وزن كسري (${formatQty(parsed.weightKg!)}).`,
      });
      return;
    }
    const qtyToAdd = isWeight ? roundQty(parsed.weightKg!) : defaultQtyForUnit(matched.unit);
    await handleAddLine(matched, undefined, undefined, undefined, qtyToAdd);
    setFeedback({
      type: 'ok',
      text: parsed.isWeightBarcode
        ? `تمت إضافة ${matched.name} (${formatQty(qtyToAdd)} ${matched.unit}) عبر باركود الوزن.`
        : `تمت إضافة ${matched.name}.`,
    });
  }

  async function handleSendToKitchen() {
    if (!activeOrder) return;
    const unsent = activeOrder.lines.filter((l) => !l.sentToKitchen);
    if (unsent.length === 0) {
      setFeedback({ type: 'err', text: 'لا توجد أصناف جديدة غير مرسلة للمطبخ.' });
      return;
    }
    const nextLines = activeOrder.lines.map((l) =>
      !l.sentToKitchen ? { ...l, sentToKitchen: true, kitchenStatus: 'جديد' as const } : l,
    );
    const updatedOrder: RestaurantOrder = {
      ...activeOrder,
      lines: nextLines,
      kitchenStatus: 'جديد',
      currentRound: activeOrder.currentRound + 1,
    };
    await saveRestaurantOrder(uid, { ...updatedOrder, id: activeOrder.id });
    if (activeOrder.tableId) {
      await updateTableStatus(uid, activeOrder.tableId, 'مشغولة', activeOrder.id).catch(() => {});
    }
    if (shop.showKitchenPreview) {
      setPrintTicket({ order: activeOrder, onlyLines: unsent });
    }
    setFeedback({ type: 'ok', text: `تم إرسال ${unsent.length} صنف إلى المطبخ.` });
  }

  async function handleToggleHold() {
    if (!activeOrder) return;
    const nextStatus = activeOrder.status === 'معلق' ? 'مفتوح' : 'معلق';
    await patchOrder({ status: nextStatus });
    if (activeOrder.tableId && nextStatus === 'معلق') {
      await updateTableStatus(uid, activeOrder.tableId, 'فارغة', '').catch(() => {});
      setActiveOrderId(null);
    }
    setFeedback({ type: 'ok', text: nextStatus === 'معلق' ? 'تم تعليق الطلب.' : 'تم استئناف الطلب.' });
  }

  async function handleTransferOrMerge(targetTable: RestaurantTable) {
    if (!activeOrder || !transferMode) return;
    setBusy(true);
    try {
      if (transferMode === 'transfer') {
        if (activeOrder.tableId) {
          await updateTableStatus(uid, activeOrder.tableId, 'فارغة', '');
        }
        await patchOrder({ tableId: targetTable.id, tableName: targetTable.name });
        await updateTableStatus(uid, targetTable.id, 'مشغولة', activeOrder.id);
        setFeedback({ type: 'ok', text: `تم نقل الطلب إلى ${targetTable.name}.` });
      } else {
        const targetOrder = orders.find(
          (o) => o.id === targetTable.activeOrderId && o.status === 'مفتوح',
        );
        if (!targetOrder) return;
        const mergedLines = [...targetOrder.lines, ...activeOrder.lines].slice(
          0,
          SCHEMA_LIMITS.MAX_ORDER_LINES,
        );
        await saveRestaurantOrder(uid, {
          ...targetOrder,
          id: targetOrder.id,
          lines: mergedLines,
          discount: roundMoney((targetOrder.discount || 0) + (activeOrder.discount || 0)),
          serviceFee: roundMoney((targetOrder.serviceFee || 0) + (activeOrder.serviceFee || 0)),
        });
        await patchOrder({ status: 'ملغي', notes: `تم دمجه مع ${targetTable.name}` });
        if (activeOrder.tableId) {
          await updateTableStatus(uid, activeOrder.tableId, 'فارغة', '');
        }
        setActiveOrderId(targetOrder.id);
        setFeedback({ type: 'ok', text: `تم دمج الطلب مع ${targetTable.name}.` });
      }
      setTransferMode(null);
    } finally {
      setBusy(false);
    }
  }

  async function checkoutLines(
    linesToPay: OrderLineItem[],
    isPartialSplit: boolean,
    override?: { reason: string; approvedByName: string; approvedById: string },
    skipZeroConfirm?: boolean,
  ) {
    if (!activeOrder || linesToPay.length === 0) return;
    setFeedback(null);
    const branchState = evaluateLockedBranch(branchContext, posBranchId);
    if (!branchState.valid) {
      setFeedback({ type: 'err', text: branchState.errorMessage });
      return;
    }
    if (branchState.changed && !posBranchConfirmed) {
      setFeedback({ type: 'err', text: BRANCH_CHANGED_ERROR_MESSAGE });
      return;
    }

    const hasDrafts = Object.keys(qtyDrafts).length > 0;
    const applyDraft = (list: OrderLineItem[]) =>
      list
        .map((l) => {
          const raw = qtyDrafts[l.lineId];
          if (raw === undefined) return l;
          const parsed = Number(raw);
          if (!Number.isFinite(parsed) || parsed <= 0) return null;
          return { ...l, qty: roundQty(parsed) };
        })
        .filter((x): x is OrderLineItem => x !== null);
    const resolvedLines = hasDrafts ? applyDraft(linesToPay) : linesToPay;
    const resolvedOrderLines = hasDrafts ? applyDraft(activeOrder.lines) : activeOrder.lines;
    if (hasDrafts) {
      setQtyDrafts({});
      if (resolvedLines.length === 0) {
        setFeedback({ type: 'err', text: 'لا توجد أصناف بكميات صالحة أكبر من صفر للدفع.' });
        return;
      }
    }

    const today = todayDateStr();
    const locked = findLockedClosingForDate(today, closings);
    if (locked) {
      setFeedback({ type: 'err', text: formatLockedPeriodError(locked.toDate) });
      return;
    }
    if (shop.requireOpenShift && !activeShift) {
      setFeedback({ type: 'err', text: 'لا يمكن إصدار فاتورة بدون وردية مفتوحة. افتح وردية أولاً.' });
      return;
    }

    // Merge identical itemId + sizeName lines so invoice stays <= 30 lines
    const mergedMap = new Map<
      string,
      {
        itemId: string;
        qty: number;
        unitPrice: number;
        sizeName?: string;
        sizeMultiplier?: number;
        grossWeight?: number;
        tareWeight?: number;
        netWeight?: number;
        cleaningYieldPercent?: number;
      }
    >();
    for (const l of resolvedLines) {
      const key = `${l.itemId}::${l.sizeName || ''}`;
      const prev = mergedMap.get(key);
      if (prev) {
        prev.qty = roundQty(prev.qty + l.qty);
        if (l.grossWeight !== undefined || prev.grossWeight !== undefined) {
          prev.grossWeight = roundQty((prev.grossWeight ?? 0) + (l.grossWeight ?? 0));
        }
        if (l.netWeight !== undefined || prev.netWeight !== undefined) {
          prev.netWeight = roundQty((prev.netWeight ?? 0) + (l.netWeight ?? 0));
        }
      } else {
        mergedMap.set(key, {
          itemId: l.itemId,
          qty: l.qty,
          unitPrice: l.unitPrice,
          sizeName: l.sizeName,
          sizeMultiplier: l.sizeMultiplier,
          ...(l.grossWeight !== undefined ? { grossWeight: l.grossWeight } : {}),
          ...(l.tareWeight !== undefined ? { tareWeight: l.tareWeight } : {}),
          ...(l.netWeight !== undefined ? { netWeight: l.netWeight } : {}),
          ...(l.cleaningYieldPercent !== undefined ? { cleaningYieldPercent: l.cleaningYieldPercent } : {}),
        });
      }
    }
    const invoiceLines = Array.from(mergedMap.values());
    if (invoiceLines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
      setFeedback({
        type: 'err',
        text: `يتجاوز الطلب الحد الأقصى للأسطر في الفاتورة الواحدة (${SCHEMA_LIMITS.MAX_INVOICE_LINES}). يرجى تقسيم الفاتورة.`,
      });
      return;
    }

    const skipStockCheckItemIds: string[] = [];
    const enrichedLines = invoiceLines.map((l) => {
      const recipe = recipeByDish.get(l.itemId);
      const item = itemMap.get(l.itemId);
      let costPrice: number | undefined;
      if (recipe && recipe.ingredients.length > 0) {
        skipStockCheckItemIds.push(l.itemId);
        const sz = l.sizeName ? recipe.sizes.find((s) => s.name === l.sizeName) : undefined;
        costPrice = computeRecipeCost({
          recipe,
          itemMap,
          method: shop.foodCostMethod || 'lastPurchase',
          weightedMap,
          sizeId: sz?.id,
          overrideSellPrice: l.unitPrice,
        }).unitCost;
      }
      return {
        ...l,
        costPrice,
        taxExempt: Boolean(item?.taxExempt),
      };
    });

    const rawDiscount = isPartialSplit ? 0 : activeOrder.discount || 0;
    const serviceFee = isPartialSplit ? 0 : activeOrder.serviceFee || 0;
    const deliveryFee = isPartialSplit ? 0 : activeOrder.deliveryFee || 0;

    const validation = validateSalePricing({
      lines: enrichedLines.map((l) => {
        const it = itemMap.get(l.itemId);
        const recipe = recipeByDish.get(l.itemId);
        const sz = l.sizeName ? recipe?.sizes.find((s) => s.name === l.sizeName) : undefined;
        return {
          itemId: l.itemId,
          itemName: it?.name || 'صنف',
          qty: l.qty,
          unitPrice: l.unitPrice,
          costPrice: l.costPrice ?? it?.buyPrice,
          catalogPrice: sz ? sz.sellPrice : it?.sellPrice,
        };
      }),
      serviceFee,
      discount: rawDiscount,
      deliveryFee,
      perms: permissions,
      maxDiscountWithoutPin: shop.maxDiscountWithoutPin,
    });
    if (validation.blockingError) {
      setFeedback({
        type: 'err',
        text: arabicMessageOrFallback(
          validation.blockingError,
          'تعذر إصدار الفاتورة بسبب بيانات غير صحيحة. يرجى مراجعة الأصناف والخصم ثم المحاولة مرة أخرى.',
        ),
      });
      return;
    }
    if (validation.requiresManagerOverride && !override) {
      setPendingOverride({ linesToPay: resolvedLines, isPartialSplit, reasons: validation.reasons });
      return;
    }
    if (validation.isZeroInvoice && !skipZeroConfirm) {
      setPendingZeroConfirm({ linesToPay: resolvedLines, isPartialSplit, override });
      return;
    }

    const sub = roundMoney(enrichedLines.reduce((a, l) => a + l.qty * l.unitPrice, 0));
    const discount = roundMoney(Math.max(0, Math.min(sub + serviceFee + deliveryFee, rawDiscount)));
    let taxableRaw = 0;
    let exemptRaw = 0;
    for (const l of enrichedLines) {
      const net = l.qty * l.unitPrice;
      if (l.taxExempt) exemptRaw += net;
      else taxableRaw += net;
    }
    const tax = allocateInvoiceDiscountTax({
      taxableAmount: taxableRaw,
      exemptAmount: exemptRaw,
      serviceAndFees: serviceFee + deliveryFee,
      discount,
      enabled: taxCfg.enabled,
      rate: taxCfg.rate,
      inclusive: taxCfg.inclusive,
    });

    const rawTableName = (activeOrder.tableName || '').trim();
    const cleanTableName = stripTablePrefix(rawTableName) || undefined;
    const rawCustomerName = collapseDuplicateTablePrefix(activeOrder.customerName || '');
    const defaultCustomerName =
      activeOrder.orderType === 'توصيل'
        ? 'عميل توصيل'
        : activeOrder.orderType === 'سفري'
          ? 'عميل نقدي'
          : 'عميل صالة';
    const resolvedCustomerName =
      rawCustomerName && !isCustomerNameSameAsTable(rawCustomerName, rawTableName)
        ? rawCustomerName
        : defaultCustomerName;
    const cleanPlatformName = isPartialSplit ? '' : (activeOrder.deliveryPlatformName || '').trim();
    const comm = cleanPlatformName
      ? computeDeliveryCommission(
          Math.max(0, sub - Math.min(sub, discount)),
          Number(activeOrder.deliveryCommissionPercent ?? 0),
          activeOrder.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent',
          Number(activeOrder.deliveryCommissionFixedAmount ?? 0),
        )
      : null;
    setBusy(true);
    try {
      // Recipe stock/unit problems block BEFORE the invoice is saved.
      assertRecipeDeductionsAvailable({ lines: enrichedLines, items, recipes });
      const { saleId, invoiceNumber } = await createSaleInvoice(
        uid,
        {
          customerName: resolvedCustomerName,
          customerPhone: activeOrder.customerPhone || '',
          lines: enrichedLines,
          serviceFee,
          discount,
          deliveryFee,
          ...(cleanPlatformName && comm
            ? {
                deliveryPlatformName: cleanPlatformName,
                deliveryCommissionPercent: comm.commissionPercent,
                deliveryCommissionType: comm.commissionType,
                deliveryCommissionFixedAmount: comm.commissionFixedAmount,
                deliveryCommissionAmount: comm.commissionAmount,
              }
            : {}),
          paymentMethod,
          paidAmount: paymentMethod === 'آجل' ? 0 : tax.total,
          notes: activeOrder.notes || '',
          invoiceDate: today,
          branchId: posBranchId,
          skipStockCheckItemIds,
          shiftId: activeShift?.id,
          orderType: activeOrder.orderType,
          tableName: cleanTableName,
          subtotalBeforeTax: tax.subtotalBeforeTax,
          taxAmount: tax.taxAmount,
          taxRate: tax.taxRate,
          taxInclusive: tax.taxInclusive,
          currency: shop.currency,
          market: taxCfg.market,
          sellerName: shop.shopName,
          sellerPhone: shop.phone || '',
          sellerAddress: shop.address || '',
          sellerTaxNumber: (shop.taxRegistrationNumber || '').trim(),
          createdIso: new Date().toISOString(),
          cashierName: actor.name,
          ...(override
            ? { overrideReason: override.reason, approvedByName: override.approvedByName }
            : {}),
        },
        actor,
      );

      await applyPostSaleInventoryEffects({
        uid,
        saleId,
        invoiceNumber,
        invoiceDate: today,
        branchId: posBranchId,
        lines: enrichedLines,
        items,
        recipes,
        batches,
        purchases,
        method: shop.foodCostMethod || 'lastPurchase',
        actorName: actor.name,
        adjustItemStockFn: (itemId, newQty) =>
          adjustItemStock(uid, itemId, newQty, actor, {
            skipAudit: true,
            branchId: posBranchId,
          }),
      });

      if (isPartialSplit) {
        const paidSet = new Set(resolvedLines.map((l) => l.lineId));
        const remaining = resolvedOrderLines.filter((l) => !paidSet.has(l.lineId));
        if (remaining.length === 0) {
          await patchOrder({ lines: [], status: 'مكتمل', saleId });
          if (activeOrder.tableId) await updateTableStatus(uid, activeOrder.tableId, 'فارغة', '');
          setActiveOrderId(null);
        } else {
          await patchOrder({ lines: remaining });
        }
        setSplitOpen(false);
        setSplitSelectedIds([]);
      } else {
        await patchOrder({ ...(hasDrafts ? { lines: resolvedOrderLines } : {}), status: 'مكتمل', saleId });
        if (activeOrder.tableId) await updateTableStatus(uid, activeOrder.tableId, 'فارغة', '');
        setActiveOrderId(null);
      }
      setPosBranchConfirmed(false);
      setFeedback({
        type: 'ok',
        text: `تم إصدار الفاتورة ${invoiceNumber}${branchState.targetBranchName ? ` في فرع «${branchState.targetBranchName}»` : ''} بنجاح.`,
      });
      onSaleCreated?.(saleId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: arabicErrorMessage(err, 'تعذر إصدار الفاتورة. يرجى المحاولة مرة أخرى.'),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">الصالة والطاولات والطلبات</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            إدارة طاولات الصالة وطلبات السفري والتوصيل الداخلي وإرسال الدفعات إلى المطبخ.
          </p>
        </div>
        <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200 text-xs">
          {(['صالة', 'سفري', 'توصيل', 'معلقة'] as ChannelTab[]).map((c) => {
            const count =
              c === 'معلقة'
                ? orders.filter((o) => o.status === 'معلق').length
                : orders.filter((o) => o.status === 'مفتوح' && o.orderType === c).length;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setChannel(c)}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                  channel === c ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {c} {count > 0 ? `(${count})` : ''}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {!activeOrder ? (
        <div className="space-y-4">
          {channel === 'صالة' ? (
            <>
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-slate-800">
                  خريطة الطاولات ({tables.length})
                </div>
                {canManageTables && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewTableName('');
                      setTableNameError(null);
                      setShowAddTable((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة طاولة</span>
                  </button>
                )}
              </div>
              {showAddTable && canManageTables && (
                <form
                  noValidate
                  onSubmit={handleAddTable}
                  className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end"
                >
                  <div className="sm:col-span-4">
                    <BranchTargetBanner branchContext={branchContext} lockedBranchId={posBranchId} compact />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">اسم / رقم الطاولة *</label>
                    <input
                      type="text"
                      required
                      value={newTableName}
                      onChange={(e) => {
                        setNewTableName(e.target.value);
                        if (tableNameError) setTableNameError(null);
                      }}
                      placeholder="مثال: طاولة 1"
                      aria-invalid={Boolean(tableNameError || duplicateNewTable)}
                      className={`w-full px-3 py-2 border rounded-lg placeholder:text-slate-400 ${
                        tableNameError || duplicateNewTable
                          ? 'border-red-400 bg-red-50/40'
                          : 'border-slate-200'
                      }`}
                    />
                    {tableNameError && (
                      <p role="alert" className="text-[11px] font-medium text-red-600 mt-1">
                        {tableNameError}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">عدد المقاعد</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      step={1}
                      dir="ltr"
                      value={newTableSeats}
                      onChange={(e) => {
                        setNewTableSeats(e.target.value);
                        if (tableSeatsError) setTableSeatsError(null);
                      }}
                      aria-invalid={Boolean(tableSeatsError)}
                      className={`w-full px-3 py-2 font-mono border rounded-lg ${
                        tableSeatsError ? 'border-red-400 bg-red-50/40' : 'border-slate-200'
                      }`}
                    />
                    {tableSeatsError && (
                      <p role="alert" className="text-[11px] font-medium text-red-600 mt-1">
                        {tableSeatsError}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">القسم</label>
                    <input
                      type="text"
                      value={newTableSection}
                      onChange={(e) => setNewTableSection(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer"
                  >
                    حفظ الطاولة
                  </button>
                  {duplicateNewTable && (
                    <p className="sm:col-span-4 text-[11px] font-medium text-red-600 -mt-1">
                      يوجد بالفعل طاولة بنفس الاسم («{duplicateNewTable.name}»). يرجى اختيار اسم أو رقم مختلف.
                    </p>
                  )}
                </form>
              )}

              {tables.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                  لم تُضف أي طاولات بعد. أضف طاولات الصالة لبدء استقبال الطلبات.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  {tables.map((t) => {
                    const ord = orders.find((o) => o.id === t.activeOrderId && o.status === 'مفتوح');
                    const total = ord
                      ? ord.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0)
                      : 0;
                    return (
                      <div
                        key={t.id}
                        className={`rounded-xl border p-4 transition-colors flex flex-col justify-between gap-3 ${TABLE_STATUS_STYLE[t.status]}`}
                      >
                        <button
                          type="button"
                          onClick={() => void handleOpenTable(t)}
                          className="text-right space-y-1.5 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-display font-bold text-sm">{t.name}</span>
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap ${TABLE_BADGE_STYLE[t.status]}`}
                            >
                              {t.status}
                            </span>
                          </div>
                          <div className="text-[11px] opacity-75 flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            <span>{t.seats} مقاعد · {t.section}</span>
                          </div>
                          {ord && (
                            <div className="font-mono text-xs font-bold pt-1 tabular-nums">
                              {formatMoney(total, shop.currency)} ({ord.lines.length})
                            </div>
                          )}
                        </button>
                        {t.status === 'فارغة' && !ord && canDeleteTables && (
                          <button
                            type="button"
                            onClick={() => void deleteRestaurantTable(uid, t.id)}
                            className="self-end p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="حذف الطاولة"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {t.status !== 'فارغة' && (!ord || ord.lines.length === 0) ? (
                          <button
                            type="button"
                            disabled={busy || tableStatusBusyId === t.id}
                            onClick={() => void handleVacateTable(t, ord)}
                            className="w-full py-1 px-2 rounded-md border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            إخلاء الطاولة
                          </button>
                        ) : (
                          (t.status === 'مشغولة' || t.status === 'طلب جاهز') &&
                          t.activeOrderId && (
                            <button
                              type="button"
                              disabled={tableStatusBusyId === t.id}
                              onClick={() => void handleRequestBill(t.id, t.activeOrderId, t.name)}
                              className="w-full py-1 px-2 rounded-md border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              طلب الحساب
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              {(channel === 'سفري' || channel === 'توصيل') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleNewQuickOrder(channel)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>طلب {channel} جديد</span>
                </button>
              )}
              {openOrdersByChannel.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                  لا توجد طلبات {channel} حالياً.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {openOrdersByChannel.map((o) => {
                    const sum = o.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0);
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setActiveOrderId(o.id)}
                        className="text-right bg-white border border-slate-200 hover:border-sky-400 rounded-xl p-4 space-y-1.5 text-xs cursor-pointer"
                      >
                        <div className="flex items-center justify-between font-bold text-slate-900">
                          <span>#{o.orderNumber}</span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            {o.orderType} {o.driverStatus ? `· ${o.driverStatus}` : ''}
                          </span>
                        </div>
                        <div className="text-slate-600">
                          {o.customerName
                            ? collapseDuplicateTablePrefix(o.customerName)
                            : o.tableName
                              ? formatTableLabel(o.tableName)
                              : 'عميل نقدي'}
                        </div>
                        <div className="font-mono font-bold text-sky-800 tabular-nums">
                          {formatMoney(sum, shop.currency)} ({o.lines.length} أصناف)
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Menu picker */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <form noValidate onSubmit={(e) => void handleBarcodeScan(e)} className="relative w-full sm:w-44">
                <ScanBarcode className="w-4 h-4 text-sky-600 absolute right-3 top-2" />
                <input
                  type="text"
                  dir="ltr"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder="مسح باركود / وزن..."
                  aria-label="مسح الباركود"
                  className="w-full pr-9 pl-2.5 py-2 text-xs font-mono border border-sky-200 bg-sky-50/40 rounded-lg"
                />
              </form>
              <button
                type="button"
                onClick={() => setBarcodeScannerOpen(true)}
                title="مسح الباركود بالكاميرا"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-4 h-4" />
                كاميرا
              </button>
              <button
                type="button"
                onClick={() => setVoiceOrderOpen(true)}
                title="إضافة أصناف للطلب بالأمر الصوتي على السيرفر"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Mic className="w-4 h-4" />
                مايك
              </button>
              <div className="relative flex-1 min-w-[140px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  placeholder="ابحث عن طبق أو صنف..."
                  className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setConfirmCancelOrder(false);
                  setActiveOrderId(null);
                }}
                className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                رجوع للخريطة
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[60vh] overflow-y-auto">
              {sellableItems.map((it) => {
                const r = recipeByDish.get(it.id);
                return (
                  <div
                    key={it.id}
                    className="border border-slate-200 rounded-lg p-2.5 space-y-1.5 text-xs bg-slate-50/60"
                  >
                    <button
                      type="button"
                      onClick={() => void handleAddLine(it)}
                      className="w-full text-right cursor-pointer hover:text-sky-800"
                    >
                      <div className="font-bold text-slate-900 line-clamp-1">{it.name}</div>
                      <div className="font-mono text-[11px] text-sky-700 font-semibold tabular-nums mt-0.5">
                        {formatMoney(it.sellPrice, shop.currency)}
                      </div>
                    </button>
                    {r && r.sizes.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1 border-t border-slate-200">
                        {r.sizes.map((sz) => (
                          <button
                            key={sz.id}
                            type="button"
                            onClick={() => void handleAddLine(it, sz.name, sz.sellPrice, sz.multiplier)}
                            className="px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:border-sky-400 text-[10px] font-semibold cursor-pointer"
                          >
                            {sz.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Order ticket */}
          <div
            className={`lg:col-span-6 bg-white border rounded-xl p-4 space-y-3 text-xs transition-colors ${
              activeTable?.status === 'طلب الحساب'
                ? 'border-amber-500 ring-1 ring-amber-300'
                : 'border-slate-200'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 font-display font-bold text-sm text-slate-900">
                  <span>
                    طلب #{activeOrder.orderNumber} · {activeOrder.orderType}
                    {stripTablePrefix(activeOrder.tableName)
                      ? ` (${formatTableLabel(activeOrder.tableName)})`
                      : ''}
                  </span>
                  {activeTable && (
                    <span
                      className={`font-sans text-[10px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${TABLE_BADGE_STYLE[activeTable.status]}`}
                    >
                      {activeTable.status}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  الدفعة الحالية: #{activeOrder.currentRound} · حالة المطبخ:{' '}
                  <strong>{activeOrder.kitchenStatus}</strong>
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {activeOrder.orderType === 'صالة' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setTransferMode('transfer')}
                      className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                      title="نقل الطاولة"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferMode('merge')}
                      className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                      title="دمج مع طاولة أخرى"
                    >
                      <Merge className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSplitSelectedIds([]);
                    setSplitOpen(true);
                  }}
                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                  title="تقسيم الفاتورة"
                >
                  <Split className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleHold()}
                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                  title={activeOrder.status === 'معلق' ? 'استئناف' : 'تعليق'}
                >
                  {activeOrder.status === 'معلق' ? (
                    <Play className="w-3.5 h-3.5" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPrintTicket({ order: activeOrder })}
                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                  title="طباعة تذكرة المطبخ"
                >
                  <Printer className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {activeOrder.orderType === 'توصيل' && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={activeOrder.customerName}
                  onChange={(e) => void patchOrder({ customerName: e.target.value })}
                  placeholder="اسم العميل"
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                />
                <input
                  type="text"
                  value={activeOrder.customerPhone}
                  onChange={(e) => void patchOrder({ customerPhone: e.target.value })}
                  placeholder="رقم الهاتف"
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                />
                <input
                  type="text"
                  value={activeOrder.deliveryAddress}
                  onChange={(e) => void patchOrder({ deliveryAddress: e.target.value })}
                  placeholder="العنوان"
                  className="col-span-2 px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                />
                <input
                  type="text"
                  value={activeOrder.driverName}
                  onChange={(e) => void patchOrder({ driverName: e.target.value })}
                  placeholder="اسم السائق"
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                />
                <select
                  value={activeOrder.driverStatus}
                  onChange={(e) => void patchOrder({ driverStatus: e.target.value as DriverStatus })}
                  className="px-2 py-1.5 bg-white border border-slate-200 rounded"
                >
                  <option value="">حالة السائق...</option>
                  {DRIVER_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="شركة التوصيل"
                  value={activeOrder.deliveryPlatformName || ''}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    if (!nextName) {
                      void patchOrder({ deliveryPlatformName: '', deliveryCommissionPercent: 0, deliveryCommissionType: 'percent', deliveryCommissionFixedAmount: 0 });
                      return;
                    }
                    const found = platformOptions.find((p) => p.name === nextName);
                    void patchOrder({
                      deliveryPlatformName: nextName,
                      deliveryCommissionPercent: found ? found.commissionPercent : 0,
                      deliveryCommissionType: found?.commissionType === 'fixed' ? 'fixed' : 'percent',
                      deliveryCommissionFixedAmount: found?.commissionFixedAmount ?? 0,
                    });
                  }}
                  className="px-2 py-1.5 bg-white border border-slate-200 rounded"
                >
                  <option value="">توصيل مباشر (بدون عمولة)</option>
                  {platformOptions.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} ({commissionLabel(p, shop.currency)})
                    </option>
                  ))}
                </select>
                <select aria-label="نوع عمولة شركة التوصيل" disabled={!activeOrder.deliveryPlatformName} value={activeOrder.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent'} onChange={(e) => void patchOrder({ deliveryCommissionType: e.target.value as CommissionType })} className="px-1.5 py-1.5 bg-white border border-slate-200 rounded">
                  <option value="percent">%</option>
                  <option value="fixed">ثابت</option>
                </select>
                <input
                  aria-label="عمولة شركة التوصيل"
                  type="number"
                  min={0}
                  max={activeOrder.deliveryCommissionType === 'fixed' ? undefined : 100}
                  step="any"
                  dir="ltr"
                  disabled={!activeOrder.deliveryPlatformName}
                  value={
                    activeOrder.deliveryPlatformName
                      ? String(activeOrder.deliveryCommissionType === 'fixed' ? (activeOrder.deliveryCommissionFixedAmount ?? 0) : (activeOrder.deliveryCommissionPercent ?? 0))
                      : '0'
                  }
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const safe = Number.isFinite(val) ? Math.max(0, val) : 0;
                    void patchOrder(activeOrder.deliveryCommissionType === 'fixed'
                      ? { deliveryCommissionFixedAmount: safe }
                      : { deliveryCommissionPercent: Math.min(100, safe) });
                  }}
                  placeholder={activeOrder.deliveryCommissionType === 'fixed' ? `العمولة الثابتة (${shop.currency})` : 'العمولة %'}
                  className="px-2.5 py-1.5 font-mono bg-white border border-slate-200 rounded disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
            )}

            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {activeOrder.lines.length === 0 ? (
                <div className="py-7 text-center text-slate-400 space-y-2.5">
                  <div>اختر أصنافاً من القائمة المجاورة.</div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCancelAndVacateOrder(activeOrder)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {activeOrder.tableId ? 'إلغاء الطلب وإخلاء الطاولة' : 'إلغاء الطلب'}
                    </span>
                  </button>
                </div>
              ) : (
                activeOrder.lines.map((line) => (
                  <div key={line.lineId} className="py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900">
                          {line.itemName}
                          {line.sizeName ? ` (${line.sizeName})` : ''}
                        </span>
                        <span className="mr-1.5 text-[10px] text-slate-500">
                          دفعة {line.roundNumber} · {line.sentToKitchen ? line.kitchenStatus : 'لم يُرسل'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const next =
                              line.qty <= 1
                                ? activeOrder.lines.filter((x) => x.lineId !== line.lineId)
                                : activeOrder.lines.map((x) =>
                                    x.lineId === line.lineId ? { ...x, qty: roundQty(x.qty - 1) } : x,
                                  );
                            void handleUpdateOrderLines(next);
                          }}
                          className="p-1 rounded bg-slate-100 hover:bg-slate-200 cursor-pointer disabled:opacity-50"
                          title={line.qty <= 1 ? 'إزالة الصنف' : 'إنقاص الكمية'}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0.001"
                          dir="ltr"
                          disabled={busy}
                          aria-label={`كمية ${line.itemName}`}
                          value={qtyDrafts[line.lineId] ?? String(line.qty)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQtyDrafts((prev) => ({ ...prev, [line.lineId]: val }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              (e.currentTarget as HTMLInputElement).blur();
                            }
                          }}
                          onBlur={() => {
                            const raw = qtyDrafts[line.lineId];
                            if (raw === undefined) return;
                            setQtyDrafts((prev) => {
                              const copy = { ...prev };
                              delete copy[line.lineId];
                              return copy;
                            });
                            const parsed = Number(raw);
                            if (!Number.isFinite(parsed) || parsed <= 0) {
                              const next = activeOrder.lines.filter((x) => x.lineId !== line.lineId);
                              void handleUpdateOrderLines(next);
                              return;
                            }
                            const rounded = roundQty(parsed);
                            if (rounded === line.qty) return;
                            const next = activeOrder.lines.map((x) =>
                              x.lineId === line.lineId ? { ...x, qty: rounded } : x,
                            );
                            void handleUpdateOrderLines(next);
                          }}
                          className="font-mono font-bold w-14 px-1 py-0.5 text-center tabular-nums border border-slate-200 rounded bg-white text-xs"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const next = activeOrder.lines.map((x) =>
                              x.lineId === line.lineId ? { ...x, qty: roundQty(x.qty + 1) } : x,
                            );
                            void handleUpdateOrderLines(next);
                          }}
                          className="p-1 rounded bg-slate-100 hover:bg-slate-200 cursor-pointer disabled:opacity-50"
                          title="زيادة الكمية"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <span className="font-mono font-semibold w-20 text-left tabular-nums">
                          {formatMoney(
                            (() => {
                              const raw = qtyDrafts[line.lineId];
                              if (raw === undefined) return line.qty;
                              const n = Number(raw);
                              return Number.isFinite(n) && n > 0 ? roundQty(n) : line.qty;
                            })() * line.unitPrice,
                            shop.currency,
                          )}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const next = activeOrder.lines.filter((x) => x.lineId !== line.lineId);
                            void handleUpdateOrderLines(next);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                          title="حذف الصنف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={line.kitchenNote}
                      onFocus={() => setFocusedNoteLineId(line.lineId)}
                      onBlur={() =>
                        setFocusedNoteLineId((curr) => (curr === line.lineId ? null : curr))
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        void patchOrder({
                          lines: activeOrder.lines.map((x) =>
                            x.lineId === line.lineId ? { ...x, kitchenNote: val } : x,
                          ),
                        });
                      }}
                      placeholder={getBusinessTypeConfig(shop.businessType).kitchenNotePlaceholder}
                      className="w-full px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded"
                    />
                    {focusedNoteLineId === line.lineId && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {getBusinessTypeConfig(shop.businessType).quickPrepNotes.map((chip) => {
                          const active = (line.kitchenNote || '')
                            .split(/[،,]+/)
                            .map((p) => p.trim())
                            .includes(chip);
                          return (
                            <button
                              key={chip}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                const nextVal = togglePrepNote(line.kitchenNote || '', chip, 160);
                                void patchOrder({
                                  lines: activeOrder.lines.map((x) =>
                                    x.lineId === line.lineId ? { ...x, kitchenNote: nextVal } : x,
                                  ),
                                });
                              }}
                              className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-sky-50 border-sky-400 text-sky-900 font-semibold'
                                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              {chip}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  الخصم (حدك {permissions.maxDiscountPercent}%)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  dir="ltr"
                  value={activeOrder.discount}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (e.target.value !== '' && Number.isFinite(val) && val < 0) {
                      setFeedback({ type: 'err', text: 'قيمة الخصم لا يمكن أن تكون سالبة.' });
                      return;
                    }
                    void patchOrder({ discount: Number.isFinite(val) ? val : 0 });
                  }}
                  className="w-full px-2 py-1 font-mono border border-slate-200 rounded"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5 truncate">
                  {getBusinessTypeConfig(shop.businessType).serviceFeeLabel}
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  dir="ltr"
                  value={activeOrder.serviceFee}
                  onChange={(e) =>
                    void patchOrder({ serviceFee: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full px-2 py-1 font-mono border border-slate-200 rounded"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">رسوم التوصيل</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  dir="ltr"
                  value={activeOrder.deliveryFee}
                  onChange={(e) =>
                    void patchOrder({ deliveryFee: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full px-2 py-1 font-mono border border-slate-200 rounded"
                />
              </div>
            </div>

            {orderTotals && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1 tabular-nums">
                {taxCfg.enabled && (
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>
                      الضريبة ({taxCfg.rate}% {taxCfg.inclusive ? 'شاملة' : 'مضافة'}):
                    </span>
                    <span className="font-mono">{formatMoney(orderTotals.taxAmount, shop.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm text-slate-900">
                  <span>الإجمالي النهائي:</span>
                  <span className="font-mono">{formatMoney(orderTotals.total, shop.currency)}</span>
                </div>
                {orderTotals.deliveryPlatformName && (
                  <div className="pt-1 mt-1 border-t border-dashed border-slate-300 space-y-1 text-[11px]">
                    <div className="flex justify-between text-red-700 font-semibold">
                      <span>
                        خصم شركة التوصيل ({orderTotals.deliveryPlatformName} · {commissionLabel({ commissionType: orderTotals.deliveryCommissionType, commissionPercent: orderTotals.deliveryCommissionPercent, commissionFixedAmount: orderTotals.deliveryCommissionFixedAmount }, shop.currency)}):
                      </span>
                      <span className="font-mono">
                        -{formatMoney(orderTotals.deliveryCommissionAmount, shop.currency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>صافي بعد عمولة التوصيل:</span>
                      <span className="font-mono">
                        {formatMoney(orderTotals.netAfterCommission, shop.currency)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="px-2.5 py-2 bg-white border border-slate-200 rounded-lg font-semibold"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleSendToKitchen()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
              >
                <ChefHat className="w-3.5 h-3.5" />
                <span>إرسال للمطبخ</span>
              </button>
              <div className="w-full order-first">
                <BranchTargetBanner
                  branchContext={branchContext}
                  lockedBranchId={posBranchId}
                  compact
                  onKeepOriginalBranch={() => {
                    setPosBranchConfirmed(true);
                    setFeedback(null);
                  }}
                  onConfirmSwitchBranch={(nextId) => {
                    setPosBranchId(nextId);
                    setPosBranchConfirmed(false);
                    setFeedback(null);
                  }}
                />
              </div>
              {activeOrder.tableId && (() => {
                const isBillRequested = activeTable?.status === 'طلب الحساب';
                return (
                  <button
                    type="button"
                    disabled={tableStatusBusyId === activeOrder.tableId}
                    onClick={() =>
                      void handleRequestBill(
                        activeOrder.tableId,
                        activeOrder.id,
                        activeOrder.tableName,
                        isBillRequested ? 'مشغولة' : 'طلب الحساب',
                      )
                    }
                    title={isBillRequested ? 'اضغط لإعادة الطاولة إلى حالة مشغولة' : 'تغيير حالة الطاولة إلى طلب الحساب'}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60 transition-colors ${
                      isBillRequested
                        ? 'border-amber-600 bg-amber-600 hover:bg-amber-700 text-white'
                        : 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                    }`}
                  >
                    {isBillRequested && <Check className="w-3.5 h-3.5" />}
                    <span>طلب الحساب</span>
                  </button>
                );
              })()}
              <button
                type="button"
                disabled={busy || activeOrder.lines.length === 0}
                onClick={() => void checkoutLines(activeOrder.lines, false)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                <ReceiptText className="w-4 h-4" />
                <span>{busy ? 'جارٍ الإصدار...' : 'إغلاق وإصدار فاتورة'}</span>
              </button>
            </div>

            {activeOrder.lines.length > 0 && (
              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                {!confirmCancelOrder ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmCancelOrder(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {activeOrder.tableId ? 'إلغاء الطلب وإخلاء الطاولة' : 'إلغاء الطلب'}
                    </span>
                  </button>
                ) : (
                  <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px]">
                    <span className="font-semibold text-rose-900">
                      {activeOrder.tableId
                        ? `تأكيد إلغاء الطلب وإخلاء الطاولة «${activeOrder.tableName}»؟`
                        : 'تأكيد إلغاء هذا الطلب؟'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmCancelOrder(false)}
                        className="px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                      >
                        تراجع
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCancelAndVacateOrder(activeOrder)}
                        className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                      >
                        تأكيد الإلغاء
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {printTicket && (
        <PrintKitchenTicketModal
          shopName={shop.shopName}
          shopPhone={shop.phone}
          order={printTicket.order}
          onlyLines={printTicket.onlyLines}
          cashierName={actor.name}
          defaultPaperSize={shop.printPaperSize || '80mm'}
          onClose={() => setPrintTicket(null)}
        />
      )}

      {transferMode && activeOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" dir="rtl">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-sm">
                {transferMode === 'transfer' ? 'نقل الطلب إلى طاولة فارغة' : 'دمج مع طاولة مشغولة'}
              </h3>
              <button type="button" onClick={() => setTransferMode(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {tables
                .filter((t) =>
                  t.id !== activeOrder.tableId &&
                  (transferMode === 'transfer' ? t.status === 'فارغة' : Boolean(t.activeOrderId)),
                )
                .map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void handleTransferOrMerge(t)}
                    className="w-full text-right px-3 py-2 rounded-lg border border-slate-200 hover:bg-sky-50 font-semibold cursor-pointer"
                  >
                    {t.name} ({t.status})
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {splitOpen && activeOrder && orderTotals && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" dir="rtl">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-sm">تقسيم الفاتورة</h3>
              <button type="button" onClick={() => setSplitOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSplitTab('lines')}
                className={`py-1.5 rounded font-semibold cursor-pointer ${splitTab === 'lines' ? 'bg-white text-slate-900' : 'text-slate-600'}`}
              >
                تحديد أصناف
              </button>
              <button
                type="button"
                onClick={() => setSplitTab('equal')}
                className={`py-1.5 rounded font-semibold cursor-pointer ${splitTab === 'equal' ? 'bg-white text-slate-900' : 'text-slate-600'}`}
              >
                تقسيم بالتساوي
              </button>
            </div>
            {splitTab === 'lines' ? (
              <div className="space-y-2">
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {activeOrder.lines.map((l) => {
                    const checked = splitSelectedIds.includes(l.lineId);
                    return (
                      <label key={l.lineId} className="flex items-center justify-between py-2 cursor-pointer">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSplitSelectedIds((p) =>
                                e.target.checked ? [...p, l.lineId] : p.filter((x) => x !== l.lineId),
                              )
                            }
                          />
                          <span className="font-semibold">
                            {l.itemName} × {formatQty(l.qty)}
                          </span>
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(l.qty * l.unitPrice, shop.currency)}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={busy || splitSelectedIds.length === 0}
                  onClick={() =>
                    void checkoutLines(
                      activeOrder.lines.filter((l) => splitSelectedIds.includes(l.lineId)),
                      true,
                    )
                  }
                  className="w-full py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  إصدار فاتورة للأصناف المحددة ({splitSelectedIds.length})
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">عدد الأشخاص</label>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    dir="ltr"
                    value={splitPeople}
                    onChange={(e) => setSplitPeople(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-center tabular-nums">
                  <div className="text-slate-600">نصيب كل شخص:</div>
                  <div className="font-mono text-lg font-bold text-sky-900 mt-1">
                    {formatMoney(orderTotals.total / Math.max(2, Number(splitPeople) || 2), shop.currency)}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {pendingOverride && (
        <ManagerOverrideModal
          uid={uid}
          staff={staff}
          reasons={pendingOverride.reasons}
          onApproved={(approval) => {
            const target = pendingOverride;
            setPendingOverride(null);
            void checkoutLines(target.linesToPay, target.isPartialSplit, approval);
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
          aria-labelledby="tables-zero-invoice-confirm-title"
        >
          <div className="bg-white border border-amber-200 rounded-xl w-full max-w-sm overflow-hidden shadow-xl">
            <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <h3
                id="tables-zero-invoice-confirm-title"
                className="font-display font-bold text-sm text-amber-950"
              >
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
                  disabled={busy}
                  onClick={() => {
                    const target = pendingZeroConfirm;
                    setPendingZeroConfirm(null);
                    void checkoutLines(target.linesToPay, target.isPartialSplit, target.override, true);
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
            void processBarcode(code);
          }}
        />
      )}
      {voiceOrderOpen && activeOrder && (
        <VoiceOrderModal
          title="إملاء طلب بالعامية المصرية"
          businessType={shop.businessType}
          currency={shop.currency}
          items={items.filter((i) => i.active !== false)}
          recipes={recipes}
          tableNames={tables.map((t) => t.name)}
          onClose={() => setVoiceOrderOpen(false)}
          onApply={(res) => {
            void handleApplyVoiceOrder(res);
          }}
        />
      )}
    </div>
  );
}
