import { BUSINESS_TYPES, type BusinessType } from '../types/shop';
import { getBusinessTypeConfig, isValidBusinessType } from './businessTypes';

export type LicenseCodeType = 'demo' | 'full';
export type LicenseAllowedActivities = 'all' | BusinessType[];
export type LicenseActivityPresetKey = BusinessType | 'all';

export interface LicenseActivityPreset {
  key: LicenseActivityPresetKey;
  label: string;
  value: LicenseAllowedActivities;
}

export const LICENSE_ACTIVITY_PRESETS: LicenseActivityPreset[] = [
  { key: 'general', label: 'سوبر ماركت وهايبر', value: ['general'] },
  { key: 'seafood', label: 'إكسسوارات ومنتجات', value: ['seafood'] },
  { key: 'meat', label: 'بقالة ومواد تموينية', value: ['meat'] },
  { key: 'poultry', label: 'مبردات ومنتجات يومية', value: ['poultry'] },
  { key: 'grills', label: 'أدوات منزلية', value: ['grills'] },
  { key: 'cafe', label: 'عناية ومنظفات', value: ['cafe'] },
  { key: 'all', label: 'كل الأنشطة', value: 'all' },
];

const SINGLE_ACTIVITY_LABELS: Record<BusinessType, string> = {
  seafood: 'إكسسوارات ومنتجات',
  poultry: 'مبردات ومنتجات يومية',
  meat: 'بقالة ومواد تموينية',
  grills: 'أدوات منزلية',
  general: 'سوبر ماركت وهايبر',
  cafe: 'عناية ومنظفات',
};

export function normalizeAllowedActivities(raw: unknown): LicenseAllowedActivities {
  if (raw === 'all') return 'all';
  if (raw === null || raw === undefined) return [];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === 'all') return 'all';
    if (isValidBusinessType(trimmed)) return [trimmed];
    return [];
  }
  if (Array.isArray(raw)) {
    const seen = new Set<BusinessType>();
    const out: BusinessType[] = [];
    for (const item of raw) {
      if (item === 'all') return 'all';
      if (isValidBusinessType(item) && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    if (out.length === 0) return [];
    if (BUSINESS_TYPES.every((t) => seen.has(t))) return 'all';
    return out;
  }
  return [];
}

export function isActivityAllowedByLicense(
  activity: BusinessType,
  allowed?: LicenseAllowedActivities | null,
): boolean {
  if (allowed === 'all') return true;
  if (!allowed) return false;
  return allowed.includes(activity);
}

export function isLicenseActivityRestricted(allowed?: LicenseAllowedActivities | null): boolean {
  return Boolean(allowed && allowed !== 'all');
}

export function isLicenseActivityLockedToSingle(allowed?: LicenseAllowedActivities | null): boolean {
  return Boolean(allowed && allowed !== 'all' && allowed.length === 1);
}

export function getPrimaryAllowedActivity(
  allowed?: LicenseAllowedActivities | null,
  fallback: BusinessType = 'seafood',
): BusinessType {
  if (!allowed || allowed === 'all' || allowed.length === 0) return fallback;
  return allowed[0];
}

export function formatAllowedActivitiesLabel(allowed?: LicenseAllowedActivities | null): string {
  if (!allowed || allowed === 'all') return 'كل الأنشطة';
  if (allowed.length === 0) return 'كل الأنشطة';
  if (allowed.length === 1) {
    return SINGLE_ACTIVITY_LABELS[allowed[0]] || getBusinessTypeConfig(allowed[0]).shortLabel;
  }
  if (BUSINESS_TYPES.every((t) => allowed.includes(t))) return 'كل الأنشطة';
  return allowed.map((a) => getBusinessTypeConfig(a).shortLabel).join(' + ');
}

export function getActivityUpgradeMessage(
  allowed?: LicenseAllowedActivities | null,
  currentShopActivity?: BusinessType,
): string {
  if (!allowed || allowed === 'all') {
    const label = getBusinessTypeConfig(currentShopActivity).label;
    return `نشاطك الحالي: ${label}. للترقية تواصل معنا.`;
  }
  if (allowed.length === 1) {
    const label = getBusinessTypeConfig(allowed[0]).label;
    return `نشاطك الحالي: ${label}. للترقية تواصل معنا.`;
  }
  const labels = allowed.map((a) => getBusinessTypeConfig(a).shortLabel).join(' و');
  return `نشاطك الحالي: ${labels}. للترقية تواصل معنا.`;
}

export function serializeAllowedActivitiesKey(allowed?: LicenseAllowedActivities | null): string {
  if (!allowed || allowed === 'all') return 'all';
  return [...allowed].sort().join(',');
}
