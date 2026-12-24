import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildPartyMovementStatement,
  computePartyLedger,
} from '../src/lib/partyBalance';
import type {
  PartyAccount,
  PurchaseInvoice,
  SaleInvoice,
  TreasuryTransaction,
} from '../src/types/shop';

const currency = 'ج.م';

function makeParty(overrides: Partial<PartyAccount>): PartyAccount {
  return {
    id: 'p-1',
    ownerId: 'u-1',
    name: 'عميل تجريبي',
    phone: '01000000001',
    type: 'عميل',
    accountType: 'آجل',
    openingBalance: 0,
    notes: '',
    ...overrides,
  };
}

function makeSale(overrides: Partial<SaleInvoice>): SaleInvoice {
  return {
    id: 's-1',
    ownerId: 'u-1',
    invoiceNumber: 'INV-101',
    customerId: 'p-1',
    customerName: 'عميل تجريبي',
    customerPhone: '01000000001',
    items: [
      {
        itemId: 'i-1',
        itemName: 'بوري',
        sizeName: 'كبير',
        unit: 'كجم',
        qty: 2,
        unitPrice: 120,
        costPrice: 90,
        lineTotal: 240,
      },
      {
        itemId: 'i-2',
        itemName: 'جمبري',
        unit: 'كجم',
        qty: 1,
        unitPrice: 360,
        costPrice: 280,
        lineTotal: 360,
      },
    ],
    subtotal: 600,
    serviceFee: 0,
    discount: 0,
    total: 600,
    totalCost: 460,
    paidAmount: 200,
    paymentMethod: 'آجل',
    status: 'آجل',
    notes: 'تنظيف وشوي',
    invoiceDate: '2026-12-05',
    currency,
    ...overrides,
  };
}

function makePurchase(overrides: Partial<PurchaseInvoice>): PurchaseInvoice {
  return {
    id: 'pur-1',
    ownerId: 'u-1',
    invoiceNumber: 'PUR-201',
    supplierId: 'sup-1',
    supplierName: 'مورد البحر',
    supplierPhone: '01100000002',
    items: [
      {
        itemId: 'i-1',
        itemName: 'بوري خام',
        unit: 'كجم',
        qty: 10,
        unitCost: 80,
        lineTotal: 800,
      },
    ],
    total: 800,
    paidAmount: 300,
    paymentMethod: 'آجل',
    status: 'آجل',
    notes: 'توريد صباحي',
    invoiceDate: '2026-12-06',
    currency,
    ...overrides,
  };
}

function makeTx(overrides: Partial<TreasuryTransaction>): TreasuryTransaction {
  return {
    id: 'tx-1',
    ownerId: 'u-1',
    type: 'وارد',
    category: 'تحصيل آجل',
    amount: 150,
    description: 'دفعة من الحساب',
    referenceType: 'party',
    referenceId: 'p-1',
    txDate: '2026-12-10',
    currency,
    ...overrides,
  };
}

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('customer statement matches ledger, includes items, avoids allocated double-count, excludes cancelled', () => {
  const customer = makeParty({ id: 'c-1', name: 'مطعم النورس', type: 'عميل', openingBalance: 100 });
  const sales: SaleInvoice[] = [
    makeSale({ id: 's-1', customerId: 'c-1', customerName: 'مطعم النورس', total: 600, paidAmount: 250, invoiceDate: '2026-12-05' }),
    makeSale({ id: 's-cancel', customerId: 'c-1', customerName: 'مطعم النورس', total: 999, paidAmount: 0, status: 'ملغاة', invoiceDate: '2026-12-07' }),
  ];
  // Allocated settlement of 100 (50 allocated to invoice s-1 already inside paidAmount=250, 50 unallocated against opening)
  const treasury: TreasuryTransaction[] = [
    makeTx({ id: 'tx-alloc', referenceId: 'c-1', type: 'وارد', amount: 100, allocatedAmount: 50, txDate: '2026-12-10' }),
  ];

  const ledger = computePartyLedger(customer, sales, [], treasury);
  const stmt = buildPartyMovementStatement(customer, sales, [], treasury, currency);

  // Expected: opening 100 + unpaid sale (600 - 250 = 350) - unallocated settlement (50) = 400
  assert.equal(ledger.netBalance, 400);
  assert.equal(stmt.closingNetBalance, ledger.netBalance);
  assert.equal(stmt.closingDirection, 'receivable');
  assert.equal(stmt.cancelledSalesCount, 1);
  assert.equal(stmt.periodSalesCount, 1);
  assert.equal(stmt.periodSettlementsCount, 1);

  const saleRow = stmt.rows.find((r) => r.kind === 'sale');
  assert.ok(saleRow);
  assert.equal(saleRow.items.length, 2);
  assert.match(saleRow.itemsSummaryText, /بوري \(كبير\) × 2 كجم/);
  assert.match(saleRow.itemsSummaryText, /جمبري × 1 كجم/);

  const txRow = stmt.rows.find((r) => r.kind === 'collection');
  assert.ok(txRow);
  assert.equal(txRow.paidAmount, 100);
  assert.equal(txRow.allocatedSettlementAmount, 50);
  assert.equal(txRow.unallocatedSettlementAmount, 50);
  assert.equal(txRow.balanceDelta, -50);
});

check('supplier statement matches ledger with opening balance, purchase items, and payment', () => {
  const supplier = makeParty({ id: 'sup-1', name: 'مورد البحر', type: 'مورد', openingBalance: 200 });
  const purchases: PurchaseInvoice[] = [
    makePurchase({ id: 'pur-1', supplierId: 'sup-1', total: 800, paidAmount: 300, invoiceDate: '2026-12-06' }),
  ];
  const treasury: TreasuryTransaction[] = [
    makeTx({ id: 'tx-pay', referenceId: 'sup-1', type: 'منصرف', category: 'سداد مورد', amount: 250, allocatedAmount: 100, txDate: '2026-12-12' }),
  ];

  const ledger = computePartyLedger(supplier, [], purchases, treasury);
  const stmt = buildPartyMovementStatement(supplier, [], purchases, treasury, currency);

  // Expected: -(opening 200 + unpaid purchase 500 - unallocated pay 150) = -550
  assert.equal(ledger.netBalance, -550);
  assert.equal(stmt.closingNetBalance, -550);
  assert.equal(stmt.closingDirection, 'payable');
  assert.equal(stmt.closingRemaining, 550);

  const purRow = stmt.rows.find((r) => r.kind === 'purchase');
  assert.ok(purRow);
  assert.equal(purRow.items[0].itemName, 'بوري خام');
  assert.equal(purRow.items[0].unitPrice, 80);
});

check('dual-role party statement combines sales, purchases, and settlements cleanly', () => {
  const dual = makeParty({ id: 'd-1', name: 'شركة الميناء', type: 'عميل ومورد', openingBalance: 0 });
  const sales: SaleInvoice[] = [
    makeSale({ id: 'ds-1', customerId: 'd-1', customerName: 'شركة الميناء', total: 500, paidAmount: 0, invoiceDate: '2026-12-02' }),
  ];
  const purchases: PurchaseInvoice[] = [
    makePurchase({ id: 'dp-1', supplierId: 'd-1', supplierName: 'شركة الميناء', total: 900, paidAmount: 200, invoiceDate: '2026-12-04' }),
  ];
  const treasury: TreasuryTransaction[] = [
    makeTx({ id: 'dt-1', referenceId: 'd-1', type: 'منصرف', category: 'سداد مورد', amount: 150, txDate: '2026-12-08' }),
  ];

  const ledger = computePartyLedger(dual, sales, purchases, treasury);
  const stmt = buildPartyMovementStatement(dual, sales, purchases, treasury, currency);

  // Expected: +500 (sale) - 700 (purchase unpaid) + 150 (paid to party) = -50
  assert.equal(ledger.netBalance, -50);
  assert.equal(stmt.closingNetBalance, -50);
  assert.equal(stmt.rows[0].runningNetBalance, 500);
  assert.equal(stmt.rows[1].runningNetBalance, -200);
  assert.equal(stmt.rows[2].runningNetBalance, -50);
});

check('date-range filter computes prior balance row accurately', () => {
  const customer = makeParty({ id: 'c-2', name: 'أحمد علي', type: 'عميل', openingBalance: 100 });
  const sales: SaleInvoice[] = [
    makeSale({ id: 's-old', customerId: 'c-2', customerName: 'أحمد علي', total: 300, paidAmount: 100, invoiceDate: '2026-11-20' }),
    makeSale({ id: 's-new', customerId: 'c-2', customerName: 'أحمد علي', total: 200, paidAmount: 50, invoiceDate: '2026-12-10' }),
  ];

  const stmt = buildPartyMovementStatement(customer, sales, [], [], currency, {
    from: '2026-12-01',
    to: '2026-12-31',
  });

  // Prior before Dec 1: 100 opening + 200 unpaid = 300
  assert.equal(stmt.priorNetBalance, 300);
  assert.equal(stmt.rows[0].kind, 'prior');
  assert.equal(stmt.periodSalesCount, 1);
  assert.equal(stmt.periodSalesTotal, 200);
  // Closing: 300 + 150 = 450
  assert.equal(stmt.closingNetBalance, 450);
});

check('print CSS is clean without fragile :has() selectors or visibility-hidden blank-page trap', () => {
  const css = fs.readFileSync('src/index.css', 'utf8');
  assert.ok(!css.includes('visibility: hidden;'), 'should not rely on visibility: hidden blank-page trap');
  assert.ok(!css.includes('position: absolute !important;'), 'should not clip multi-page reports with position: absolute');
  assert.ok(!css.includes(':has(.print-only)'), 'must not rely on fragile :has() print hiding selectors');
  assert.ok(css.includes('body:not(.mersaa-print-doc)'), 'global hiding must skip standalone .mersaa-print-doc');
  assert.ok(css.includes(':where(.print-only table th)'), 'A4 table defaults must use :where() so thermal rules win');
  assert.ok(css.includes('.print-only .overflow-x-auto'), 'must expand overflow-x-auto containers on print');
  assert.ok(css.includes('display: table-header-group;'), 'table headers must repeat on multi-page print');
});

check('standalone printReport.ts escapes headers, strips non-print controls, and supports offline HTML/PDF download without window.open', () => {
  const engine = fs.readFileSync('src/lib/printReport.ts', 'utf8');
  assert.ok(engine.includes('function escapeHtml'), 'must escape header strings');
  assert.ok(engine.includes('mersaa-print-doc'), 'must mark standalone print doc body');
  assert.ok(engine.includes('mersaa-force-block'), 'must reveal hidden print:block headers');
  assert.ok(engine.includes('downloadPrintableHtml'), 'must export offline HTML/PDF download helper');
  assert.ok(engine.includes('win.print()'), 'must invoke iframe print synchronously in click gesture');
  assert.ok(!engine.includes('window.open('), 'must not use window.open');
  assert.ok(!engine.includes('window.alert('), 'must not use window.alert');
});

check('all report views and printable modals use printReportElement with zero direct window.print()', () => {
  const files = [
    'src/components/views/ReportsView.tsx',
    'src/components/views/PartiesView.tsx',
    'src/components/views/SupplierPaymentsView.tsx',
    'src/components/views/DeliveryAndMenuView.tsx',
    'src/components/views/StorageAndClosingView.tsx',
    'src/components/views/ItemsView.tsx',
    'src/components/PrintReceiptModal.tsx',
    'src/components/PrintZReportModal.tsx',
    'src/components/PrintKitchenTicketModal.tsx',
    'src/components/BarcodeLabelModal.tsx',
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(content.includes('printReportElement'), `${file} must use printReportElement`);
    assert.ok(content.includes('downloadPrintableHtml'), `${file} must provide downloadPrintableHtml fallback`);
    assert.ok(!content.includes('window.print('), `${file} must not call raw window.print()`);
    assert.ok(!content.includes('window.open('), `${file} must not use window.open`);
  }
  const app = fs.readFileSync('src/App.tsx', 'utf8');
  assert.ok(app.includes('print:pr-0'), 'App wrapper must clear sidebar padding in print');
});

console.log(`\nALL ${passed} PARTY STATEMENT & PRINT CHECKS PASSED`);
