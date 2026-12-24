import { planPartySettlement, assertPaidAmountWithinTotal, assertInvoiceDateNotFuture, assertValidStockQty, assertCollectionWithinRemaining } from '../src/services/localOfflineStore';
import { computeGlobalReceivablesAndPayables, computePartyLedger } from '../src/lib/partyBalance';
import { getSaleLineNetRevenue } from '../src/lib/taxUtils';
let pass=0; const ok=(n:string,c:boolean)=>{console.log(c?'PASS':'FAIL',n); if(c)pass++; else process.exitCode=1};
const throws=(fn:()=>void)=>{try{fn();return false}catch(e:any){return /[\u0600-\u06FF]/.test(e.message)}};
//1 double collection: invoice 100, collect 60 via party, remaining 40, over-collect blocked
const party:any={id:'p1',name:'عميل اختبار',type:'عميل',openingBalance:0};
const sale:any={id:'s1',customerId:'p1',customerName:'عميل اختبار',total:100,paidAmount:0,status:'آجل',invoiceDate:'2026-12-01',items:[]};
const plan=planPartySettlement({party,sales:[sale],purchases:[],treasury:[],amount:60,isCollect:true});
ok('1 allocation updates invoice paid to 60',plan.allocations[0].newPaidAmount===60);
ok('1 over-collect 70 > remaining blocked Arabic',throws(()=>planPartySettlement({party,sales:[{...sale,paidAmount:60}],purchases:[],treasury:[],amount:70,isCollect:true})));
ok('1 collectSale over remaining blocked',throws(()=>assertCollectionWithinRemaining(70,40,'مبلغ التحصيل')));
//2 negative count
ok('2 negative stocktake qty rejected',throws(()=>assertValidStockQty(-1,'الكمية الفعلية')));
//4 unregistered credit in receivables
const g=computeGlobalReceivablesAndPayables([party],[{...sale,id:'s2',customerId:'',customerName:'زائر',total:150,paidAmount:0}],[],[]);
console.log('receivables',JSON.stringify(g)); ok('4 unregistered credit counted',JSON.stringify(g).includes('150'));
//6 deposit > total
ok('6 deposit 80 on 57.5 blocked',throws(()=>assertPaidAmountWithinTotal('آجل' as any,80,57.5)));
//7 discount allocation
const inv:any={total:900,discount:100,taxAmount:0,items:[{lineTotal:600},{lineTotal:400}]};
const r0=getSaleLineNetRevenue(inv,inv.items[0]); const r1=getSaleLineNetRevenue(inv,inv.items[1]);
console.log('line revenues',r0,r1); ok('7 discount allocated 540+360=900',Math.abs((r0 as number)+(r1 as number)-900)<0.01);
//10 future date
ok('10 future invoice blocked',throws(()=>assertInvoiceDateNotFuture('2999-01-01')));
console.log('passed',pass);
