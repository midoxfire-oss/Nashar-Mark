import {
  Boxes,
  Gem,
  Home,
  Package,
  ShoppingBasket,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import {
  SCHEMA_LIMITS,
  type BusinessType,
  type FishUnit,
  type ItemKind,
  type StockMovementKind,
} from '../types/shop';

export const APP_BRAND_NAME = 'Nashar Group';
export const APP_BRAND_SUBTITLE = 'إدارة الأصناف ونقاط البيع';
export const CUSTOM_CATEGORY_SENTINEL = '__custom__';
export const ACTIVITY_SWITCH_NOTICE =
  'تبديل النشاط يغيّر الإعدادات والأمثلة فقط. الأصناف والبيانات الحالية تفضل موجودة.';

export function formatItemKindLabel(kind?: ItemKind | string | null): string {
  switch (kind) {
    case 'طبق بيع':
      return 'صنف بيع';
    case 'خام ومخزون':
      return 'صنف مخزون';
    default:
      return 'عادي';
  }
}

export function formatMovementKindLabel(kind?: StockMovementKind | string | null): string {
  if (kind === 'استهلاك وصفة') return 'صرف مخزون';
  return String(kind || '');
}

export function formatUnitLabel(unit?: FishUnit | string | null): string {
  if (unit === 'وجبة') return 'عبوة';
  return String(unit || '');
}

export interface SampleCatalogItem {
  name: string;
  category: string;
  unit: FishUnit;
  buyPrice: number;
  sellPrice: number;
  stockQty: number;
  minStock: number;
  imageUrl: string;
}

export interface BusinessTypeConfig {
  id: BusinessType;
  label: string;
  shortLabel: string;
  description: string;
  icon: LucideIcon;
  categories: string[];
  defaultCategory: string;
  defaultUnit: FishUnit;
  serviceFeeLabel: string;
  serviceFeeReceiptLabel: string;
  supplierFieldLabel: string;
  supplierMissingError: string;
  purchaseHeading: string;
  defaultSupplierName: string;
  purchaseCtaLabel: string;
  shopPlaceholder: string;
  itemPlaceholder: string;
  supplierPlaceholder: string;
  supplierWizardHint: string;
  clientPlaceholder: string;
  bothPartyPlaceholder: string;
  saleNotesPlaceholder: string;
  kitchenNotePlaceholder: string;
  recipeNotePlaceholder: string;
  quickPrepNotes: string[];
  dashboardItemsHint: string;
  emptyItemsHint: string;
  expensePresets: string[];
  expensePlaceholder: string;
  expenseSearchPlaceholder: string;
  preferredImageGroups: Array<'seafood' | 'meat' | 'poultry' | 'grills' | 'general'>;
}

const RETAIL_DEFAULT_CATEGORIES = [
  'إكسسوارات',
  'سوبر ماركت وبقالة',
  'مشروبات وعصائر',
  'ألبان ومبردات',
  'منظفات وعناية',
  'أدوات منزلية',
  'حلويات وسناكس',
  'مستلزمات أخرى',
];

const RETAIL_EXPENSE_PRESETS = [
  'أكياس وتغليف وشنط',
  'شحن ونقل بضاعة',
  'أجور عمال ومبيعات',
  'فاتورة كهرباء ومياه',
  'إيجار المحل',
];

const RETAIL_QUICK_NOTES = [
  'تغليف هدايا',
  'ضمان',
  'قطعة أصلية',
  'استبدال خلال 14 يوم',
  'عرض خاص',
  'توصيل سريع',
];

export const BUSINESS_TYPE_LIST: BusinessTypeConfig[] = [
  {
    id: 'general',
    label: 'سوبر ماركت وهايبر ماركت',
    shortLabel: 'هايبر ومتجر',
    description: 'متجر إكسسوارات أو سوبر ماركت أو هايبر ماركت أو نشاط تجاري متعدد الأصناف',
    icon: ShoppingBasket,
    categories: RETAIL_DEFAULT_CATEGORIES,
    defaultCategory: 'سوبر ماركت وبقالة',
    defaultUnit: 'قطعة',
    serviceFeeLabel: 'تغليف / خدمة',
    serviceFeeReceiptLabel: 'رسوم التغليف والخدمة',
    supplierFieldLabel: 'اسم المورد',
    supplierMissingError: 'يرجى إدخال اسم المورد.',
    purchaseHeading: 'أصناف فاتورة الشراء من المورد',
    defaultSupplierName: 'مورد بضاعة',
    purchaseCtaLabel: 'تسجيل فاتورة مشتريات',
    shopPlaceholder: 'مثال: هايبر نشار',
    itemPlaceholder: 'مثال: زيت طهي 1 لتر أو شاحن سريع أصلي',
    supplierPlaceholder: 'مثال: شركة المتحدة للتوزيع والتوريدات',
    supplierWizardHint: 'أضف أول مورد (توزيع جملة أو شركة توريدات)',
    clientPlaceholder: 'مثال: شركة الرواد / أ. محمد',
    bothPartyPlaceholder: 'مثال: تاجر / شركة توريدات وتوزيع',
    saleNotesPlaceholder: 'مثال: تغليف هدايا، فاتورة ضريبية، ضمان...',
    kitchenNotePlaceholder: 'ملاحظة على الفاتورة أو الصنف...',
    recipeNotePlaceholder: 'ملاحظات الصنف والتجهيز...',
    quickPrepNotes: RETAIL_QUICK_NOTES,
    dashboardItemsHint: 'أصناف ومنتجات البيع والمخزون والباركود',
    emptyItemsHint: 'أضف الأصناف والمنتجات وحدد أسعار الشراء والبيع ورصيد أول المدة والباركود.',
    expensePresets: RETAIL_EXPENSE_PRESETS,
    expensePlaceholder: 'مثال: أكياس وتغليف أو شحن بضاعة',
    expenseSearchPlaceholder: 'مثال: تغليف، شحن، كهرباء، إيجار، عمالة',
    preferredImageGroups: ['general'],
  },
  {
    id: 'seafood',
    label: 'إكسسوارات ومنتجات',
    shortLabel: 'إكسسوارات',
    description: 'محلات إكسسوارات الموبايل أو الهدايا أو الإكسسوارات المتنوعة',
    icon: Gem,
    categories: [
      'إكسسوارات موبايل',
      'سماعات وشواحن',
      'جرابات وحماية شاشة',
      'إكسسوارات حريمي ورجالي',
      'ساعات وهدايا',
      'مستلزمات أخرى',
    ],
    defaultCategory: 'إكسسوارات موبايل',
    defaultUnit: 'قطعة',
    serviceFeeLabel: 'تغليف / تركيب',
    serviceFeeReceiptLabel: 'خدمة التغليف والتركيب',
    supplierFieldLabel: 'اسم المورد',
    supplierMissingError: 'يرجى إدخال اسم المورد.',
    purchaseHeading: 'أصناف فاتورة الشراء من المورد',
    defaultSupplierName: 'مورد إكسسوارات',
    purchaseCtaLabel: 'تسجيل فاتورة مشتريات',
    shopPlaceholder: 'مثال: نشار للإكسسوارات',
    itemPlaceholder: 'مثال: جراب سيليكون أصلي أو شاحن سريع',
    supplierPlaceholder: 'مثال: شركة النور لتوريد الإكسسوارات',
    supplierWizardHint: 'أضف أول مورد (تاجر جملة أو مستورد)',
    clientPlaceholder: 'مثال: متجر الأفق / أ. محمد',
    bothPartyPlaceholder: 'مثال: تاجر / موزع إكسسوارات',
    saleNotesPlaceholder: 'مثال: تغليف هدايا، شامل الضمان...',
    kitchenNotePlaceholder: 'ملاحظة على الصنف أو الضمان...',
    recipeNotePlaceholder: 'ملاحظات الصنف...',
    quickPrepNotes: RETAIL_QUICK_NOTES,
    dashboardItemsHint: 'أصناف إكسسوارات ومنتجات بيع بالباركود',
    emptyItemsHint: 'أضف أصناف الإكسسوارات وحدد أسعار الشراء والبيع ورصيد المخزون والباركود.',
    expensePresets: RETAIL_EXPENSE_PRESETS,
    expensePlaceholder: 'مثال: علب هدايا وتغليف أو شحن بضاعة',
    expenseSearchPlaceholder: 'مثال: تغليف، شحن، كهرباء، إيجار، عمالة',
    preferredImageGroups: ['general'],
  },
  {
    id: 'meat',
    label: 'بقالة ومواد تموينية',
    shortLabel: 'بقالة وتموين',
    description: 'محلات البقالة والمواد التموينية والسلع اليومية',
    icon: Package,
    categories: [
      'بقوليات وأرز ومكرونة',
      'زيوت وسمن وسكر',
      'معلبات وصلصات',
      'توابل وعطارة',
      'شاي وقهوة',
      'مستلزمات أخرى',
    ],
    defaultCategory: 'بقوليات وأرز ومكرونة',
    defaultUnit: 'قطعة',
    serviceFeeLabel: 'تغليف / خدمة',
    serviceFeeReceiptLabel: 'رسوم التغليف والخدمة',
    supplierFieldLabel: 'اسم المورد',
    supplierMissingError: 'يرجى إدخال اسم المورد.',
    purchaseHeading: 'أصناف فاتورة الشراء من المورد',
    defaultSupplierName: 'مورد بقالة',
    purchaseCtaLabel: 'تسجيل فاتورة مشتريات',
    shopPlaceholder: 'مثال: أسواق نشار',
    itemPlaceholder: 'مثال: أرز مصري 1 كجم أو زجاجة زيت',
    supplierPlaceholder: 'مثال: شركة الخير للتوزيع',
    supplierWizardHint: 'أضف أول مورد (تاجر جملة أو شركة توزيع)',
    clientPlaceholder: 'مثال: عميل جملة / أ. أحمد',
    bothPartyPlaceholder: 'مثال: تاجر / شركة توريدات',
    saleNotesPlaceholder: 'مثال: تسليم كرتونة مغلقة، توصيل...',
    kitchenNotePlaceholder: 'ملاحظة على الفاتورة أو الصنف...',
    recipeNotePlaceholder: 'ملاحظات الصنف...',
    quickPrepNotes: RETAIL_QUICK_NOTES,
    dashboardItemsHint: 'أصناف البقالة والسلع والمخزون',
    emptyItemsHint: 'أضف الأصناف والسلع وحدد أسعار الشراء والبيع ورصيد أول المدة.',
    expensePresets: RETAIL_EXPENSE_PRESETS,
    expensePlaceholder: 'مثال: أكياس وتغليف أو شحن بضاعة',
    expenseSearchPlaceholder: 'مثال: أكياس، شحن، كهرباء، إيجار، عمالة',
    preferredImageGroups: ['general'],
  },
  {
    id: 'poultry',
    label: 'مبردات ومنتجات يومية',
    shortLabel: 'مبردات ومنتجات',
    description: 'أقسام الألبان والمبردات والمجمدات والمنتجات اليومية',
    icon: Boxes,
    categories: [
      'ألبان وأجبان',
      'مجمدات ومبردات',
      'مخبوزات ومعجنات',
      'عصائر ومشروبات',
      'حلويات وبسكويت',
      'مستلزمات أخرى',
    ],
    defaultCategory: 'ألبان وأجبان',
    defaultUnit: 'قطعة',
    serviceFeeLabel: 'تغليف / خدمة',
    serviceFeeReceiptLabel: 'رسوم التغليف والخدمة',
    supplierFieldLabel: 'اسم المورد',
    supplierMissingError: 'يرجى إدخال اسم المورد.',
    purchaseHeading: 'أصناف فاتورة الشراء من المورد',
    defaultSupplierName: 'مورد منتجات',
    purchaseCtaLabel: 'تسجيل فاتورة مشتريات',
    shopPlaceholder: 'مثال: ماركت نشار',
    itemPlaceholder: 'مثال: عبوة حليب 1 لتر أو جبن أبيض',
    supplierPlaceholder: 'مثال: شركة الوادي للتوزيع',
    supplierWizardHint: 'أضف أول مورد (موزع أو شركة منتجات)',
    clientPlaceholder: 'مثال: أ. كريم',
    bothPartyPlaceholder: 'مثال: تاجر / شركة توزيع',
    saleNotesPlaceholder: 'مثال: حفظ مبرد، تغليف منفصل...',
    kitchenNotePlaceholder: 'ملاحظة على الفاتورة أو الصنف...',
    recipeNotePlaceholder: 'ملاحظات الصنف...',
    quickPrepNotes: RETAIL_QUICK_NOTES,
    dashboardItemsHint: 'أصناف مبردة ومجمدة ومنتجات يومية',
    emptyItemsHint: 'أضف الأصناف والمنتجات وحدد أسعار الشراء والبيع وتواريخ الصلاحية.',
    expensePresets: RETAIL_EXPENSE_PRESETS,
    expensePlaceholder: 'مثال: أكياس تغليف أو شحن مبرد',
    expenseSearchPlaceholder: 'مثال: تغليف، شحن، كهرباء، إيجار، عمالة',
    preferredImageGroups: ['general'],
  },
  {
    id: 'grills',
    label: 'أدوات منزلية ومنوعة',
    shortLabel: 'أدوات منزلية',
    description: 'محلات الأدوات المنزلية والرفايع والبلاستيك ومستلزمات البيت',
    icon: Home,
    categories: [
      'أدوات منزلية',
      'بلاستيكيات وحافظات',
      'أواني ورفايع',
      'مستلزمات كهربائية',
      'هدايا وديكور',
      'مستلزمات أخرى',
    ],
    defaultCategory: 'أدوات منزلية',
    defaultUnit: 'قطعة',
    serviceFeeLabel: 'تغليف / خدمة',
    serviceFeeReceiptLabel: 'رسوم التغليف والخدمة',
    supplierFieldLabel: 'اسم المورد',
    supplierMissingError: 'يرجى إدخال اسم المورد.',
    purchaseHeading: 'أصناف فاتورة الشراء من المورد',
    defaultSupplierName: 'مورد أدوات منزلية',
    purchaseCtaLabel: 'تسجيل فاتورة مشتريات',
    shopPlaceholder: 'مثال: نشار للأدوات المنزلية',
    itemPlaceholder: 'مثال: طقم حافظات أو منظم منزلي',
    supplierPlaceholder: 'مثال: شركة الأندلس للتجارة',
    supplierWizardHint: 'أضف أول مورد (تاجر جملة أو مصنع)',
    clientPlaceholder: 'مثال: أ. طارق',
    bothPartyPlaceholder: 'مثال: تاجر / شركة توريدات',
    saleNotesPlaceholder: 'مثال: تغليف خاص، فحص قبل التسليم...',
    kitchenNotePlaceholder: 'ملاحظة على الفاتورة أو الصنف...',
    recipeNotePlaceholder: 'ملاحظات الصنف...',
    quickPrepNotes: RETAIL_QUICK_NOTES,
    dashboardItemsHint: 'أصناف وأدوات منزلية ومنتجات متنوعة',
    emptyItemsHint: 'أضف الأصناف والمنتجات وحدد أسعار الشراء والبيع ورصيد المخزون.',
    expensePresets: RETAIL_EXPENSE_PRESETS,
    expensePlaceholder: 'مثال: كراتين وتغليف أو شحن بضاعة',
    expenseSearchPlaceholder: 'مثال: تغليف، شحن، كهرباء، إيجار، عمالة',
    preferredImageGroups: ['general'],
  },
  {
    id: 'cafe',
    label: 'منظفات وعناية شخصية',
    shortLabel: 'عناية ومنظفات',
    description: 'محلات المنظفات ومستحضرات العناية الشخصية والورقيات',
    icon: Sparkles,
    categories: [
      'منظفات منزلية',
      'ورقيات ومناديل',
      'عناية شخصية',
      'معطرات ومطهرات',
      'مستلزمات أطفال',
      'مستلزمات أخرى',
    ],
    defaultCategory: 'منظفات منزلية',
    defaultUnit: 'قطعة',
    serviceFeeLabel: 'تغليف / خدمة',
    serviceFeeReceiptLabel: 'رسوم التغليف والخدمة',
    supplierFieldLabel: 'اسم المورد',
    supplierMissingError: 'يرجى إدخال اسم المورد.',
    purchaseHeading: 'أصناف فاتورة الشراء من المورد',
    defaultSupplierName: 'مورد منظفات وعناية',
    purchaseCtaLabel: 'تسجيل فاتورة مشتريات',
    shopPlaceholder: 'مثال: نشار للعناية والمنظفات',
    itemPlaceholder: 'مثال: مناديل سحب 550 منديل أو شامبو 400 مل',
    supplierPlaceholder: 'مثال: شركة النيل للتوزيع',
    supplierWizardHint: 'أضف أول مورد (توزيع أو مستحضرات)',
    clientPlaceholder: 'مثال: أ. سارة',
    bothPartyPlaceholder: 'مثال: تاجر / شركة توزيع',
    saleNotesPlaceholder: 'مثال: تغليف منفصل، عرض كمية...',
    kitchenNotePlaceholder: 'ملاحظة على الفاتورة أو الصنف...',
    recipeNotePlaceholder: 'ملاحظات الصنف...',
    quickPrepNotes: RETAIL_QUICK_NOTES,
    dashboardItemsHint: 'أصناف منظفات وورقيات وعناية شخصية',
    emptyItemsHint: 'أضف الأصناف والمنتجات وحدد أسعار الشراء والبيع ورصيد المخزون.',
    expensePresets: RETAIL_EXPENSE_PRESETS,
    expensePlaceholder: 'مثال: أكياس وتغليف أو شحن بضاعة',
    expenseSearchPlaceholder: 'مثال: تغليف، شحن، كهرباء، إيجار، عمالة',
    preferredImageGroups: ['general'],
  },
];

export const BUSINESS_TYPE_MAP: Record<BusinessType, BusinessTypeConfig> = {
  seafood: BUSINESS_TYPE_LIST[1],
  meat: BUSINESS_TYPE_LIST[2],
  poultry: BUSINESS_TYPE_LIST[3],
  grills: BUSINESS_TYPE_LIST[4],
  general: BUSINESS_TYPE_LIST[0],
  cafe: BUSINESS_TYPE_LIST[5],
};

export function isValidBusinessType(value: unknown): value is BusinessType {
  return typeof value === 'string' && value in BUSINESS_TYPE_MAP;
}

export function resolveBusinessType(value?: string | null): BusinessType {
  if (isValidBusinessType(value)) return value;
  return 'general';
}

export function getBusinessTypeConfig(value?: string | null): BusinessTypeConfig {
  return BUSINESS_TYPE_MAP[resolveBusinessType(value)];
}

export function sanitizeCategory(raw: unknown, fallback = 'أصناف أخرى'): string {
  const cleaned =
    typeof raw === 'string'
      ? raw.trim().replace(/\s+/g, ' ').slice(0, SCHEMA_LIMITS.CATEGORY_MAX)
      : '';
  return cleaned || fallback;
}

export function getCategoriesForBusiness(
  businessType?: string | null,
  existingItems?: Array<{ category?: string }>,
): string[] {
  const cfg = getBusinessTypeConfig(businessType);
  const seen = new Set<string>(cfg.categories);
  const out = [...cfg.categories];
  if (Array.isArray(existingItems)) {
    for (const item of existingItems) {
      const cat = typeof item.category === 'string' ? item.category.trim() : '';
      if (cat && !seen.has(cat)) {
        seen.add(cat);
        out.push(cat);
      }
    }
  }
  return out;
}

const RETAIL_SAMPLE_ITEMS: SampleCatalogItem[] = [
  { name: 'شاحن سريع 20 وات', category: 'إكسسوارات', unit: 'قطعة', buyPrice: 95, sellPrice: 145, stockQty: 30, minStock: 6, imageUrl: '' },
  { name: 'سماعة أذن لاسلكية', category: 'إكسسوارات', unit: 'قطعة', buyPrice: 180, sellPrice: 260, stockQty: 18, minStock: 4, imageUrl: '' },
  { name: 'أرز مصري 1 كجم', category: 'سوبر ماركت وبقالة', unit: 'قطعة', buyPrice: 32, sellPrice: 40, stockQty: 60, minStock: 15, imageUrl: '' },
  { name: 'زيت عباد شمس 800 مل', category: 'سوبر ماركت وبقالة', unit: 'قطعة', buyPrice: 65, sellPrice: 78, stockQty: 40, minStock: 10, imageUrl: '' },
  { name: 'حليب كامل الدسم 1 لتر', category: 'ألبان ومبردات', unit: 'قطعة', buyPrice: 38, sellPrice: 46, stockQty: 45, minStock: 12, imageUrl: '' },
  { name: 'مناديل سحب 550 منديل', category: 'منظفات وعناية', unit: 'قطعة', buyPrice: 24, sellPrice: 34, stockQty: 50, minStock: 10, imageUrl: '' },
  { name: 'طقم حافظات بلاستيك', category: 'أدوات منزلية', unit: 'قطعة', buyPrice: 75, sellPrice: 110, stockQty: 15, minStock: 4, imageUrl: '' },
  { name: 'عبوة عصير مانجو 1 لتر', category: 'مشروبات وعصائر', unit: 'قطعة', buyPrice: 26, sellPrice: 35, stockQty: 36, minStock: 8, imageUrl: '' },
];

export function getSampleItemsForBusiness(_businessType?: string | null): SampleCatalogItem[] {
  return RETAIL_SAMPLE_ITEMS;
}

/**
 * Toggles a quick note chip inside a comma-separated Arabic note string.
 */
export function togglePrepNote(current: string, chip: string, maxLen = 200): string {
  const cleanChip = chip.trim();
  if (!cleanChip) return current;
  const parts = current
    .split(/[،,]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const idx = parts.indexOf(cleanChip);
  if (idx >= 0) {
    parts.splice(idx, 1);
  } else {
    parts.push(cleanChip);
  }
  return parts.join('، ').slice(0, maxLen);
}
