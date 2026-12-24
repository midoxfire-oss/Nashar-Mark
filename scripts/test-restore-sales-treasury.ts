import { readFileSync } from 'node:fs';
// @ts-ignore minimal localStorage shim for localOfflineStore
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

const { createBackupSnapshot, parseShopBackup, restoreShopBackup } = await import(
  '../src/services/shopService'
);
const { subscribeLocalSales, subscribeLocalTreasury } = await import(
  '../src/services/localOfflineStore'
);

let pass = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++;
  else process.exitCode = 1;
};

const shop: any = {
  shopName: 'اختبار', currency: 'ج.م', phone: '', address: '',
  nextSaleSeq: 3, nextPurchaseSeq: 1, onboardingCompleted: true,
};
const sales: any[] = [
  { id: 'sale1', invoiceNumber: 'INV-1', customerName: 'عميل', customerPhone: '',
    items: [{ itemId: 'i1', name: 'سمك', qty: 2, price: 50, total: 100 }],
    subtotal: 100, serviceFee: 0, discount: 0, total: 100, totalCost: 60,
    paidAmount: 100, paymentMethod: 'تحويل بنكي', status: 'مكتملة', notes: '',
    invoiceDate: '2026-12-18', currency: 'ج.م' },
  { id: 'sale2', invoiceNumber: 'INV-2', customerName: 'عميل نقدي', customerPhone: '',
    items: [{ itemId: 'i1', name: 'سمك', qty: 1, price: 30, total: 30 }],
    subtotal: 30, serviceFee: 0, discount: 0, total: 30, totalCost: 18,
    paidAmount: 30, paymentMethod: 'نقدي', status: 'مكتملة', notes: '',
    invoiceDate: '2026-12-18', currency: 'ج.م' },
];
const treasury: any[] = [
  { id: 'tx1', type: 'وارد', category: 'مبيعات', amount: 100, description: 'بيع بنكي',
    referenceType: 'sale', referenceId: 'sale1', txDate: '2026-12-18', currency: 'ج.م',
    paymentMethod: 'تحويل بنكي', createdAtMs: 1766000001000 },
  { id: 'tx2', type: 'وارد', category: 'مبيعات', amount: 30, description: 'بيع نقدي',
    referenceType: 'sale', referenceId: 'sale2', txDate: '2026-12-18', currency: 'ج.م',
    paymentMethod: 'نقدي', createdAtMs: 1766000002000 },
  { id: 'tx3', type: 'منصرف', category: 'مصروف تشغيل', amount: 20, description: 'مصروف',
    referenceType: 'manual', referenceId: '', txDate: '2026-12-18', currency: 'ج.م',
    paymentMethod: 'نقدي', createdAtMs: 1766000003000 },
];

const file = createBackupSnapshot({
  shop, items: [], parties: [], stocktakes: [], sales, purchases: [], treasury,
  staff: [], auditLogs: [], closings: [],
});
ok('export includes 2 sales + 3 treasury', file.sales.length === 2 && file.treasury.length === 3);
ok('export keeps treasury paymentMethod+createdAtMs',
  file.treasury[0].paymentMethod === 'تحويل بنكي' && (file.treasury[0] as any).createdAtMs === 1766000001000);

const parsed = parseShopBackup(JSON.stringify(file));
const res = await restoreShopBackup('local_offline_shop', parsed);
ok('restore counts sales=2 treasury=3', res.salesRestored === 2 && res.treasuryRestored === 3);
ok('no restore warnings on clean file', (res.restoreWarnings ?? []).length === 0);

let restoredSales: any[] = [];
let restoredTx: any[] = [];
subscribeLocalSales((rows: any[]) => (restoredSales = rows));
subscribeLocalTreasury((rows: any[]) => (restoredTx = rows));
ok('restored sales values match', restoredSales.length === 2 &&
  restoredSales.reduce((s, x) => s + x.total, 0) === 130);
ok('restored treasury values+methods match', restoredTx.length === 3 &&
  restoredTx.reduce((s, x) => s + (x.type === 'وارد' ? x.amount : -x.amount), 0) === 110 &&
  restoredTx.some((x) => x.paymentMethod === 'تحويل بنكي'));

// Old backup: sales without items / treasury zero amount -> warnings, no invention
const oldFile: any = JSON.parse(JSON.stringify(file));
oldFile.version = 4;
oldFile.sales.push({ id: 'sale-empty', items: [], total: 999 });
oldFile.treasury.push({ id: 'tx-zero', type: 'وارد', category: 'مبيعات', amount: 0,
  description: 'صفر', referenceType: 'manual', referenceId: '', txDate: '2026-12-18' });
const res2 = await restoreShopBackup('local_offline_shop', parseShopBackup(JSON.stringify(oldFile)));
ok('old backup restores valid rows only', res2.salesRestored === 2 && res2.treasuryRestored === 3);
ok('old backup warns about skipped rows in Arabic',
  (res2.restoreWarnings ?? []).length === 2 &&
  (res2.restoreWarnings ?? []).every((w) => w.includes('تنبيه')));

// Rules must accept the treasury shape restore writes
const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
ok('rules allow treasury paymentMethod/allocations/createdAtMs',
  rules.includes("'paymentMethod', 'allocatedAmount', 'allocations', 'createdAtMs'"));
ok('rules allow restored treasury original createdAt',
  rules.includes("'createdAtMs' in incoming() && incoming().createdAt <= request.time"));

// Restore code must await real commits, not the 2.5s race
const svc = readFileSync(new URL('../src/services/shopService.ts', import.meta.url), 'utf8');
const restoreSection = svc.slice(svc.indexOf('export async function restoreShopBackup'));
ok('restore awaits batch.commit directly (no swallowed rejection)',
  restoreSection.includes('await batch.commit()') &&
  !restoreSection.slice(0, 4000).includes('commitFirestoreWrite(batch.commit())'));

console.log(`\n${pass} PASS`);
