import { Timestamp } from 'firebase/firestore';

export type BusinessType = 'seafood' | 'meat' | 'poultry' | 'grills' | 'general' | 'cafe';

export const BUSINESS_TYPES: BusinessType[] = ['seafood', 'meat', 'poultry', 'grills', 'general', 'cafe'];

export type FishCategory = string;

export const FISH_CATEGORIES: string[] = [
  'أسماك نيلية',
  'أسماك بحرية',
  'جمبري وقشريات',
  'فيليه ومجهز',
  'أطباق ومشويات',
  'مقبلات وسلطات',
  'مشروبات',
  'خامات ومكونات',
  'مأكولات أخرى',
];

export type FishUnit = 'كجم' | 'جم' | 'لتر' | 'مل' | 'صندوق' | 'قطعة' | 'وجبة';

export const FISH_UNITS: FishUnit[] = ['كجم', 'جم', 'لتر', 'مل', 'صندوق', 'قطعة', 'وجبة'];

export type ItemKind = 'عادي' | 'طبق بيع' | 'خام ومخزون';

export const ITEM_KINDS: ItemKind[] = ['عادي', 'طبق بيع', 'خام ومخزون'];

export type MarketCode = 'EG' | 'SA' | 'OTHER';

export type FoodCostMethod = 'lastPurchase' | 'weightedAvg';

export type PaymentMethod = 'نقدي' | 'تحويل بنكي' | 'آجل';

export const PAYMENT_METHODS: PaymentMethod[] = ['نقدي', 'تحويل بنكي', 'آجل'];

export type InvoiceStatus = 'مكتملة' | 'آجل' | 'ملغاة';

export type PartyType = 'عميل' | 'مورد' | 'عميل ومورد';

export const PARTY_TYPES: PartyType[] = ['عميل', 'مورد', 'عميل ومورد'];

export type AccountClassification = 'نقدي' | 'آجل' | 'مختلط';

export const ACCOUNT_CLASSIFICATIONS: AccountClassification[] = ['نقدي', 'آجل', 'مختلط'];

export type StocktakeType = 'جرد دوري' | 'رصيد أول المدة';

export type TreasuryType = 'وارد' | 'منصرف';

export type TreasuryCategory =
  | 'مبيعات'
  | 'مشتريات'
  | 'تحصيل آجل'
  | 'سداد مورد'
  | 'مصروف تشغيل'
  | 'رأس مال'
  | 'مسحوبات'
  | 'استرداد';

export const MANUAL_INFLOW_CATEGORIES: TreasuryCategory[] = ['رأس مال', 'تحصيل آجل'];
export const MANUAL_OUTFLOW_CATEGORIES: TreasuryCategory[] = [
  'مصروف تشغيل',
  'سداد مورد',
  'مسحوبات',
];

export const CURRENCIES = [
  { code: 'ج.م', label: 'جنيه مصري (ج.م)' },
  { code: 'ر.س', label: 'ريال سعودي (ر.س)' },
  { code: 'د.إ', label: 'درهم إماراتي (د.إ)' },
  { code: 'د.ك', label: 'دينار كويتي (د.ك)' },
  { code: 'د.أ', label: 'دينار أردني (د.أ)' },
];

export const SCHEMA_LIMITS = {
  SHOP_NAME_MAX: 100,
  CURRENCY_MAX: 12,
  PHONE_MAX: 30,
  ADDRESS_MAX: 150,
  INVOICE_FOOTER_MESSAGE_MAX: 120,
  TAX_REG_MAX: 40,
  ITEM_NAME_MAX: 100,
  CATEGORY_MAX: 40,
  ITEM_IMAGE_URL_MAX: 45000,
  PARTY_NAME_MAX: 100,
  STAFF_NAME_MAX: 80,
  AUDIT_LABEL_MAX: 120,
  AUDIT_DETAILS_MAX: 400,
  NOTES_MAX: 300,
  TX_DESC_MAX: 200,
  BARCODE_MAX: 64,
  OVERRIDE_REASON_MAX: 200,
  MAX_INVOICE_LINES: 30,
  MAX_STOCKTAKE_LINES: 200,
  MAX_RECIPE_INGREDIENTS: 40,
  MAX_RECIPE_SIZES: 10,
  MAX_ORDER_LINES: 50,
  MAX_PUBLIC_MENU_ITEMS: 300,
} as const;

// Shop logo: small data-URL image only (same size cap as item images), so it
// fits local storage, the cloud shop doc and backups without extra storage.
export function sanitizeShopLogoUrl(v: unknown): string {
  if (typeof v !== 'string' || v.length > SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX) return '';
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '';
}

export const DEFAULT_INVOICE_FOOTER_MESSAGE = 'شكراً لتعاملكم معنا';

export function sanitizeInvoiceFooterMessage(v: unknown): string {
  return typeof v === 'string' ? v.trim().slice(0, SCHEMA_LIMITS.INVOICE_FOOTER_MESSAGE_MAX) : '';
}

export type PrintPaperSize = '80mm' | '58mm' | 'a4';

export type StaffRole = 'مدير' | 'كاشير' | 'أمين مخزن' | 'محاسب' | 'مخصص';

export const STAFF_ROLES: StaffRole[] = ['مدير', 'كاشير', 'أمين مخزن', 'محاسب', 'مخصص'];

export interface StaffPermissions {
  // Legacy coarse flags (kept synchronized for backward compatibility)
  canEdit: boolean;
  canDelete: boolean;
  canCancelInvoices: boolean;
  canStocktake: boolean;
  canAccessTreasury: boolean;
  canViewReports: boolean;
  canManageSettings: boolean;

  // Granular section permissions (optional on legacy stored docs; resolved by getEffectivePermissions)
  canViewDashboard?: boolean;
  canViewDashboardBalances?: boolean;
  canViewSales?: boolean;
  canEditSales?: boolean;
  canExportSales?: boolean;
  canViewTables?: boolean;
  canViewTreasury?: boolean;
  canEditTreasury?: boolean;
  canExportTreasury?: boolean;
  canViewCustomers?: boolean;
  canEditCustomers?: boolean;
  canExportCustomers?: boolean;
  canViewSuppliers?: boolean;
  canEditSuppliers?: boolean;
  canExportSuppliers?: boolean;
  canViewItems?: boolean;
  canEditItems?: boolean;
  canEditPrices?: boolean;
  canViewCostProfit?: boolean;
  canExportItems?: boolean;
  canViewPurchases?: boolean;
  canEditPurchases?: boolean;
  canExportPurchases?: boolean;
  canViewReportsSection?: boolean;
  canExportReports?: boolean;
  canViewAuditLog?: boolean;
  canExportAuditLog?: boolean;
  canBackupRestore?: boolean;
  canManageStaff?: boolean;
  canManageLicenses?: boolean;
  canClosePeriod?: boolean;
  canManageShifts?: boolean;
  canChangeBusinessType?: boolean;
  canPublishMenu?: boolean;
  canViewAllBranches?: boolean;
  canManageBranches?: boolean;
  canViewOtherBranchesStock?: boolean;
  maxDiscountPercent?: number;
}

export interface StaffUser {
  id: string;
  ownerId: string;
  name: string;
  role: StaffRole;
  pinHash: string;
  hasPin: boolean;
  active: boolean;
  isOwnerAdmin: boolean;
  assignedBranchId?: string;
  permissions: StaffPermissions;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type AuditActionType =
  | 'تعديل'
  | 'حذف'
  | 'إلغاء'
  | 'تسوية مخزون'
  | 'إقفال فترة'
  | 'فك إقفال فترة'
  | 'إعادة ضبط المصنع'
  | 'محاولة دخول خاطئة'
  | 'بيانات تجريبية'
  | 'إضافة دفعة'
  | 'إتلاف مخزون'
  | 'فتح وردية'
  | 'إقفال وردية'
  | 'استعادة نسخة احتياطية'
  | 'تجاوز خصم/سعر'
  | 'إدارة التراخيص';

export type AuditEntityType =
  | 'فاتورة مبيعات'
  | 'فاتورة مشتريات'
  | 'صنف'
  | 'عميل/مورد'
  | 'جرد ومخزون'
  | 'إقفال فترة'
  | 'النظام'
  | 'مستخدم'
  | 'وصفة'
  | 'دفعة مخزون'
  | 'وردية'
  | 'طاولة/طلب'
  | 'ترخيص/كود';

export interface AuditActor {
  id: string;
  name: string;
  role: string;
}

export interface AuditLogEntry {
  id: string;
  ownerId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: AuditActionType;
  entityType: AuditEntityType;
  entityId: string;
  entityLabel: string;
  details: string;
  eventDate: string;
  branchId?: string;
  createdAt?: Timestamp;
}

export interface ShopProfile {
  ownerId: string;
  shopName: string;
  currency: string;
  phone: string;
  address: string;
  nextSaleSeq: number;
  nextPurchaseSeq: number;
  idleLockMinutes?: number;
  onboardingCompleted?: boolean;
  businessType?: BusinessType;
  market?: MarketCode;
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
  showMenuQrOnInvoice?: boolean; // absent = shown when menu published
  invoiceFooterMessage?: string; // empty/absent = default thank-you line
  supportPhone?: string; // legacy per-shop support number — ignored; central owner number (GET /api/support-contact) is used instead
  deliveryPlatforms?: { name: string; commissionPercent: number; commissionType?: 'percent' | 'fixed'; commissionFixedAmount?: number }[];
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
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FishItem {
  id: string;
  ownerId: string;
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
  isDemo?: boolean;
  itemKind?: ItemKind;
  taxExempt?: boolean;
  showInMenu?: boolean; // absent = shown (existing items stay in menu)
  offerPrice?: number; // scheduled offer, 0/absent = none
  offerStartsAt?: string; // YYYY-MM-DD
  offerEndsAt?: string;
  businessType?: BusinessType;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PartyAccount {
  id: string;
  ownerId: string;
  name: string;
  phone: string;
  type: PartyType;
  accountType: AccountClassification;
  openingBalance: number;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StocktakeLineItem {
  itemId: string;
  itemName: string;
  unit: FishUnit;
  bookQty: number;
  actualQty: number;
  diffQty: number;
  unitCost: number;
  diffValue: number;
}

export interface StocktakeRecord {
  id: string;
  ownerId: string;
  stocktakeDate: string;
  type: StocktakeType;
  items: StocktakeLineItem[];
  totalDiffValue: number;
  notes: string;
  branchId?: string;
  createdAt?: Timestamp;
}

export type OrderType = 'صالة' | 'سفري' | 'توصيل' | 'مباشر';

export const ORDER_TYPES: OrderType[] = ['صالة', 'سفري', 'توصيل', 'مباشر'];

export interface SaleLineItem {
  itemId: string;
  itemName: string;
  unit: FishUnit;
  qty: number;
  unitPrice: number;
  costPrice: number;
  lineTotal: number;
  sizeName?: string;
  sizeMultiplier?: number;
  taxExempt?: boolean;
  skipStock?: boolean;
  /** On a return document: index of the returned line in the original invoice. */
  originalLineIndex?: number;
  grossWeight?: number;
  tareWeight?: number;
  netWeight?: number;
  cleaningYieldPercent?: number;
}

export interface SaleInvoice {
  id: string;
  ownerId: string;
  invoiceNumber: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  items: SaleLineItem[];
  subtotal: number;
  serviceFee: number;
  discount: number;
  total: number;
  totalCost: number;
  paidAmount: number;
  paymentMethod: PaymentMethod;
  status: InvoiceStatus;
  notes: string;
  invoiceDate: string;
  branchId?: string;
  shiftId?: string;
  /** Explicit marker: sale recorded with no shift (not in any shift totals). */
  noShift?: boolean;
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
  /** Commission applied to close a deferred invoice (never entered bank/cash). */
  platformCommissionSettled?: number;
  currency?: string;
  market?: MarketCode;
  sellerName?: string;
  sellerPhone?: string;
  sellerAddress?: string;
  sellerTaxNumber?: string;
  cashierName?: string;
  /** Return document (مرتجع مبيعات SR-####): amounts are negative so every
   *  existing total/balance/report nets against the original invoice. */
  isReturn?: boolean;
  originalInvoiceId?: string;
  originalInvoiceNumber?: string;
  overrideReason?: string;
  approvedByName?: string;
  createdIso?: string;
  etaStatus?: 'pending' | 'submitted' | 'valid' | 'invalid' | 'rejected' | 'error';
  etaUuid?: string;
  etaSubmissionId?: string;
  etaLongId?: string;
  etaSubmittedAt?: string;
  etaResponseMessage?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PurchaseLineItem {
  itemId: string;
  itemName: string;
  unit: FishUnit;
  qty: number;
  unitCost: number;
  lineTotal: number;
  expiryDate?: string;
  /** On a return document: index of the returned line in the original invoice. */
  originalLineIndex?: number;
}

export interface PurchaseInvoice {
  id: string;
  ownerId: string;
  invoiceNumber: string;
  supplierId?: string;
  supplierName: string;
  supplierPhone: string;
  items: PurchaseLineItem[];
  total: number;
  paidAmount: number;
  paymentMethod: PaymentMethod;
  status: InvoiceStatus;
  notes: string;
  invoiceDate: string;
  branchId?: string;
  subtotalBeforeTax?: number;
  taxAmount?: number;
  taxRate?: number;
  taxInclusive?: boolean;
  currency?: string;
  market?: MarketCode;
  /** Return document (مرتجع مشتريات PR-####): amounts are negative so every
   *  existing total/balance/report nets against the original invoice. */
  isReturn?: boolean;
  originalInvoiceId?: string;
  originalInvoiceNumber?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TreasuryTransaction {
  id: string;
  ownerId: string;
  type: TreasuryType;
  category: TreasuryCategory;
  amount: number;
  description: string;
  referenceType: 'sale' | 'purchase' | 'party' | 'manual';
  referenceId: string;
  txDate: string;
  branchId?: string;
  isDemo?: boolean;
  shiftId?: string;
  currency?: string;
  /** طريقة الدفع: تحويل بنكي لا يدخل درج النقدية */
  paymentMethod?: string;
  /** الجزء الموزع على فواتير مفتوحة عند التسوية (لا يُحسب مرتين) */
  allocatedAmount?: number;
  allocations?: { invoiceId: string; amount: number }[];
  createdAt?: Timestamp;
  /** وقت إنشاء الحركة الأصلي بالمللي ثانية، يُحفظ عبر النسخ الاحتياطي لثبات ترتيب الرصيد الجاري */
  createdAtMs?: number;
}

export type ChequeDirection = 'وارد' | 'صادر';

export type ChequeStatus = 'قيد التحصيل' | 'تم التحصيل' | 'مرتد' | 'ملغي';

export const CHEQUE_STATUSES: ChequeStatus[] = ['قيد التحصيل', 'تم التحصيل', 'مرتد', 'ملغي'];

/**
 * Cheque register record (شيك وارد من عميل / صادر لمورد).
 * A pending cheque moves NO money: it is only a promise with a due date.
 * Clearing creates exactly one bank treasury movement (deterministic id
 * chqtx-<id>); bouncing after clearing creates its reversal. The voucher
 * number is the سند قبض (RV-####) for incoming and سند دفع (PV-####) for
 * outgoing cheques.
 */
export interface ChequeRecord {
  id: string;
  ownerId: string;
  branchId?: string;
  direction: ChequeDirection;
  voucherNumber: string;
  amount: number;
  currency: string;
  bankName: string;
  chequeNumber: string;
  partyId?: string;
  partyName: string;
  issueDate: string;
  dueDate: string;
  status: ChequeStatus;
  notes: string;
  /** Optional cheque photo, compressed client-side data URL (size-capped). */
  photoUrl?: string;
  clearedDate?: string;
  treasuryTxId?: string;
  reversalTxId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ClosingRecord {
  id: string;
  ownerId: string;
  fromDate: string;
  toDate: string;
  salesCount: number;
  cancelledSalesCount: number;
  salesRevenue: number;
  salesRevenueExclTax?: number;
  salesTaxTotal?: number;
  purchasesTaxTotal?: number;
  vatPayable?: number;
  salesCogs: number;
  grossProfit: number;
  operatingExpenses: number;
  netProfit: number;
  purchasesCount: number;
  purchasesTotal: number;
  treasuryIn: number;
  treasuryOut: number;
  carriedTreasuryBalance: number;
  openCreditSalesKept: number;
  openCreditPurchasesKept: number;
  purgedRecordsCount: number;
  freedBytes: number;
  purgeArchivedRecords: boolean;
  notes: string;
  closedByName: string;
  branchId?: string;
  isUnlocked?: boolean;
  unlockedByName?: string;
  unlockedAt?: Timestamp;
  createdAt?: Timestamp;
}

// ---------- Restaurant Phase 1: Recipes & Food Cost ----------
export interface RecipeIngredient {
  ingredientItemId: string;
  ingredientName: string;
  qty: number;
  unit: FishUnit;
  wastePercent: number;
}

export interface DishSizeOption {
  id: string;
  name: string;
  multiplier: number;
  sellPrice: number;
  customIngredients?: RecipeIngredient[];
}

export interface DishRecipe {
  id: string;
  ownerId: string;
  dishItemId: string;
  dishName: string;
  baseQty: number;
  ingredients: RecipeIngredient[];
  sizes: DishSizeOption[];
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ---------- Restaurant Phase 2: Batches & Expiry (FEFO) ----------
export interface StockBatch {
  id: string;
  ownerId: string;
  itemId: string;
  itemName: string;
  unit: FishUnit;
  qtyInitial: number;
  qtyRemaining: number;
  unitCost: number;
  receivedDate: string;
  expiryDate: string;
  purchaseId: string;
  notes: string;
  branchId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type StockMovementKind =
  | 'شراء'
  | 'بيع'
  | 'استهلاك وصفة'
  | 'إتلاف'
  | 'تسوية'
  | 'إلغاء بيع';

export interface StockMovement {
  id: string;
  ownerId: string;
  itemId: string;
  itemName: string;
  unit: FishUnit;
  kind: StockMovementKind;
  qtyDelta: number;
  unitCost: number;
  totalCost: number;
  batchId: string;
  referenceId: string;
  reason: string;
  movementDate: string;
  actorName: string;
  branchId?: string;
  createdAt?: Timestamp;
}

// ---------- Restaurant Phase 3: Shifts & Cashier Close ----------
export type ShiftStatus = 'مفتوحة' | 'مغلقة';

export interface CashierShift {
  id: string;
  ownerId: string;
  registerName: string;
  openedById: string;
  openedByName: string;
  openedAtIso: string;
  openingFloat: number;
  status: ShiftStatus;
  closedByName: string;
  closedAtIso: string;
  expectedCash: number;
  countedCash: number;
  variance: number;
  varianceReason: string;
  salesCount: number;
  cashSalesTotal: number;
  bankSalesTotal: number;
  creditSalesTotal: number;
  totalSales: number;
  totalTax: number;
  totalDiscounts: number;
  cashInOther: number;
  cashOutOther: number;
  // Bank totals at close; optional: absent on shifts closed before these
  // existed / restored from old backups. Absent != 0, never invent.
  bankInOther?: number;
  bankOutOther?: number;
  expectedBank?: number;
  shiftDate: string;
  branchId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ---------- Restaurant Phase 4 & 5: Tables, Orders & KDS ----------
export type TableStatus = 'فارغة' | 'مشغولة' | 'طلب جاهز' | 'طلب الحساب';

export const TABLE_STATUSES: TableStatus[] = ['فارغة', 'مشغولة', 'طلب جاهز', 'طلب الحساب'];

export interface RestaurantTable {
  id: string;
  ownerId: string;
  name: string;
  section: string;
  seats: number;
  status: TableStatus;
  activeOrderId: string;
  sortOrder: number;
  branchId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type KitchenStatus = 'جديد' | 'قيد التحضير' | 'جاهز' | 'تم التسليم';

export type OrderStatus = 'مفتوح' | 'معلق' | 'مكتمل' | 'ملغي';

export type DriverStatus = '' | 'قيد التجهيز' | 'مع السائق' | 'تم التوصيل';

export const DRIVER_STATUSES: Exclude<DriverStatus, ''>[] = [
  'قيد التجهيز',
  'مع السائق',
  'تم التوصيل',
];

export interface OrderLineItem {
  lineId: string;
  itemId: string;
  itemName: string;
  unit: FishUnit;
  qty: number;
  unitPrice: number;
  sizeName?: string;
  sizeMultiplier?: number;
  kitchenNote: string;
  roundNumber: number;
  sentToKitchen: boolean;
  kitchenStatus: KitchenStatus;
  grossWeight?: number;
  tareWeight?: number;
  netWeight?: number;
  cleaningYieldPercent?: number;
}

export interface RestaurantOrder {
  id: string;
  ownerId: string;
  orderNumber: string;
  orderType: OrderType;
  tableId: string;
  tableName: string;
  status: OrderStatus;
  kitchenStatus: KitchenStatus;
  lines: OrderLineItem[];
  discount: number;
  serviceFee: number;
  deliveryFee: number;
  deliveryPlatformName?: string;
  deliveryCommissionPercent?: number;
  deliveryCommissionType?: 'percent' | 'fixed';
  deliveryCommissionFixedAmount?: number;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  driverName: string;
  driverStatus: DriverStatus;
  notes: string;
  openedAtIso: string;
  updatedAtIso: string;
  currentRound: number;
  saleId: string;
  shiftId: string;
  branchId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ---------- Restaurant Phase 7: Delivery Apps & Public QR Menu ----------
export interface DeliveryPlatformOrder {
  id: string;
  ownerId: string;
  platformName: string;
  externalOrderNumber: string;
  subtotal: number;
  commissionPercent: number;
  commissionType?: 'percent' | 'fixed';
  commissionFixedAmount?: number;
  commissionAmount: number;
  netAmount: number;
  orderDate: string;
  status: 'مكتمل' | 'ملغي';
  settlementStatus?: 'غير مسوّى' | 'مسوّى';
  settledAt?: string;
  notes: string;
  branchId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PublicMenuItem {
  id: string;
  name: string;
  category: string;
  unit: string;
  sellPrice: number;
  sizes?: { name: string; sellPrice: number }[];
}

export interface PublicMenuDoc {
  ownerId: string;
  shopName: string;
  currency: string;
  items: PublicMenuItem[];
  updatedAtIso?: string;
  updatedAt?: Timestamp;
}

export type AppTab =
  | 'dashboard'
  | 'tables'
  | 'kds'
  | 'sales'
  | 'shifts'
  | 'purchases'
  | 'supplier-payments'
  | 'items'
  | 'recipes'
  | 'batches'
  | 'parties'
  | 'treasury'
  | 'delivery'
  | 'reports'
  | 'storage';

// ---------- Multi-Branch Support (Unified Catalog + Separate Branch Stock) ----------
export interface Branch {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  linkedEmail: string;
  isMain: boolean;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

/** PII-isolated mirror readable by verified linked branch devices (no email/phone/address). */
export interface BranchDirectoryEntry {
  id: string;
  ownerId: string;
  name: string;
  isMain: boolean;
  active: boolean;
  updatedAt?: Timestamp;
}

/** Top-level lookup doc keyed by lowercased Google email for Firestore branch isolation. */
export interface BranchLink {
  id?: string;
  ownerId: string;
  shopId: string;
  branchId: string;
  email: string;
  branchName: string;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

/** Cross-branch stock quantity entry (zero prices, costs, sales, or PII). */
export interface BranchStockEntry {
  id: string;
  ownerId: string;
  branchId: string;
  itemId: string;
  itemName: string;
  unit: FishUnit;
  stockQty: number;
  minStock: number;
  updatedAt?: Timestamp;
}

export interface BranchAccessContext {
  role: 'owner' | 'branch';
  shopId: string;
  branchId: string;
  branchName: string;
  linkedEmail: string;
}

