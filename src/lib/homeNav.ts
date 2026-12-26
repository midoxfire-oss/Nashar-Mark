import {
  Banknote,
  BarChart3,
  CalendarClock,
  HardDrive,
  LayoutDashboard,
  Package,
  ReceiptText,
  ShoppingBag,
  Timer,
  Users,
  Wallet,
} from 'lucide-react';
import type { AppTab } from '../types/shop';
import { canAccessTab, type EffectiveStaffPermissions } from './staffAuth';

export type NavItem = { key: AppTab; label: string; icon: typeof LayoutDashboard };
export type NavSection = { title: string; iconColorClass: string; items: NavItem[] };

/** Single source for sidebar, mobile menu and the home icon grid (hyper sections). */
export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'الرئيسية والمبيعات',
    iconColorClass: 'text-[var(--sb-accent-text)]',
    items: [
      { key: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
      { key: 'sales', label: 'فواتير المبيعات', icon: ReceiptText },
      { key: 'shifts', label: 'الورديات والكاشير', icon: Timer },
    ],
  },
  {
    title: 'الأصناف والمخزون',
    iconColorClass: 'text-[var(--sb-grp-kitchen)]',
    items: [
      { key: 'items', label: 'الأصناف والمخزون والجرد', icon: Package },
      { key: 'batches', label: 'الدفعات والصلاحية', icon: CalendarClock },
      { key: 'purchases', label: 'فواتير المشتريات', icon: ShoppingBag },
    ],
  },
  {
    title: 'المالية والتقارير',
    iconColorClass: 'text-[var(--sb-grp-finance)]',
    items: [
      { key: 'parties', label: 'العملاء والموردون', icon: Users },
      { key: 'supplier-payments', label: 'سداد الموردين', icon: Banknote },
      { key: 'treasury', label: 'الخزينة والمصروفات', icon: Wallet },
      { key: 'reports', label: 'التقارير والأرباح', icon: BarChart3 },
      { key: 'storage', label: 'المساحة والإقفال', icon: HardDrive },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((s) => s.items);

/**
 * Sections the current user may open. `permissions` already includes staff
 * permissions ∩ license modules (applyLicenseModules) and read-only scoping,
 * so every surface filtering through here stays gated identically.
 * Sidebar/mobile menu hide `storage` (it lives under الإعدادات there);
 * the home grid includes it so every destination is reachable from home.
 */
export function visibleNavSections(
  permissions: EffectiveStaffPermissions,
  includeStorage = false,
): NavSection[] {
  return NAV_SECTIONS.map((section) => ({
    title: section.title,
    iconColorClass: section.iconColorClass,
    items: section.items.filter(
      (item) =>
        (includeStorage || item.key !== 'storage') && canAccessTab(item.key, permissions),
    ),
  })).filter((section) => section.items.length > 0);
}

/** Flat home-grid tiles, in section order. */
export function homeTiles(permissions: EffectiveStaffPermissions): NavItem[] {
  return visibleNavSections(permissions, true).flatMap((s) => s.items);
}
