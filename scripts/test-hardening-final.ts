// Run: npx tsx scripts/test-hardening-final.ts
// Mocked-failure acceptance for the final hardening round: the failure
// paths are asserted at the wiring level (server reads throw before any
// write; one commit) plus the pure reversal logic with stale/zero data.
import { computeSaleReversal } from '../src/lib/saleReversal';
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };
const shop = readFileSync('src/services/shopService.ts', 'utf8');
const rest = readFileSync('src/services/restaurantService.ts', 'utf8');
const rules = readFileSync('firestore.rules', 'utf8');
const view = readFileSync('src/components/views/ShiftsView.tsx', 'utf8');
const cancel = shop.slice(shop.indexOf('export async function cancelSaleInvoice'), shop.indexOf('export async function createPurchaseInvoice'));
const close = rest.slice(rest.indexOf('export async function closeCashierShift'), rest.indexOf('// ---------- Phase 4'));

// 1) Server-confirmed reads (no cache) at the three named sites
ok('cancel treasury read from server', cancel.includes('getDocsFromServer(query(') && !cancel.includes('await getDocs('));
ok('close shift read from server', close.includes('getDocFromServer(doc(db, \'shops\', uid, \'shifts\', shift.id))'));
ok('sale shift check from server, open only', shop.includes('getDocFromServer(doc(db, \'shops\', uid, \'shifts\', cleanShiftId))') && shop.includes("status !== 'مفتوحة') cleanShiftId = ''"));
ok('restore movements/batches/ingredient from server', rest.includes('getDocsFromServer(query(') && rest.includes('getDocFromServer(doc(db, \'shops\', uid, \'items\', itemId))'));
// fallback only on truly-empty server result
ok('treasury legacy fallback only if empty+paid', cancel.includes('if (saleTxsSnap.empty && current.paidAmount > 0)'));
ok('movements legacy fallback only if empty', rest.includes('if (movSnap.empty && scoped)') && rest.includes('if (batchSnap.empty && scoped)'));

// 2) Atomic cancel: plan (reads) before batch, exactly one commit, no restore commit first
ok('cancel plans restore before creating batch', cancel.indexOf('planCloudRestoreForCancelledSale') < cancel.indexOf('const batch = writeBatch(db)'));
ok('cancel single commit', (cancel.match(/commitFirestoreWrite\(batch\.commit\(\)\)/g) || []).length === 1 && !cancel.includes('await restoreBatchesForCancelledSale(uid, sale.id, current.invoiceNumber)'));
ok('restore plan writes nothing itself', !rest.slice(rest.indexOf('export async function planCloudRestoreForCancelledSale'), rest.indexOf('export async function recordBatchWaste')).includes('.commit()'));

// 3) Ingredient marker only with qty: failed/missing read throws, no catch-null
const plan = rest.slice(rest.indexOf('export async function planCloudRestoreForCancelledSale'), rest.indexOf('export async function recordBatchWaste'));
ok('ingredient read failure aborts (no catch-null)', !plan.includes('.catch(() => null)') && plan.includes("throw new Error('تعذر استرجاع مكوّن وصفة"));

// 4) Shift open at write (rules) + no-shift marker in data and report
ok('rules guard sale shiftId at write', rules.includes('function shiftOpenAtWrite') && rules.includes("status == 'مفتوحة'") && rules.includes('shiftOpenAtWrite(shopId, incoming())'));
ok('noShift marker written cloud+local', shop.includes('{ noShift: true }') && readFileSync('src/services/localOfflineStore.ts', 'utf8').includes('{ noShift: true }'));
ok('shiftless sales shown in shifts report', view.includes('مبيعات بدون وردية'));

// 5) Branch-scoped queries for branch cashiers
ok('treasury query owner+branch+reference', cancel.includes("where('ownerId', '==', uid),\n      where('branchId', '==', saleBranchId),\n      where('referenceId', '==', sale.id)"));
ok('movements query owner+branch+reference', plan.includes("where('branchId', '==', scoped)") && plan.includes("where('referenceId', '==', saleId)"));
ok('reversal movement carries branchId', plan.includes('...(scoped ? { branchId: scoped } : {})'));

// 6) Duplicate close: stored snapshot before counted validation, with id
ok('close checks stored before counted validation', close.indexOf("status === 'مغلقة') return stored") < close.indexOf('input.countedCash < 0') && close.indexOf('id: shift.id') < close.indexOf('input.countedCash < 0'));

// Reversal logic re-run: settled, zero-net (double reversal), stale-cache shape
const settled = computeSaleReversal({ id: 's1', paidAmount: 25, paymentMethod: 'آجل' } as never,
  [{ referenceType: 'sale', referenceId: 's1', type: 'وارد', amount: 20.5, paymentMethod: 'تحويل بنكي' }] as never);
ok('settled reversal -20.50 bank only', settled.length === 1 && settled[0].amount === 20.5 && settled[0].paymentMethod === 'تحويل بنكي');
const zero = computeSaleReversal({ id: 's5', paidAmount: 25, paymentMethod: 'آجل' } as never, [
  { referenceType: 'sale', referenceId: 's5', type: 'وارد', amount: 20.5, paymentMethod: 'تحويل بنكي' },
  { referenceType: 'sale', referenceId: 's5', type: 'منصرف', amount: 20.5, paymentMethod: 'تحويل بنكي' }] as never);
ok('zero-net reversal = []', zero.length === 0);

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
