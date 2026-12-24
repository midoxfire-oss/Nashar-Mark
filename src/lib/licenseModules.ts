import type { BooleanPermissionKey, EffectiveStaffPermissions } from './staffAuth';
import { syncLegacyPermissions } from './staffAuth';

export const LICENSE_MODULES = [
  { key: 'sales', label: 'المبيعات' },
  { key: 'purchases', label: 'المشتريات' },
  { key: 'treasury', label: 'الخزنة' },
  { key: 'customers', label: 'العملاء' },
  { key: 'suppliers', label: 'الموردون' },
  { key: 'inventory', label: 'المخزون والأصناف' },
  { key: 'restaurant', label: 'وحدات إضافية' },
  { key: 'reports', label: 'التقارير' },
  { key: 'settings', label: 'الإعدادات' },
] as const;

export type LicenseModuleKey = (typeof LICENSE_MODULES)[number]['key'];
export type LicenseAllowedModules = 'all' | LicenseModuleKey[];

export const LICENSE_MODULE_PRESETS: { key: string; label: string; value: LicenseAllowedModules }[] = [
  { key: 'basic', label: 'أساسي', value: ['sales', 'purchases'] },
  {
    key: 'accounting',
    label: 'محاسبة',
    value: ['sales', 'purchases', 'treasury', 'customers', 'suppliers', 'reports'],
  },
  { key: 'full', label: 'كل الوظائف', value: 'all' },
];

const MODULE_KEYS = LICENSE_MODULES.map((m) => m.key) as LicenseModuleKey[];
const LABELS = Object.fromEntries(LICENSE_MODULES.map((m) => [m.key, m.label])) as Record<
  LicenseModuleKey,
  string
>;

export function isLicenseModuleKey(v: unknown): v is LicenseModuleKey {
  return typeof v === 'string' && (MODULE_KEYS as string[]).includes(v);
}

/** Old codes (field absent) = all. Present-but-corrupt = [] (fail closed). */
export function normalizeAllowedModules(raw: unknown): LicenseAllowedModules {
  if (raw === undefined) return 'all';
  if (raw === 'all') return 'all';
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (t === 'all') return 'all';
    return isLicenseModuleKey(t) ? [t] : [];
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<LicenseModuleKey>();
  const out: LicenseModuleKey[] = [];
  for (const item of raw) {
    if (item === 'all') return 'all';
    if (!isLicenseModuleKey(item)) return [];
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  if (out.length === 0) return [];
  return MODULE_KEYS.every((k) => seen.has(k)) ? 'all' : out;
}

export function formatAllowedModulesLabel(allowed?: LicenseAllowedModules | null): string {
  if (!allowed || allowed === 'all') return 'كل الوحدات';
  if (allowed.length === 0) return 'لا وحدات';
  return allowed.map((m) => LABELS[m]).join(' + ');
}

const MODULE_PERMISSIONS: Record<LicenseModuleKey, BooleanPermissionKey[]> = {
  sales: ['canViewSales', 'canEditSales', 'canExportSales', 'canCancelInvoices'],
  purchases: ['canViewPurchases', 'canEditPurchases', 'canExportPurchases'],
  treasury: ['canViewTreasury', 'canEditTreasury', 'canExportTreasury', 'canViewDashboardBalances'],
  customers: ['canViewCustomers', 'canEditCustomers', 'canExportCustomers'],
  suppliers: ['canViewSuppliers', 'canEditSuppliers', 'canExportSuppliers'],
  inventory: [
    'canViewItems',
    'canEditItems',
    'canEditPrices',
    'canExportItems',
    'canStocktake',
    'canViewOtherBranchesStock',
  ],
  restaurant: ['canViewTables', 'canPublishMenu'],
  reports: [
    'canViewDashboard',
    'canViewReportsSection',
    'canExportReports',
    'canViewAuditLog',
    'canExportAuditLog',
    'canViewCostProfit',
  ],
  settings: [
    'canManageSettings',
    'canManageStaff',
    'canManageLicenses',
    'canChangeBusinessType',
    'canManageBranches',
    'canViewAllBranches',
  ],
};

/**
 * Effective permissions = staff permissions ∩ license modules.
 * Backup/restore is never gated by modules, so customer data is never trapped.
 */
export function applyLicenseModules(
  perms: EffectiveStaffPermissions,
  allowed?: LicenseAllowedModules | null,
): EffectiveStaffPermissions {
  if (!allowed || allowed === 'all') return perms;
  const next = { ...perms };
  for (const key of MODULE_KEYS) {
    if (allowed.includes(key)) continue;
    for (const perm of MODULE_PERMISSIONS[key]) next[perm] = false;
  }
  // Shared permissions: shifts follow treasury or restaurant, closing follows reports or settings.
  if (!allowed.includes('treasury') && !allowed.includes('restaurant')) next.canManageShifts = false;
  if (!allowed.includes('reports') && !allowed.includes('settings')) next.canClosePeriod = false;
  if (!allowed.includes('sales')) next.maxDiscountPercent = 0;
  if (!allowed.includes('inventory') && !allowed.includes('sales')) next.canDelete = false;
  return syncLegacyPermissions(next);
}
