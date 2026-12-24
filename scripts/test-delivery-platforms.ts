import { readFileSync } from 'node:fs';
import {
  clampCommissionPercent,
  computeDeliveryCommission,
  DEFAULT_DELIVERY_PLATFORMS,
  getDeliveryPlatformOptions,
  sanitizeDeliveryPlatforms,
  filterDeliveryOrdersByPeriod,
  isDeliveryOrderSettled,
  summarizeDeliveryPlatforms,
} from '../src/lib/deliveryPlatforms';
let pass = 0;
const ok = (n: string, c: boolean) => { console.log(c ? 'PASS' : 'FAIL', n); if (c) pass++; else process.exitCode = 1; };
const clean = sanitizeDeliveryPlatforms([
  { name: ' هنقرستيشن ', commissionPercent: 20 },
  { name: 'هنقرستيشن', commissionPercent: 99 },
  { name: 'جاهز', commissionPercent: 150 },
  { name: '', commissionPercent: 10 },
  { name: 'مرسول', commissionPercent: 'x' },
  'junk',
]);
ok('trim + dedupe + clamp 0-100 + drop invalid', JSON.stringify(clean) === JSON.stringify([{ name: 'هنقرستيشن', commissionPercent: 20 }, { name: 'جاهز', commissionPercent: 100 }]));
ok('non-array -> empty (old shops keep defaults)', sanitizeDeliveryPlatforms(undefined).length === 0);
ok('getDeliveryPlatformOptions falls back to defaults', getDeliveryPlatformOptions(undefined).length === DEFAULT_DELIVERY_PLATFORMS.length);
ok('getDeliveryPlatformOptions prefers saved list', getDeliveryPlatformOptions(clean).length === 2);
ok('clampCommissionPercent clamps bounds & rounds', clampCommissionPercent(120) === 100 && clampCommissionPercent(-5) === 0 && clampCommissionPercent(17.346) === 17.35);
const comm = computeDeliveryCommission(200, 18);
ok('computeDeliveryCommission calculates deduction & net', comm.commissionPercent === 18 && comm.commissionAmount === 36 && comm.netAfterCommission === 164);
const roundTrip = JSON.parse(JSON.stringify({ deliveryPlatforms: clean }));
ok('backup JSON round trip preserves', sanitizeDeliveryPlatforms(roundTrip.deliveryPlatforms).length === 2);
const read = (p: string) => readFileSync(p, 'utf8');
ok('cloud+local save/restore wired', read('src/services/shopService.ts').includes('patch.deliveryPlatforms') && read('src/services/localOfflineStore.ts').includes('deliveryPlatforms: sanitizeDeliveryPlatforms'));
ok('invoice commission fields persisted cloud+local+orders',
  read('src/services/shopService.ts').includes('deliveryCommissionAmount') &&
  read('src/services/localOfflineStore.ts').includes('deliveryCommissionAmount') &&
  read('src/services/restaurantService.ts').includes('deliveryCommissionPercent'));
ok('rules allow deliveryPlatforms list<=20 + invoice commission fields',
  read('firestore.rules').includes('data.deliveryPlatforms.size() <= 20') &&
  read('firestore.rules').includes('deliveryCommissionAmount') &&
  read('firestore.rules').includes('deliveryCommissionPercent'));
ok('UI add/select auto-fill & invoice/receipt commission display',
  read('src/components/views/DeliveryAndMenuView.tsx').includes('إضافة / تحديث منصة') &&
  read('src/components/views/SalesView.tsx').includes('خصم شركة التوصيل') &&
  read('src/components/views/TablesPosView.tsx').includes('خصم شركة التوصيل') &&
  read('src/components/PrintReceiptModal.tsx').includes('خصم شركة التوصيل') &&
  read('src/components/PrintReceiptModal.tsx').includes('deliveryCommission > 0') &&
  read('src/components/PrintReceiptModal.tsx').includes('صافي بعد عمولة التوصيل'));
ok('blueprint synced with delivery commission fields',
  read('firebase-blueprint.json').includes('"deliveryCommissionAmount"') &&
  read('firebase-blueprint.json').includes('"deliveryCommissionPercent"'));
ok('PIN bounce fixes present in App and StaffSwitchModal',
  read('src/App.tsx').includes('if (!workspaceDataLoaded) return;') &&
  read('src/App.tsx').includes('setShop((prev) => (prev ? { ...prev, onboardingCompleted: true } : prev));') &&
  read('src/components/StaffSwitchModal.tsx').includes('liveSelectedUser'));

const settleOrders = [
  { platformName: 'جاهز', subtotal: 100, commissionAmount: 18, netAmount: 82, orderDate: '2026-12-20', status: 'مكتمل', settlementStatus: 'مسوّى' },
  { platformName: 'جاهز', subtotal: 50, commissionAmount: 9, netAmount: 41, orderDate: '2026-12-22', status: 'مكتمل' },
  { platformName: 'جاهز', subtotal: 999, commissionAmount: 1, netAmount: 998, orderDate: '2026-12-22', status: 'ملغي' },
  { platformName: 'مرسول', subtotal: 33.33, commissionAmount: 6, netAmount: 27.33, orderDate: '2026-12-23', status: 'مكتمل', settlementStatus: 'غير مسوّى' },
];
const settleSummary = summarizeDeliveryPlatforms(settleOrders);
ok('legacy absent settlement = unsettled outstanding', !isDeliveryOrderSettled(settleOrders[1]) && settleSummary[0][1].outstandingNet === 41 && settleSummary[0][1].outstandingCount === 1);
ok('settled excluded from outstanding, totals unchanged', settleSummary[0][1].net === 123 && settleSummary[0][1].count === 2 && settleSummary[1][1].outstandingNet === 27.33);
ok('period filter inclusive', filterDeliveryOrdersByPeriod(settleOrders, '2026-12-22', '2026-12-22').length === 2 && filterDeliveryOrdersByPeriod(settleOrders, '', '').length === 4);
ok('settlement local+cloud+backup/restore+rules wired',
  read('src/services/restaurantService.ts').includes('setDeliveryPlatformOrderSettlement') &&
  read('src/services/restaurantService.ts').includes("settlementStatus: d.settlementStatus === 'مسوّى'") &&
  read('firestore.rules').includes("'settlementStatus', 'settledAt'") &&
  read('src/components/views/DeliveryAndMenuView.tsx').includes('المستحق لسه ما اتحوّلش'));
const fixed = computeDeliveryCommission(200, 0, 'fixed', 30);
ok('fixed commission amount & net', fixed.commissionAmount === 30 && fixed.netAfterCommission === 170 && fixed.commissionType === 'fixed');
const fixedCap = computeDeliveryCommission(20, 0, 'fixed', 30);
ok('fixed capped at base, net never negative', fixedCap.commissionAmount === 20 && fixedCap.netAfterCommission === 0);
const pctRound = computeDeliveryCommission(33.33, 18);
ok('percent rounding per invoice 5.9994 -> 6.00', pctRound.commissionAmount === 6 && pctRound.netAfterCommission === 27.33);
const fixedRound = computeDeliveryCommission(100, 0, 'fixed', 20.005);
ok('fixed rounding half-up 20.005 -> 20.01', fixedRound.commissionAmount === 20.01);
const fixedPlatforms = sanitizeDeliveryPlatforms([{ name: 'جاهز', commissionPercent: 0, commissionType: 'fixed', commissionFixedAmount: 25 }, { name: 'مرسول', commissionPercent: 15 }]);
ok('sanitize keeps fixed, legacy percent unchanged', fixedPlatforms[0].commissionType === 'fixed' && fixedPlatforms[0].commissionFixedAmount === 25 && !('commissionType' in fixedPlatforms[1]));
ok('fixed wired UI+services+rules',
  read('src/components/views/DeliveryAndMenuView.tsx').includes('مبلغ ثابت') &&
  read('src/components/views/SalesView.tsx').includes('deliveryCommissionFixedAmount') &&
  read('src/components/views/TablesPosView.tsx').includes('deliveryCommissionFixedAmount') &&
  read('src/components/PrintReceiptModal.tsx').includes('commissionLabel') &&
  read('firestore.rules').includes("'deliveryCommissionType', 'deliveryCommissionFixedAmount'") &&
  read('firestore.rules').includes("'commissionType', 'commissionFixedAmount'"));
ok('decimal half-up 17.5% of 103 = 18.03 net 84.97', (()=>{const c=computeDeliveryCommission(103,17.5);return c.commissionAmount===18.03&&c.netAfterCommission===84.97;})());
ok('decimal half-up 0.5% of 101 = 0.51 net 100.49', (()=>{const c=computeDeliveryCommission(101,0.5);return c.commissionAmount===0.51&&c.netAfterCommission===100.49;})());
ok('fixed 12.345 -> 12.35, capped 130 on 100 -> 100 net 0', computeDeliveryCommission(103,0,'fixed',12.345).commissionAmount===12.35 && computeDeliveryCommission(100,0,'fixed',130).commissionAmount===100 && computeDeliveryCommission(100,0,'fixed',130).netAfterCommission===0);
ok('zero-net settlement wired local+cloud+UI+rules, no treasury when collect 0',
  read('src/services/shopService.ts').includes('platformCommissionSettled') && read('src/services/shopService.ts').includes('if (collect > 0) batch.set') &&
  read('src/services/localOfflineStore.ts').includes('if (collect > 0) state.treasury.push') &&
  read('src/components/views/SalesView.tsx').includes('zeroNetSettlement') &&
  read('firestore.rules').includes("'platformCommissionSettled'") &&
  read('src/lib/saleReversal.ts').includes('platformCommissionSettled'));

// Functional zero-net settlement (local): closes, no treasury, no double, cancel no fake reversal.
{
  const m = new Map<string,string>();
  (globalThis as any).localStorage = { getItem:(k:string)=>m.get(k)??null, setItem:(k:string,v:string)=>void m.set(k,v), removeItem:(k:string)=>void m.delete(k), clear:()=>m.clear(), key:()=>null, length:0 };
  const sale:any={id:'z1',invoiceNumber:'INV-Z1',customerName:'منصة',customerPhone:'',items:[{itemId:'i1',itemName:'صنف',qty:1,unit:'كجم',unitPrice:100,lineTotal:100}],subtotal:100,serviceFee:0,discount:0,total:100,totalCost:60,paidAmount:0,paymentMethod:'آجل',status:'آجل',notes:'',invoiceDate:'2026-12-24',currency:'ر.س',deliveryPlatformName:'جاهز',deliveryCommissionType:'fixed',deliveryCommissionFixedAmount:130,deliveryCommissionAmount:100};
  m.set('mersaa_offline_db_v1', JSON.stringify({shop:{shopName:'تجريبي',currency:'ر.س',nextSaleSeq:2,nextPurchaseSeq:1},items:[],branchStock:[],parties:[],stocktakes:[],sales:[sale],purchases:[],treasury:[],staff:[],auditLogs:[],closings:[]}));
  const store:any = await import('../src/services/localOfflineStore');
  store.collectLocalSalePayment(sale, 0, {platformSettlement:true});
  let sales:any[]=[], treasury:any[]=[];
  store.subscribeLocalSales((d:any)=>sales=d)(); store.subscribeLocalTreasury((d:any)=>treasury=d)();
  ok('zero-net closes debt, settled=100, no treasury movement', sales[0].paidAmount===100 && sales[0].status==='مكتملة' && sales[0].platformCommissionSettled===100 && treasury.length===0);
  let threw=false; try{ store.collectLocalSalePayment(sales[0],0,{platformSettlement:true}); }catch{ threw=true; }
  ok('double settlement rejected', threw);
  store.cancelLocalSaleInvoice(sales[0]);
  store.subscribeLocalSales((d:any)=>sales=d)(); store.subscribeLocalTreasury((d:any)=>treasury=d)();
  ok('cancel after zero-net: no fake bank/cash reversal', sales[0].status==='ملغاة' && treasury.length===0);
}
console.log(`${pass} PASS`);
