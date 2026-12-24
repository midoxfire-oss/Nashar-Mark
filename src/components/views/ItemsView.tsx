import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadPrintableHtml, printReportElement } from '../../lib/printReport';
import {
  AlertTriangle,
  Barcode,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Download,
  Edit3,
  Eye,
  History,
  Image as ImageIcon,
  Loader2,
  Package,
  Plus,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BarcodeLabelModal } from '../BarcodeLabelModal';
import { BarcodeScannerModal } from '../BarcodeScannerModal';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from '../BranchTargetBanner';
import { BRANCH_CHANGED_ERROR_MESSAGE, MAIN_BRANCH_ID } from '../../lib/branches';
import {
  exportCsv,
  formatMoney,
  formatQty,
  formatSignedMoney,
  roundMoney,
  roundQty,
  todayDateStr,
} from '../../lib/format';
import {
  BUSINESS_TYPE_LIST,
  CUSTOM_CATEGORY_SENTINEL,
  formatItemKindLabel,
  formatUnitLabel,
  getBusinessTypeConfig,
  getCategoriesForBusiness,
  resolveBusinessType,
  sanitizeCategory,
} from '../../lib/businessTypes';
import {
  compressUploadedImageFile,
  getItemImageObjectClass,
  getOrderedImagePresets,
  suggestItemImagesWithAI,
} from '../../lib/itemImages';
import {
  duplicateBarcodeErrorMessage,
  findDuplicateBarcodeGroups,
  findDuplicateBarcodeItem,
  normalizeBarcodeKey,
} from '../../lib/barcodeUtils';
import { isWholeNumberUnit, validateUnitQty } from '../../lib/qtyRules';
import {
  adjustItemStock,
  batchUpdateItemImages,
  commitInventoryStocktake,
  deleteFishItem,
  saveFishItem,
} from '../../services/shopService';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import {
  FISH_UNITS,
  ITEM_KINDS,
  SCHEMA_LIMITS,
  type AuditActor,
  type BusinessType,
  type FishCategory,
  type FishItem,
  type FishUnit,
  type ItemKind,
  type ShopProfile,
  type StockBatch,
  type StocktakeRecord,
  type StocktakeType,
} from '../../types/shop';

const MAX_UNIT_PRICE = 10_000_000;
const MAX_STOCK_QTY = 1_000_000_000;

// Accept Arabic-Indic digits (٠١٢٣), Eastern digits, Arabic decimal/thousands
// separators and comma decimals so typed counts are never read as empty/zero.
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

// Returns an Arabic error for a stock-count field, or null when valid.
function stockCountError(
  raw: string | undefined,
  itemName: string,
  unit?: string,
): string | null {
  if (raw === undefined || raw.trim() === '') {
    return `اكتب الرصيد الفعلي للصنف "${itemName}" قبل اعتماد الجرد؛ لا يمكن ترك خانة الجرد فارغة.`;
  }
  const n = parseNumberInput(raw);
  if (!Number.isFinite(n)) {
    return `الرصيد الفعلي للصنف "${itemName}" ليس رقماً صحيحاً؛ اكتب رقماً صفراً أو أكبر.`;
  }
  if (n < 0) {
    return `الرصيد الفعلي للصنف "${itemName}" لا يمكن أن يكون سالباً؛ اكتب رقماً صفراً أو أكبر.`;
  }
  if (n > MAX_STOCK_QTY) {
    return `الرصيد الفعلي للصنف "${itemName}" كبير جداً؛ راجع الرقم قبل اعتماد الجرد.`;
  }
  const unitErr = validateUnitQty(n, unit, `الرصيد الفعلي للصنف "${itemName}"`, {
    allowZero: true,
  });
  if (unitErr) return unitErr;
  return null;
}

// Never surface a raw English service/Firestore message to the user.
function arabicErrorMessage(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if (/[\u0600-\u06FF]/.test(msg)) return msg;
  const lower = msg.toLowerCase();
  if (lower.includes('negative')) return 'لا يمكن أن تكون القيمة سالبة. راجع الرقم المدخل.';
  if (lower.includes('permission') || lower.includes('unauthorized'))
    return 'ليس لديك صلاحية تنفيذ هذه العملية.';
  if (lower.includes('network') || lower.includes('offline') || lower.includes('unavailable'))
    return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
  if (lower.includes('not found')) return 'السجل المطلوب غير موجود أو تم حذفه.';
  return fallback;
}

interface ItemsViewProps {
  uid: string;
  shop: ShopProfile;
  items: FishItem[];
  stocktakes: StocktakeRecord[];
  batches?: StockBatch[];
  permissions: EffectiveStaffPermissions;
  actor: AuditActor;
  branchContext?: BranchWriteContext;
  isWorkspaceEmpty?: boolean;
  onSeedSampleData?: () => Promise<void>;
}

export function ItemsView({
  uid,
  shop,
  items,
  stocktakes,
  batches = [],
  permissions,
  actor,
  branchContext,
  isWorkspaceEmpty = false,
  onSeedSampleData,
}: ItemsViewProps) {
  const canEditItems = permissions.canEditItems;
  const canEditPrices = permissions.canEditPrices;
  const canViewCostProfit = permissions.canViewCostProfit;
  const canExportItems = permissions.canExportItems;

  const [subTab, setSubTab] = useState<'catalog' | 'stocktake' | 'history'>('catalog');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FishCategory>('all');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');
  const [activityFilter, setActivityFilter] = useState<'all' | 'current'>('all');

  const [editingItem, setEditingItem] = useState<FishItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [labelItem, setLabelItem] = useState<FishItem | null>(null);

  const [stockModalItem, setStockModalItem] = useState<FishItem | null>(null);
  const [newStockInput, setNewStockInput] = useState('');
  const [stockAdjustError, setStockAdjustError] = useState<string | null>(null);
  const [quickAdjustMsg, setQuickAdjustMsg] = useState<string | null>(null);
  const [adjustBranchId, setAdjustBranchId] = useState<string>(
    branchContext?.selectedBranchId || MAIN_BRANCH_ID,
  );
  const [adjustBranchConfirmed, setAdjustBranchConfirmed] = useState(false);
  const [stocktakeBranchId, setStocktakeBranchId] = useState<string>(
    branchContext?.selectedBranchId || MAIN_BRANCH_ID,
  );
  const [stocktakeBranchConfirmed, setStocktakeBranchConfirmed] = useState(false);
  const [duplicateNameConfirmedFor, setDuplicateNameConfirmedFor] = useState('');

  const businessCfg = useMemo(() => getBusinessTypeConfig(shop.businessType), [shop.businessType]);
  const categories = useMemo(
    () => getCategoriesForBusiness(shop.businessType, items),
    [shop.businessType, items],
  );
  const orderedImagePresets = useMemo(
    () => getOrderedImagePresets(shop.businessType),
    [shop.businessType],
  );

  // Form states
  const [name, setName] = useState('');
  const [barcode, setBarcode] = useState('');
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [category, setCategory] = useState<FishCategory>(businessCfg.defaultCategory);
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [unit, setUnit] = useState<FishUnit>(businessCfg.defaultUnit);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [itemKind, setItemKind] = useState<ItemKind>('عادي');
  const [itemBusinessType, setItemBusinessType] = useState<'' | BusinessType>('');
  const [taxExempt, setTaxExempt] = useState(false);
  const [showInMenu, setShowInMenu] = useState(true);
  const [buyPrice, setBuyPrice] = useState('0');
  const [sellPrice, setSellPrice] = useState('0');
  const [offerPrice, setOfferPrice] = useState('');
  const [offerStartsAt, setOfferStartsAt] = useState('');
  const [offerEndsAt, setOfferEndsAt] = useState('');
  const [openingStock, setOpeningStock] = useState('0');
  const [stockQty, setStockQty] = useState('0');
  const [minStock, setMinStock] = useState('5');
  const [imageUrl, setImageUrl] = useState('');
  const [showPresetPicker, setShowPresetPicker] = useState(false);
  const [aiSuggesting, setAiSuggesting] = useState(false);
  const [aiMatchNote, setAiMatchNote] = useState<string | null>(null);
  const [batchAiLoading, setBatchAiLoading] = useState(false);
  const [batchAiMsg, setBatchAiMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Stocktake states
  const [stocktakeType, setStocktakeType] = useState<StocktakeType>('جرد دوري');
  const [stocktakeDate, setStocktakeDate] = useState(todayDateStr());
  const [stocktakeNotes, setStocktakeNotes] = useState('');
  const [stocktakeSearch, setStocktakeSearch] = useState('');
  const [countsByItemId, setCountsByItemId] = useState<Record<string, string>>({});
  const [stocktakeSaving, setStocktakeSaving] = useState(false);
  const [stocktakeMsg, setStocktakeMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [detailStocktake, setDetailStocktake] = useState<StocktakeRecord | null>(null);
  const stocktakePrintRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!permissions.canStocktake && subTab === 'stocktake') {
      setSubTab('catalog');
    }
  }, [permissions.canStocktake, subTab]);

  useEffect(() => {
    if (subTab !== 'stocktake') {
      setStocktakeBranchId(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
      setStocktakeBranchConfirmed(false);
    }
  }, [subTab, branchContext?.selectedBranchId]);

  useEffect(() => {
    if (categoryFilter !== 'all' && !categories.includes(categoryFilter)) {
      setCategoryFilter('all');
    }
  }, [categories, categoryFilter]);

  // Sync missing item keys into counts map whenever items change
  useEffect(() => {
    setCountsByItemId((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const item of items) {
        if (next[item.id] === undefined) {
          next[item.id] = String(item.stockQty);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [items]);

  function resetCountsToBook() {
    const next: Record<string, string> = {};
    for (const item of items) {
      next[item.id] = String(item.stockQty);
    }
    setCountsByItemId(next);
    setStocktakeMsg(null);
  }

  const activeBusinessType = resolveBusinessType(shop.businessType);
  const untaggedItemsCount = useMemo(
    () => items.filter((item) => !item.businessType).length,
    [items],
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (activityFilter === 'current' && item.businessType !== activeBusinessType) {
        return false;
      }
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.category.includes(q) &&
        !(item.barcode || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (stockFilter === 'out' && item.stockQty > 0) return false;
      if (stockFilter === 'low' && item.stockQty > item.minStock) return false;
      return true;
    });
  }, [items, search, categoryFilter, stockFilter, activityFilter, activeBusinessType]);

  const inventoryCostValue = useMemo(
    () => items.reduce((acc, i) => acc + i.stockQty * i.buyPrice, 0),
    [items],
  );
  const inventoryRetailValue = useMemo(
    () => items.reduce((acc, i) => acc + i.stockQty * i.sellPrice, 0),
    [items],
  );

  const stocktakePreview = useMemo(() => {
    const q = stocktakeSearch.trim().toLowerCase();
    const allRows = items.map((item) => {
      const raw = countsByItemId[item.id];
      const countError = stockCountError(raw, item.name, item.unit);
      const parsed = raw === undefined ? NaN : parseNumberInput(raw);
      const actualQty = roundQty(
        countError ? item.stockQty : Math.max(0, parsed),
      );
      const diffQty = roundQty(actualQty - item.stockQty);
      const diffValue = roundMoney(diffQty * item.buyPrice);
      return { item, actualQty, diffQty, diffValue, countError };
    });

    const visibleRows = q
      ? allRows.filter(
          (r) =>
            r.item.name.toLowerCase().includes(q) || r.item.category.toLowerCase().includes(q),
        )
      : allRows;

    const changedCount = allRows.filter((r) => Math.abs(r.diffQty) > 0.0001).length;
    const invalidCount = allRows.filter((r) => r.countError).length;
    const totalDiffValue = roundMoney(allRows.reduce((acc, r) => acc + r.diffValue, 0));

    return { allRows, visibleRows, changedCount, totalDiffValue, invalidCount };
  }, [items, countsByItemId, stocktakeSearch]);

  const missingImageItems = useMemo(
    () => items.filter((item) => !item.imageUrl),
    [items],
  );

  const activeBatchesByItem = useMemo(() => {
    const map = new Map<string, StockBatch[]>();
    for (const b of batches) {
      if (b.qtyRemaining <= 0) continue;
      const list = map.get(b.itemId) || [];
      list.push(b);
      map.set(b.itemId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (!a.expiryDate && !b.expiryDate) return a.receivedDate.localeCompare(b.receivedDate);
        if (!a.expiryDate) return 1;
        if (!b.expiryDate) return -1;
        return a.expiryDate.localeCompare(b.expiryDate);
      });
    }
    return map;
  }, [batches]);

  const duplicateNameItem = useMemo(() => {
    const key = normalizeNameKey(name);
    if (!key) return null;
    return (
      items.find(
        (it) => it.id !== editingItem?.id && normalizeNameKey(it.name) === key,
      ) || null
    );
  }, [items, name, editingItem]);

  const duplicateBarcodeItem = useMemo(
    () => findDuplicateBarcodeItem(items, barcode, editingItem?.id),
    [items, barcode, editingItem],
  );

  const duplicateBarcodeGroups = useMemo(
    () => findDuplicateBarcodeGroups(items),
    [items],
  );

  const duplicateBarcodeKeySet = useMemo(
    () => new Set(duplicateBarcodeGroups.map((g) => g.key)),
    [duplicateBarcodeGroups],
  );

  function openNewModal() {
    if (!canEditItems) return;
    setEditingItem(null);
    setName('');
    setBarcode('');
    setCategory(businessCfg.defaultCategory);
    setIsCustomCategory(false);
    setCustomCategory('');
    setUnit(businessCfg.defaultUnit);
    setItemKind('عادي');
    setItemBusinessType(activeBusinessType);
    setTaxExempt(false);
    setShowInMenu(true);
    setBuyPrice('');
    setSellPrice('');
    setOpeningStock('0');
    setStockQty('0');
    setMinStock('5');
    setImageUrl('');
    setShowPresetPicker(false);
    setAiMatchNote(null);
    setActive(true);
    setFormError(null);
    setDuplicateNameConfirmedFor('');
    setModalOpen(true);
  }

  function openEditModal(item: FishItem) {
    if (!canEditItems) return;
    setEditingItem(item);
    setName(item.name);
    setBarcode(item.barcode || '');
    setCategory(item.category);
    setIsCustomCategory(false);
    setCustomCategory('');
    setUnit(item.unit);
    setItemKind(item.itemKind || 'عادي');
    setItemBusinessType(item.businessType || '');
    setTaxExempt(Boolean(item.taxExempt));
    setShowInMenu(item.showInMenu !== false);
    setBuyPrice(String(item.buyPrice));
    setSellPrice(String(item.sellPrice));
    setOfferPrice(item.offerPrice ? String(item.offerPrice) : '');
    setOfferStartsAt(item.offerStartsAt || '');
    setOfferEndsAt(item.offerEndsAt || '');
    setOpeningStock(String(item.openingStock ?? item.stockQty));
    setStockQty(String(item.stockQty));
    setMinStock(String(item.minStock));
    setImageUrl(item.imageUrl || '');
    setShowPresetPicker(false);
    setAiMatchNote(null);
    setActive(item.active);
    setFormError(null);
    setDuplicateNameConfirmedFor('');
    setModalOpen(true);
  }

  function handleExportItemsCsv() {
    if (!canExportItems) return;
    const headers = canViewCostProfit
      ? ['الاسم', 'الباركود', 'التصنيف', 'الوحدة', 'سعر الشراء', 'سعر البيع', 'الربح/وحدة', 'الرصيد الحالي', 'حد النقص']
      : ['الاسم', 'الباركود', 'التصنيف', 'الوحدة', 'سعر البيع', 'الرصيد الحالي', 'حد النقص'];
    const rows = filteredItems.map((it) =>
      canViewCostProfit
        ? [it.name, it.barcode || '', it.category, it.unit, it.buyPrice, it.sellPrice, roundMoney(it.sellPrice - it.buyPrice), it.stockQty, it.minStock]
        : [it.name, it.barcode || '', it.category, it.unit, it.sellPrice, it.stockQty, it.minStock],
    );
    exportCsv(`nashar-items-${todayDateStr()}.csv`, headers, rows);
  }

  async function handleSuggestSingleImage() {
    setFormError(null);
    setAiMatchNote(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('اكتب اسم الصنف أولاً ثم اضغط على اقتراح صورة بالـ AI.');
      return;
    }
    setAiSuggesting(true);
    try {
      const activeCat = isCustomCategory ? customCategory.trim() || businessCfg.defaultCategory : category;
      const results = await suggestItemImagesWithAI(
        [{ name: trimmedName, category: activeCat }],
        resolveBusinessType(shop.businessType),
      );
      const match = results[0];
      if (match) {
        setImageUrl(match.imageUrl);
        setAiMatchNote(`${match.reasonAr} (${match.presetLabel})`);
        setShowPresetPicker(false);
      }
    } catch (err) {
      setFormError(arabicErrorMessage(err, 'تعذر اقتراح الصورة بالذكاء الاصطناعي.'));
    } finally {
      setAiSuggesting(false);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    setAiMatchNote(null);
    try {
      const compressedDataUrl = await compressUploadedImageFile(file);
      setImageUrl(compressedDataUrl);
      setShowPresetPicker(false);
    } catch (err) {
      setFormError(arabicErrorMessage(err, 'تعذر تجهيز الصورة المرفوعة.'));
    }
  }

  async function handleBatchAssignAIImages() {
    if (!permissions.canEdit || items.length === 0) return;
    setBatchAiMsg(null);
    const targets = missingImageItems.length > 0 ? missingImageItems : items;
    setBatchAiLoading(true);
    try {
      const updates: Array<{ itemId: string; imageUrl: string }> = [];
      for (let i = 0; i < targets.length; i += 30) {
        const chunk = targets.slice(i, i + 30);
        const results = await suggestItemImagesWithAI(
          chunk.map((it) => ({ id: it.id, name: it.name, category: it.category })),
          resolveBusinessType(shop.businessType),
        );
        for (let idx = 0; idx < chunk.length; idx++) {
          const item = chunk[idx];
          const res = results.find((r) => r.id === item.id) || results[idx];
          if (res?.imageUrl) {
            updates.push({ itemId: item.id, imageUrl: res.imageUrl });
          }
        }
      }
      const savedCount = await batchUpdateItemImages(uid, updates, actor);
      setBatchAiMsg({
        type: 'success',
        text: `تم تعيين صور مشابهة بالذكاء الاصطناعي لـ ${savedCount} صنف بنجاح.`,
      });
    } catch (err) {
      setBatchAiMsg({
        type: 'error',
        text: arabicErrorMessage(err, 'تعذر تعيين الصور بالذكاء الاصطناعي.'),
      });
    } finally {
      setBatchAiLoading(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditItems) {
      setFormError('ليس لديك صلاحية إضافة أو تعديل الأصناف.');
      return;
    }
    setFormError(null);
    if (!name.trim()) {
      setFormError('يرجى إدخال اسم الصنف.');
      return;
    }
    const numericFields: Array<{ label: string; raw: string; max: number; price?: boolean }> = [
      ...(editingItem && !canViewCostProfit
        ? []
        : [{ label: 'سعر الشراء', raw: buyPrice, max: MAX_UNIT_PRICE, price: true }]),
      ...(editingItem && !canEditPrices
        ? []
        : [{ label: 'سعر البيع', raw: sellPrice, max: MAX_UNIT_PRICE, price: true }]),
      { label: 'رصيد أول المدة', raw: openingStock, max: MAX_STOCK_QTY },
      { label: 'الرصيد الحالي', raw: stockQty, max: MAX_STOCK_QTY },
      { label: 'حد النقص', raw: minStock, max: MAX_STOCK_QTY },
    ];
    for (const field of numericFields) {
      const value = field.raw.trim() === '' ? 0 : parseNumberInput(field.raw);
      if (!Number.isFinite(value)) {
        setFormError(`${field.label} يجب أن يكون رقماً صحيحاً صفراً أو أكبر.`);
        return;
      }
      if (value < 0) {
        setFormError(`${field.label} لا يمكن أن يكون سالباً؛ اكتب رقماً صفراً أو أكبر.`);
        return;
      }
      if (value > field.max) {
        setFormError(
          field.price
            ? `${field.label} كبير جداً (${formatMoney(value, shop.currency)}). الحد الأقصى لسعر الوحدة ${formatMoney(MAX_UNIT_PRICE, shop.currency)}؛ راجع الرقم قبل الحفظ.`
            : `${field.label} كبير جداً؛ راجع الرقم قبل الحفظ.`,
        );
        return;
      }
    }
    const parsedBuy =
      editingItem && !canViewCostProfit
        ? editingItem.buyPrice
        : buyPrice.trim() === ''
          ? 0
          : parseNumberInput(buyPrice);
    const parsedSell =
      editingItem && !canEditPrices
        ? editingItem.sellPrice
        : sellPrice.trim() === ''
          ? 0
          : parseNumberInput(sellPrice);
    const parsedOpening = openingStock.trim() === '' ? 0 : parseNumberInput(openingStock);
    const parsedStock = stockQty.trim() === '' ? 0 : parseNumberInput(stockQty);
    const parsedMin = minStock.trim() === '' ? 0 : parseNumberInput(minStock);

    const qtyChecks: Array<[string, number]> = [
      ['رصيد أول المدة', parsedOpening],
      ['الرصيد الحالي', parsedStock],
      ['حد النقص', parsedMin],
    ];
    for (const [label, val] of qtyChecks) {
      const unitErr = validateUnitQty(val, unit, label, { allowZero: true });
      if (unitErr) {
        setFormError(unitErr);
        return;
      }
    }

    if (duplicateBarcodeItem) {
      setFormError(duplicateBarcodeErrorMessage(barcode, duplicateBarcodeItem.name));
      return;
    }

    if (duplicateNameItem && duplicateNameConfirmedFor !== normalizeNameKey(name)) {
      setDuplicateNameConfirmedFor(normalizeNameKey(name));
      setFormError(
        `تنبيه: يوجد صنف مسجل بالفعل باسم "${duplicateNameItem.name}". إذا كنت تقصد صنفاً مختلفاً فعلاً فاضغط «حفظ الصنف» مرة أخرى للتأكيد، أو عدّل الاسم لتجنب التكرار.`,
      );
      return;
    }

    setSaving(true);
    try {
      await saveFishItem(
        uid,
        {
          id: editingItem?.id,
          name,
          barcode: barcode.trim().slice(0, SCHEMA_LIMITS.BARCODE_MAX),
          category: sanitizeCategory(
            isCustomCategory ? customCategory : category,
            businessCfg.defaultCategory,
          ),
          unit,
          buyPrice: parsedBuy,
          sellPrice: parsedSell,
          openingStock: parsedOpening,
          stockQty: parsedStock,
          minStock: parsedMin,
          imageUrl,
          active,
          itemKind,
          businessType: itemBusinessType || undefined,
          taxExempt,
          showInMenu,
          offerPrice: offerPrice.trim() === '' ? 0 : Math.max(0, parseNumberInput(offerPrice) || 0),
          offerStartsAt,
          offerEndsAt,
        },
        actor,
      );
      setModalOpen(false);
    } catch (err) {
      setFormError(arabicErrorMessage(err, 'تعذر حفظ الصنف.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStockAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!stockModalItem || !permissions.canStocktake) return;
    const branchState = evaluateLockedBranch(branchContext, adjustBranchId);
    if (!branchState.valid) {
      setStockAdjustError(branchState.errorMessage);
      return;
    }
    if (branchState.changed && !adjustBranchConfirmed) {
      setStockAdjustError(BRANCH_CHANGED_ERROR_MESSAGE);
      return;
    }
    const liveItem = items.find((it) => it.id === stockModalItem.id) || stockModalItem;
    const error = stockCountError(newStockInput, liveItem.name, liveItem.unit);
    if (error) {
      setStockAdjustError(error.replace('قبل اعتماد الجرد', 'قبل تحديث الرصيد').replace('خانة الجرد', 'خانة الرصيد'));
      return;
    }
    const qty = parseNumberInput(newStockInput);
    setStockAdjustError(null);
    setSaving(true);
    try {
      await adjustItemStock(uid, liveItem.id, qty, actor, { branchId: adjustBranchId });
      setStockModalItem(null);
      setAdjustBranchConfirmed(false);
      setQuickAdjustMsg(
        `تم تحديث رصيد «${liveItem.name}» إلى ${formatQty(qty)} ${liveItem.unit}${branchState.targetBranchName ? ` في فرع «${branchState.targetBranchName}»` : ''}.`,
      );
    } catch (err) {
      setStockAdjustError(arabicErrorMessage(err, 'تعذر تحديث رصيد المخزون. حاول مرة أخرى.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(itemId: string) {
    if (!permissions.canDelete) return;
    await deleteFishItem(uid, itemId, actor);
    setConfirmDeleteId(null);
  }

  async function handleCommitStocktake(e: React.FormEvent) {
    e.preventDefault();
    if (!permissions.canStocktake) return;
    setStocktakeMsg(null);
    if (items.length === 0) return;
    const branchState = evaluateLockedBranch(branchContext, stocktakeBranchId);
    if (!branchState.valid) {
      setStocktakeMsg({ type: 'error', text: branchState.errorMessage });
      return;
    }
    if (branchState.changed && !stocktakeBranchConfirmed) {
      setStocktakeMsg({ type: 'error', text: BRANCH_CHANGED_ERROR_MESSAGE });
      return;
    }
    if (!stocktakeDate || Number.isNaN(Date.parse(stocktakeDate))) {
      setStocktakeMsg({ type: 'error', text: 'يرجى اختيار تاريخ صحيح للجرد.' });
      return;
    }
    if (stocktakeDate > todayDateStr()) {
      setStocktakeMsg({
        type: 'error',
        text: 'لا يمكن اعتماد جرد بتاريخ مستقبلي. اختر تاريخ اليوم أو تاريخاً سابقاً.',
      });
      return;
    }
    const firstInvalid = stocktakePreview.allRows.find((r) => r.countError);
    if (firstInvalid?.countError) {
      setStocktakeMsg({
        type: 'error',
        text: `${firstInvalid.countError} يوجد ${stocktakePreview.invalidCount} خانة جرد غير صحيحة؛ صحّحها كلها قبل الاعتماد، ولن يُحفظ أي رصيد الآن.`,
      });
      return;
    }

    const linesToCommit = stocktakePreview.allRows.slice(0, SCHEMA_LIMITS.MAX_STOCKTAKE_LINES);
    setStocktakeSaving(true);
    try {
      await commitInventoryStocktake(
        uid,
        {
          type: stocktakeType,
          stocktakeDate,
          notes: stocktakeNotes,
          branchId: stocktakeBranchId,
          lines: linesToCommit.map((r) => ({
            itemId: r.item.id,
            actualQty: r.actualQty,
          })),
        },
        actor,
      );
      setStocktakeNotes('');
      setStocktakeBranchConfirmed(false);
      const branchLabel = branchState.targetBranchName ? ` في فرع «${branchState.targetBranchName}»` : '';
      setStocktakeMsg({
        type: 'success',
        text:
          stocktakeType === 'رصيد أول المدة'
            ? `تم اعتماد أرصدة أول المدة وتحديث كميات المخزون وتسجيل المحضر بنجاح${branchLabel}.`
            : `تم اعتماد الجرد الدوري وتحديث أرصدة المخزون وتسجيل محضر الفروقات بنجاح${branchLabel}.`,
      });
    } catch (err) {
      setStocktakeMsg({
        type: 'error',
        text: arabicErrorMessage(err, 'تعذر حفظ الجرد.'),
      });
    } finally {
      setStocktakeSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'catalog'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            الأصناف والأسعار والمخزون ({items.length})
          </button>
          {permissions.canStocktake && (
            <button
              type="button"
              onClick={() => {
                setSubTab('stocktake');
                setStocktakeMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                subTab === 'stocktake'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5 text-sky-700" />
              <span>جرد المخزون وأرصدة أول المدة</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'history'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5 text-slate-600" />
            <span>سجل عمليات الجرد ({stocktakes.length})</span>
          </button>
        </div>
      </div>

      {quickAdjustMsg && (
        <div
          role="status"
          className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center justify-between gap-2"
        >
          <span>{quickAdjustMsg}</span>
          <button
            type="button"
            onClick={() => setQuickAdjustMsg(null)}
            className="p-1 text-emerald-700 hover:bg-emerald-100 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className={`grid grid-cols-1 ${canViewCostProfit ? 'sm:grid-cols-3' : 'sm:grid-cols-1'} gap-4`}>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الأصناف المسجلة</div>
          <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
            {items.length} صنف
          </div>
        </div>
        {canViewCostProfit && (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">قيمة المخزون بسعر التكلفة</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
                {formatMoney(inventoryCostValue, shop.currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">القيمة البيعية المتوقعة للمخزون</div>
              <div className="font-mono text-xl font-bold text-sky-700 tabular-nums mt-1">
                {formatMoney(inventoryRetailValue, shop.currency)}
              </div>
            </div>
          </>
        )}
      </div>

      {subTab === 'catalog' && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث باسم الصنف أو التصنيف..."
                  className="w-full pr-9 pl-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { key: 'all', label: 'الكل' },
                      { key: 'low', label: 'مخزون منخفض' },
                      { key: 'out', label: 'نفد' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={stockFilter === tab.key}
                      onClick={() => setStockFilter(tab.key)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        stockFilter === tab.key
                          ? 'bg-sky-700 text-white shadow-sm ring-1 ring-sky-800'
                          : 'text-slate-700 hover:text-slate-900 hover:bg-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setActivityFilter('all')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      activityFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    كل الأصناف
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivityFilter('current')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      activityFilter === 'current'
                        ? 'bg-white text-sky-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    النشاط الحالي فقط
                  </button>
                </div>

                {canExportItems && items.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportItemsCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير CSV</span>
                  </button>
                )}

                {canEditItems && items.length > 0 && (
                  <button
                    type="button"
                    disabled={batchAiLoading}
                    onClick={handleBatchAssignAIImages}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {batchAiLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {batchAiLoading
                        ? 'جارٍ مطابقة الصور...'
                        : missingImageItems.length > 0
                          ? `صور مشابهة بالـ AI (${missingImageItems.length})`
                          : 'تحديث الصور بالـ AI'}
                    </span>
                  </button>
                )}

                {canEditItems && (
                  <button
                    type="button"
                    onClick={openNewModal}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>إضافة صنف جديد</span>
                  </button>
                )}
              </div>
            </div>

            {activityFilter === 'current' && (
              <div className="stock-filter-alert p-2.5 rounded-lg border border-sky-300 bg-sky-50 text-[11px] font-medium text-sky-950 flex flex-wrap items-center justify-between gap-2">
                <span>
                  يتم عرض الأصناف المرتبطة بنشاط <strong>{businessCfg.label}</strong> فقط
                  {untaggedItemsCount > 0
                    ? ` — يوجد ${untaggedItemsCount} صنف غير مصنّف بنشاط محدد ويمكنك رؤيته في «كل الأصناف».`
                    : '.'}
                </span>
                <button
                  type="button"
                  onClick={() => setActivityFilter('all')}
                  className="font-semibold text-sky-700 hover:underline cursor-pointer"
                >
                  عرض كل الأصناف
                </button>
              </div>
            )}

            {batchAiMsg && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                  batchAiMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                <span>{batchAiMsg.text}</span>
                <button
                  type="button"
                  onClick={() => setBatchAiMsg(null)}
                  className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {duplicateBarcodeGroups.length > 0 && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-rose-300 bg-rose-50 text-xs text-rose-950 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold text-rose-900">
                      يوجد {duplicateBarcodeGroups.length} باركود مكرر بين أصناف حالية — يجب تنظيفها لتجنب بيع الصنف الخطأ
                    </div>
                    <p className="text-[11px] text-rose-800">
                      لن يسمح النظام بحفظ أي باركود مكرر جديد، وتم إيقاف الإضافة التلقائية بالمسح للأصناف المكررة حتى يتم تعديلها.
                    </p>
                  </div>
                </div>
                <div className="space-y-1.5 pr-6">
                  {duplicateBarcodeGroups.map((group) => (
                    <div
                      key={group.key}
                      className="flex flex-wrap items-center gap-2 bg-white border border-rose-200 rounded-lg px-2.5 py-1.5"
                    >
                      <span
                        className="font-mono font-bold text-[11px] text-rose-800 bg-rose-100 px-1.5 py-0.5 rounded"
                        dir="ltr"
                      >
                        #{group.barcode}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {group.items.map((dupItem) => (
                          <span
                            key={dupItem.id}
                            className="inline-flex items-center gap-1.5 text-[11px] text-slate-800 bg-slate-50 border border-slate-200 rounded px-2 py-0.5"
                          >
                            <span className="font-semibold">{dupItem.name}</span>
                            {canEditItems && (
                              <button
                                type="button"
                                onClick={() => openEditModal(dupItem)}
                                className="text-sky-700 hover:text-sky-900 font-bold underline cursor-pointer"
                              >
                                تعديل
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  categoryFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                جميع التصنيفات
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    categoryFilter === cat
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredItems.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <Package className="w-10 h-10 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-900">لا توجد أصناف مطابقة</div>
                <p className="text-xs text-slate-500">
                  {businessCfg.emptyItemsHint}
                </p>
                {canEditItems && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={openNewModal}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>إضافة صنف</span>
                    </button>
                    {items.length === 0 && isWorkspaceEmpty && onSeedSampleData && (
                      <button
                        type="button"
                        disabled={seedingDemo}
                        onClick={async () => {
                          setSeedingDemo(true);
                          try {
                            await onSeedSampleData();
                          } finally {
                            setSeedingDemo(false);
                          }
                        }}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        <Database className="w-4 h-4" />
                        <span>
                          {seedingDemo
                            ? 'جارٍ التحميل...'
                            : `تحميل 8 أصناف بداية (${businessCfg.shortLabel})`}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">الصنف</th>
                      <th className="py-3 px-4 text-right font-semibold">التصنيف</th>
                      {canViewCostProfit && (
                        <th className="py-3 px-4 text-left font-semibold">سعر الشراء</th>
                      )}
                      <th className="py-3 px-4 text-left font-semibold">سعر البيع</th>
                      {canViewCostProfit && (
                        <th className="py-3 px-4 text-left font-semibold">الربح/وحدة</th>
                      )}
                      <th className="py-3 px-4 text-center font-semibold">أول المدة</th>
                      <th className="py-3 px-4 text-center font-semibold">الرصيد الحالي</th>
                      <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                      <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredItems.map((item) => {
                      const margin = item.sellPrice - item.buyPrice;
                      const isOut = item.stockQty <= 0;
                      const isLow = item.stockQty > 0 && item.stockQty <= item.minStock;
                      return (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              {item.imageUrl ? (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  referrerPolicy="no-referrer"
                                  className={`w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0 ${getItemImageObjectClass(item.imageUrl)}`}
                                />
                              ) : (
                                <div className="w-11 h-11 rounded-lg border border-dashed border-slate-200 bg-slate-50 flex items-center justify-center text-slate-300 shrink-0">
                                  <ImageIcon className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                  <span>{item.name}</span>
                                  {item.isDemo && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold whitespace-nowrap">
                                      تجريبي
                                    </span>
                                  )}
                                  {item.showInMenu === false && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold whitespace-nowrap">
                                      مخفي من القائمة
                                    </span>
                                  )}
                                  {item.taxExempt && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold whitespace-nowrap">
                                      معفى ضريبياً
                                    </span>
                                  )}
                                </div>
                                <div className="text-slate-500 mt-0.5">
                                  الوحدة: {formatUnitLabel(item.unit)}
                                  {item.itemKind && item.itemKind !== 'عادي' && (
                                    <span className="text-sky-700 font-medium">
                                      {' '}
                                      · {formatItemKindLabel(item.itemKind)}
                                    </span>
                                  )}
                                  {item.barcode && (
                                    <>
                                      <span className="font-mono text-[10px] text-slate-500 mr-1.5" dir="ltr">
                                        #{item.barcode}
                                      </span>
                                      {duplicateBarcodeKeySet.has(normalizeBarcodeKey(item.barcode)) && (
                                        <span className="inline-flex items-center gap-0.5 mr-1.5 px-1.5 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 text-[10px] font-bold whitespace-nowrap">
                                          <AlertTriangle className="w-2.5 h-2.5" />
                                          باركود مكرر
                                        </span>
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                            {item.category}
                          </td>
                          {canViewCostProfit && (
                            <td className="py-3 px-4 text-left font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatMoney(item.buyPrice, shop.currency)}
                            </td>
                          )}
                          <td className="py-3 px-4 text-left font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(item.sellPrice, shop.currency)}
                          </td>
                          {canViewCostProfit && (
                            <td
                              className={`py-3 px-4 text-left font-mono tabular-nums whitespace-nowrap ${
                                margin >= 0 ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {formatSignedMoney(margin, shop.currency)}
                            </td>
                          )}
                          <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {formatQty(item.openingStock ?? item.stockQty)} {item.unit}
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-bold tabular-nums whitespace-nowrap">
                            {formatQty(item.stockQty)} {item.unit}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {!item.active ? (
                              <span className="text-slate-500">موقوف</span>
                            ) : isOut ? (
                              <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>نفد المخزون</span>
                              </span>
                            ) : isLow ? (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>منخفض</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>متوفر</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                title="طباعة ملصق باركود"
                                onClick={() => setLabelItem(item)}
                                className="p-1.5 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
                              >
                                <Barcode className="w-4 h-4" />
                              </button>
                              {permissions.canStocktake && (
                                <button
                                  type="button"
                                  title="تسوية سريعة للرصيد"
                                  onClick={() => {
                                    setStockModalItem(item);
                                    setNewStockInput(String(item.stockQty));
                                    setStockAdjustError(null);
                                    setQuickAdjustMsg(null);
                                    setAdjustBranchId(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
                                    setAdjustBranchConfirmed(false);
                                  }}
                                  className="p-1.5 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
                                >
                                  <SlidersHorizontal className="w-4 h-4" />
                                </button>
                              )}
                              {canEditItems && (
                                <button
                                  type="button"
                                  title="تعديل الصنف والأسعار"
                                  onClick={() => openEditModal(item)}
                                  className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}
                              {permissions.canDelete &&
                                (confirmDeleteId === item.id ? (
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(item.id)}
                                    className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    تأكيد الحذف
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    title="حذف الصنف"
                                    onClick={() => setConfirmDeleteId(item.id)}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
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
        </>
      )}

      {subTab === 'stocktake' && (
        <form noValidate onSubmit={handleCommitStocktake} className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <BranchTargetBanner
              branchContext={branchContext}
              lockedBranchId={stocktakeBranchId}
              onKeepOriginalBranch={() => {
                setStocktakeBranchConfirmed(true);
                setStocktakeMsg(null);
              }}
              onConfirmSwitchBranch={(nextId) => {
                setStocktakeBranchId(nextId);
                setStocktakeBranchConfirmed(false);
                setStocktakeMsg(null);
              }}
            />
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نوع العملية
                  </label>
                  <select
                    value={stocktakeType}
                    onChange={(e) => setStocktakeType(e.target.value as StocktakeType)}
                    className="w-full px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="جرد دوري">جرد دوري للمخزون (مطابقة الفعلي)</option>
                    <option value="رصيد أول المدة">إدخال رصيد أول المدة للمخزون</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    تاريخ الجرد
                  </label>
                  <input
                    type="date"
                    required
                    max={todayDateStr()}
                    value={stocktakeDate}
                    onChange={(e) => setStocktakeDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs tabular-nums border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    ملاحظات المحضر
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.NOTES_MAX}
                    value={stocktakeNotes}
                    onChange={(e) => setStocktakeNotes(e.target.value)}
                    placeholder="مثال: جرد الثلاجة نهاية اليوم..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={resetCountsToBook}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>إرجاع للدفتري</span>
                </button>
                <button
                  type="submit"
                  disabled={stocktakeSaving || items.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <ClipboardCheck className="w-4 h-4" />
                  <span>
                    {stocktakeSaving
                      ? 'جارٍ الاعتماد...'
                      : stocktakeType === 'رصيد أول المدة'
                        ? 'اعتماد أرصدة أول المدة'
                        : 'اعتماد الجرد وتحديث المخزون'}
                  </span>
                </button>
              </div>
            </div>

            {stocktakeMsg && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  stocktakeMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {stocktakeMsg.text}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="relative max-w-sm w-full">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={stocktakeSearch}
                  onChange={(e) => setStocktakeSearch(e.target.value)}
                  placeholder="تصفية الأصناف في جدول الجرد..."
                  className="w-full pr-9 pl-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-4 text-xs tabular-nums">
                <span className="text-slate-600">
                  أصناف بها فروقات: <strong className="text-slate-900">{stocktakePreview.changedCount}</strong>
                </span>
                {stocktakePreview.invalidCount > 0 && (
                  <span role="alert" className="font-semibold text-red-700">
                    خانات جرد غير صحيحة: {stocktakePreview.invalidCount} — صحّحها قبل الاعتماد
                  </span>
                )}
                {canViewCostProfit && (
                  <span className="text-slate-600">
                    صافي فرق القيمة:{' '}
                    <strong
                      className={`font-mono ${
                        stocktakePreview.totalDiffValue > 0
                          ? 'text-emerald-700'
                          : stocktakePreview.totalDiffValue < 0
                            ? 'text-red-700'
                            : 'text-slate-900'
                      }`}
                    >
                      {formatSignedMoney(stocktakePreview.totalDiffValue, shop.currency)}
                    </strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {items.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                أضف الأصناف أولاً لتتمكن من إجراء الجرد أو إدخال أرصدة أول المدة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">الصنف</th>
                      <th className="py-3 px-4 text-center font-semibold">أول المدة السابق</th>
                      <th className="py-3 px-4 text-center font-semibold">الرصيد الدفتري</th>
                      <th className="py-3 px-4 text-center font-semibold">الوزن / الرصيد الفعلي</th>
                      <th className="py-3 px-4 text-center font-semibold">الفرق (كمية)</th>
                      {canViewCostProfit && (
                        <th className="py-3 px-4 text-left font-semibold">قيمة الفرق بالتكلفة</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stocktakePreview.visibleRows.map(({ item, diffQty, diffValue, countError }) => {
                      const itemBatches = activeBatchesByItem.get(item.id) || [];
                      return (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-slate-900">{item.name}</div>
                            <div className="text-slate-500">
                              {item.category} · {item.unit}
                            </div>
                            {itemBatches.length > 0 && (
                              <div className="mt-1.5 space-y-0.5 border-r-2 border-slate-200 pr-2">
                                {itemBatches.map((b) => (
                                  <div
                                    key={b.id}
                                    className="text-[10px] text-slate-600 tabular-nums whitespace-nowrap"
                                  >
                                    دفعة:{' '}
                                    <span className="font-mono font-semibold text-slate-800">
                                      {formatQty(b.qtyRemaining)} {b.unit}
                                    </span>
                                    {' · '}
                                    {b.expiryDate
                                      ? `صلاحية ${b.expiryDate}`
                                      : `استلام ${b.receivedDate}`}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-500">
                          {formatQty(item.openingStock ?? item.stockQty)}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono font-semibold tabular-nums text-slate-800">
                          {formatQty(item.stockQty)} {item.unit}
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <input
                            type="text"
                            inputMode={isWholeNumberUnit(item.unit) ? 'numeric' : 'decimal'}
                            step={isWholeNumberUnit(item.unit) ? '1' : '0.01'}
                            min="0"
                            value={countsByItemId[item.id] ?? String(item.stockQty)}
                            aria-invalid={Boolean(countError)}
                            onChange={(e) => {
                              setCountsByItemId((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }));
                              if (stocktakeMsg?.type === 'error') setStocktakeMsg(null);
                            }}
                            className={`w-28 mx-auto px-2.5 py-1.5 text-center font-mono font-bold tabular-nums border rounded-lg bg-white focus:outline-none focus:ring-2 ${
                              countError
                                ? 'border-red-500 bg-red-50 text-red-800 focus:ring-red-500'
                                : 'border-slate-300 focus:ring-sky-600'
                            }`}
                          />
                          {countError && (
                            <p role="alert" className="mt-1 text-[10px] font-semibold text-red-700 leading-snug">
                              {countError}
                            </p>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-center font-mono font-bold tabular-nums whitespace-nowrap ${
                            diffQty > 0
                              ? 'text-emerald-700'
                              : diffQty < 0
                                ? 'text-red-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {diffQty > 0 ? `+${formatQty(diffQty)}` : formatQty(diffQty)} {item.unit}
                        </td>
                        {canViewCostProfit && (
                          <td
                            className={`py-2.5 px-4 text-left font-mono font-bold tabular-nums whitespace-nowrap ${
                              diffValue > 0
                                ? 'text-emerald-700'
                                : diffValue < 0
                                  ? 'text-red-700'
                                  : 'text-slate-400'
                            }`}
                          >
                            {formatSignedMoney(diffValue, shop.currency)}
                          </td>
                        )}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </form>
      )}

      {subTab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {stocktakes.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <History className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">
                لا توجد عمليات جرد مسجلة بعد
              </div>
              <p className="text-xs text-slate-500">
                انتقل إلى تبويب «جرد المخزون وأرصدة أول المدة» لتسجيل أول عملية جرد.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                    <th className="py-3 px-4 text-right font-semibold">النوع</th>
                    <th className="py-3 px-4 text-center font-semibold">عدد الأصناف</th>
                    {canViewCostProfit && (
                      <th className="py-3 px-4 text-left font-semibold">قيمة الفروقات</th>
                    )}
                    <th className="py-3 px-4 text-right font-semibold">ملاحظات</th>
                    <th className="py-3 px-4 text-center font-semibold">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stocktakes.map((stk) => (
                    <tr key={stk.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 tabular-nums font-semibold text-slate-900">
                        {stk.stocktakeDate}
                      </td>
                      <td className="py-3 px-4 text-slate-700 font-medium">{stk.type}</td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums">
                        {stk.items.length} صنف
                      </td>
                      {canViewCostProfit && (
                        <td
                          className={`py-3 px-4 text-left font-mono font-bold tabular-nums whitespace-nowrap ${
                            stk.totalDiffValue > 0
                              ? 'text-emerald-700'
                              : stk.totalDiffValue < 0
                                ? 'text-red-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {formatSignedMoney(stk.totalDiffValue, shop.currency)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-slate-500">{stk.notes || '—'}</td>
                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => setDetailStocktake(stk)}
                          className="p-1.5 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
                          title="عرض محضر الجرد"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden my-auto max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="font-display font-bold text-slate-900">
                {editingItem ? 'تعديل الصنف والأسعار' : 'إضافة صنف جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form noValidate onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    اسم الصنف
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={SCHEMA_LIMITS.ITEM_NAME_MAX}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setDuplicateNameConfirmedFor('');
                    }}
                    placeholder={businessCfg.itemPlaceholder}
                    aria-invalid={Boolean(duplicateNameItem)}
                    className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                      duplicateNameItem
                        ? 'border-amber-500 bg-amber-50 focus:ring-amber-500'
                        : 'border-slate-200 focus:ring-sky-600'
                    }`}
                  />
                  {duplicateNameItem && (
                    <p role="alert" className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                      تنبيه: يوجد صنف مسجل بالفعل باسم «{duplicateNameItem.name}». عدّل الاسم لتجنب التكرار، أو اضغط «حفظ الصنف» ثم أكّد الحفظ مرة أخرى إذا كان صنفاً مختلفاً فعلاً.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    الباركود / كود الميزان (اختياري)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={SCHEMA_LIMITS.BARCODE_MAX}
                      value={barcode}
                      aria-invalid={Boolean(duplicateBarcodeItem)}
                      onChange={(e) => {
                        setBarcode(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      dir="ltr"
                      placeholder="مثال: 62212345 أو PLU: 00123"
                      className={`flex-1 px-3 py-2 text-sm font-mono border rounded-lg focus:outline-none focus:ring-2 ${
                        duplicateBarcodeItem
                          ? 'border-rose-500 bg-rose-50 text-rose-900 focus:ring-rose-500'
                          : 'border-slate-200 focus:ring-sky-600'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setBarcodeScannerOpen(true)}
                      title="مسح الباركود بالكاميرا"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Camera className="w-4 h-4" />
                      مسح بالكاميرا
                    </button>
                  </div>
                  {duplicateBarcodeItem && (
                    <p role="alert" className="mt-1.5 p-2 rounded-lg bg-rose-50 border border-rose-300 text-[11px] font-bold text-rose-800">
                      ممنوع الحفظ: هذا الباركود مسجل بالفعل للصنف «{duplicateBarcodeItem.name}». غيّر الباركود أو اتركه فارغاً.
                    </p>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    صورة الصنف (تطابق ذكي بالـ AI أو رفع صورة)
                  </span>
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setImageUrl('');
                        setAiMatchNote(null);
                      }}
                      className="text-[11px] font-semibold text-red-600 hover:text-red-700 cursor-pointer"
                    >
                      إزالة الصورة
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {imageUrl ? (
                    <img
                      src={imageUrl}
                      alt={name || 'صورة الصنف'}
                      referrerPolicy="no-referrer"
                      className={`w-18 h-18 rounded-xl object-cover border border-slate-200 shrink-0 ${getItemImageObjectClass(imageUrl)}`}
                    />
                  ) : (
                    <div className="w-18 h-18 rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-400 shrink-0">
                      <ImageIcon className="w-5 h-5" />
                      <span className="text-[10px] mt-1">بدون صورة</span>
                    </div>
                  )}

                  <div className="flex-1 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={aiSuggesting}
                      onClick={handleSuggestSingleImage}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {aiSuggesting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{aiSuggesting ? 'جارٍ البحث...' : 'صورة مشابهة بالـ AI'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowPresetPicker((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>معرض الصور</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>رفع صورة</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleFileSelect}
                      className="hidden"
                    />
                  </div>
                </div>

                {aiMatchNote && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px] text-indigo-800 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>{aiMatchNote}</span>
                  </div>
                )}

                {showPresetPicker && (
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200">
                    {orderedImagePresets.map((preset) => {
                      const selected = imageUrl === preset.url;
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => {
                            setImageUrl(preset.url);
                            setAiMatchNote(null);
                            setShowPresetPicker(false);
                          }}
                          className={`group text-right rounded-lg border overflow-hidden bg-white transition-all cursor-pointer ${
                            selected
                              ? 'border-sky-600 ring-2 ring-sky-600'
                              : 'border-slate-200 hover:border-sky-400'
                          }`}
                        >
                          <div className="relative h-16 w-full bg-slate-100 overflow-hidden">
                            <img
                              src={preset.url}
                              alt={preset.label}
                              referrerPolicy="no-referrer"
                              className={`w-full h-full object-cover ${preset.objectClass}`}
                            />
                            {selected && (
                              <div className="absolute top-1 left-1 w-4 h-4 rounded-full bg-sky-600 text-white flex items-center justify-center">
                                <Check className="w-2.5 h-2.5" />
                              </div>
                            )}
                          </div>
                          <div className="p-1.5">
                            <div className="text-[10px] font-bold text-slate-800 truncate">
                              {preset.label}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    التصنيف
                  </label>
                  <select
                    value={isCustomCategory ? CUSTOM_CATEGORY_SENTINEL : category}
                    onChange={(e) => {
                      if (e.target.value === CUSTOM_CATEGORY_SENTINEL) {
                        setIsCustomCategory(true);
                      } else {
                        setIsCustomCategory(false);
                        setCustomCategory('');
                        setCategory(e.target.value);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value={CUSTOM_CATEGORY_SENTINEL}>+ تصنيف مخصص...</option>
                  </select>
                  {isCustomCategory && (
                    <input
                      type="text"
                      maxLength={SCHEMA_LIMITS.CATEGORY_MAX}
                      value={customCategory}
                      onChange={(e) => setCustomCategory(e.target.value)}
                      placeholder="اكتب اسم التصنيف..."
                      className="mt-2 w-full px-3 py-1.5 text-xs border border-sky-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    وحدة البيع
                  </label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as FishUnit)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                  >
                    {FISH_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {formatUnitLabel(u)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    طبيعة الصنف
                  </label>
                  <select
                    value={itemKind}
                    onChange={(e) => setItemKind(e.target.value as ItemKind)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                  >
                    {ITEM_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {formatItemKindLabel(k)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  النشاط المرتبط بالصنف (اختياري)
                </label>
                <select
                  value={itemBusinessType}
                  onChange={(e) => setItemBusinessType(e.target.value as '' | BusinessType)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                >
                  <option value="">غير مصنّف (يظهر ضمن «كل الأصناف»)</option>
                  {BUSINESS_TYPE_LIST.map((cfg) => (
                    <option key={cfg.id} value={cfg.id}>
                      {cfg.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  يُستخدم هذا الوسم فقط عند تفعيل فلتر «النشاط الحالي فقط» ولا يؤثر على المخزون أو الفواتير.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {canViewCostProfit && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      سعر الشراء ({shop.currency})
                    </label>
                    <input
                      type="text" inputMode="decimal"
                      step="0.01"
                      min="0"
                      required
                      disabled={!canEditPrices}
                      value={buyPrice}
                      onChange={(e) => setBuyPrice(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                )}
                <div className={canViewCostProfit ? '' : 'col-span-2'}>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    سعر البيع ({shop.currency})
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="0.01"
                    min="0"
                    required
                    disabled={!canEditPrices}
                    value={sellPrice}
                    onChange={(e) => setSellPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">سعر العرض ({shop.currency})</label>
                  <input type="text" inputMode="decimal" disabled={!canEditPrices} value={offerPrice} onChange={(e) => setOfferPrice(e.target.value)} placeholder="بدون عرض" className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">العرض من</label>
                  <input type="date" disabled={!canEditPrices} value={offerStartsAt} onChange={(e) => setOfferStartsAt(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">العرض إلى</label>
                  <input type="date" disabled={!canEditPrices} value={offerEndsAt} onChange={(e) => setOfferEndsAt(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    رصيد أول المدة
                  </label>
                  <input
                    type="text"
                    inputMode={isWholeNumberUnit(unit) ? 'numeric' : 'decimal'}
                    step={isWholeNumberUnit(unit) ? '1' : '0.01'}
                    min="0"
                    required
                    value={openingStock}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOpeningStock(val);
                      if (!editingItem) setStockQty(val);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    الرصيد الحالي
                  </label>
                  <input
                    type="text"
                    inputMode={isWholeNumberUnit(unit) ? 'numeric' : 'decimal'}
                    step={isWholeNumberUnit(unit) ? '1' : '0.01'}
                    min="0"
                    required
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    حد النقص
                  </label>
                  <input
                    type="text"
                    inputMode={isWholeNumberUnit(unit) ? 'numeric' : 'decimal'}
                    step={isWholeNumberUnit(unit) ? '1' : '0.01'}
                    min="0"
                    required
                    value={minStock}
                    onChange={(e) => setMinStock(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(e) => setActive(e.target.checked)}
                      className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                    />
                    <span>متاح للبيع المباشر في نقطة البيع</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taxExempt}
                      onChange={(e) => setTaxExempt(e.target.checked)}
                      className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                    />
                    <span>معفى من الضريبة</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showInMenu}
                      onChange={(e) => setShowInMenu(e.target.checked)}
                      className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                    />
                    <span>إظهار في القائمة</span>
                  </label>
                </div>
                <p className="text-[11px] text-slate-500">
                  يتحكم خيار نقطة البيع في البيع المباشر فقط؛ ويظل الصنف ظاهراً ضمن المخزون والأصناف.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ الصنف'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {stockModalItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-slate-900 text-sm">
                تسوية سريعة لرصيد المخزون
              </h3>
              <button
                type="button"
                onClick={() => setStockModalItem(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form noValidate onSubmit={handleSaveStockAdjust} className="p-5 space-y-4">
              <BranchTargetBanner
                branchContext={branchContext}
                lockedBranchId={adjustBranchId}
                compact
                onKeepOriginalBranch={() => {
                  setAdjustBranchConfirmed(true);
                  setStockAdjustError(null);
                }}
                onConfirmSwitchBranch={(nextId) => {
                  setAdjustBranchId(nextId);
                  setAdjustBranchConfirmed(false);
                  setStockAdjustError(null);
                }}
              />
              <div className="text-xs text-slate-600">
                الصنف: <span className="font-bold text-slate-900">{stockModalItem.name}</span>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  الرصيد الفعلي الجديد ({stockModalItem.unit})
                </label>
                <input
                  type="text"
                  inputMode={isWholeNumberUnit(stockModalItem.unit) ? 'numeric' : 'decimal'}
                  step={isWholeNumberUnit(stockModalItem.unit) ? '1' : '0.01'}
                  min="0"
                  required
                  value={newStockInput}
                  aria-invalid={Boolean(stockAdjustError)}
                  onChange={(e) => {
                    setNewStockInput(e.target.value);
                    if (stockAdjustError) setStockAdjustError(null);
                  }}
                  className={`w-full px-3 py-2 text-sm font-mono tabular-nums border rounded-lg focus:outline-none focus:ring-2 ${
                    stockAdjustError
                      ? 'border-red-500 bg-red-50 text-red-800 focus:ring-red-500'
                      : 'border-slate-200 focus:ring-sky-600'
                  }`}
                />
                {stockAdjustError && (
                  <p role="alert" className="mt-1.5 text-[11px] font-semibold text-red-700">
                    {stockAdjustError}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStockModalItem(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  تحديث الرصيد
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailStocktake && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto print-modal-overlay"
          dir="rtl"
        >
          <div ref={stocktakePrintRef} className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden my-auto print-only">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 no-print">
              <h3 className="font-display font-bold text-slate-900 text-sm">
                محضر {detailStocktake.type} — {detailStocktake.stocktakeDate}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const opts = {
                      title: `محضر ${detailStocktake.type} — ${detailStocktake.stocktakeDate}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      shopAddress: shop.address,
                      paperMode: 'a4' as const,
                      fileName: `محضر-جرد-${detailStocktake.stocktakeDate}`,
                    };
                    printReportElement(stocktakePrintRef.current, {
                      ...opts,
                      onPrintFallbackNeeded: () => {
                        downloadPrintableHtml(stocktakePrintRef.current, opts);
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDetailStocktake(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div>
                  النوع: <strong>{detailStocktake.type}</strong>
                </div>
                <div>
                  التاريخ: <strong className="tabular-nums">{detailStocktake.stocktakeDate}</strong>
                </div>
                {canViewCostProfit && (
                  <div>
                    صافي الفروقات:{' '}
                    <strong className="font-mono tabular-nums">
                      {formatMoney(detailStocktake.totalDiffValue, shop.currency)}
                    </strong>
                  </div>
                )}
              </div>
              <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-3 text-right font-semibold">الصنف</th>
                      <th className="py-2 px-3 text-center font-semibold">الدفتري</th>
                      <th className="py-2 px-3 text-center font-semibold">الفعلي</th>
                      <th className="py-2 px-3 text-center font-semibold">الفرق</th>
                      {canViewCostProfit && (
                        <th className="py-2 px-3 text-left font-semibold">قيمة الفرق</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detailStocktake.items.map((line, idx) => (
                      <tr key={`${line.itemId}-${idx}`}>
                        <td className="py-2 px-3 font-medium text-slate-900">{line.itemName}</td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums">
                          {formatQty(line.bookQty)} {line.unit}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums font-bold">
                          {formatQty(line.actualQty)} {line.unit}
                        </td>
                        <td
                          className={`py-2 px-3 text-center font-mono tabular-nums font-bold ${
                            line.diffQty > 0
                              ? 'text-emerald-700'
                              : line.diffQty < 0
                                ? 'text-red-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {line.diffQty > 0 ? `+${formatQty(line.diffQty)}` : formatQty(line.diffQty)}
                        </td>
                        {canViewCostProfit && (
                          <td className="py-2 px-3 text-left font-mono tabular-nums">
                            {formatMoney(line.diffValue, shop.currency)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {barcodeScannerOpen && (
        <BarcodeScannerModal
          title="مسح باركود الصنف بالكاميرا"
          onClose={() => setBarcodeScannerOpen(false)}
          onDetected={(code) => {
            setBarcode(code.slice(0, SCHEMA_LIMITS.BARCODE_MAX));
            setBarcodeScannerOpen(false);
          }}
        />
      )}

      {labelItem && (
        <BarcodeLabelModal
          item={labelItem}
          shopName={shop.shopName}
          currency={shop.currency}
          onClose={() => setLabelItem(null)}
        />
      )}
    </div>
  );
}
