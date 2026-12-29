import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CASH_SUPPLIER_NAME,
  SUPPLIER_REQUIRED_ERROR,
  resolvePurchaseSupplier,
} from '../src/lib/purchaseSupplier';

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed++; console.log('ok -', name); };

// Reviewer case: no supplier chosen, "اعتماد الشراء وإضافة للمخزون" stayed
// enabled and silently did nothing (error rendered off-screen at form top).

check('cash purchase with no supplier defaults to cash supplier', () => {
  const r = resolvePurchaseSupplier('', 'نقدي');
  assert.equal(r.ok, true);
  assert.equal(r.supplierName, CASH_SUPPLIER_NAME);
  assert.equal(r.isCashDefault, true);
  assert.equal(r.error, null);
});

check('whitespace-only supplier counts as empty for cash default', () => {
  assert.equal(resolvePurchaseSupplier('   ', 'نقدي').supplierName, CASH_SUPPLIER_NAME);
});

check('credit purchase with no supplier is rejected with named error', () => {
  const r = resolvePurchaseSupplier('', 'آجل');
  assert.equal(r.ok, false);
  assert.equal(r.error, SUPPLIER_REQUIRED_ERROR);
  assert.match(r.error!, /اختر المورد أو أضف مورداً جديداً/);
});

check('bank-transfer purchase with no supplier is rejected too', () => {
  assert.equal(resolvePurchaseSupplier('', 'تحويل بنكي').ok, false);
});

check('named supplier passes trimmed for every payment method', () => {
  for (const m of ['نقدي', 'آجل', 'تحويل بنكي'] as const) {
    const r = resolvePurchaseSupplier('  شركة النور  ', m);
    assert.equal(r.ok, true);
    assert.equal(r.supplierName, 'شركة النور');
    assert.equal(r.isCashDefault, false);
  }
});

check('PurchasesView wires resolution, visible warning and focus', () => {
  const view = fs.readFileSync('src/components/views/PurchasesView.tsx', 'utf8');
  assert.match(view, /resolvePurchaseSupplier\(supplierName, paymentMethod\)/);
  // Resolved (possibly default cash) name is what create/update save.
  assert.equal(view.match(/supplierName: effectiveSupplierName/g)?.length, 2);
  // Warning is rendered above the submit button, not only at form top.
  const warnIdx = view.lastIndexOf('{SUPPLIER_REQUIRED_ERROR}');
  const btnIdx = view.indexOf('اعتماد الشراء وإضافة للمخزون');
  assert.ok(warnIdx > 0 && warnIdx < btnIdx, 'warning must sit above approve button');
  assert.match(view, /role="alert"[\s\S]{0,200}\{SUPPLIER_REQUIRED_ERROR\}/);
  // Rejection focuses the supplier field instead of failing silently.
  assert.match(view, /getElementById\('purchase-supplier-name'\)\?\.focus\(\)/);
  assert.match(view, /id="purchase-supplier-name"/);
  // Cash-default hint explains what will be recorded.
  assert.match(view, /هتتسجل الفاتورة النقدية باسم/);
});

console.log(`Nashar-Mark purchase supplier: ${passed}/6 passed`);
