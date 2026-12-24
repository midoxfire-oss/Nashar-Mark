import type { AppTab, StaffPermissions, StaffRole, StaffUser } from '../types/shop';

export const DEFAULT_OWNER_ADMIN_ID = 'usr_owner_admin';
export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 5 * 60 * 1000;

export interface EffectiveStaffPermissions {
  canEdit: boolean;
  canDelete: boolean;
  canCancelInvoices: boolean;
  canStocktake: boolean;
  canAccessTreasury: boolean;
  canViewReports: boolean;
  canManageSettings: boolean;

  canViewDashboard: boolean;
  canViewDashboardBalances: boolean;
  canViewSales: boolean;
  canEditSales: boolean;
  canExportSales: boolean;
  canViewTables: boolean;
  canViewTreasury: boolean;
  canEditTreasury: boolean;
  canExportTreasury: boolean;
  canViewCustomers: boolean;
  canEditCustomers: boolean;
  canExportCustomers: boolean;
  canViewSuppliers: boolean;
  canEditSuppliers: boolean;
  canExportSuppliers: boolean;
  canViewItems: boolean;
  canEditItems: boolean;
  canEditPrices: boolean;
  canViewCostProfit: boolean;
  canExportItems: boolean;
  canViewPurchases: boolean;
  canEditPurchases: boolean;
  canExportPurchases: boolean;
  canViewReportsSection: boolean;
  canExportReports: boolean;
  canViewAuditLog: boolean;
  canExportAuditLog: boolean;
  canBackupRestore: boolean;
  canManageStaff: boolean;
  canManageLicenses: boolean;
  canClosePeriod: boolean;
  canManageShifts: boolean;
  canChangeBusinessType: boolean;
  canPublishMenu: boolean;
  canViewAllBranches: boolean;
  canManageBranches: boolean;
  canViewOtherBranchesStock: boolean;
  maxDiscountPercent: number;
}

export type BooleanPermissionKey = Exclude<keyof EffectiveStaffPermissions, 'maxDiscountPercent'>;

export const DEFAULT_ADMIN_PERMISSIONS: EffectiveStaffPermissions = {
  canEdit: true,
  canDelete: true,
  canCancelInvoices: true,
  canStocktake: true,
  canAccessTreasury: true,
  canViewReports: true,
  canManageSettings: true,

  canViewDashboard: true,
  canViewDashboardBalances: true,
  canViewSales: true,
  canEditSales: true,
  canExportSales: true,
  canViewTables: true,
  canViewTreasury: true,
  canEditTreasury: true,
  canExportTreasury: true,
  canViewCustomers: true,
  canEditCustomers: true,
  canExportCustomers: true,
  canViewSuppliers: true,
  canEditSuppliers: true,
  canExportSuppliers: true,
  canViewItems: true,
  canEditItems: true,
  canEditPrices: true,
  canViewCostProfit: true,
  canExportItems: true,
  canViewPurchases: true,
  canEditPurchases: true,
  canExportPurchases: true,
  canViewReportsSection: true,
  canExportReports: true,
  canViewAuditLog: true,
  canExportAuditLog: true,
  canBackupRestore: true,
  canManageStaff: true,
  canManageLicenses: true,
  canClosePeriod: true,
  canManageShifts: true,
  canChangeBusinessType: true,
  canPublishMenu: true,
  canViewAllBranches: true,
  canManageBranches: true,
  canViewOtherBranchesStock: true,
  maxDiscountPercent: 100,
};

/**
 * Locked-down cashier preset: sales & tables only.
 * Cannot see treasury, backup, cost/profit, reports, purchases, settings, or licenses.
 */
export const DEFAULT_CASHIER_PERMISSIONS: EffectiveStaffPermissions = {
  canEdit: false,
  canDelete: false,
  canCancelInvoices: false,
  canStocktake: false,
  canAccessTreasury: false,
  canViewReports: false,
  canManageSettings: false,

  canViewDashboard: false,
  canViewDashboardBalances: false,
  canViewSales: true,
  canEditSales: false,
  canExportSales: false,
  canViewTables: true,
  canViewTreasury: false,
  canEditTreasury: false,
  canExportTreasury: false,
  canViewCustomers: false,
  canEditCustomers: false,
  canExportCustomers: false,
  canViewSuppliers: false,
  canEditSuppliers: false,
  canExportSuppliers: false,
  canViewItems: false,
  canEditItems: false,
  canEditPrices: false,
  canViewCostProfit: false,
  canExportItems: false,
  canViewPurchases: false,
  canEditPurchases: false,
  canExportPurchases: false,
  canViewReportsSection: false,
  canExportReports: false,
  canViewAuditLog: false,
  canExportAuditLog: false,
  canBackupRestore: false,
  canManageStaff: false,
  canManageLicenses: false,
  canClosePeriod: false,
  canManageShifts: false,
  canChangeBusinessType: false,
  canPublishMenu: false,
  canViewAllBranches: false,
  canManageBranches: false,
  canViewOtherBranchesStock: true,
  maxDiscountPercent: 0,
};

/**
 * Storekeeper preset: items, stocktake, recipes/batches, purchases & suppliers.
 * No treasury, no cost/profit reports, no backup/settings/licenses, no invoice cancel.
 */
export const DEFAULT_STOREKEEPER_PERMISSIONS: EffectiveStaffPermissions = {
  canEdit: true,
  canDelete: false,
  canCancelInvoices: false,
  canStocktake: true,
  canAccessTreasury: false,
  canViewReports: false,
  canManageSettings: false,

  canViewDashboard: false,
  canViewDashboardBalances: false,
  canViewSales: false,
  canEditSales: false,
  canExportSales: false,
  canViewTables: false,
  canViewTreasury: false,
  canEditTreasury: false,
  canExportTreasury: false,
  canViewCustomers: false,
  canEditCustomers: false,
  canExportCustomers: false,
  canViewSuppliers: true,
  canEditSuppliers: false,
  canExportSuppliers: false,
  canViewItems: true,
  canEditItems: true,
  canEditPrices: false,
  canViewCostProfit: false,
  canExportItems: true,
  canViewPurchases: true,
  canEditPurchases: true,
  canExportPurchases: false,
  canViewReportsSection: false,
  canExportReports: false,
  canViewAuditLog: false,
  canExportAuditLog: false,
  canBackupRestore: false,
  canManageStaff: false,
  canManageLicenses: false,
  canClosePeriod: false,
  canManageShifts: false,
  canChangeBusinessType: false,
  canPublishMenu: false,
  canViewAllBranches: false,
  canManageBranches: false,
  canViewOtherBranchesStock: true,
  maxDiscountPercent: 0,
};

/**
 * Accountant preset: dashboard, treasury, customers, suppliers, purchases,
 * items (read + cost/profit), reports, audit log, export, shifts & period closing.
 * No settings, staff management, licenses, or backup/restore by default.
 */
export const DEFAULT_ACCOUNTANT_PERMISSIONS: EffectiveStaffPermissions = {
  canEdit: true,
  canDelete: false,
  canCancelInvoices: true,
  canStocktake: true,
  canAccessTreasury: true,
  canViewReports: true,
  canManageSettings: false,

  canViewDashboard: true,
  canViewDashboardBalances: true,
  canViewSales: true,
  canEditSales: true,
  canExportSales: true,
  canViewTables: false,
  canViewTreasury: true,
  canEditTreasury: true,
  canExportTreasury: true,
  canViewCustomers: true,
  canEditCustomers: true,
  canExportCustomers: true,
  canViewSuppliers: true,
  canEditSuppliers: true,
  canExportSuppliers: true,
  canViewItems: true,
  canEditItems: false,
  canEditPrices: false,
  canViewCostProfit: true,
  canExportItems: true,
  canViewPurchases: true,
  canEditPurchases: true,
  canExportPurchases: true,
  canViewReportsSection: true,
  canExportReports: true,
  canViewAuditLog: true,
  canExportAuditLog: true,
  canBackupRestore: false,
  canManageStaff: false,
  canManageLicenses: false,
  canClosePeriod: true,
  canManageShifts: true,
  canChangeBusinessType: false,
  canPublishMenu: false,
  canViewAllBranches: false,
  canManageBranches: false,
  canViewOtherBranchesStock: true,
  maxDiscountPercent: 10,
};

export function clampDiscountPercent(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

export function getPresetPermissionsForRole(role: StaffRole): EffectiveStaffPermissions {
  if (role === 'مدير') return { ...DEFAULT_ADMIN_PERMISSIONS };
  if (role === 'أمين مخزن') return { ...DEFAULT_STOREKEEPER_PERMISSIONS };
  if (role === 'محاسب') return { ...DEFAULT_ACCOUNTANT_PERMISSIONS };
  return { ...DEFAULT_CASHIER_PERMISSIONS };
}

/**
 * Keeps the 7 legacy coarse permission booleans synchronized with granular fields
 * so existing callers checking legacy keys remain consistent.
 */
export function syncLegacyPermissions(
  perms: EffectiveStaffPermissions,
): EffectiveStaffPermissions {
  const canEdit = Boolean(
    perms.canEditSales ||
      perms.canEditItems ||
      perms.canEditCustomers ||
      perms.canEditSuppliers ||
      perms.canEditPurchases ||
      perms.canEditTreasury,
  );
  const canAccessTreasury = Boolean(perms.canViewTreasury);
  const canViewReports = Boolean(perms.canViewReportsSection || perms.canViewAuditLog);
  return {
    ...perms,
    canEdit,
    canAccessTreasury,
    canViewReports,
    maxDiscountPercent: clampDiscountPercent(perms.maxDiscountPercent, 0),
  };
}

export function sanitizePermissionsForStorage(
  raw: StaffPermissions | undefined,
  role: StaffRole,
  isOwnerAdmin: boolean,
): EffectiveStaffPermissions {
  if (isOwnerAdmin) return { ...DEFAULT_ADMIN_PERMISSIONS };
  return getEffectivePermissions({
    id: 'tmp',
    ownerId: 'tmp',
    name: 'tmp',
    role,
    pinHash: '',
    hasPin: false,
    active: true,
    isOwnerAdmin: false,
    permissions: raw || getPresetPermissionsForRole(role),
  });
}

function hasAnyGranularKey(raw: StaffPermissions | undefined): boolean {
  if (!raw) return false;
  return (
    typeof raw.canViewDashboard === 'boolean' ||
    typeof raw.canViewTreasury === 'boolean' ||
    typeof raw.canViewCostProfit === 'boolean' ||
    typeof raw.canBackupRestore === 'boolean' ||
    typeof raw.canManageLicenses === 'boolean' ||
    typeof raw.canViewSales === 'boolean' ||
    typeof raw.canViewItems === 'boolean' ||
    typeof raw.canViewCustomers === 'boolean' ||
    typeof raw.canViewSuppliers === 'boolean' ||
    typeof raw.canViewPurchases === 'boolean' ||
    typeof raw.canViewAuditLog === 'boolean' ||
    typeof raw.canChangeBusinessType === 'boolean' ||
    typeof raw.canPublishMenu === 'boolean'
  );
}

/**
 * Resolves effective granular permissions for a staff member.
 * Backward compatible with legacy 7-key staff documents using least-privilege defaults.
 */
export function getEffectivePermissions(activeStaff: StaffUser | null): EffectiveStaffPermissions {
  if (!activeStaff) {
    // Fail closed: no operator selected = cashier-minimal, never admin.
    return { ...DEFAULT_CASHIER_PERMISSIONS };
  }
  if (activeStaff.isOwnerAdmin) {
    return { ...DEFAULT_ADMIN_PERMISSIONS };
  }

  const raw = activeStaff.permissions || ({} as StaffPermissions);
  const legacyEdit = Boolean(raw.canEdit);
  const legacyDelete = Boolean(raw.canDelete);
  const legacyCancel = Boolean(raw.canCancelInvoices);
  const legacyStocktake = Boolean(raw.canStocktake);
  const legacyTreasury = Boolean(raw.canAccessTreasury);
  const legacyReports = Boolean(raw.canViewReports);
  const legacySettings = Boolean(raw.canManageSettings);

  const pick = (key: BooleanPermissionKey, fallback: boolean): boolean =>
    typeof raw[key] === 'boolean' ? Boolean(raw[key]) : fallback;

  if (!hasAnyGranularKey(raw)) {
    // Legacy 7-key record: infer conservatively (never grant licenses without explicit flag)
    const isAdminRole = activeStaff.role === 'مدير';
    const isAccountantRole = activeStaff.role === 'محاسب';
    const isStorekeeperRole = activeStaff.role === 'أمين مخزن';
    const base: EffectiveStaffPermissions = {
      canEdit: legacyEdit,
      canDelete: legacyDelete,
      canCancelInvoices: legacyCancel,
      canStocktake: legacyStocktake,
      canAccessTreasury: legacyTreasury,
      canViewReports: legacyReports,
      canManageSettings: legacySettings,

      canViewDashboard: Boolean(
        isAdminRole || isAccountantRole || legacyReports || legacyTreasury || legacySettings,
      ),
      canViewDashboardBalances: legacyTreasury,
      canViewSales: !isStorekeeperRole,
      canEditSales: Boolean(legacyEdit && (isAdminRole || isAccountantRole || activeStaff.role === 'مخصص')),
      canExportSales: Boolean(legacyReports || legacySettings),
      canViewTables: !isStorekeeperRole && !isAccountantRole,
      canViewTreasury: legacyTreasury,
      canEditTreasury: Boolean(legacyTreasury && (legacyEdit || isAdminRole || isAccountantRole)),
      canExportTreasury: Boolean(legacyTreasury && legacyReports),
      canViewCustomers: Boolean(legacyTreasury || legacyReports || legacySettings || isAccountantRole),
      canEditCustomers: Boolean(legacyEdit && (legacyTreasury || isAccountantRole || isAdminRole)),
      canExportCustomers: Boolean(legacyReports && (legacyTreasury || isAccountantRole)),
      canViewSuppliers: Boolean(
        isStorekeeperRole || legacyTreasury || legacyReports || legacySettings || legacyStocktake,
      ),
      canEditSuppliers: Boolean(legacyEdit && (isStorekeeperRole || legacyTreasury || isAdminRole)),
      canExportSuppliers: Boolean(legacyReports || legacySettings),
      canViewItems: Boolean(isStorekeeperRole || legacyStocktake || legacyEdit || legacyReports || legacySettings),
      canEditItems: Boolean(legacyEdit && (isStorekeeperRole || isAdminRole || legacySettings)),
      canEditPrices: Boolean(legacyEdit && activeStaff.role !== 'كاشير' && !isStorekeeperRole),
      canViewCostProfit: Boolean(legacyReports || isAdminRole || isAccountantRole),
      canExportItems: Boolean(legacyReports || legacyStocktake || isStorekeeperRole),
      canViewPurchases: Boolean(
        isStorekeeperRole || legacyStocktake || legacyTreasury || legacyReports || legacySettings,
      ),
      canEditPurchases: Boolean(legacyEdit && (isStorekeeperRole || isAccountantRole || isAdminRole)),
      canExportPurchases: Boolean(legacyReports || legacySettings),
      canViewReportsSection: legacyReports,
      canExportReports: legacyReports,
      canViewAuditLog: Boolean(legacyReports || legacySettings),
      canExportAuditLog: Boolean(legacyReports || legacySettings),
      canBackupRestore: legacySettings,
      canManageStaff: legacySettings,
      canManageLicenses: false,
      canClosePeriod: Boolean(legacySettings || (legacyReports && legacyEdit)),
      canManageShifts: Boolean(legacyTreasury || legacySettings || isAdminRole),
      canChangeBusinessType: isAdminRole,
      canPublishMenu: isAdminRole,
      canViewAllBranches: isAdminRole,
      canManageBranches: isAdminRole,
      canViewOtherBranchesStock: true,
      maxDiscountPercent: clampDiscountPercent(
        raw.maxDiscountPercent,
        isAdminRole ? 100 : isAccountantRole ? 10 : 0,
      ),
    };
    return syncLegacyPermissions(base);
  }

  const preset = getPresetPermissionsForRole(activeStaff.role);
  const resolved: EffectiveStaffPermissions = {
    canEdit: legacyEdit,
    canDelete: pick('canDelete', false),
    canCancelInvoices: pick('canCancelInvoices', false),
    canStocktake: pick('canStocktake', false),
    canAccessTreasury: pick('canViewTreasury', legacyTreasury),
    canViewReports: pick('canViewReportsSection', legacyReports),
    canManageSettings: pick('canManageSettings', false),

    canViewDashboard: pick('canViewDashboard', false),
    canViewDashboardBalances: pick('canViewDashboardBalances', false),
    canViewSales: pick('canViewSales', false),
    canEditSales: pick('canEditSales', false),
    canExportSales: pick('canExportSales', false),
    canViewTables: pick('canViewTables', false),
    canViewTreasury: pick('canViewTreasury', false),
    canEditTreasury: pick('canEditTreasury', false),
    canExportTreasury: pick('canExportTreasury', false),
    canViewCustomers: pick('canViewCustomers', false),
    canEditCustomers: pick('canEditCustomers', false),
    canExportCustomers: pick('canExportCustomers', false),
    canViewSuppliers: pick('canViewSuppliers', false),
    canEditSuppliers: pick('canEditSuppliers', false),
    canExportSuppliers: pick('canExportSuppliers', false),
    canViewItems: pick('canViewItems', false),
    canEditItems: pick('canEditItems', false),
    canEditPrices: pick('canEditPrices', false),
    canViewCostProfit: pick('canViewCostProfit', false),
    canExportItems: pick('canExportItems', false),
    canViewPurchases: pick('canViewPurchases', false),
    canEditPurchases: pick('canEditPurchases', false),
    canExportPurchases: pick('canExportPurchases', false),
    canViewReportsSection: pick('canViewReportsSection', false),
    canExportReports: pick('canExportReports', false),
    canViewAuditLog: pick('canViewAuditLog', false),
    canExportAuditLog: pick('canExportAuditLog', false),
    canBackupRestore: pick('canBackupRestore', false),
    canManageStaff: pick('canManageStaff', false),
    canManageLicenses: pick('canManageLicenses', false),
    canClosePeriod: pick('canClosePeriod', false),
    canManageShifts: pick('canManageShifts', false),
    canChangeBusinessType: pick('canChangeBusinessType', false),
    canPublishMenu: pick('canPublishMenu', false),
    canViewAllBranches: pick('canViewAllBranches', activeStaff.role === 'مدير'),
    canManageBranches: pick('canManageBranches', activeStaff.role === 'مدير'),
    canViewOtherBranchesStock: pick('canViewOtherBranchesStock', true),
    maxDiscountPercent: clampDiscountPercent(raw.maxDiscountPercent, preset.maxDiscountPercent),
  };
  return syncLegacyPermissions(resolved);
}

export function canAccessTab(tab: AppTab, perms: EffectiveStaffPermissions): boolean {
  switch (tab) {
    case 'dashboard':
      return perms.canViewDashboard;
    case 'tables':
      return perms.canViewTables;
    case 'kds':
      // Kitchen is part of the restaurant/tables module, not sales/inventory alone.
      return (
        perms.canViewTables &&
        (perms.canViewItems || perms.canEditSales || perms.canManageShifts || perms.canPublishMenu)
      );
    case 'sales':
      return perms.canViewSales;
    case 'shifts':
      return perms.canManageShifts;
    case 'purchases':
      return perms.canViewPurchases;
    case 'supplier-payments':
      return perms.canViewSuppliers && perms.canViewTreasury;
    case 'items':
      return perms.canViewItems;
    case 'recipes':
      return perms.canViewItems && perms.canViewCostProfit;
    case 'batches':
      return perms.canViewItems || perms.canStocktake;
    case 'parties':
      return perms.canViewCustomers || perms.canViewSuppliers;
    case 'treasury':
      return perms.canViewTreasury;
    case 'delivery':
      // Delivery/menu is part of the restaurant/tables module.
      return (
        (perms.canViewTables || perms.canPublishMenu) &&
        (perms.canEditSales ||
          perms.canViewItems ||
          perms.canManageSettings ||
          perms.canViewReportsSection ||
          perms.canPublishMenu)
      );
    case 'reports':
      return perms.canViewReportsSection || perms.canViewAuditLog;
    case 'storage':
      // Space/closing follows reports/settings; backup stays available via its own buttons.
      return perms.canClosePeriod;
    default:
      return false;
  }
}

const TAB_FALLBACK_ORDER: AppTab[] = [
  'dashboard',
  'sales',
  'tables',
  'items',
  'treasury',
  'reports',
  'purchases',
  'parties',
  'shifts',
  'kds',
  'batches',
  'recipes',
  'delivery',
  'supplier-payments',
  'storage',
];

export function getDefaultTabForPermissions(perms: EffectiveStaffPermissions): AppTab {
  for (const tab of TAB_FALLBACK_ORDER) {
    if (canAccessTab(tab, perms)) return tab;
  }
  return 'sales';
}

export function hasAnyStaffPermission(perms: EffectiveStaffPermissions): boolean {
  return TAB_FALLBACK_ORDER.some((tab) => canAccessTab(tab, perms));
}

export function isManagerStaff(u: StaffUser): boolean {
  if (!u || u.active === false) return false;
  if (u.isOwnerAdmin) return true;
  if (u.role === 'مدير') return true;
  const eff = getEffectivePermissions(u);
  return eff.canManageSettings && eff.canManageStaff;
}

export function assertPermission(allowed: boolean, message?: string): void {
  if (!allowed) {
    throw new Error(message || 'ليس لديك صلاحية تنفيذ هذه العملية.');
  }
}

export function applyReadOnlyPermissions(
  perms: EffectiveStaffPermissions,
): EffectiveStaffPermissions {
  return {
    ...perms,
    canEdit: false,
    canDelete: false,
    canCancelInvoices: false,
    canStocktake: false,
    canManageSettings: false,
    canEditSales: false,
    canEditTreasury: false,
    canEditCustomers: false,
    canEditSuppliers: false,
    canEditItems: false,
    canEditPrices: false,
    canEditPurchases: false,
    canManageStaff: false,
    canManageLicenses: false,
    canClosePeriod: false,
    canManageShifts: false,
    canChangeBusinessType: false,
    canPublishMenu: false,
    canViewAllBranches: perms.canViewAllBranches,
    canManageBranches: false,
    canViewOtherBranchesStock: perms.canViewOtherBranchesStock,
    maxDiscountPercent: 0,
  };
}

export const PERMISSION_DENIED_MESSAGES = {
  GENERIC: 'ليس لديك صلاحية تنفيذ هذه العملية.',
  BACKUP: 'ليس لديك صلاحية النسخ الاحتياطي أو الاستعادة.',
  SETTINGS: 'ليس لديك صلاحية فتح أو تعديل الإعدادات.',
  STAFF: 'ليس لديك صلاحية إدارة المستخدمين.',
  LICENSES: 'ليس لديك صلاحية إدارة التراخيص أو توليد أكواد التشغيل.',
  TREASURY: 'ليس لديك صلاحية الوصول إلى الخزينة.',
  TREASURY_EDIT: 'ليس لديك صلاحية إضافة أو تعديل حركات الخزينة.',
  REPORTS: 'ليس لديك صلاحية الاطلاع على التقارير.',
  EXPORT: 'ليس لديك صلاحية التصدير.',
  EDIT: 'ليس لديك صلاحية التعديل.',
  DELETE: 'ليس لديك صلاحية الحذف.',
  CANCEL: 'ليس لديك صلاحية إلغاء الفواتير.',
  STOCKTAKE: 'ليس لديك صلاحية الجرد أو تسوية المخزون.',
  CLOSING: 'ليس لديك صلاحية إقفال الفترة أو فك إقفالها.',
  SHIFTS: 'ليس لديك صلاحية إدارة الورديات.',
  BUSINESS_TYPE: 'تحديد أو تغيير نوع النشاط مقتصر على المدير فقط.',
  PUBLISH_MENU: 'ليس لديك صلاحية نشر أو إيقاف منيو QR العام.',
} as const;

/** Arabic-Indic digits from some phone keyboards must match the stored PIN. */
export function normalizePin(pin: string): string {
  return pin
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,12}$/.test(normalizePin(pin));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function fallbackHash(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(16, '0');
}

function getWebCrypto(): Crypto | undefined {
  if (typeof globalThis !== 'undefined' && globalThis.crypto) return globalThis.crypto;
  if (typeof window !== 'undefined' && window.crypto) return window.crypto;
  return undefined;
}

async function legacySha256(salted: string): Promise<string> {
  const wc = getWebCrypto();
  if (wc?.subtle) {
    const encoded = new TextEncoder().encode(salted);
    const buf = await wc.subtle.digest('SHA-256', encoded);
    return bytesToHex(new Uint8Array(buf));
  }
  return fallbackHash(salted);
}

/**
 * Hashes a staff PIN using PBKDF2-SHA256 with a random 16-byte salt.
 * Output format: `p2:<32-hex-salt>:<64-hex-hash>` (100 chars, <= 128 limit).
 */
export async function hashStaffPin(uid: string, pin: string): Promise<string> {
  const clean = normalizePin(pin);
  if (!clean) return '';
  const salted = `mersaa:${uid}:${clean}`;
  try {
    const wc = getWebCrypto();
    if (wc?.subtle && wc?.getRandomValues) {
      const salt = new Uint8Array(16);
      wc.getRandomValues(salt);
      const keyMaterial = await wc.subtle.importKey(
        'raw',
        new TextEncoder().encode(salted),
        'PBKDF2',
        false,
        ['deriveBits'],
      );
      const bits = await wc.subtle.deriveBits(
        { name: 'PBKDF2', salt: salt.buffer as ArrayBuffer, iterations: 60_000, hash: 'SHA-256' },
        keyMaterial,
        256,
      );
      return `p2:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(bits))}`;
    }
  } catch {
    // Fallback below if WebCrypto PBKDF2 is unavailable
  }
  return legacySha256(salted);
}

export async function verifyStaffPin(uid: string, pin: string, storedHash: string): Promise<boolean> {
  const clean = normalizePin(pin);
  if (!clean || !storedHash) return false;
  const salted = `mersaa:${uid}:${clean}`;

  if (storedHash.startsWith('p2:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const salt = hexToBytes(parts[1]);
    const expectedHex = parts[2];
    if (!salt || expectedHex.length !== 64) return false;
    try {
      const wc = getWebCrypto();
      if (wc?.subtle) {
        const keyMaterial = await wc.subtle.importKey(
          'raw',
          new TextEncoder().encode(salted),
          'PBKDF2',
          false,
          ['deriveBits'],
        );
        const bits = await wc.subtle.deriveBits(
          { name: 'PBKDF2', salt: salt.buffer as ArrayBuffer, iterations: 60_000, hash: 'SHA-256' },
          keyMaterial,
          256,
        );
        return constantTimeEqual(bytesToHex(new Uint8Array(bits)), expectedHex);
      }
    } catch {
      return false;
    }
    return false;
  }

  // Backward compatibility for legacy SHA-256 or fallback hashes
  if (storedHash.length === 64) {
    try {
      const sha = await legacySha256(salted);
      return constantTimeEqual(sha, storedHash);
    } catch {
      return false;
    }
  }
  return constantTimeEqual(fallbackHash(salted), storedHash);
}

// PIN hashes are bound to the workspace uid they were created under
// (`mersaa:<uid>:<pin>`), which may differ from the current workspace
// after a cross-workspace restore (cloud -> local APK) or a local/cloud
// mode switch. Verification therefore tries every workspace id the
// record/backup carries, not just the current uid. The ids are salt
// context, not secrets: the PIN hash must still match, and callers keep
// the same attempt/lockout counting (one failure per submit).
const LOCAL_OFFLINE_PIN_CANDIDATE = 'local_offline_shop';
const MAX_PIN_CANDIDATES = 80;

function dedupePinCandidates(ids: (string | undefined | null)[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && id && !out.includes(id) && out.length < MAX_PIN_CANDIDATES) {
      out.push(id);
    }
  }
  return out;
}

/**
 * Candidate workspace ids for one staff record at login, likeliest first:
 * current uid (normal login = one PBKDF2 run), the record's own ownerId,
 * the local workspace id, caller extras (shop ownerId, branch ids, audit
 * actor ids, ids remembered at restore), then every staff record's
 * ownerId/id/assignedBranchId.
 */
export function collectLoginPinCandidateIds(
  uid: string,
  user: StaffUser,
  staffList: StaffUser[],
  extraCandidateIds: string[] = [],
): string[] {
  return dedupePinCandidates([
    uid,
    user?.ownerId,
    LOCAL_OFFLINE_PIN_CANDIDATE,
    ...extraCandidateIds,
    ...staffList.map((u) => u.ownerId),
    user?.id,
    user?.assignedBranchId,
    ...staffList.flatMap((u) => [u.id, u.assignedBranchId]),
  ]);
}

export interface LoginPinMatch {
  user: StaffUser;
  /** Workspace id the stored hash was bound to; != uid means rebind. */
  matchedCandidateId: string;
}

/**
 * Login verification with the same candidate ids restore uses. Tries the
 * selected record first; when the selected record is a manager, also the
 * other manager records (a restore can leave duplicate «المدير العام»
 * records and rebind only the one it verified, so the record picked at
 * login may still carry a hash bound to the old workspace). A non-manager
 * selection never falls through to another person's record.
 */
export async function verifyLoginPin(
  uid: string,
  pin: string,
  selectedUser: StaffUser,
  staffList: StaffUser[],
  extraCandidateIds: string[] = [],
): Promise<LoginPinMatch | null> {
  const clean = normalizePin(pin);
  if (!clean || !selectedUser?.pinHash) return null;
  const records = [selectedUser];
  if (isManagerStaff(selectedUser)) {
    for (const u of staffList) {
      if (u.id !== selectedUser.id && isManagerStaff(u) && u.hasPin && u.pinHash) {
        records.push(u);
      }
    }
  }
  for (const record of records) {
    const candidates = collectLoginPinCandidateIds(uid, record, staffList, extraCandidateIds);
    for (const candidate of candidates) {
      if (await verifyStaffPin(candidate, clean, record.pinHash)) {
        return { user: record, matchedCandidateId: candidate };
      }
    }
  }
  return null;
}

export async function verifyAnyManagerPin(
  uid: string,
  pin: string,
  staffList: StaffUser[],
  extraCandidateIds: string[] = [],
): Promise<StaffUser | null> {
  const clean = normalizePin(pin);
  if (!isValidPinFormat(clean)) return null;
  const managers = staffList.filter((u) => isManagerStaff(u) && u.hasPin && u.pinHash);
  for (const mgr of managers) {
    const candidates = dedupePinCandidates([
      mgr.ownerId,
      uid,
      LOCAL_OFFLINE_PIN_CANDIDATE,
      ...extraCandidateIds,
      ...staffList.map((u) => u.ownerId),
    ]);
    for (const candidate of candidates) {
      if (await verifyStaffPin(candidate, clean, mgr.pinHash)) return mgr;
    }
  }
  return null;
}

/**
 * Every id a backup carries that a manager PIN hash could be bound to.
 * Older backups strip ownerId from every record, so the original
 * workspace uid may only survive as a branch/shop/staff id — or not at
 * all, which is why new exports keep shop/staff ownerId (see
 * createBackupSnapshot). Bounded: each candidate costs a PBKDF2 run.
 */
export function collectBackupPinCandidateIds(backup: unknown): string[] {
  const ids: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string' && v && !ids.includes(v) && ids.length < MAX_PIN_CANDIDATES) {
      ids.push(v);
    }
  };
  const b = (backup ?? {}) as Record<string, any>;
  add(b.shop?.ownerId);
  for (const u of b.staff ?? []) add(u?.ownerId);
  add(LOCAL_OFFLINE_PIN_CANDIDATE);
  add(b.shop?.id);
  add(b.shop?.etaBranchId);
  for (const br of b.branches ?? []) { add(br?.ownerId); add(br?.id); }
  // Data-record ids BEFORE staff/audit ids: the candidate cap must not
  // crowd out the old workspace uid surviving only as branchId/ownerId
  // on sales etc. (PR #57 audit: audit actor ids were scanned first).
  const sections = [b.sales, b.items, b.parties, b.stocktakes, b.purchases,
    b.treasury, b.closings, b.branchStock,
    ...Object.values(b.restaurant ?? {})];
  for (const section of sections) {
    if (!Array.isArray(section)) continue;
    for (const rec of section) {
      add(rec?.branchId); add(rec?.ownerId); add(rec?.actorId);
      add(rec?.createdBy); add(rec?.createdById); add(rec?.userId);
      add(rec?.staffId); add(rec?.cashierId);
    }
  }
  for (const u of b.staff ?? []) { add(u?.id); add(u?.assignedBranchId); }
  for (const a of b.auditLogs ?? []) { add(a?.actorId); add(a?.ownerId); add(a?.branchId); }
  return ids;
}

export async function verifyBackupManagerPin(
  uid: string,
  pin: string,
  backup: { staff?: StaffUser[] } & Record<string, unknown>,
): Promise<StaffUser | null> {
  return verifyAnyManagerPin(uid, pin, backup.staff ?? [], collectBackupPinCandidateIds(backup));
}

const PIN_CANDIDATES_STORAGE_PREFIX = 'mersaa_pin_candidates_';

/**
 * Remember a restored backup's candidate workspace ids (ids only, never
 * a PIN or hash) so post-restore login can try the same ids restore did,
 * even after restore overwrote every record's ownerId with the current
 * workspace and the rebind did not land on the record picked at login.
 */
export function rememberPinCandidateIds(uid: string, ids: string[]): void {
  try {
    const clean = dedupePinCandidates(ids);
    if (clean.length) {
      localStorage.setItem(`${PIN_CANDIDATES_STORAGE_PREFIX}${uid}`, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors; login still tries current-state ids.
  }
}

export function loadPinCandidateIds(uid: string): string[] {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(`${PIN_CANDIDATES_STORAGE_PREFIX}${uid}`) || '[]',
    ) as unknown;
    return Array.isArray(parsed) ? dedupePinCandidates(parsed as string[]) : [];
  } catch {
    return [];
  }
}

const ACTIVE_STAFF_STORAGE_PREFIX = 'mersaa_active_staff_';
const PIN_LOCK_STORAGE_PREFIX = 'mersaa_pin_lock_';

export interface PinLockState {
  attempts: number;
  lockedUntilMs: number;
}

export function getPinLockState(uid: string): PinLockState {
  try {
    const raw = localStorage.getItem(`${PIN_LOCK_STORAGE_PREFIX}${uid}`);
    if (!raw) return { attempts: 0, lockedUntilMs: 0 };
    const parsed = JSON.parse(raw) as Partial<PinLockState>;
    const attempts = Math.max(0, Math.round(Number(parsed.attempts) || 0));
    const lockedUntilMs = Math.max(0, Number(parsed.lockedUntilMs) || 0);
    if (lockedUntilMs > 0 && Date.now() >= lockedUntilMs) {
      localStorage.removeItem(`${PIN_LOCK_STORAGE_PREFIX}${uid}`);
      return { attempts: 0, lockedUntilMs: 0 };
    }
    return { attempts, lockedUntilMs };
  } catch {
    return { attempts: 0, lockedUntilMs: 0 };
  }
}

export function recordPinFailure(uid: string): PinLockState {
  const current = getPinLockState(uid);
  const attempts = current.attempts + 1;
  const lockedUntilMs = attempts >= MAX_PIN_ATTEMPTS ? Date.now() + PIN_LOCKOUT_MS : 0;
  const next: PinLockState = { attempts, lockedUntilMs };
  try {
    localStorage.setItem(`${PIN_LOCK_STORAGE_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function clearPinLockState(uid: string): void {
  try {
    localStorage.removeItem(`${PIN_LOCK_STORAGE_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors
  }
}

export function getSavedActiveStaffId(uid: string): string | null {
  try {
    return sessionStorage.getItem(`${ACTIVE_STAFF_STORAGE_PREFIX}${uid}`);
  } catch {
    return null;
  }
}

export function setSavedActiveStaffId(uid: string, staffId: string | null): void {
  try {
    const key = `${ACTIVE_STAFF_STORAGE_PREFIX}${uid}`;
    if (staffId) {
      sessionStorage.setItem(key, staffId);
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}
