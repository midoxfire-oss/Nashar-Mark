// Run: npx tsx scripts/test-cancel-settled-closed-shift.ts
import { computeSaleReversal, preserveClosedShifts } from '../src/lib/saleReversal';
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };

// 1) Settled platform delivery: total/paid 25, commission 4.50, bank receipt 20.50
const settled = computeSaleReversal(
  { id: 's1', paidAmount: 25, paymentMethod: 'آجل' } as never,
  [{ referenceType: 'sale', referenceId: 's1', type: 'وارد', amount: 20.5, paymentMethod: 'تحويل بنكي' }] as never,
);
ok('settled reversal = one bank -20.50, no drawer', settled.length === 1 && settled[0].amount === 20.5 && settled[0].paymentMethod === 'تحويل بنكي');

// Direct bank sale stays +25/-25 bank
const bank = computeSaleReversal(
  { id: 's2', paidAmount: 25, paymentMethod: 'تحويل بنكي' } as never,
  [{ referenceType: 'sale', referenceId: 's2', type: 'وارد', amount: 25, paymentMethod: 'تحويل بنكي' }] as never,
);
ok('direct bank reversal 25 bank', bank.length === 1 && bank[0].amount === 25 && bank[0].paymentMethod === 'تحويل بنكي');

// Cash sale + bank collection mixed
const mixed = computeSaleReversal(
  { id: 's3', paidAmount: 100, paymentMethod: 'نقدي' } as never,
  [
    { referenceType: 'sale', referenceId: 's3', type: 'وارد', amount: 60, paymentMethod: 'نقدي' },
    { referenceType: 'sale', referenceId: 's3', type: 'وارد', amount: 40, paymentMethod: 'تحويل بنكي' },
    { referenceType: 'sale', referenceId: 'other', type: 'وارد', amount: 999, paymentMethod: 'نقدي' },
  ] as never,
);
ok('mixed reversal per channel', mixed.length === 2 && mixed.reduce((a, r) => a + r.amount, 0) === 100);

// Legacy no treasury entries
const legacy = computeSaleReversal({ id: 's4', paidAmount: 30, paymentMethod: 'نقدي' } as never, []);
ok('legacy fallback paidAmount cash', legacy.length === 1 && legacy[0].amount === 30);

// Already reversed: net zero must not fall back to paidAmount (double reversal)
const zeroNet = computeSaleReversal(
  { id: 's5', paidAmount: 25, paymentMethod: 'آجل' } as never,
  [
    { referenceType: 'sale', referenceId: 's5', type: 'وارد', amount: 20.5, paymentMethod: 'تحويل بنكي' },
    { referenceType: 'sale', referenceId: 's5', type: 'منصرف', amount: 20.5, paymentMethod: 'تحويل بنكي' },
  ] as never,
);
ok('zero-net reversal = [] not 25', zeroNet.length === 0);

// 2) Closed shift immutable against stale whole-state write
const closed = { id: 'sh1', status: 'مغلقة', countedCash: 148, expectedCash: 148, variance: 0, salesCount: 2, totalSales: 125 };
const staleOpen = { id: 'sh1', status: 'مفتوحة', countedCash: 0, expectedCash: 173, variance: 0, salesCount: 3, totalSales: 150 };
const merged = preserveClosedShifts([closed], [staleOpen]);
ok('closed shift snapshot preserved', merged[0] === closed && merged[0].countedCash === 148 && merged[0].salesCount === 2);
const dropped = preserveClosedShifts([closed], []);
ok('closed shift not dropped', dropped.length === 1 && dropped[0] === closed);
const openMerged = preserveClosedShifts([{ id: 'sh2', status: 'مفتوحة' }], [{ id: 'sh2', status: 'مغلقة' }]);
ok('open shift can close', openMerged[0].status === 'مغلقة');

// Wiring checks
const local = readFileSync('src/services/localOfflineStore.ts', 'utf8');
const cloud = readFileSync('src/services/shopService.ts', 'utf8');
const rest = readFileSync('src/services/restaurantService.ts', 'utf8');
ok('local cancel uses reversal+channel', local.includes('computeSaleReversal(current, state.treasury)') && local.includes('paymentMethod: reversal.paymentMethod'));
ok('cloud cancel uses reversal+channel', cloud.includes('computeSaleReversal(current, saleTxs)'));
ok('local sale drops closed shiftId', local.includes("shift.status !== 'مفتوحة') cleanShiftId = ''"));
ok('cloud sale drops closed shiftId', cloud.includes("status !== 'مفتوحة') cleanShiftId = ''"));
ok('saveRestState preserves closed', rest.includes('preserveClosedShifts(loadRestState().shifts, state.shifts)'));
ok('close idempotent local+cloud', rest.includes("if (stored?.status === 'مغلقة') return stored;") && rest.includes('return { ...(existingSnap.data() as CashierShift), id: shift.id };'));
ok('cloud cancel read failure aborts (no catch-null)', !cloud.includes("where('referenceId', '==', sale.id), limit(100)),\n    ).catch(() => null)"));
ok('cloud close read failure aborts (no catch-null)', !rest.includes("doc(db, 'shops', uid, 'shifts', shift.id)).catch(() => null)"));
ok('cloud sale attaches only to confirmed-open shift', cloud.includes('Attach only to a shift confirmed open') && cloud.includes('catch { cleanShiftId = \'\'; }'));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
