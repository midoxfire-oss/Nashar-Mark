// Firestore emulator regression test: staff create/update with 45 permission keys.
// Run: firebase emulators:exec --only firestore --project marsaa-rules-test "node scripts/test-staff-rules-emulator.mjs firestore.rules"
// Requires @firebase/rules-unit-testing + firebase (dev only, not app deps).
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { readFileSync } from 'fs';
const rules = readFileSync(process.argv[2], 'utf8');
const uid = 'AbCdEfGhIjKlMnOpQrStUvWxYz12';
const boolKeys = ['canEdit','canDelete','canCancelInvoices','canStocktake','canAccessTreasury','canViewReports','canManageSettings','canViewDashboard','canViewDashboardBalances','canViewSales','canEditSales','canExportSales','canViewTables','canViewTreasury','canEditTreasury','canExportTreasury','canViewCustomers','canEditCustomers','canExportCustomers','canViewSuppliers','canEditSuppliers','canExportSuppliers','canViewItems','canEditItems','canEditPrices','canViewCostProfit','canExportItems','canViewPurchases','canEditPurchases','canExportPurchases','canViewReportsSection','canExportReports','canViewAuditLog','canExportAuditLog','canBackupRestore','canManageStaff','canManageLicenses','canClosePeriod','canManageShifts','canChangeBusinessType','canPublishMenu','canViewAllBranches','canManageBranches','canViewOtherBranchesStock'];
const perms45 = {}; for (const k of boolKeys) perms45[k] = true; perms45.maxDiscountPercent = 100;
const payload = (over={}) => ({ ownerId: uid, name: 'المدير العام', role: 'مدير', pinHash: 'p2:'+'a'.repeat(32)+':'+'b'.repeat(64), hasPin: true, active: true, isOwnerAdmin: true, permissions: perms45, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over });
const env = await initializeTestEnvironment({ projectId: 'marsaa-rules-test', firestore: { rules, host: '127.0.0.1', port: 8080 } });
await env.clearFirestore();
await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'shops', uid), { ownerId: uid, shopName: 'محل تجريبي سحابي - اختبار مرساة', currency: 'ر.س', phone:'', address:'', nextSaleSeq: 1, nextPurchaseSeq: 1, market:'SA', businessType:'general', taxEnabled:true, taxRate:15, taxInclusive:true, taxRegistrationNumber:'', onboardingCompleted:false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }); });
const db = env.authenticatedContext(uid, { email: 'midoxxfire@gmail.com', email_verified: true }).firestore();
const ref = doc(db, 'shops', uid, 'staff', 'usr_owner_admin');
async function t(label, fn, expectOk) {
  try { await fn(); console.log(label, '=> OK', expectOk ? 'PASS' : 'FAIL(expected deny)'); }
  catch (e) { console.log(label, '=> DENIED', e.code, expectOk ? 'FAIL(expected ok)' : 'PASS'); }
}
await t('create-45perms', () => setDoc(ref, payload()), true);
await t('update-45perms', () => updateDoc(ref, { name: 'المدير العام', role: 'مدير', pinHash: 'p2:'+'c'.repeat(32)+':'+'d'.repeat(64), hasPin: true, active: true, isOwnerAdmin: true, permissions: perms45, updatedAt: serverTimestamp() }), true);
await t('create-extra-perm-key', () => setDoc(doc(db,'shops',uid,'staff','usr_x1'), payload({ permissions: { ...perms45, canHack: true } })), false);
await t('create-maxdiscount-101', () => setDoc(doc(db,'shops',uid,'staff','usr_x2'), payload({ permissions: { ...perms45, maxDiscountPercent: 101 } })), false);
const other = env.authenticatedContext('ZzYyXxWwVvUuTtSsRrQqPpOoNnMm', { email: 'other@example.com', email_verified: true }).firestore();
await t('create-non-owner', () => setDoc(doc(other,'shops',uid,'staff','usr_x3'), payload()), false);
await t('create-cashier-45', () => setDoc(doc(db,'shops',uid,'staff','usr_cashier1'), payload({ name:'كاشير', role:'كاشير', isOwnerAdmin:false })), true);
await env.cleanup();
process.exit(0);
