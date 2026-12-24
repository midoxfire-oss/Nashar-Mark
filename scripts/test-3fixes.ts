import { readFileSync } from 'node:fs';
import {
  classifyTreasuryChannel,
  computeTreasuryRunningBalances,
  sortTreasuryChronological,
  sumTreasuryByChannelCurrency,
} from '../src/lib/taxUtils';
import { createBackupSnapshot } from '../src/services/shopService';

let pass = 0;
const ok = (n: string, c: boolean) => {
  console.log(c ? 'PASS' : 'FAIL', n);
  if (c) pass++;
  else process.exitCode = 1;
};

// --- 1) Treasury running balance + paymentMethod through backup ---
// Same-day movements: cash in 318, bank sale 25, cash expense 143.
// Original creation order: cash, bank, expense => bank running = 343.
const t0 = 1766000000000;
const mkTx = (id: string, type: string, amount: number, ms: number, extra: any = {}) => ({
  id,
  ownerId: 'u1',
  type,
  category: type === 'وارد' ? 'مبيعات' : 'مصروف تشغيل',
  amount,
  description: id,
  referenceType: 'manual',
  referenceId: '',
  txDate: '2026-12-17',
  currency: 'ج.م',
  createdAt: { toMillis: () => ms },
  ...extra,
});
const sale: any = {
  id: 'sale-bank',
  paymentMethod: 'تحويل بنكي',
  currency: 'ج.م',
};
const treasury: any[] = [
  mkTx('tx-cash-in', 'وارد', 318, t0, { paymentMethod: 'نقدي' }),
  // bank sale movement WITHOUT its own paymentMethod (legacy row)
  mkTx('tx-bank-sale', 'وارد', 25, t0 + 1000, {
    referenceType: 'sale',
    referenceId: 'sale-bank',
  }),
  mkTx('tx-cash-exp', 'منصرف', 143, t0 + 2000, { paymentMethod: 'نقدي' }),
];
const shop: any = { shopName: 'اختبار', currency: 'ج.م', phone: '', address: '', nextSaleSeq: 1, nextPurchaseSeq: 1 };

function balances(txs: any[]) {
  const chrono = sortTreasuryChronological(txs).map((t: any) => ({
    id: t.id,
    type: t.type,
    amount: t.amount,
    currency: t.currency || 'ج.م',
  }));
  return computeTreasuryRunningBalances(chrono as any, 'ج.م').runningById;
}
function channelSums(txs: any[]) {
  const saleMap = new Map([[sale.id, sale.paymentMethod]]);
  const withChannel = txs.map((t: any) => ({
    ...t,
    channel: classifyTreasuryChannel(t, saleMap, new Map()),
  }));
  return sumTreasuryByChannelCurrency(withChannel as any, 'ج.م');
}

const before = balances(treasury);
ok('1 bank running balance before = 343', before.get('tx-bank-sale') === 343);

// Export -> JSON round-trip (what restore sees)
const backup = createBackupSnapshot({
  shop,
  items: [],
  parties: [],
  stocktakes: [],
  sales: [sale],
  purchases: [],
  treasury,
} as any);
const file = JSON.parse(JSON.stringify(backup));
const exportedBank = file.treasury.find((t: any) => t.id === 'tx-bank-sale');
ok('1 export preserves paymentMethod (backfilled from invoice)', exportedBank.paymentMethod === 'تحويل بنكي');
ok('1 export preserves createdAtMs', exportedBank.createdAtMs === t0 + 1000);

// Simulated restore (fresh empty device): rows as restore writes them —
// paymentMethod + createdAtMs kept, createdAt rebuilt from createdAtMs,
// input order shuffled to prove display/input order does not matter.
const restored = [...file.treasury].reverse().map((t: any) => ({
  ...t,
  createdAt: { toMillis: () => t.createdAtMs },
}));
const after = balances(restored);
ok(
  '1 running balance per id identical after restore',
  [...before.entries()].every(([id, v]) => after.get(id) === v),
);
ok('1 bank running balance after = 343 (not 200)', after.get('tx-bank-sale') === 343);

const sumsBefore = channelSums(treasury);
const sumsAfter = channelSums(restored);
const amt = (arr: any[]) => arr.find((a) => a.currency === 'ج.م')?.amount;
console.log('sums before', JSON.stringify(sumsBefore), 'after', JSON.stringify(sumsAfter));
ok('1 cash total 175 both', amt(sumsBefore.cashByCur) === 175 && amt(sumsAfter.cashByCur) === 175);
ok('1 bank total 25 both', amt(sumsBefore.bankByCur) === 25 && amt(sumsAfter.bankByCur) === 25);
ok('1 total 200 both', amt(sumsBefore.totalByCur) === 200 && amt(sumsAfter.totalByCur) === 200);

// Re-export after restore keeps paymentMethod
const rebackup = createBackupSnapshot({
  shop,
  items: [],
  parties: [],
  stocktakes: [],
  sales: [sale],
  purchases: [],
  treasury: restored,
} as any);
const reBank = (rebackup.treasury as any[]).find((t) => t.id === 'tx-bank-sale');
ok('1 re-export keeps paymentMethod', reBank.paymentMethod === 'تحويل بنكي');
ok('1 re-export keeps createdAtMs', reBank.createdAtMs === t0 + 1000);

// Tie-breaker: same txDate + same createdAtMs => deterministic by id
const tie = sortTreasuryChronological([
  mkTx('tx-b', 'وارد', 1, t0) as any,
  mkTx('tx-a', 'وارد', 1, t0) as any,
]);
ok('1 tie-breaker by id', tie[0].id === 'tx-a' && tie[1].id === 'tx-b');

// --- 2) Public menu local-only must not fake publish ---
const restSrc = readFileSync('src/services/restaurantService.ts', 'utf8');
ok(
  '2 local publish throws Arabic, no localStorage publish',
  restSrc.includes('النشر العام للمنيو غير متاح في وضع «محلي فقط»') &&
    !restSrc.includes('localStorage.setItem(LOCAL_PUBLIC_MENU_KEY'),
);
ok('2 unpublishPublicMenu deletes public doc', restSrc.includes('unpublishPublicMenu') && restSrc.includes("deleteDoc(doc(db, 'publicMenus', uid))"));
const viewSrc = readFileSync('src/components/views/DeliveryAndMenuView.tsx', 'utf8');
ok('2 unpublish button present', viewSrc.includes('إلغاء النشر'));
ok('2 local banner explains enabling cloud sync', viewSrc.includes('فعّل المزامنة السحابية'));

// --- 3) 58mm print CSS only ---
const css = readFileSync('src/index.css', 'utf8');
const block58 = css.slice(css.indexOf('.print-paper-58mm {'), css.indexOf('.print-paper-a4'));
ok('3 58mm width 48mm border-box', block58.includes('width: 48mm') && block58.includes('box-sizing: border-box'));
ok('3 58mm table fixed layout 100%', block58.includes('table-layout: fixed') && block58.includes('width: 100%'));
ok('3 58mm item names wrap', block58.includes('overflow-wrap: break-word'));
ok('3 80mm/A4 widths unchanged', css.includes('width: 72mm') && css.includes('width: 190mm'));
ok('3 58mm amounts nowrap, no anywhere break', block58.includes('white-space: nowrap') && !block58.includes('overflow-wrap: anywhere'));
ok('3 58mm numeric columns widened 30/18/24/28', ['width: 30%','width: 18%','width: 24%','width: 28%'].every((w) => block58.includes(w)));

console.log('passed', pass);
