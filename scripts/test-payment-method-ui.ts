import { readFileSync } from 'fs';
let pass = 0;
const ok = (n: string, c: boolean) => { console.log(c ? 'PASS' : 'FAIL', n); if (c) pass++; else process.exitCode = 1; };
const treasury = readFileSync('src/components/views/TreasuryView.tsx', 'utf8');
const supplier = readFileSync('src/components/views/SupplierPaymentsView.tsx', 'utf8');
ok('treasury manual form has payment method selector', treasury.includes('طريقة الدفع') && treasury.includes('تحويل بنكي / بطاقة'));
ok('treasury passes paymentMethod to service', /addManualTreasuryTx\(uid, \{[\s\S]*?paymentMethod,/.test(treasury));
ok('supplier form has payment method selector', supplier.includes('طريقة الدفع') && supplier.includes('تحويل بنكي / بطاقة'));
ok('supplier party settlement passes paymentMethod', /recordPartySettlement\([\s\S]*?paymentMethod,\s*\);/.test(supplier));
ok('supplier invoice payment passes paymentMethod', /payPurchaseBalance\(uid, selectedPurchase, numAmount, \{[\s\S]*?paymentMethod,/.test(supplier));
console.log(pass, 'PASS');
// backup version guard
import { parseShopBackup } from '../src/services/shopService';
const base = { shop: {}, items: [], sales: [], purchases: [], treasury: [] };
ok('backup v5 accepted', parseShopBackup(JSON.stringify({ ...base, version: 5 })).version === 5);
ok('backup legacy no-version accepted', !!parseShopBackup(JSON.stringify(base)));
let rejected = false;
try { parseShopBackup(JSON.stringify({ ...base, version: 999 })); } catch (e: any) { rejected = /أحدث/.test(e.message); }
ok('backup future version rejected Arabic', rejected);
// print isolation + batches cost gating (A-to-Z audit)
import { readFileSync as rf } from 'fs';
const css = rf('src/index.css', 'utf8');
ok('print isolation hides non-print UI', css.includes('body *') && css.includes('visibility: hidden') && css.includes('.print-only *'));
ok('80mm fits printable width', css.includes('width: 72mm'));
const batches = rf('src/components/views/BatchesView.tsx', 'utf8');
ok('batches cost gated', batches.includes('canViewCost ? formatMoney(b.unitCost'));
