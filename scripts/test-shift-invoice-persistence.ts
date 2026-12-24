// Run: npx tsx scripts/test-shift-invoice-persistence.ts
// Repro for build 1797769158947: closed shift reopens after full
// logout/login and a new sale reuses INV-0034 with a different sale id.
// Sequence: open shift -> invoice -> close -> full reinit (read only from
// persisted storage) -> read. Plus the rollback conditions observed live:
// counter behind existing invoices, rules rejecting the close patch,
// startup overwriting the shop doc on a cache miss, and write rejections
// swallowed after a 2.5s race (pending write rolls back on re-login).
import { readFileSync } from 'node:fs';

// In-memory localStorage before importing the stores.
const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};

const local = await import('../src/services/localOfflineStore');
const rest = await import('../src/services/restaurantService');
const uid = local.LOCAL_OFFLINE_UID;
const actor = { id: 'mgr', name: 'مدير اختبار', role: 'مدير' } as never;

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = '') => {
  cond ? pass++ : fail++;
  console.log(cond ? 'PASS' : 'FAIL', name, extra);
};
const rawDb = () => JSON.parse(mem.get('mersaa_offline_db_v1') || '{}');
const rawRest = () => JSON.parse(mem.get('mersaa_restaurant_db_v1') || '{}');

// --- Sequence: shift + invoice + close, then full reinit read ---
const itemId = local.saveLocalFishItem({
  name: 'صنف اختبار استمرارية', category: 'أسماك' as never, unit: 'كجم' as never,
  buyPrice: 60, sellPrice: 100, stockQty: 10, minStock: 0, active: true,
}, actor);
const shiftId = await rest.openCashierShift(uid, { registerName: 'QA-PERSIST', openingFloat: 200, actor });
const sale1 = local.createLocalSaleInvoice({
  customerId: '', customerName: 'عميل نقدي', customerPhone: '',
  lines: [{ itemId, qty: 1, unitPrice: 25, lineTotal: 25, costPrice: 15 }],
  serviceFee: 0, discount: 0, paymentMethod: 'نقدي' as never, paidAmount: 25,
  notes: '', invoiceDate: '2026-12-20', shiftId,
}, actor);
let sales: unknown[] = []; let treasury: unknown[] = [];
local.subscribeLocalSales((r) => { sales = r; })();
local.subscribeLocalTreasury((r) => { treasury = r; })();
let shifts: { id: string; status: string }[] = [];
rest.subscribeShifts(uid, (r) => { shifts = r as never; })();
const openShift = shifts.find((s) => s.id === shiftId)!;
const closed = await rest.closeCashierShift(uid, openShift as never, {
  countedCash: 225, varianceReason: '', actor, sales: sales as never, treasury: treasury as never,
});

// Full reinit: nothing in memory counts, only persisted storage.
const dbAfter = rawDb(); const restAfter = rawRest();
const shiftAfter = (restAfter.shifts || []).find((s: { id: string }) => s.id === shiftId);
ok('closed shift survives reinit', shiftAfter?.status === 'مغلقة' && shiftAfter?.countedCash === 225 && shiftAfter?.variance === 0,
  JSON.stringify(shiftAfter && { status: shiftAfter.status, countedCash: shiftAfter.countedCash }));
ok('invoice survives reinit', (dbAfter.sales || []).some((s: { id: string }) => s.id === sale1.saleId));
ok('counter persisted past invoice', (dbAfter.shop?.nextSaleSeq || 0) >= 2, `nextSaleSeq=${dbAfter.shop?.nextSaleSeq}`);
ok('close returned closed snapshot', closed.status === 'مغلقة');

// Sale after close must not attach to the closed shift, number must differ.
const sale2 = local.createLocalSaleInvoice({
  customerId: '', customerName: 'عميل نقدي', customerPhone: '',
  lines: [{ itemId, qty: 1, unitPrice: 25, lineTotal: 25, costPrice: 15 }],
  serviceFee: 0, discount: 0, paymentMethod: 'نقدي' as never, paidAmount: 25,
  notes: '', invoiceDate: '2026-12-20', shiftId,
}, actor);
const sale2Row = (rawDb().sales || []).find((s: { id: string }) => s.id === sale2.saleId);
ok('later sale not attached to closed shift', !sale2Row?.shiftId);
ok('later sale number differs', sale2.invoiceNumber !== sale1.invoiceNumber, `${sale1.invoiceNumber} -> ${sale2.invoiceNumber}`);

// --- Observed rollback: INV-0034 exists but counter fell back to 34 ---
const db = rawDb();
db.sales.push({ ...db.sales[0], id: 'sale_existing_34', invoiceNumber: 'INV-0034' });
db.shop.nextSaleSeq = 34;
mem.set('mersaa_offline_db_v1', JSON.stringify(db));
const sale3 = local.createLocalSaleInvoice({
  customerId: '', customerName: 'عميل نقدي', customerPhone: '',
  lines: [{ itemId, qty: 1, unitPrice: 25, lineTotal: 25, costPrice: 15 }],
  serviceFee: 0, discount: 0, paymentMethod: 'نقدي' as never, paidAmount: 25, notes: '', invoiceDate: '2026-12-20',
}, actor);
const numbers = (rawDb().sales || []).map((s: { invoiceNumber: string }) => s.invoiceNumber);
ok('counter rollback cannot duplicate INV-0034', sale3.invoiceNumber !== 'INV-0034' && new Set(numbers).size === numbers.length,
  `got ${sale3.invoiceNumber}`);

// Custom duplicate number must be rejected, not saved twice.
let dupRejected = false;
try {
  local.createLocalSaleInvoice({
    invoiceNumber: 'INV-0034', customerId: '', customerName: 'عميل نقدي', customerPhone: '',
    lines: [{ itemId, qty: 1, unitPrice: 25, lineTotal: 25, costPrice: 15 }],
    serviceFee: 0, discount: 0, paymentMethod: 'نقدي' as never, paidAmount: 25, notes: '', invoiceDate: '2026-12-20',
  }, actor);
} catch { dupRejected = true; }
ok('custom duplicate invoice number rejected', dupRejected);

// --- Corrupt persisted DB must fail loud, never silently wipe on next save ---
mem.set('mersaa_offline_db_v1', '{"shop": truncated');
let corruptThrew = false;
try { local.saveLocalFishItem({ name: 'صنف آخر', category: 'أسماك' as never, unit: 'كجم' as never, buyPrice: 1, sellPrice: 2, stockQty: 1, minStock: 0, active: true }, actor); }
catch { corruptThrew = true; }
ok('corrupt local DB fails loud instead of wiping', corruptThrew && mem.get('mersaa_offline_db_v1') === '{"shop": truncated');

// --- Cloud write paths that lose writes on logout/login ---
const rules = readFileSync('firestore.rules', 'utf8');
const shopSrc = readFileSync('src/services/shopService.ts', 'utf8');
const restSrc = readFileSync('src/services/restaurantService.ts', 'utf8');
// Close patch sends bankInOther/bankOutOther/expectedBank (computeShiftTotals);
// rules must accept them or every cloud close is rejected and rolls back.
for (const f of ['expectedBank', 'bankInOther', 'bankOutOther']) {
  ok(`rules accept shift close field ${f}`, rules.includes(`'${f}'`));
}
ok('close patch really sends those fields', restSrc.includes('bankInOther: roundMoney(bankInOther)') && restSrc.includes('expectedBank,'));
// Startup must never overwrite an existing shop doc (counter reset) on a
// slow/cache-miss read: creation only on server-confirmed missing.
const ensureProfile = shopSrc.slice(shopSrc.indexOf('export async function ensureShopProfile'), shopSrc.indexOf('export interface StaffPinDiag'));
ok('ensureShopProfile creates only on server-confirmed missing', ensureProfile.includes('getDocFromServer') && !ensureProfile.includes('getDocSmart'));
const ensureMaster = shopSrc.slice(shopSrc.indexOf('export async function ensureShopMasterDoc'), shopSrc.indexOf('export async function ensureDefaultOwnerAdmin'));
ok('ensureShopMasterDoc creates only on server-confirmed missing', ensureMaster.includes('getDocFromServer') && !ensureMaster.includes('getDocSmart'));
// A write rejection must surface, not be swallowed by a 2.5s race that
// reports success while the pending write later rolls back.
const commitFn = shopSrc.slice(shopSrc.indexOf('async function commitFirestoreWrite'), shopSrc.indexOf('function sortMillis'));
ok('commitFirestoreWrite awaits the real commit (no success race)', !commitFn.includes('Promise.race') && commitFn.includes('await writePromise'));
// Seq-only shop update must be exactly +1 in rules, so a stale-counter
// batch is rejected whole instead of duplicating an invoice number.
ok('rules enforce nextSaleSeq +1 on seq-only update', rules.includes('incoming().nextSaleSeq == existing().nextSaleSeq + 1'));
ok('rules enforce nextPurchaseSeq +1 on seq-only update', rules.includes('incoming().nextPurchaseSeq == existing().nextPurchaseSeq + 1'));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
