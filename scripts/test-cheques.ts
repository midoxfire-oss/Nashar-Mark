import assert from 'node:assert/strict';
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

const { createBackupSnapshot, parseShopBackup, restoreShopBackup, createCheque, setChequeStatus } =
  await import('../src/services/shopService');
const { readLocalDbSnapshot } = await import('../src/services/localOfflineStore');
const { computePartyLedger } = await import('../src/lib/partyBalance');
const { chequeDueState, nextVoucherNumber, validateChequePhotoUrl, CHEQUE_PHOTO_MAX_CHARS } =
  await import('../src/lib/cheques');
const { setLicenseReadOnly } = await import('../src/lib/readOnlyGuard');

let pass = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++;
  else process.exitCode = 1;
};
const throwsAr = async (n: string, fn: () => unknown) => {
  try {
    await fn();
    ok(n, false);
  } catch (err) {
    ok(n, err instanceof Error && /[؀-ۿ]/.test(err.message));
  }
};

const UID = 'local_offline_shop';
const shop: any = {
  ownerId: UID, shopName: 'اختبار الشيكات', currency: 'ج.م', phone: '', address: '',
  nextSaleSeq: 2, nextPurchaseSeq: 2, onboardingCompleted: true, market: 'EG',
};
const parties: any[] = [
  { id: 'cust1', name: 'عميل الشيك', phone: '', type: 'عميل', accountType: 'آجل', openingBalance: 0, notes: '' },
  { id: 'supp1', name: 'مورد الشيك', phone: '', type: 'مورد', accountType: 'آجل', openingBalance: 0, notes: '' },
];
const sales: any[] = [{
  id: 'sale1', invoiceNumber: 'INV-0001', customerId: 'cust1', customerName: 'عميل الشيك',
  customerPhone: '', items: [{ itemId: 'i1', itemName: 'سكر', unit: 'قطعة', qty: 10, unitPrice: 100, costPrice: 60, lineTotal: 1000 }],
  subtotal: 1000, serviceFee: 0, discount: 0, total: 1000, totalCost: 600, paidAmount: 200,
  paymentMethod: 'آجل', status: 'آجل', notes: '', invoiceDate: '2026-12-20', branchId: 'main', currency: 'ج.م',
}];
const purchases: any[] = [{
  id: 'pur1', invoiceNumber: 'PUR-0001', supplierId: 'supp1', supplierName: 'مورد الشيك',
  supplierPhone: '', items: [{ itemId: 'i1', itemName: 'سكر', unit: 'قطعة', qty: 8, unitCost: 100, lineTotal: 800 }],
  total: 800, paidAmount: 0, paymentMethod: 'آجل', status: 'آجل', notes: '',
  invoiceDate: '2026-12-20', branchId: 'main', currency: 'ج.م',
}];
const photo = 'data:image/jpeg;base64,' + 'A'.repeat(400);
const seedCheques: any[] = [{
  id: 'chq_seed', branchId: 'main', direction: 'وارد', voucherNumber: 'RV-0001', amount: 300,
  currency: 'ج.م', bankName: 'بنك الاختبار', chequeNumber: '1001', partyId: 'cust1',
  partyName: 'عميل الشيك', issueDate: '2026-12-20', dueDate: '2026-12-25',
  status: 'قيد التحصيل', notes: 'مؤجل', photoUrl: photo,
}];

const file = createBackupSnapshot({
  shop, items: [], parties, stocktakes: [], sales, purchases, treasury: [],
  cheques: seedCheques, staff: [], auditLogs: [], closings: [],
});
ok('backup snapshot includes cheques + photo', file.cheques?.length === 1 && file.cheques[0].photoUrl === photo);
const res = await restoreShopBackup(UID, parseShopBackup(JSON.stringify(file)));
ok('restore counts cheques=1', res.chequesRestored === 1);

const state = () => readLocalDbSnapshot();
const custLedger = () => {
  const s = state();
  return computePartyLedger(s.parties.find((p: any) => p.id === 'cust1')!, s.sales, s.purchases, s.treasury, {
    currency: 'ج.م', shopCurrency: 'ج.م', parties: s.parties,
  });
};
const suppLedger = () => {
  const s = state();
  return computePartyLedger(s.parties.find((p: any) => p.id === 'supp1')!, s.sales, s.purchases, s.treasury, {
    currency: 'ج.م', shopCurrency: 'ج.م', parties: s.parties,
  });
};
const treasuryNet = () =>
  state().treasury.reduce((sum: number, t: any) => sum + (t.type === 'وارد' ? t.amount : -t.amount), 0);

ok('pending seed cheque: no treasury, customer still owes 800',
  state().treasury.length === 0 && custLedger().receivableBalance === 800);
ok('due state overdue/upcoming/settled',
  chequeDueState({ status: 'قيد التحصيل', dueDate: '2026-12-25' }, '2026-12-29').state === 'overdue' &&
  chequeDueState({ status: 'قيد التحصيل', dueDate: '2027-01-02' }, '2026-12-29').state === 'upcoming' &&
  chequeDueState({ status: 'تم التحصيل', dueDate: '2026-12-25' }, '2026-12-29').state === 'settled');
ok('voucher numbering RV/PV independent',
  nextVoucherNumber('وارد', seedCheques) === 'RV-0002' && nextVoucherNumber('صادر', seedCheques) === 'PV-0001');

// Incoming deferred cheque linked to customer.
const inCheque = await createCheque(UID, {
  direction: 'وارد', amount: 500, bankName: 'بنك الاختبار', chequeNumber: '1002',
  partyId: 'cust1', partyName: 'عميل الشيك', issueDate: '2026-12-29', dueDate: '2027-01-15',
  photoUrl: photo,
});
ok('incoming cheque سند قبض RV-0002 pending, photo kept',
  inCheque.voucherNumber === 'RV-0002' && inCheque.status === 'قيد التحصيل' && inCheque.photoUrl === photo);
ok('pending incoming: treasury untouched, balance still 800 (no double count)',
  state().treasury.length === 0 && custLedger().receivableBalance === 800);

const cleared = await setChequeStatus(UID, inCheque.id, 'clear');
ok('clear: status + clearedDate + deterministic tx id',
  cleared.status === 'تم التحصيل' && Boolean(cleared.clearedDate) && cleared.treasuryTxId === `chqtx-${inCheque.id}`);
ok('clear: exactly one bank movement وارد 500 تحويل بنكي',
  state().treasury.length === 1 && state().treasury[0].type === 'وارد' &&
  state().treasury[0].amount === 500 && state().treasury[0].paymentMethod === 'تحويل بنكي');
ok('clear: invoice paid 200->700, customer owes 300',
  state().sales[0].paidAmount === 700 && custLedger().receivableBalance === 300);
await setChequeStatus(UID, inCheque.id, 'clear');
ok('clear twice is idempotent: still one movement, paid still 700',
  state().treasury.length === 1 && state().sales[0].paidAmount === 700);
await throwsAr('cancel cleared cheque forbidden (Arabic)', () => setChequeStatus(UID, inCheque.id, 'cancel'));

// Bounce after clearing reverses bank + invoice + party exactly.
const bounced = await setChequeStatus(UID, inCheque.id, 'bounce');
ok('bounce cleared: reversal movement, net treasury 0',
  bounced.status === 'مرتد' && state().treasury.length === 2 && treasuryNet() === 0);
ok('bounce cleared: invoice paid back to 200, customer owes 800 again',
  state().sales[0].paidAmount === 200 && custLedger().receivableBalance === 800);
await setChequeStatus(UID, inCheque.id, 'bounce');
ok('bounce twice idempotent', state().treasury.length === 2 && treasuryNet() === 0);
await throwsAr('clear bounced cheque forbidden', () => setChequeStatus(UID, inCheque.id, 'clear'));
await throwsAr('cancel bounced cheque forbidden (no exit from bounced)', () =>
  setChequeStatus(UID, inCheque.id, 'cancel'));
ok('bounce-after-collection reversal description says بعد التحصيل',
  state().treasury.some((t: any) => t.id === `chqtx-${inCheque.id}-rev` && t.description.includes('ارتد بعد التحصيل')));

// Outgoing cheque to supplier.
const outCheque = await createCheque(UID, {
  direction: 'صادر', amount: 800, bankName: 'بنك الاختبار', chequeNumber: '2001',
  partyId: 'supp1', partyName: 'مورد الشيك', issueDate: '2026-12-29', dueDate: '2027-01-10',
});
ok('outgoing cheque سند دفع PV-0001, pending: payable still 800, net treasury 0',
  outCheque.voucherNumber === 'PV-0001' && suppLedger().payableBalance === 800 && treasuryNet() === 0);
await setChequeStatus(UID, outCheque.id, 'clear');
ok('outgoing clear: منصرف 800 bank, purchase paid in full, payable 0',
  treasuryNet() === -800 && state().purchases[0].paidAmount === 800 &&
  state().purchases[0].status === 'مكتملة' && suppLedger().payableBalance === 0);
await throwsAr('cancel paid outgoing cheque forbidden (bounce after payout instead)', () =>
  setChequeStatus(UID, outCheque.id, 'cancel'));

// Bounce after payout reverses bank + purchase + supplier debt exactly once.
const outBounced = await setChequeStatus(UID, outCheque.id, 'bounce');
ok('bounce after payout: status مرتد, reversal وارد 800, net treasury back to 0',
  outBounced.status === 'مرتد' && outBounced.reversalTxId === `chqtx-${outCheque.id}-rev` &&
  state().treasury.some((t: any) => t.id === `chqtx-${outCheque.id}-rev` && t.type === 'وارد' &&
    t.amount === 800 && t.paymentMethod === 'تحويل بنكي' && t.description.includes('ارتد بعد الصرف')) &&
  treasuryNet() === 0);
ok('bounce after payout: purchase unpaid again, supplier payable back to 800',
  state().purchases[0].paidAmount === 0 && state().purchases[0].status === 'آجل' &&
  suppLedger().payableBalance === 800);
const txAfterOutBounce = state().treasury.length;
await setChequeStatus(UID, outCheque.id, 'bounce');
ok('bounce after payout twice idempotent: no duplicate reversal',
  state().treasury.length === txAfterOutBounce && treasuryNet() === 0 &&
  suppLedger().payableBalance === 800);
await throwsAr('clear outgoing bounced cheque forbidden', () => setChequeStatus(UID, outCheque.id, 'clear'));

// Bounce/cancel while pending: no movement.
const pendingBounce = await createCheque(UID, {
  direction: 'وارد', amount: 100, bankName: 'بنك', chequeNumber: '1003',
  partyName: 'عميل حر', issueDate: '2026-12-29', dueDate: '2026-12-29',
});
const txCount = state().treasury.length;
await setChequeStatus(UID, pendingBounce.id, 'bounce');
ok('bounce pending: no treasury movement', state().treasury.length === txCount);
const pendingCancel = await createCheque(UID, {
  direction: 'صادر', amount: 50, bankName: 'بنك', chequeNumber: '2002',
  partyName: 'مورد حر', issueDate: '2026-12-29', dueDate: '2027-02-01',
});
await setChequeStatus(UID, pendingCancel.id, 'cancel');
ok('cancel pending: no treasury movement', state().treasury.length === txCount);
await throwsAr('bounce cancelled cheque forbidden (no exit from cancelled)', () =>
  setChequeStatus(UID, pendingCancel.id, 'bounce'));

// Validation + photo limits.
await throwsAr('amount zero rejected', () => createCheque(UID, {
  direction: 'وارد', amount: 0, bankName: 'بنك', chequeNumber: '1', partyName: 'س',
  issueDate: '2026-12-29', dueDate: '2026-12-29',
}));
await throwsAr('due before issue rejected', () => createCheque(UID, {
  direction: 'وارد', amount: 10, bankName: 'بنك', chequeNumber: '1', partyName: 'س',
  issueDate: '2026-12-29', dueDate: '2026-12-28',
}));
await throwsAr('missing bank rejected', () => createCheque(UID, {
  direction: 'وارد', amount: 10, bankName: '', chequeNumber: '1', partyName: 'س',
  issueDate: '2026-12-29', dueDate: '2026-12-29',
}));
await throwsAr('missing cheque number rejected', () => createCheque(UID, {
  direction: 'وارد', amount: 10, bankName: 'بنك', chequeNumber: '', partyName: 'س',
  issueDate: '2026-12-29', dueDate: '2026-12-29',
}));
await throwsAr('oversized photo rejected with Arabic size message', () =>
  validateChequePhotoUrl('data:image/jpeg;base64,' + 'A'.repeat(CHEQUE_PHOTO_MAX_CHARS)));
await throwsAr('non-image photo rejected', () => validateChequePhotoUrl('data:text/html;base64,AAAA'));
ok('small photo accepted', validateChequePhotoUrl(photo) === photo);

// Read-only licence blocks writes, including bounce after collection.
const roCheque = await createCheque(UID, {
  direction: 'وارد', amount: 10, bankName: 'بنك', chequeNumber: '1010',
  partyName: 'عميل حر', issueDate: '2026-12-29', dueDate: '2026-12-29',
});
await setChequeStatus(UID, roCheque.id, 'clear');
setLicenseReadOnly(true);
await throwsAr('read-only licence blocks cheque create', () => createCheque(UID, {
  direction: 'وارد', amount: 10, bankName: 'بنك', chequeNumber: '9', partyName: 'س',
  issueDate: '2026-12-29', dueDate: '2026-12-29',
}));
await throwsAr('read-only licence blocks cheque status change', () =>
  setChequeStatus(UID, 'chq_seed', 'clear'));
const txBeforeRoBounce = state().treasury.length;
await throwsAr('read-only licence blocks bounce after collection', () =>
  setChequeStatus(UID, roCheque.id, 'bounce'));
ok('read-only bounce attempt wrote nothing',
  state().treasury.length === txBeforeRoBounce &&
  state().cheques.find((c: any) => c.id === roCheque.id)?.status === 'تم التحصيل');
setLicenseReadOnly(false);

// Backup round-trip of the live state keeps every cheque incl. photo.
const s2 = state();
const file2 = createBackupSnapshot({
  shop: s2.shop, items: s2.items, parties: s2.parties, stocktakes: s2.stocktakes,
  sales: s2.sales, purchases: s2.purchases, treasury: s2.treasury, cheques: s2.cheques,
  staff: s2.staff, auditLogs: s2.auditLogs, closings: s2.closings,
});
const res2 = await restoreShopBackup(UID, parseShopBackup(JSON.stringify(file2)));
ok('backup round-trip restores all cheques with photo',
  res2.chequesRestored === s2.cheques.length &&
  state().cheques.some((c: any) => c.id === inCheque.id && c.photoUrl === photo && c.status === 'مرتد'));

// Wiring: rules + sync + UI present.
const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
ok('firestore.rules has cheques match + photo cap',
  rules.includes('match /cheques/{chequeId}') && rules.includes('350000'));
const sync = readFileSync(new URL('../src/services/localToCloudSync.ts', import.meta.url), 'utf8');
ok('local->cloud upload includes cheques', sync.includes("'cheques'"));
const view = readFileSync(new URL('../src/components/views/TreasuryView.tsx', import.meta.url), 'utf8');
ok('cheques section inside treasury (treasury permission)', view.includes('ChequesSection'));
ok('cheques section at top of treasury (above balances, entry form, movements)',
  view.indexOf('<ChequesSection') > 0 &&
  view.indexOf('<ChequesSection') < view.indexOf('رصيد الخزينة الإجمالي') &&
  view.indexOf('<ChequesSection') < view.indexOf('تسجيل حركة خزينة يدوية') &&
  view.indexOf('<ChequesSection') < view.indexOf('دفتر حركات الخزينة'));
const section = readFileSync(new URL('../src/components/ChequesSection.tsx', import.meta.url), 'utf8');
ok('UI: bounce button shown on cleared cheque with clear Arabic labels + confirmation',
  section.includes('ارتجاع بعد التحصيل') && section.includes('ارتجاع بعد الصرف') &&
  section.includes('تأكيد الارتجاع بعد التحصيل وعكس البنك؟') &&
  section.includes('تأكيد الارتجاع بعد الصرف وعكس البنك؟') &&
  // bounce button is outside the pending-only block, hidden only for bounced/cancelled
  section.includes("canEdit && c.status !== 'مرتد' && c.status !== 'ملغي'"));

assert.ok(pass >= 25);
console.log(`\n${pass} PASS`);
