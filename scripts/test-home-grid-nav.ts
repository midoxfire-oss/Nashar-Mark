import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { ALL_NAV_ITEMS, homeTiles, visibleNavSections } from '../src/lib/homeNav';
import { applyLicenseModules } from '../src/lib/licenseModules';
import {
  applyReadOnlyPermissions,
  canAccessTab,
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_CASHIER_PERMISSIONS,
  DEFAULT_STOREKEEPER_PERMISSIONS,
} from '../src/lib/staffAuth';
import type { AppTab } from '../src/types/shop';

// Nashar-Mark hyper destinations (restaurant tabs tables/kds/recipes/delivery hidden).
const ALL_TABS: AppTab[] = [
  'dashboard', 'sales', 'shifts', 'purchases', 'supplier-payments',
  'items', 'batches', 'parties', 'treasury', 'reports', 'storage',
];
const keys = (perms: Parameters<typeof homeTiles>[0]) => homeTiles(perms).map((t) => t.key);

// Nav definitions cover every destination exactly once.
assert.deepEqual([...ALL_NAV_ITEMS.map((i) => i.key)].sort(), [...ALL_TABS].sort());
assert.equal(new Set(ALL_NAV_ITEMS.map((i) => i.key)).size, ALL_TABS.length);

// Full admin + all modules: every destination reachable from the home grid.
assert.deepEqual([...keys(DEFAULT_ADMIN_PERMISSIONS)].sort(), [...ALL_TABS].sort());

// Every tile shown is one the user may actually open (same gate as navigation).
for (const perms of [
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_CASHIER_PERMISSIONS,
  DEFAULT_STOREKEEPER_PERMISSIONS,
  applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, ['sales', 'purchases']),
  applyReadOnlyPermissions(DEFAULT_ADMIN_PERMISSIONS),
]) {
  for (const tile of homeTiles(perms)) {
    assert(canAccessTab(tile.key, perms), `tile ${tile.key} shown without access`);
  }
  assert.equal(new Set(keys(perms)).size, keys(perms).length, 'duplicate tiles');
}

// Staff permissions: cashier sees only sales/tables; storekeeper no treasury/reports/sales.
assert.deepEqual([...keys(DEFAULT_CASHIER_PERMISSIONS)].sort(), ['sales']);
for (const hidden of ['treasury', 'reports', 'sales', 'dashboard', 'storage'] as AppTab[]) {
  assert(!keys(DEFAULT_STOREKEEPER_PERMISSIONS).includes(hidden), `storekeeper sees ${hidden}`);
}
assert(keys(DEFAULT_STOREKEEPER_PERMISSIONS).includes('purchases'));
assert(keys(DEFAULT_STOREKEEPER_PERMISSIONS).includes('items'));

// License modules ∩ staff: basic package (sales+purchases) hides the rest for an admin.
const basic = keys(applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, ['sales', 'purchases']));
assert(basic.includes('sales') && basic.includes('purchases'));
for (const hidden of ['treasury', 'reports', 'items', 'parties', 'supplier-payments', 'tables', 'kds', 'delivery', 'dashboard', 'storage'] as AppTab[]) {
  assert(!basic.includes(hidden), `basic module package sees ${hidden}`);
}
// No modules at all = no tiles (fail closed), never everything.
assert.deepEqual(keys(applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, [])), []);

// Sidebar/mobile menu keep hiding storage (under الإعدادات); home grid includes it.
const sidebarKeys = visibleNavSections(DEFAULT_ADMIN_PERMISSIONS).flatMap((s) => s.items.map((i) => i.key));
assert(!sidebarKeys.includes('storage'));
assert(keys(DEFAULT_ADMIN_PERMISSIONS).includes('storage'));

// App wiring: grid is the landing screen, 2 columns on mobile, tiles use the
// same handleSelectTab gate, hamburger fallback remains.
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
assert(app.includes('grid grid-cols-2'), 'home grid must be 2 columns on mobile');
assert(app.includes('homeTiles(permissions)'), 'tiles must come from gated permissions');
assert(app.includes('onClick={() => handleSelectTab(item.key)}'), 'tiles must reuse nav handler');
assert(app.includes('setMobileMenuOpen(true)'), 'hamburger fallback must remain');
assert(app.includes('shop.logoUrl') && app.includes('<MersaaLogo size={56} />'), 'program + shop logos at top');

// Settings is a modal, not a tab: it must have its own home tile + header
// gear, gated exactly like the sidebar/mobile settings entry.
assert(app.includes('const canOpenSettings ='), 'settings gate must be shared');
assert(
  app.includes('permissions.canManageSettings ||') &&
    app.includes('permissions.canManageLicenses ||') &&
    app.includes('permissions.canChangeBusinessType'),
  'settings gate must keep sidebar permissions',
);
assert.equal(
  app.split('onClick={() => setSettingsOpen(true)}').length - 1,
  3,
  'settings must open from sidebar, home tile and header gear',
);
assert(app.includes('aria-label="الإعدادات"'), 'header gear needs settings label');

assert(app.includes('aria-label="العودة للرئيسية"'), 'clear home/back button in header for every section');
assert(app.includes('<span>الرئيسية</span>'), 'home button must be labelled, not icon-only');

// Header must fit a phone: two rows below xl, hamburger never pushed off,
// branch selector shrinks instead of overflowing the row.
assert(app.includes('flex flex-col xl:flex-row'), 'header must be two rows on mobile');
assert(app.includes('overflow-x-clip'), 'header must clip horizontal overflow');
assert(app.includes('aria-label="القائمة"'), 'hamburger must stay reachable');
assert(app.includes('min-w-0 w-full truncate'), 'branch select must shrink/truncate');
assert(app.includes('hidden sm:block shrink-0'), 'activity switcher hidden on small phones');
assert(app.includes('aria-label="تواصل"'), 'intercom labelled even icon-only');

console.log('test-home-grid-nav: all passed');
