// Run: ./node_modules/.bin/tsx scripts/test-license-modules.ts
import {
  applyLicenseModules,
  normalizeAllowedModules, LICENSE_MODULE_PRESETS,
} from '../src/lib/licenseModules';
import { DEFAULT_ADMIN_PERMISSIONS, canAccessTab } from '../src/lib/staffAuth';

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean) => {
  cond ? pass++ : fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`);
};

// normalize: old code / corrupt / valid
check('old code absent = all', normalizeAllowedModules(undefined) === 'all');
check('corrupt string = []', JSON.stringify(normalizeAllowedModules('bogus')) === '[]');
check('corrupt array = []', JSON.stringify(normalizeAllowedModules(['sales', 'bogus'])) === '[]');
check('null = []', JSON.stringify(normalizeAllowedModules(null)) === '[]');
check(
  'sales+purchases kept',
  JSON.stringify(normalizeAllowedModules(['sales', 'purchases'])) === '["sales","purchases"]',
);

// intersection: sales+purchases only, even for admin
const scoped = applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, ['sales', 'purchases']);
check('sales tab open', canAccessTab('sales', scoped));
check('purchases tab open', canAccessTab('purchases', scoped));
check('treasury hidden', !scoped.canViewTreasury && !canAccessTab('treasury', scoped));
check('customers hidden', !scoped.canViewCustomers);
check('suppliers hidden', !scoped.canViewSuppliers);
check('items hidden', !scoped.canViewItems);
check('reports/dashboard hidden', !scoped.canViewReportsSection && !scoped.canViewDashboard);
check('settings hidden', !scoped.canManageSettings && !scoped.canManageStaff);
check('backup always available', scoped.canBackupRestore === true);
check('basic shifts hidden', !scoped.canManageShifts && !canAccessTab('shifts', scoped));
check('basic kitchen hidden', !canAccessTab('kds', scoped));
check('basic delivery/menu hidden', !canAccessTab('delivery', scoped));
check('basic space/closing hidden', !scoped.canClosePeriod && !canAccessTab('storage', scoped));
check('discount kept with sales', scoped.maxDiscountPercent === 100);

// accounting preset modules
const acct = applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, [
  'sales',
  'purchases',
  'treasury',
  'customers',
  'suppliers',
  'reports',
]);
check('accounting treasury+parties open', acct.canViewTreasury && acct.canViewCustomers && acct.canViewSuppliers);
check('accounting inventory/settings closed', !acct.canViewItems && !acct.canManageSettings);
check('accounting shifts+closing open', canAccessTab('shifts', acct) && canAccessTab('storage', acct));
check('accounting kitchen/delivery closed', !canAccessTab('kds', acct) && !canAccessTab('delivery', acct));

const rest = applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, ['restaurant']);
check('restaurant tables/kitchen/delivery/shifts open',
  canAccessTab('tables', rest) && canAccessTab('kds', rest) &&
  canAccessTab('delivery', rest) && canAccessTab('shifts', rest));
check('restaurant closing closed, backup open', !canAccessTab('storage', rest) && rest.canBackupRestore);

const settingsOnly = applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, ['settings']);
check('settings closing open', canAccessTab('storage', settingsOnly));

// all / corrupt
check('all unchanged', applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, 'all').canViewTreasury);
const none = applyLicenseModules(DEFAULT_ADMIN_PERMISSIONS, []);
check('no modules: sales closed, backup open', !none.canViewSales && none.canBackupRestore);
check('no sales: discount 0', none.maxDiscountPercent === 0);


import { readFileSync } from 'node:fs';
const panel = readFileSync('src/components/OwnerLicensePanel.tsx','utf8');
check('preset full renamed', LICENSE_MODULE_PRESETS.find(p=>p.key==='full')?.label==='كل الوظائف');
check('basic preset 2', Array.isArray(LICENSE_MODULE_PRESETS[0].value) && LICENSE_MODULE_PRESETS[0].value.length===2);
check('accounting preset 6', Array.isArray(LICENSE_MODULE_PRESETS[1].value) && LICENSE_MODULE_PRESETS[1].value.length===6);
check('headings separated', panel.includes('1. نوع الترخيص') && panel.includes('2. النشاط') && panel.includes('3. باقة الوظائف') && panel.includes('ترخيص كامل'));
check('state labels', panel.includes('✓ مختار') && panel.includes('مش مختار'));
check('summary+9 confirm+back', panel.includes('ملخص قبل الإصدار') && panel.includes('تأكيد إصدار بكل الوظائف') && panel.includes('رجوع للتعديل') && panel.includes('setShowIssueSummary(true)'));

console.log(`\n${pass} PASS, ${fail} FAIL`);
if (fail) process.exit(1);
