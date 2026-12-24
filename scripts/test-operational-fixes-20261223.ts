// Run: ./node_modules/.bin/tsx scripts/test-operational-fixes-20261223.ts
// Defects from live operational review 2026-12-23 (print line, setup
// draft, restore counter). License cross-instance has its own script.
// @ts-ignore minimal localStorage shim
globalThis.localStorage = (() => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  };
})();

const { formatAmount } = await import('../src/lib/format');
const { loadSetupDraft, saveSetupDraft, clearSetupDraft } = await import('../src/lib/setupDraft');
const { createBackupSnapshot, parseShopBackup, restoreShopBackup } = await import(
  '../src/services/shopService'
);
const { writeDurableCounters } = await import('../src/services/localOfflineStore');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++; else fail++;
};

// 3) Receipt line amounts: thousands separators, 2 decimals
ok('formatAmount large', formatAmount(1234567.89) === '1,234,567.89');
ok('formatAmount small', formatAmount(20) === '20.00');
ok('formatAmount zero', formatAmount(0) === '0.00');
ok('formatAmount NaN safe', formatAmount(Number.NaN) === '0.00');

// 2) Setup draft survives (simulated tab close = reload from storage), no PIN
saveSetupDraft({
  step: 2, shopName: 'محل اختبار', market: 'SA', currency: 'ر.س',
  businessType: 'seafood', taxEnabled: true, taxRate: 15, taxInclusive: true,
  phone: '0500000000', adminName: 'المدير العام',
});
const draft = loadSetupDraft();
ok('draft restored step2', draft?.step === 2);
ok('draft restored shop/market/tax', draft?.shopName === 'محل اختبار' && draft?.market === 'SA' && draft?.taxRate === 15);
ok('draft has no PIN field', draft !== null && !('pin' in draft) && !JSON.stringify(draft).includes('pinHash'));
clearSetupDraft();
ok('draft cleared on complete', loadSetupDraft() === null);

// 4) Restore: counter stays ahead of file + truthful warning
// Device already issued up to INV-0002, so durable counter = 3.
writeDurableCounters({ nextSaleSeq: 3, nextPurchaseSeq: 1 });
const backup = createBackupSnapshot({
  shop: {
    shopName: 'اختبار', currency: 'ر.س', phone: '', address: '',
    nextSaleSeq: 2, nextPurchaseSeq: 1, onboardingCompleted: true,
  } as never,
  items: [], parties: [], stocktakes: [],
  sales: [{
    id: 's1', invoiceNumber: 'INV-0001', customerName: 'عميل', customerPhone: '',
    items: [{ itemId: 'i1', itemName: 'صنف', qty: 1, unit: 'كجم', unitPrice: 200, lineTotal: 200 }],
    subtotal: 200, serviceFee: 0, discount: 0, total: 200, totalCost: 0,
    paidAmount: 200, paymentMethod: 'نقدي', status: 'مكتملة', notes: '',
    invoiceDate: '2026-12-23', currency: 'ر.س',
  }] as never,
  purchases: [], treasury: [], staff: [], auditLogs: [], closings: [],
});
const res = await restoreShopBackup('local_offline_shop', parseShopBackup(JSON.stringify(backup)));
ok('restore sales count', res.salesRestored === 1);
const warning = (res.restoreWarnings ?? []).find((w) => w.includes('INV-0003'));
ok('counter-kept-ahead warning names INV-0003 vs file INV-0002',
  Boolean(warning && warning.includes('INV-0002')));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
