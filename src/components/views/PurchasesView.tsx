import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  Lock,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Undo2,
  Wallet,
  X,
} from 'lucide-react';
import { findLockedClosingForDate, formatLockedPeriodError } from '../../lib/closingUtils';
import {
  exportCsv,
  formatInvoiceSeq,
  formatMoney,
  formatQty,
  roundMoney,
  roundQty,
  todayDateStr,
} from '../../lib/format';
import { getBusinessTypeConfig } from '../../lib/businessTypes';
import {
  CASH_SUPPLIER_NAME,
  SUPPLIER_REQUIRED_ERROR,
  resolvePurchaseSupplier,
} from '../../lib/purchaseSupplier';
import { findBarcodeMatches, parseScannedBarcode } from '../../lib/barcodeUtils';
import {
  defaultQtyForUnit,
  isWholeNumberUnit,
  validateUnitQty,
} from '../../lib/qtyRules';
import { BarcodeScannerModal } from '../BarcodeScannerModal';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from '../BranchTargetBanner';
import { BRANCH_CHANGED_ERROR_MESSAGE, MAIN_BRANCH_ID } from '../../lib/branches';
import { computePartyLedger, isSupplierRole } from '../../lib/partyBalance';
import { computeTaxBreakdown, getShopTaxConfig, purchaseCostExclVat } from '../../lib/taxUtils';
import {
  adjustBatchesForPurchaseEdit,
  recordBatchesForPurchase,
  validateBatchesForPurchaseEdit,
} from '../../services/restaurantService';
import {
  cancelPurchaseInvoice,
  saveFishItem,
  createPurchaseInvoice,
  createPurchaseReturn,
  payPurchaseBalance,
  updatePurchaseInvoice,
} from '../../services/shopService';
import { ReturnInvoiceModal } from '../ReturnInvoiceModal';
import { returnedTotalAbs, returnsFor, type ReturnLineRequest } from '../../lib/returns';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import {
  PAYMENT_METHODS,
  SCHEMA_LIMITS,
  type AppTab,
  type AuditActor,
  type ClosingRecord,
  type FishItem,
  type PartyAccount,
  type PaymentMethod,
  type PurchaseInvoice,
  type ShopProfile,
  type TreasuryTransaction,
} from '../../types/shop';

interface PurchasesViewProps {
  uid: string;
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  closings?: ClosingRecord[];
  permissions: EffectiveStaffPermissions;
  actor: AuditActor;
  branchContext?: BranchWriteContext;
  activeShift?: { id: string } | null;
  onNavigate: (tab: AppTab) => void;
}

interface PurchaseDraftLine {
  itemId: string;
  qtyInput: string;
  unitCostInput: string;
  lineTotalInput: string;
  lastEdited: 'cost' | 'total';
  updateItemBuyPrice: boolean;
  expiryDate: string;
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

// Never surface a raw English service/Firestore message to the user.
function arabicErrorMessage(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if (/[\u0600-\u06FF]/.test(msg)) return msg;
  const lower = msg.toLowerCase();
  if (lower.includes('negative'))
    return 'سعر الشراء لا يمكن أن يكون سالباً. راجع السعر أو الإجمالي المدخل.';
  if (lower.includes('permission') || lower.includes('unauthorized'))
    return 'ليس لديك صلاحية تنفيذ هذه العملية.';
  if (lower.includes('network') || lower.includes('offline') || lower.includes('unavailable'))
    return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
  if (lower.includes('not found')) return 'السجل المطلوب غير موجود أو تم حذفه.';
  return fallback;
}

export function PurchasesView({
  uid,
  shop,
  items,
  parties,
  purchases,
  treasury,
  closings = [],
  permissions,
  actor,
  branchContext,
  activeShift,
  onNavigate,
}: PurchasesViewProps) {
  const canEditPurchases = permissions.canEditPurchases;
  const canExportPurchases = permissions.canExportPurchases;
  const canPayFromTreasury = permissions.canEditTreasury;
  const [subTab, setSubTab] = useState<'new' | 'history'>(canEditPurchases ? 'new' : 'history');
  const [customInvoiceNumber, setCustomInvoiceNumber] = useState('');
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayDateStr());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('نقدي');
  const [paidInput, setPaidInput] = useState('0');
  const [notes, setNotes] = useState('');

  const [itemSearch, setItemSearch] = useState('');
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [newItemName, setNewItemName] = useState('');
  const [creatingItem, setCreatingItem] = useState(false);
  const [lines, setLines] = useState<PurchaseDraftLine[]>([]);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [lineQty, setLineQty] = useState('1');
  const [lineCost, setLineCost] = useState('');
  const [lineTotalInput, setLineTotalInput] = useState('');
  const [lineExpiryDate, setLineExpiryDate] = useState('');
  const [draftLastEdited, setDraftLastEdited] = useState<'cost' | 'total'>('cost');
  const [updatePriceFlag, setUpdatePriceFlag] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [purchaseBranchId, setPurchaseBranchId] = useState<string>(
    branchContext?.selectedBranchId || MAIN_BRANCH_ID,
  );
  const [purchaseBranchConfirmed, setPurchaseBranchConfirmed] = useState(false);

  // History controls
  const [historySearch, setHistorySearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'مكتملة' | 'آجل' | 'ملغاة'>('all');
  const [detailPurchase, setDetailPurchase] = useState<PurchaseInvoice | null>(null);
  const [payPurchase, setPayPurchase] = useState<PurchaseInvoice | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [returnPurchase, setReturnPurchase] = useState<PurchaseInvoice | null>(null);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<PurchaseInvoice | null>(null);

  const autoNextPurchaseNumber = formatInvoiceSeq('PUR', shop.nextPurchaseSeq || 1);

  const supplierParties = useMemo(
    () => parties.filter((p) => isSupplierRole(p.type)),
    [parties],
  );

  const selectedSupplierLedger = useMemo(() => {
    if (!selectedSupplierId) return null;
    const found = supplierParties.find((p) => p.id === selectedSupplierId);
    if (!found) return null;
    return computePartyLedger(found, [], purchases, treasury, { currency: shop.currency, shopCurrency: shop.currency, parties });
  }, [selectedSupplierId, supplierParties, purchases, treasury, shop.currency, parties]);

  const itemById = useMemo(() => {
    const map = new Map<string, FishItem>();
    items.forEach((i) => map.set(i.id, i));
    return map;
  }, [items]);

  const filteredCatalogItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q),
    );
  }, [items, itemSearch]);

  const taxCfg = useMemo(() => getShopTaxConfig(shop), [shop]);
  const formCurrency = editingPurchase?.currency || shop.currency;
  const effectiveTaxCfg = useMemo(() => {
    if (!editingPurchase) return taxCfg;
    const rate = typeof editingPurchase.taxRate === 'number' ? editingPurchase.taxRate : 0;
    const amt = typeof editingPurchase.taxAmount === 'number' ? editingPurchase.taxAmount : 0;
    const linesSum = editingPurchase.items.reduce((acc, l) => acc + (l.lineTotal || 0), 0);
    return {
      market: editingPurchase.market || taxCfg.market,
      enabled: rate > 0 || amt > 0,
      rate,
      inclusive:
        editingPurchase.taxInclusive !== undefined
          ? editingPurchase.taxInclusive
          : !(amt > 0 && editingPurchase.total > linesSum + 0.001),
      registrationNumber: taxCfg.registrationNumber,
    };
  }, [editingPurchase, taxCfg]);

  const linesSubtotal = useMemo(
    () =>
      roundMoney(
        lines.reduce((acc, l) => {
          const q = parsePositive(l.qtyInput);
          if (q <= 0) return acc;
          if (l.lastEdited === 'total') {
            return acc + parseNonNegative(l.lineTotalInput);
          }
          return acc + q * parseNonNegative(l.unitCostInput);
        }, 0),
      ),
    [lines],
  );

  const purchaseTax = useMemo(() => {
    let taxable = 0;
    let exempt = 0;
    for (const l of lines) {
      const q = parsePositive(l.qtyInput);
      if (q <= 0) continue;
      const amt =
        l.lastEdited === 'total'
          ? parseNonNegative(l.lineTotalInput)
          : q * parseNonNegative(l.unitCostInput);
      if (itemById.get(l.itemId)?.taxExempt) exempt += amt;
      else taxable += amt;
    }
    return computeTaxBreakdown({
      taxableAmount: taxable,
      exemptAmount: exempt,
      enabled: effectiveTaxCfg.enabled,
      rate: effectiveTaxCfg.rate,
      inclusive: effectiveTaxCfg.inclusive,
    });
  }, [lines, itemById, effectiveTaxCfg]);

  const totalPurchase = purchaseTax.total;

  function handleSelectSupplier(id: string) {
    setSelectedSupplierId(id);
    if (!id) {
      setSupplierName('');
      setSupplierPhone('');
      setPaymentMethod('نقدي');
      return;
    }
    const found = supplierParties.find((p) => p.id === id);
    if (found) {
      setSupplierName(found.name);
      setSupplierPhone(found.phone);
      setPaymentMethod(found.accountType === 'آجل' ? 'آجل' : 'نقدي');
    }
  }

  function handleSelectItem(id: string) {
    setSelectedItemId(id);
    setErrorMsg(null);
    const found = itemById.get(id);
    if (found) {
      const nextQtyStr = String(defaultQtyForUnit(found.unit));
      setLineQty(nextQtyStr);
      const costStr = String(found.buyPrice);
      setLineCost(costStr);
      setDraftLastEdited('cost');
      setLineTotalInput(String(roundMoney(Number(nextQtyStr) * found.buyPrice)));
      setTimeout(() => {
        const el = document.getElementById('purchase-draft-qty') as HTMLInputElement | null;
        el?.focus();
      }, 20);
    } else {
      setLineCost('');
      setLineTotalInput('');
    }
  }

  function handleScannedBarcode(code: string) {
    setBarcodeScannerOpen(false);
    setErrorMsg(null);
    setSuccessMsg(null);
    const parsed = parseScannedBarcode(code);
    const strippedPlu = parsed.itemCode ? parsed.itemCode.replace(/^0+/, '') : undefined;
    const candidates = new Set<string>(
      [parsed.raw, parsed.prefixAndCode, parsed.itemCode, strippedPlu]
        .filter((x): x is string => Boolean(x))
        .map((x) => x.toLowerCase()),
    );
    const matches = findBarcodeMatches(items, candidates, false);
    if (matches.length > 1) {
      setUnknownBarcode(null);
      const names = matches.map((m) => `«${m.name}»`).join('، ');
      setErrorMsg(
        `الباركود "${code.trim()}" مكرر ومرتبط بأكثر من صنف (${names}). افتح شاشة الأصناف لتعديل الباركود المكرر أو اختر الصنف يدوياً.`,
      );
      return;
    }
    const matched = matches[0];
    if (matched) {
      setUnknownBarcode(null);
      if (parsed.isWeightBarcode && parsed.weightKg && parsed.weightKg > 0 && isWholeNumberUnit(matched.unit)) {
        setErrorMsg(
          `الصنف «${matched.name}» وحدته «قطعة» ولا يقبل باركود وزن كسري (${formatQty(parsed.weightKg)}).`,
        );
        return;
      }
      handleSelectItem(matched.id);
      if (parsed.isWeightBarcode && parsed.weightKg && parsed.weightKg > 0) {
        setLineQty(String(roundQty(parsed.weightKg)));
      }
      setSuccessMsg(`تم العثور على الصنف «${matched.name}» بالباركود. اكتب الكمية وسعر الشراء ثم اضغط إضافة.`);
      return;
    }
    setUnknownBarcode(parsed.raw || code.trim());
    setNewItemName('');
  }

  async function handleCreateItemFromBarcode() {
    if (!unknownBarcode) return;
    const name = newItemName.trim();
    if (!name) {
      setErrorMsg('اكتب اسم الصنف الجديد أولاً، وسيُحفظ معه الباركود الممسوح.');
      return;
    }
    setCreatingItem(true);
    setErrorMsg(null);
    try {
      const cfg = getBusinessTypeConfig(shop.businessType);
      const newId = await saveFishItem(
        uid,
        {
          name,
          barcode: unknownBarcode.slice(0, SCHEMA_LIMITS.BARCODE_MAX),
          category: cfg.defaultCategory,
          unit: cfg.defaultUnit,
          buyPrice: 0,
          sellPrice: 0,
          openingStock: 0,
          stockQty: 0,
          minStock: 0,
          active: true,
        },
        actor,
      );
      setUnknownBarcode(null);
      setNewItemName('');
      setSelectedItemId(newId);
      setLineCost('0');
      setSuccessMsg(`تم إنشاء الصنف «${name}» وحفظ الباركود عليه واختياره في فاتورة الشراء. راجع وحدته وأسعاره من شاشة الأصناف لاحقاً.`);
      setTimeout(() => {
        document.getElementById('purchase-draft-qty')?.focus();
      }, 20);
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر إنشاء الصنف الجديد. حاول مرة أخرى.'));
    } finally {
      setCreatingItem(false);
    }
  }

  function handleDraftQtyChange(rawQty: string) {
    setLineQty(rawQty);
    const q = parsePositive(rawQty);
    if (q <= 0) {
      if (draftLastEdited === 'cost') setLineTotalInput('');
      return;
    }
    if (draftLastEdited === 'total') {
      const t = parseNonNegative(lineTotalInput);
      if (t > 0) {
        setLineCost(roundMoney(t / q).toFixed(2));
      }
    } else {
      const c = parseNonNegative(lineCost);
      setLineTotalInput(String(roundMoney(q * c)));
    }
  }

  function handleDraftCostChange(rawCost: string) {
    setDraftLastEdited('cost');
    setLineCost(rawCost);
    const q = parsePositive(lineQty);
    const c = parseNonNegative(rawCost);
    setLineTotalInput(q > 0 ? String(roundMoney(q * c)) : '');
  }

  function handleDraftTotalChange(rawTotal: string) {
    setDraftLastEdited('total');
    setLineTotalInput(rawTotal);
    const q = parsePositive(lineQty);
    const t = parseNonNegative(rawTotal);
    if (q > 0 && rawTotal !== '') {
      setLineCost(roundMoney(t / q).toFixed(2));
    }
  }

  function handleAddLine(): boolean {
    setErrorMsg(null);
    if (!selectedItemId) {
      setErrorMsg('اختر صنفاً من القائمة أولاً.');
      return false;
    }
    if (lines.length >= SCHEMA_LIMITS.MAX_INVOICE_LINES) {
      setErrorMsg('الحد الأقصى للأصناف في الفاتورة الواحدة هو 30 صنفاً.');
      return false;
    }
    const draftItem = itemById.get(selectedItemId);
    const draftItemName = draftItem?.name || 'الصنف';
    const q = parsePositive(lineQty);
    if (q <= 0) {
      setErrorMsg(
        lineQty.trim() === ''
          ? `يرجى كتابة الكمية للصنف "${draftItemName}" أولاً.`
          : `كمية الصنف "${draftItemName}" غير صحيحة؛ اكتب رقماً أكبر من صفر.`,
      );
      return false;
    }
    const qtyErr = validateUnitQty(q, draftItem?.unit, `كمية الصنف "${draftItemName}"`);
    if (qtyErr) {
      setErrorMsg(qtyErr);
      return false;
    }
    const rawCost = lineCost.trim() === '' ? 0 : parseNumberInput(lineCost);
    if (!Number.isFinite(rawCost) || rawCost < 0) {
      setErrorMsg(`سعر شراء الصنف "${draftItemName}" يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.`);
      return false;
    }
    if (rawCost > MAX_UNIT_PRICE) {
      setErrorMsg(
        `سعر شراء الصنف "${draftItemName}" كبير جداً (${formatMoney(rawCost, shop.currency)}). الحد الأقصى لسعر الوحدة ${formatMoney(MAX_UNIT_PRICE, shop.currency)}؛ راجع الرقم قبل الإضافة.`,
      );
      return false;
    }
    if (draftLastEdited === 'total' && lineTotalInput.trim() !== '') {
      const rawTotal = parseNumberInput(lineTotalInput);
      if (!Number.isFinite(rawTotal) || rawTotal < 0) {
        setErrorMsg(`إجمالي الصنف "${draftItemName}" يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.`);
        return false;
      }
      if (rawTotal / q > MAX_UNIT_PRICE) {
        setErrorMsg(
          `إجمالي الصنف "${draftItemName}" كبير جداً؛ سعر الوحدة الناتج يتجاوز الحد الأقصى ${formatMoney(MAX_UNIT_PRICE, shop.currency)}. راجع الكمية والإجمالي.`,
        );
        return false;
      }
    }
    const c = parseNonNegative(lineCost);
    const t =
      draftLastEdited === 'total' && lineTotalInput.trim() !== ''
        ? lineTotalInput
        : q > 0
          ? String(roundMoney(q * c))
          : '';

    setLines((prev) => [
      ...prev,
      {
        itemId: selectedItemId,
        qtyInput: lineQty,
        unitCostInput: lineCost || '0',
        lineTotalInput: t,
        lastEdited: draftLastEdited,
        updateItemBuyPrice: updatePriceFlag,
        expiryDate: lineExpiryDate,
      },
    ]);
    setSelectedItemId('');
    setLineQty('1');
    setLineCost('');
    setLineTotalInput('');
    setLineExpiryDate('');
    setDraftLastEdited('cost');
    return true;
  }

  function updateRowQty(idx: number, rawQty: string) {
    setErrorMsg(null);
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const item = itemById.get(l.itemId);
        const snapshot = editingPurchase?.items.find((x) => x.itemId === l.itemId);
        const unit = item?.unit || snapshot?.unit;
        const name = item?.name || snapshot?.itemName || 'الصنف';
        const q = parsePositive(rawQty);
        if (q > 0) {
          const qtyErr = validateUnitQty(q, unit, `كمية الصنف "${name}"`);
          if (qtyErr) {
            setErrorMsg(qtyErr);
          }
        }
        if (q <= 0) {
          return {
            ...l,
            qtyInput: rawQty,
            lineTotalInput: l.lastEdited === 'total' ? l.lineTotalInput : '',
          };
        }
        if (l.lastEdited === 'total') {
          const t = parseNonNegative(l.lineTotalInput);
          return {
            ...l,
            qtyInput: rawQty,
            unitCostInput: t > 0 ? roundMoney(t / q).toFixed(2) : l.unitCostInput,
          };
        }
        return {
          ...l,
          qtyInput: rawQty,
          lineTotalInput: String(roundMoney(q * parseNonNegative(l.unitCostInput))),
        };
      }),
    );
  }

  function updateRowCost(idx: number, rawCost: string) {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const q = parsePositive(l.qtyInput);
        const c = parseNonNegative(rawCost);
        return {
          ...l,
          lastEdited: 'cost',
          unitCostInput: rawCost,
          lineTotalInput: q > 0 ? String(roundMoney(q * c)) : '',
        };
      }),
    );
  }

  function updateRowTotal(idx: number, rawTotal: string) {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const q = parsePositive(l.qtyInput);
        const t = parseNonNegative(rawTotal);
        if (q > 0 && rawTotal !== '') {
          return {
            ...l,
            lastEdited: 'total',
            lineTotalInput: rawTotal,
            unitCostInput: roundMoney(t / q).toFixed(2),
          };
        }
        return {
          ...l,
          lastEdited: 'total',
          lineTotalInput: rawTotal,
        };
      }),
    );
  }

  function cancelEditPurchase() {
    setEditingPurchase(null);
    setLines([]);
    setCustomInvoiceNumber('');
    setSelectedSupplierId('');
    setSupplierName('');
    setSupplierPhone('');
    setInvoiceDate(todayDateStr());
    setPaymentMethod('نقدي');
    setPaidInput('0');
    setNotes('');
    setSelectedItemId('');
    setLineQty('1');
    setLineCost('');
    setLineTotalInput('');
    setLineExpiryDate('');
    setErrorMsg(null);
  }

  function startEditPurchase(purInput: PurchaseInvoice) {
    const pur = purchases.find((x) => x.id === purInput.id) || purInput;
    if (pur.status === 'ملغاة' || !canEditPurchases) return;
    const locked = findLockedClosingForDate(pur.invoiceDate, closings);
    if (locked) {
      setErrorMsg(formatLockedPeriodError(locked.toDate));
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingPurchase(pur);
    setCustomInvoiceNumber(pur.invoiceNumber);
    setSelectedSupplierId(pur.supplierId || '');
    setSupplierName(pur.supplierName);
    setSupplierPhone(pur.supplierPhone || '');
    setInvoiceDate(pur.invoiceDate || todayDateStr());
    setPaymentMethod(pur.paymentMethod);
    setPaidInput(String(pur.paidAmount || 0));
    setNotes(pur.notes || '');

    setLines(
      pur.items.map((l) => {
        const isCostExact = roundMoney(l.qty * l.unitCost) === roundMoney(l.lineTotal);
        return {
          itemId: l.itemId,
          qtyInput: String(l.qty),
          unitCostInput: String(l.unitCost),
          lineTotalInput: String(l.lineTotal),
          lastEdited: isCostExact ? 'cost' : 'total',
          updateItemBuyPrice: false,
          expiryDate: l.expiryDate || '',
        };
      }),
    );
    setSelectedItemId('');
    setLineQty('1');
    setLineCost('');
    setLineTotalInput('');
    setLineExpiryDate('');
    setSubTab('new');
  }

  useEffect(() => {
    if (!editingPurchase && lines.length === 0) {
      setPurchaseBranchId(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
      setPurchaseBranchConfirmed(false);
    }
  }, [editingPurchase, lines.length, branchContext?.selectedBranchId]);

  const effectivePurchaseBranchId = editingPurchase
    ? editingPurchase.branchId || MAIN_BRANCH_ID
    : purchaseBranchId;

  async function handleSavePurchase(e?: React.FormEvent) {
    e?.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const branchState = evaluateLockedBranch(branchContext, effectivePurchaseBranchId);
    if (!editingPurchase) {
      if (!branchState.valid) {
        setErrorMsg(branchState.errorMessage);
        return;
      }
      if (branchState.changed && !purchaseBranchConfirmed) {
        setErrorMsg(BRANCH_CHANGED_ERROR_MESSAGE);
        return;
      }
    }
    const lockedTarget = findLockedClosingForDate(invoiceDate, closings);
    if (lockedTarget) {
      setErrorMsg(formatLockedPeriodError(lockedTarget.toDate));
      return;
    }
    if (editingPurchase) {
      const lockedOriginal = findLockedClosingForDate(editingPurchase.invoiceDate, closings);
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
      setErrorMsg('لا يمكن اعتماد فاتورة مشتريات بتاريخ مستقبلي. اختر تاريخ اليوم أو تاريخاً سابقاً.');
      return;
    }
    // Quantity typed in the draft row but not yet added: add it instead of
    // claiming the quantity is missing. If lines already exist, warn so the
    // drafted line is not silently dropped.
    if (selectedItemId && parsePositive(lineQty) > 0) {
      if (lines.length === 0) {
        if (handleAddLine()) {
          setErrorMsg(null);
          setSuccessMsg('تمت إضافة الصنف المكتوب في خانة الإضافة إلى الفاتورة؛ اضغط اعتماد مرة أخرى لحفظها.');
        }
        return;
      }
      const draftItem = itemById.get(selectedItemId);
      setErrorMsg(
        `يوجد صنف مكتوب في خانة الإضافة${draftItem ? ` (${draftItem.name})` : ''} لم يُضف بعد. اضغط «إضافة» لإدخاله في الفاتورة أو امسح كميته قبل الاعتماد.`,
      );
      return;
    }
    if (lines.length === 0) {
      setErrorMsg('أضف صنفاً واحداً على الأقل إلى فاتورة المشتريات.');
      return;
    }
    for (const l of lines) {
      const snapshotItem = editingPurchase?.items.find((x) => x.itemId === l.itemId);
      const catalogItem = itemById.get(l.itemId);
      const name = catalogItem?.name || snapshotItem?.itemName || 'الصنف';
      const unit = catalogItem?.unit || snapshotItem?.unit;
      const rawQ = parseNumberInput(l.qtyInput);
      if (!Number.isFinite(rawQ) || rawQ <= 0) {
        setErrorMsg(
          l.qtyInput.trim() === ''
            ? `يرجى كتابة الكمية للصنف "${name}" قبل اعتماد الفاتورة.`
            : `كمية الصنف "${name}" غير صحيحة؛ اكتب رقماً أكبر من صفر.`,
        );
        return;
      }
      const unitQtyErr = validateUnitQty(rawQ, unit, `كمية الصنف "${name}"`);
      if (unitQtyErr) {
        setErrorMsg(unitQtyErr);
        return;
      }
      const hasTotal = l.lastEdited === 'total' && l.lineTotalInput.trim() !== '';
      const rawLineTotal = hasTotal ? parseNumberInput(l.lineTotalInput) : NaN;
      if (hasTotal && (!Number.isFinite(rawLineTotal) || rawLineTotal < 0)) {
        setErrorMsg(`إجمالي الصنف "${name}" يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.`);
        return;
      }
      const rawUnitCost = hasTotal
        ? rawLineTotal / rawQ
        : l.unitCostInput.trim() === ''
          ? 0
          : parseNumberInput(l.unitCostInput);
      if (!Number.isFinite(rawUnitCost) || rawUnitCost < 0) {
        setErrorMsg(`سعر شراء الصنف "${name}" يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.`);
        return;
      }
      if (rawUnitCost > MAX_UNIT_PRICE) {
        setErrorMsg(
          `سعر شراء الصنف "${name}" كبير جداً (${formatMoney(rawUnitCost, formCurrency)}). الحد الأقصى لسعر الوحدة ${formatMoney(MAX_UNIT_PRICE, formCurrency)}؛ راجع الرقم قبل الاعتماد.`,
        );
        return;
      }
    }
    const resolvedSupplier = resolvePurchaseSupplier(supplierName, paymentMethod);
    if (!resolvedSupplier.ok) {
      setErrorMsg(resolvedSupplier.error);
      document.getElementById('purchase-supplier-name')?.focus();
      return;
    }
    const effectiveSupplierName = resolvedSupplier.supplierName;

    const rawDeposit = paidInput.trim() === '' ? 0 : parseNumberInput(paidInput);
    if (paymentMethod === 'آجل' && (!Number.isFinite(rawDeposit) || rawDeposit < 0)) {
      setErrorMsg('المبلغ المدفوع للمورد يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.');
      return;
    }
    if (paymentMethod === 'آجل' && rawDeposit > totalPurchase + 0.001) {
      setErrorMsg(
        `المبلغ المدفوع للمورد (${formatMoney(rawDeposit, formCurrency)}) أكبر من إجمالي فاتورة المشتريات (${formatMoney(totalPurchase, formCurrency)}) بمقدار ${formatMoney(roundMoney(rawDeposit - totalPurchase), formCurrency)}. لن يُخفّض المبلغ تلقائياً؛ عدّله ليكون في حدود الإجمالي قبل الاعتماد.`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const paidAmount = paymentMethod === 'آجل' ? rawDeposit : totalPurchase;

      const builtLines = lines.map((l) => {
        const qty = roundQty(parsePositive(l.qtyInput));
        const hasTotal = l.lastEdited === 'total' && l.lineTotalInput.trim() !== '';
        const explicitTotal = hasTotal ? roundMoney(parseNonNegative(l.lineTotalInput)) : undefined;
        const unitCost = hasTotal
          ? roundMoney((explicitTotal || 0) / qty)
          : roundMoney(parseNonNegative(l.unitCostInput));
        return {
          itemId: l.itemId,
          qty,
          unitCost,
          lineTotal: explicitTotal,
          updateItemBuyPrice: l.updateItemBuyPrice,
          ...(l.expiryDate ? { expiryDate: l.expiryDate } : {}),
        };
      });

      const wasEditing = Boolean(editingPurchase);
      const batchLines = builtLines.map((bl) => {
        const item = itemById.get(bl.itemId);
        return {
          itemId: bl.itemId,
          itemName: item?.name || 'صنف',
          unit: item?.unit || ('كجم' as const),
          qty: bl.qty,
          // Batch cost excludes recoverable input VAT.
          unitCost: purchaseCostExclVat(bl.unitCost, {
            taxExempt: item?.taxExempt,
            enabled: effectiveTaxCfg.enabled,
            rate: effectiveTaxCfg.rate,
            inclusive: effectiveTaxCfg.inclusive,
          }),
          expiryDate: bl.expiryDate,
        };
      });
      if (editingPurchase) {
        // FEFO shortage rejects before anything is written.
        await validateBatchesForPurchaseEdit(
          uid,
          editingPurchase.id,
          editingPurchase.items,
          batchLines,
        );
      }
      if (!canEditPurchases) {
        setErrorMsg('ليس لديك صلاحية لإنشاء أو تعديل فواتير المشتريات.');
        setSubmitting(false);
        return;
      }
      const { purchaseId, invoiceNumber } = editingPurchase
        ? await updatePurchaseInvoice(
            uid,
            editingPurchase.id,
            {
              invoiceNumber: customInvoiceNumber.trim(),
              supplierId: selectedSupplierId,
              supplierName: effectiveSupplierName,
              supplierPhone,
              lines: builtLines,
              paymentMethod,
              paidAmount,
              notes,
              invoiceDate,
              subtotalBeforeTax: purchaseTax.subtotalBeforeTax,
              taxAmount: purchaseTax.taxAmount,
              taxRate: purchaseTax.taxRate,
              taxInclusive: purchaseTax.taxInclusive,
            },
            actor,
          )
        : await createPurchaseInvoice(uid, {
            invoiceNumber: customInvoiceNumber.trim(),
            supplierId: selectedSupplierId,
            supplierName: effectiveSupplierName,
            supplierPhone,
            lines: builtLines,
            paymentMethod,
            paidAmount,
            notes,
            invoiceDate,
            branchId: effectivePurchaseBranchId,
            shiftId: activeShift?.id,
            subtotalBeforeTax: purchaseTax.subtotalBeforeTax,
            taxAmount: purchaseTax.taxAmount,
            taxRate: purchaseTax.taxRate,
            taxInclusive: purchaseTax.taxInclusive,
            currency: shop.currency,
            market: taxCfg.market,
          });

      if (!wasEditing) {
        await recordBatchesForPurchase(
          uid,
          purchaseId,
          invoiceNumber,
          invoiceDate,
          batchLines,
          actor.name,
          effectivePurchaseBranchId,
        );
      } else if (editingPurchase) {
        await adjustBatchesForPurchaseEdit(
          uid,
          purchaseId,
          invoiceNumber,
          invoiceDate,
          editingPurchase.items,
          batchLines,
          actor.name,
          editingPurchase.branchId || effectivePurchaseBranchId,
        );
      }

      const prevPaid = editingPurchase?.paidAmount || 0;
      const branchLabel = branchState.targetBranchName
        ? ` — فرع «${branchState.targetBranchName}»`
        : '';
      setEditingPurchase(null);
      setLines([]);
      setCustomInvoiceNumber('');
      setSelectedSupplierId('');
      setSupplierName('');
      setSupplierPhone('');
      setNotes('');
      setPaidInput('0');
      setPaymentMethod('نقدي');
      setLineExpiryDate('');
      setPurchaseBranchConfirmed(false);
      const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      const offlineSuffix = isOfflineNow
        ? ' (تم الحفظ محلياً بدون إنترنت — ستُزامَن تلقائياً عند عودة الاتصال)'
        : '';
      setSuccessMsg(
        (wasEditing
          ? paidAmount > 0 || prevPaid > 0
            ? `تم تعديل فاتورة المشتريات ${invoiceNumber}${branchLabel} وتسوية المخزون والخزينة.`
            : `تم تعديل فاتورة المشتريات ${invoiceNumber}${branchLabel} وتسوية المخزون وحساب المورد (لم يتم صرف أي مبلغ نقدي).`
          : paidAmount > 0
            ? `تم حفظ فاتورة المشتريات ${invoiceNumber}${branchLabel} وإضافة الكميات والدفعات إلى المخزون وتحديث الخزينة.`
            : `تم حفظ فاتورة المشتريات الآجلة ${invoiceNumber}${branchLabel} وإضافة الكميات والدفعات إلى المخزون وقيدها على حساب المورد (لم يتم صرف أي مبلغ نقدي).`) +
          offlineSuffix,
      );
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر حفظ فاتورة المشتريات. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  const filteredPurchases = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return purchases.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (
        q &&
        !p.invoiceNumber.toLowerCase().includes(q) &&
        !p.supplierName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [purchases, historySearch, statusFilter]);

  async function handlePaySupplier(e: React.FormEvent) {
    e.preventDefault();
    if (!payPurchase || !canPayFromTreasury) {
      setPayError('ليس لديك صلاحية السداد من الخزينة.');
      return;
    }
    const livePurchase = purchases.find((x) => x.id === payPurchase.id) || payPurchase;
    const remaining = roundMoney(Math.max(0, livePurchase.total - returnedTotalAbs(livePurchase.id, purchases) - livePurchase.paidAmount));
    const val = parseNumberInput(payAmount);
    if (!Number.isFinite(val) || val <= 0) {
      setPayError('أدخل مبلغاً صحيحاً أكبر من صفر.');
      return;
    }
    if (remaining <= 0.001) {
      setPayError('هذه الفاتورة مسددة بالكامل؛ لا يوجد مبلغ متبقٍ للمورد.');
      return;
    }
    if (val > remaining + 0.001) {
      setPayError(
        `المبلغ المدفوع (${formatMoney(val, livePurchase.currency || shop.currency)}) يتجاوز المتبقي للمورد (${formatMoney(remaining, livePurchase.currency || shop.currency)}) بمقدار ${formatMoney(roundMoney(val - remaining), livePurchase.currency || shop.currency)}. عدّل المبلغ ليكون في حدود المتبقي.`,
      );
      return;
    }
    setPayError(null);
    setSubmitting(true);
    try {
      await payPurchaseBalance(uid, livePurchase, val);
      setPayPurchase(null);
      setSuccessMsg(
        `تم سداد ${formatMoney(val, livePurchase.currency || shop.currency)} للمورد عن فاتورة ${livePurchase.invoiceNumber}. المتبقي الآن ${formatMoney(roundMoney(remaining - val), livePurchase.currency || shop.currency)}.`,
      );
    } catch (err) {
      setPayError(arabicErrorMessage(err, 'تعذر تسجيل السداد. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelPurchase(p: PurchaseInvoice) {
    if (!permissions.canCancelInvoices) return;
    const locked = findLockedClosingForDate(p.invoiceDate, closings);
    if (locked) {
      setErrorMsg(formatLockedPeriodError(locked.toDate));
      setConfirmCancelId(null);
      return;
    }
    setSubmitting(true);
    try {
      await cancelPurchaseInvoice(uid, p, actor);
      setConfirmCancelId(null);
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر إلغاء فاتورة المشتريات. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePurchaseReturn(
    lines: ReturnLineRequest[],
    reason: string,
    refundMethod: PaymentMethod,
  ) {
    if (!returnPurchase || !permissions.canCancelInvoices) return;
    setSubmitting(true);
    setReturnError(null);
    try {
      const result = await createPurchaseReturn(uid, {
        purchaseId: returnPurchase.id,
        lines,
        reason,
        refundMethod,
        actor,
      });
      setReturnPurchase(null);
      setSuccessMsg(
        `تم حفظ مرتجع المشتريات ${result.returnNumber} بقيمة ${formatMoney(result.totalAbs, returnPurchase.currency || shop.currency)} من فاتورة ${returnPurchase.invoiceNumber}` +
          (result.refund > 0 ? `، واستُرد ${formatMoney(result.refund, returnPurchase.currency || shop.currency)} من المورد` : '') +
          (result.balanceReduction > 0
            ? `، وخُصم ${formatMoney(result.balanceReduction, returnPurchase.currency || shop.currency)} من مستحق المورد`
            : '') +
          '، وخُصمت الكميات من المخزون.',
      );
    } catch (err) {
      setReturnError(arabicErrorMessage(err, 'تعذر حفظ مرتجع المشتريات. حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {canEditPurchases && (
          <button
            type="button"
            onClick={() => setSubTab('new')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'new'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {editingPurchase
              ? `تعديل الفاتورة ${editingPurchase.invoiceNumber}`
              : 'تسجيل فاتورة مشتريات جديدة'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'history'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          سجل فواتير المشتريات ({purchases.length})
        </button>
      </div>

      {subTab === 'new' ? (
        items.length === 0 && !unknownBarcode ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
            <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="text-sm font-bold text-slate-900">عرّف الأصناف أولاً</div>
            <p className="text-xs text-slate-500">
              أضف الأصناف في قائمة الأصناف حتى تتمكن من تسجيل فواتير الشراء وزيادة رصيدها بالمخزون.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('items')}
              className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
            >
              إضافة الأصناف الآن
            </button>
            <button
              type="button"
              onClick={() => setBarcodeScannerOpen(true)}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
            >
              <Camera className="w-4 h-4" />
              مسح باركود منتج وإنشاء الصنف
            </button>
          </div>
        ) : (
          <form
            noValidate
            onSubmit={handleSavePurchase}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
              <BranchTargetBanner
                branchContext={
                  editingPurchase && branchContext
                    ? { ...branchContext, selectedBranchId: effectivePurchaseBranchId }
                    : branchContext
                }
                lockedBranchId={effectivePurchaseBranchId}
                compact
                onKeepOriginalBranch={
                  editingPurchase
                    ? undefined
                    : () => {
                        setPurchaseBranchConfirmed(true);
                        setErrorMsg(null);
                      }
                }
                onConfirmSwitchBranch={
                  editingPurchase
                    ? undefined
                    : (nextId) => {
                        setPurchaseBranchId(nextId);
                        setPurchaseBranchConfirmed(false);
                        setErrorMsg(null);
                      }
                }
              />
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <h3 className="font-display font-bold text-slate-900 text-sm">
                  {editingPurchase
                    ? `تعديل فاتورة المشتريات ${editingPurchase.invoiceNumber}`
                    : getBusinessTypeConfig(shop.businessType).purchaseHeading}
                </h3>
                <div className="relative w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="بحث سريع عن صنف..."
                    className="w-full pr-8 pl-2.5 py-1 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setBarcodeScannerOpen(true)}
                  title="مسح باركود الصنف بالكاميرا"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  مسح بالكاميرا
                </button>
              </div>

              {unknownBarcode && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
                  <p className="text-xs font-semibold text-amber-900">
                    الباركود <span dir="ltr" className="font-mono">{unknownBarcode}</span> غير مسجل لأي صنف.
                    اكتب اسم الصنف الجديد وسيُنشأ ويُحفظ الباركود عليه ويُختار هنا مباشرة.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={newItemName}
                      onChange={(e) => setNewItemName(e.target.value)}
                      placeholder="اسم الصنف الجديد (مثال: تونة معلبة)"
                      aria-label="اسم الصنف الجديد"
                      className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs border border-amber-300 rounded-lg bg-white"
                    />
                    <button
                      type="button"
                      disabled={creatingItem}
                      onClick={() => void handleCreateItemFromBarcode()}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {creatingItem ? 'جارٍ الإنشاء…' : 'إنشاء الصنف بالباركود'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnknownBarcode(null)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}

              {editingPurchase && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                  <span>
                    وضع تعديل الفاتورة — سيتم تسوية فروق الكميات بالمخزون وفروق السداد بالخزينة تلقائياً.
                  </span>
                  <button
                    type="button"
                    onClick={cancelEditPurchase}
                    className="px-2 py-1 rounded bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 font-semibold cursor-pointer shrink-0"
                  >
                    إلغاء التعديل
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

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5 max-h-48 overflow-y-auto p-0.5">
                {filteredCatalogItems.map((item) => {
                  const isSelected = selectedItemId === item.id;
                  const alreadyAdded = lines.some((l) => l.itemId === item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectItem(item.id)}
                      className={`text-right border rounded-lg px-2 py-1.5 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-sky-50 border-sky-600 ring-1 ring-sky-600'
                          : alreadyAdded
                            ? 'bg-emerald-50/60 border-emerald-500'
                            : 'bg-white border-slate-200 hover:border-sky-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold text-[10px] text-slate-900 leading-tight truncate">
                          {item.name}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-slate-600 shrink-0">
                          {formatQty(item.stockQty)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    الصنف المختار
                  </label>
                  <select
                    value={selectedItemId}
                    onChange={(e) => handleSelectItem(e.target.value)}
                    className="w-full px-2 py-1.5 text-[10px] border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="" className="text-[10px]">-- اختر الصنف --</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id} className="text-[10px]">
                        {item.name} — {formatQty(item.stockQty)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    الكمية
                  </label>
                  <input
                    id="purchase-draft-qty"
                    type="text"
                    inputMode={isWholeNumberUnit(itemById.get(selectedItemId)?.unit) ? 'numeric' : 'decimal'}
                    step={isWholeNumberUnit(itemById.get(selectedItemId)?.unit) ? 1 : 'any'}
                    min={isWholeNumberUnit(itemById.get(selectedItemId)?.unit) ? 1 : 0.001}
                    placeholder="1"
                    value={lineQty}
                    onChange={(e) => handleDraftQtyChange(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono font-bold tabular-nums border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    سعر الشراء
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={lineCost}
                    onChange={(e) => handleDraftCostChange(e.target.value)}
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
                    value={lineTotalInput}
                    onChange={(e) => handleDraftTotalChange(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs font-mono font-bold tabular-nums border border-sky-300 rounded-lg bg-white"
                    title="اكتب الكمية والإجمالي لحساب سعر الشراء تلقائياً"
                  />
                </div>

                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddLine}
                    className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة</span>
                  </button>
                </div>

                <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={updatePriceFlag}
                      onChange={(e) => setUpdatePriceFlag(e.target.checked)}
                      className="rounded border-slate-300 text-sky-700"
                    />
                    <span>تحديث سعر الشراء الافتراضي للصنف تلقائياً</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-semibold text-slate-600 whitespace-nowrap">
                      تاريخ الصلاحية (اختياري):
                    </label>
                    <input
                      type="date"
                      value={lineExpiryDate}
                      onChange={(e) => setLineExpiryDate(e.target.value)}
                      className="px-2 py-1 text-[11px] tabular-nums border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              {lines.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  اختر الصنف ثم اكتب الكمية والإجمالي (أو سعر الوحدة) وأضفه للفاتورة
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-2.5 text-right font-semibold">الصنف</th>
                        <th className="py-2 px-2.5 text-center font-semibold">الكمية</th>
                        <th className="py-2 px-2.5 text-left font-semibold">سعر الشراء</th>
                        <th className="py-2 px-2.5 text-left font-semibold">الإجمالي</th>
                        <th className="py-2 px-2.5 text-center font-semibold">الصلاحية</th>
                        <th className="py-2 px-2.5 text-center font-semibold">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((line, idx) => {
                        const item = itemById.get(line.itemId);
                        const snapshot = editingPurchase?.items.find((x) => x.itemId === line.itemId);
                        return (
                          <tr key={`${line.itemId}-${idx}`}>
                            <td className="py-1.5 px-2">
                              <div className="font-semibold text-[10px] leading-tight text-slate-900">
                                {item?.name || snapshot?.itemName || 'صنف'}
                              </div>
                              {item && (
                                <div className="text-[10px] font-mono tabular-nums leading-tight text-slate-500">
                                  {formatQty(item.stockQty)}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <input
                                type="text"
                                inputMode={isWholeNumberUnit(item?.unit || snapshot?.unit) ? 'numeric' : 'decimal'}
                                step={isWholeNumberUnit(item?.unit || snapshot?.unit) ? 1 : 'any'}
                                min={isWholeNumberUnit(item?.unit || snapshot?.unit) ? 1 : 0.001}
                                placeholder="1"
                                value={line.qtyInput}
                                onChange={(e) => updateRowQty(idx, e.target.value)}
                                className="w-20 mx-auto px-1.5 py-1 text-center font-mono font-bold tabular-nums border border-slate-200 rounded"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-left">
                              <input
                                type="text" inputMode="decimal"
                                step="any"
                                min="0"
                                value={line.unitCostInput}
                                onChange={(e) => updateRowCost(idx, e.target.value)}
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
                                onChange={(e) => updateRowTotal(idx, e.target.value)}
                                className="w-24 px-1.5 py-1 text-left font-mono font-bold tabular-nums border border-sky-200 bg-sky-50/40 rounded"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-center">
                              <input
                                type="date"
                                value={line.expiryDate}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, expiryDate: e.target.value } : row,
                                    ),
                                  )
                                }
                                className="px-1.5 py-1 text-[11px] tabular-nums border border-slate-200 rounded bg-white"
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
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
                بيانات المورد والسداد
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
                    placeholder={`تلقائي: ${autoNextPurchaseNumber}`}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    التاريخ
                  </label>
                  <input
                    type="date"
                    required
                    max={todayDateStr()}
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs tabular-nums border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {supplierParties.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">مورد مسجل</label>
                    <button
                      type="button"
                      onClick={() => onNavigate('parties')}
                      className="text-[11px] text-sky-700 hover:text-sky-800 font-semibold cursor-pointer"
                    >
                      إدارة الموردين
                    </button>
                  </div>
                  <select
                    value={selectedSupplierId}
                    onChange={(e) => handleSelectSupplier(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">مورد جديد / إدخال يدوي</option>
                    {supplierParties.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.type === 'عميل ومورد' ? 'عميل ومورد · ' : ''}{s.accountType})
                      </option>
                    ))}
                  </select>
                  {selectedSupplierLedger && (
                    <div className="mt-1.5 flex items-center justify-between px-2.5 py-1 rounded bg-slate-50 border border-slate-200 text-[11px]">
                      <span className="text-slate-600">
                        تصنيف: <strong>{selectedSupplierLedger.party.accountType}</strong>
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          selectedSupplierLedger.balanceDirection === 'receivable'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {selectedSupplierLedger.balanceDirection === 'receivable'
                          ? 'مستحق لنا عنده: '
                          : 'المتبقي له: '}
                        {formatMoney(selectedSupplierLedger.remainingBalance, shop.currency)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {getBusinessTypeConfig(shop.businessType).supplierFieldLabel}
                </label>
                <input
                  id="purchase-supplier-name"
                  type="text"
                  aria-invalid={!supplierName.trim() && paymentMethod !== 'نقدي'}
                  maxLength={SCHEMA_LIMITS.PARTY_NAME_MAX}
                  value={supplierName}
                  onChange={(e) => {
                    setSupplierName(e.target.value);
                    setErrorMsg(null);
                    if (selectedSupplierId) setSelectedSupplierId('');
                  }}
                  placeholder={getBusinessTypeConfig(shop.businessType).supplierPlaceholder}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
                {!supplierName.trim() &&
                  (paymentMethod === 'نقدي' ? (
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      لو سيبت اسم المورد فاضي، هتتسجل الفاتورة النقدية باسم «{CASH_SUPPLIER_NAME}».
                    </p>
                  ) : (
                    <p role="alert" className="mt-1.5 text-[11px] font-semibold text-red-700">
                      {SUPPLIER_REQUIRED_ERROR}
                    </p>
                  ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    هاتف المورد
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.PHONE_MAX}
                    value={supplierPhone}
                    onChange={(e) => setSupplierPhone(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    طريقة السداد
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {paymentMethod === 'آجل' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    المدفوع للمورد الآن ({formCurrency})
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={paidInput}
                    onChange={(e) => setPaidInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-200 rounded-lg"
                  />
                  {(() => {
                    const dep = paidInput.trim() === '' ? 0 : parseNumberInput(paidInput);
                    if (!Number.isFinite(dep) || dep < 0) {
                      return (
                        <p role="alert" className="mt-1.5 text-[11px] font-semibold text-red-700">
                          المبلغ المدفوع للمورد يجب أن يكون رقماً صفراً أو أكبر، ولا يمكن أن يكون سالباً.
                        </p>
                      );
                    }
                    if (dep > totalPurchase + 0.001) {
                      return (
                        <p role="alert" className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                          تنبيه: المدفوع للمورد ({formatMoney(dep, formCurrency)}) أكبر من إجمالي الفاتورة ({formatMoney(totalPurchase, formCurrency)}) بمقدار {formatMoney(roundMoney(dep - totalPurchase), formCurrency)}. لن يُخفّض تلقائياً ولن تُعتمد الفاتورة حتى تعدّله ليكون في حدود الإجمالي.
                        </p>
                      );
                    }
                    return null;
                  })()}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ملاحظات
                </label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="تفاصيل الصناديق أو الشحنة..."
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
                {effectiveTaxCfg.enabled && (
                  <>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>المجموع قبل الضريبة</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(purchaseTax.subtotalBeforeTax, formCurrency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>
                        ضريبة المدخلات ({purchaseTax.taxRate}%
                        {purchaseTax.taxInclusive ? ' · شاملة' : ''})
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(purchaseTax.taxAmount, formCurrency)}
                      </span>
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between pt-1">
                  <span className="font-semibold text-slate-700">إجمالي فاتورة الشراء</span>
                  <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                    {formatMoney(totalPurchase, formCurrency)}
                  </span>
                </div>
              </div>

              {!supplierName.trim() && paymentMethod !== 'نقدي' && (
                <p
                  role="alert"
                  className="p-2.5 rounded-lg bg-red-50 border border-red-300 text-xs font-semibold text-red-700"
                >
                  {SUPPLIER_REQUIRED_ERROR}
                </p>
              )}
              {errorMsg && (
                <p
                  role="alert"
                  className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
                >
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || (lines.length === 0 && !(selectedItemId && parsePositive(lineQty) > 0))}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'جارٍ الحفظ...'
                    : editingPurchase
                      ? 'حفظ تعديلات الفاتورة'
                      : 'اعتماد الشراء وإضافة للمخزون'}
                </span>
              </button>
            </div>
          </form>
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
                placeholder="ابحث برقم الفاتورة أو اسم المورد..."
                className="w-full pr-9 pl-3 py-2 text-sm border border-slate-200 rounded-lg"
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
              {canExportPurchases && filteredPurchases.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      `nashar-purchases-${todayDateStr()}.csv`,
                      ['رقم الفاتورة', 'المورد', 'التاريخ', 'السداد', 'الإجمالي', 'المدفوع', 'العملة', 'الحالة'],
                      filteredPurchases.map((p) => [
                        p.invoiceNumber,
                        p.supplierName,
                        p.invoiceDate,
                        p.paymentMethod,
                        p.total,
                        p.paidAmount,
                        p.currency || shop.currency,
                        p.status,
                      ]),
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير CSV</span>
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredPurchases.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                لا توجد فواتير مشتريات مطابقة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">رقم الفاتورة</th>
                      <th className="py-3 px-4 text-right font-semibold">المورد</th>
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-right font-semibold">السداد</th>
                      <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                      <th className="py-3 px-4 text-left font-semibold">المتبقي للمورد</th>
                      <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                      <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPurchases.map((pur) => {
                      const remaining = pur.isReturn ? 0 : Math.max(0, pur.total - returnedTotalAbs(pur.id, purchases) - pur.paidAmount);
                      const isLocked = Boolean(findLockedClosingForDate(pur.invoiceDate, closings));
                      return (
                        <tr key={pur.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{pur.invoiceNumber}</span>
                              {pur.isReturn && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-sans text-[10px] font-semibold">
                                  مرتجع من {pur.originalInvoiceNumber || 'فاتورة أصلية'}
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
                            <div className="font-semibold text-slate-900">{pur.supplierName}</div>
                            <div className="text-slate-500">{pur.items.length} أصناف</div>
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-600 whitespace-nowrap">
                            {pur.invoiceDate}
                          </td>
                          <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                            {pur.paymentMethod}
                          </td>
                          <td className="py-3 px-4 text-left font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(pur.total, pur.currency || shop.currency)}
                          </td>
                          <td className="py-3 px-4 text-left font-mono tabular-nums text-amber-700 whitespace-nowrap">
                            {remaining > 0 ? formatMoney(remaining, pur.currency || shop.currency) : '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {pur.status === 'مكتملة' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>مكتملة</span>
                              </span>
                            )}
                            {pur.status === 'آجل' && (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                                <Clock className="w-3.5 h-3.5" />
                                <span>آجل</span>
                              </span>
                            )}
                            {pur.status === 'ملغاة' && (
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
                                title="عرض تفاصيل الفاتورة"
                                onClick={() => setDetailPurchase(pur)}
                                className="p-1.5 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {pur.status !== 'ملغاة' && !pur.isReturn && canEditPurchases && (
                                <button
                                  type="button"
                                  disabled={isLocked}
                                  title={isLocked ? 'فاتورة ضمن فترة مقفلة' : 'تعديل الفاتورة'}
                                  onClick={() => startEditPurchase(pur)}
                                  className="p-1.5 rounded-lg text-slate-600 hover:text-amber-700 hover:bg-amber-50 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}
                              {pur.status === 'آجل' && !pur.isReturn && remaining > 0.001 && canPayFromTreasury && (
                                <button
                                  type="button"
                                  title="سداد للمورد من الخزينة"
                                  onClick={() => {
                                    setPayPurchase(pur);
                                    setPayAmount(String(remaining));
                                    setPayError(null);
                                  }}
                                  className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                                >
                                  <Wallet className="w-4 h-4" />
                                </button>
                              )}
                              {pur.status !== 'ملغاة' && !pur.isReturn && permissions.canCancelInvoices && (
                                <button
                                  type="button"
                                  title="مرتجع مشتريات (جزئي أو كامل)"
                                  onClick={() => {
                                    setReturnPurchase(pur);
                                    setReturnError(null);
                                  }}
                                  className="p-1.5 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Undo2 className="w-4 h-4" />
                                </button>
                              )}
                              {pur.status !== 'ملغاة' && !pur.isReturn &&
                                permissions.canCancelInvoices &&
                                (confirmCancelId === pur.id && !isLocked ? (
                                  <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={() => handleCancelPurchase(pur)}
                                    className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    تأكيد الإلغاء
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isLocked}
                                    title={isLocked ? 'فاتورة ضمن فترة مقفلة' : 'إلغاء الفاتورة'}
                                    onClick={() => setConfirmCancelId(pur.id)}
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

      {returnPurchase && (
        <ReturnInvoiceModal
          kind="purchase"
          original={purchases.find((x) => x.id === returnPurchase.id) || returnPurchase}
          existingReturns={returnsFor(returnPurchase.id, purchases)}
          currency={returnPurchase.currency || shop.currency}
          submitting={submitting}
          error={returnError}
          onClose={() => setReturnPurchase(null)}
          onSubmit={handlePurchaseReturn}
        />
      )}

      {detailPurchase && (() => { const liveDetail: PurchaseInvoice = purchases.find((x) => x.id === detailPurchase.id) || detailPurchase; return (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-slate-900 text-sm">
                تفاصيل فاتورة مشتريات {liveDetail.invoiceNumber}
              </h3>
              <button
                type="button"
                onClick={() => setDetailPurchase(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div>
                  المورد: <span className="font-bold">{liveDetail.supplierName}</span>
                </div>
                <div>
                  التاريخ: <span className="tabular-nums">{liveDetail.invoiceDate}</span>
                </div>
                <div>
                  الإجمالي:{' '}
                  <span className="font-mono font-bold">
                    {formatMoney(liveDetail.total, liveDetail.currency || shop.currency)}
                  </span>
                </div>
                <div>
                  المدفوع:{' '}
                  <span className="font-mono font-bold">
                    {formatMoney(
                      liveDetail.paidAmount,
                      liveDetail.currency || shop.currency,
                    )}
                  </span>
                </div>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="py-2 text-right font-semibold">الصنف</th>
                    <th className="py-2 text-center font-semibold">الكمية</th>
                    <th className="py-2 text-left font-semibold">التكلفة</th>
                    <th className="py-2 text-left font-semibold">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {liveDetail.items.map((l, idx) => (
                    <tr key={idx}>
                      <td className="py-2 font-medium">{l.itemName}</td>
                      <td className="py-2 text-center font-mono tabular-nums">
                        {formatQty(l.qty)} {l.unit}
                      </td>
                      <td className="py-2 text-left font-mono tabular-nums">
                        {l.unitCost.toFixed(2)}
                      </td>
                      <td className="py-2 text-left font-mono font-semibold tabular-nums">
                        {l.lineTotal.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ); })()}
      {payPurchase && (() => {
        const livePay: PurchaseInvoice = purchases.find((x) => x.id === payPurchase.id) || payPurchase;
        const liveRemaining = roundMoney(Math.max(0, livePay.total - livePay.paidAmount));
        const enteredPay = parseNumberInput(payAmount);
        const payOver = Number.isFinite(enteredPay) && enteredPay > liveRemaining + 0.001;
        return (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-slate-900 text-sm">
                سداد مستحق للمورد ({livePay.invoiceNumber})
              </h3>
              <button
                type="button"
                onClick={() => setPayPurchase(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form noValidate onSubmit={handlePaySupplier} className="p-5 space-y-4">
              <div className="text-xs text-slate-600">
                المورد: <span className="font-bold text-slate-900">{livePay.supplierName}</span>
                <br />
                المتبقي:{' '}
                <span className="font-mono font-bold text-amber-700">
                  {formatMoney(liveRemaining, livePay.currency || shop.currency)}
                  <span className="text-slate-500">
                    {' '}(المدفوع حتى الآن {formatMoney(livePay.paidAmount, livePay.currency || shop.currency)} من {formatMoney(livePay.total, livePay.currency || shop.currency)})
                  </span>
                </span>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  المبلغ المدفوع من الخزينة ({livePay.currency || shop.currency})
                </label>
                <input
                  type="text" inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  max={liveRemaining}
                  required
                  value={payAmount}
                  onChange={(e) => { setPayAmount(e.target.value); if (payError) setPayError(null); }}
                  aria-invalid={Boolean(payError) || payOver}
                  className={`w-full px-3 py-2 text-sm font-mono tabular-nums border rounded-lg ${payError || payOver ? 'border-red-400 bg-red-50/40' : 'border-slate-200'}`}
                />
                {payOver && !payError && (
                  <p role="alert" className="text-[11px] font-semibold text-red-700 mt-1">
                    تنبيه: المبلغ المدخل يتجاوز المتبقي للمورد ({formatMoney(liveRemaining, livePay.currency || shop.currency)}) بمقدار {formatMoney(roundMoney(enteredPay - liveRemaining), livePay.currency || shop.currency)}، ولن يُقبل السداد حتى تعدّله.
                  </p>
                )}
                {payError && (
                  <p role="alert" className="text-[11px] font-medium text-red-600 mt-1">{payError}</p>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPayPurchase(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  تأكيد السداد
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}
      {barcodeScannerOpen && (
        <BarcodeScannerModal
          title="مسح باركود الشراء بالكاميرا"
          onClose={() => setBarcodeScannerOpen(false)}
          onDetected={handleScannedBarcode}
        />
      )}
    </div>
  );
}
