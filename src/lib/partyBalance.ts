import { roundMoney } from './format';
import { MAIN_BRANCH_ID, normalizeBranchId } from './branches';
import type {
  PartyAccount,
  PurchaseInvoice,
  SaleInvoice,
  TreasuryTransaction,
} from '../types/shop';

export type BalanceDirection = 'receivable' | 'payable' | 'settled';

export interface PartyLedgerSummary {
  party: PartyAccount;
  invoicesCount: number;
  cashVolume: number;
  creditVolume: number;
  totalVolume: number;
  salesVolume: number;
  purchasesVolume: number;
  paidOnInvoices: number;
  directSettlements: number;
  settlementsReceived: number;
  settlementsPaid: number;
  /** Signed net balance from shop POV: >0 customer owes shop, <0 shop owes supplier */
  netBalance: number;
  /** Separate open amount owed BY the party TO the shop (مستحق عليه / للمتجر) */
  receivableBalance: number;
  /** Separate open amount owed TO the party BY the shop (مستحق له / على المتجر) */
  payableBalance: number;
  balanceDirection: BalanceDirection;
  /** Absolute remaining balance amount */
  remainingBalance: number;
  matchingSales: SaleInvoice[];
  matchingPurchases: PurchaseInvoice[];
  matchingSettlements: TreasuryTransaction[];
  /** Net balance per currency+branch (never summed across either). */
  balancesByCurrencyBranch: PartyCurrencyBranchBalance[];
  /** Name-only invoices withheld because another party shares the name. */
  ambiguousNameInvoices: number;
}

export interface PartyCurrencyBranchBalance {
  currency: string;
  branchId: string;
  netBalance: number;
  receivableBalance: number;
  payableBalance: number;
}

export interface PartyLedgerOptions {
  /** Scope the headline balance to this currency (others stay in the breakdown). */
  currency?: string;
  /** Scope the headline balance to this branch (legacy rows = main). */
  branchId?: string;
  /** Currency of the opening balance / rows without a currency. */
  shopCurrency?: string;
  /** All parties, so a name shared by two parties is never double-counted. */
  parties?: PartyAccount[];
}

/** Arabic-aware name key: ة/ه, ى/ي, hamza and diacritics do not split a party. */
export function normalizePartyNameKey(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

export function isCustomerRole(type: PartyAccount['type']): boolean {
  return type === 'عميل' || type === 'عميل ومورد';
}

export function isSupplierRole(type: PartyAccount['type']): boolean {
  return type === 'مورد' || type === 'عميل ومورد';
}

export function computePartyLedger(
  party: PartyAccount,
  sales: SaleInvoice[],
  purchases: PurchaseInvoice[],
  treasury: TreasuryTransaction[],
  options?: PartyLedgerOptions,
): PartyLedgerSummary {
  const normalizedName = normalizePartyNameKey(party.name);
  const canBeCustomer = isCustomerRole(party.type);
  const canBeSupplier = isSupplierRole(party.type);
  const shopCurrency = (options?.shopCurrency || options?.currency || '').trim();
  const scopeCurrency = (options?.currency || '').trim();
  const scopeBranch = (options?.branchId || '').trim();
  const rowCurrency = (c?: string) => (c || '').trim() || shopCurrency;
  const inScope = (row: { currency?: string; branchId?: string }) =>
    (!scopeCurrency || rowCurrency(row.currency) === scopeCurrency) &&
    (!scopeBranch || normalizeBranchId(row.branchId) === normalizeBranchId(scopeBranch));
  // A name-only invoice cannot be attributed when another party on the same
  // side shares the (normalized) name: counting it in both ledgers would
  // double the receivable/payable. It stays unlinked (counted once globally).
  const nameAmbiguous = (side: 'customer' | 'supplier') =>
    (options?.parties || []).some(
      (other) =>
        other.id !== party.id &&
        normalizePartyNameKey(other.name) === normalizedName &&
        (side === 'customer' ? isCustomerRole(other.type) : isSupplierRole(other.type)),
    );
  const customerNameAmbiguous = canBeCustomer && nameAmbiguous('customer');
  const supplierNameAmbiguous = canBeSupplier && nameAmbiguous('supplier');
  let ambiguousNameInvoices = 0;

  const allMatchingSales = canBeCustomer
    ? sales.filter((s) => {
        if (s.status === 'ملغاة') return false;
        if (s.customerId) return s.customerId === party.id;
        if (normalizePartyNameKey(s.customerName) !== normalizedName) return false;
        if (customerNameAmbiguous) { ambiguousNameInvoices += 1; return false; }
        return true;
      })
    : [];

  const allMatchingPurchases = canBeSupplier
    ? purchases.filter((p) => {
        if (p.status === 'ملغاة') return false;
        if (p.supplierId) return p.supplierId === party.id;
        if (normalizePartyNameKey(p.supplierName) !== normalizedName) return false;
        if (supplierNameAmbiguous) { ambiguousNameInvoices += 1; return false; }
        return true;
      })
    : [];

  const allMatchingSettlements = treasury.filter(
    (t) => t.referenceType === 'party' && t.referenceId === party.id,
  );

  const matchingSales = allMatchingSales.filter(inScope);
  const matchingPurchases = allMatchingPurchases.filter(inScope);
  const matchingSettlements = allMatchingSettlements.filter(inScope);
  // Opening balance lives in the shop currency on the main branch.
  const openingInScope =
    (!scopeCurrency || !shopCurrency || scopeCurrency === shopCurrency) &&
    (!scopeBranch || normalizeBranchId(scopeBranch) === MAIN_BRANCH_ID);
  const openingBalance = openingInScope ? party.openingBalance : 0;

  let cashVolume = 0;
  let creditVolume = 0;
  let salesVolume = 0;
  let salesPaid = 0;
  let purchasesVolume = 0;
  let purchasesPaid = 0;

  for (const inv of matchingSales) {
    salesVolume += inv.total;
    salesPaid += inv.paidAmount;
    if (inv.paymentMethod === 'آجل') {
      creditVolume += inv.total;
    } else {
      cashVolume += inv.total;
    }
  }

  for (const inv of matchingPurchases) {
    purchasesVolume += inv.total;
    purchasesPaid += inv.paidAmount;
    if (inv.paymentMethod === 'آجل') {
      creditVolume += inv.total;
    } else {
      cashVolume += inv.total;
    }
  }

  let settlementsReceived = 0;
  let settlementsPaid = 0;
  for (const tx of matchingSettlements) {
    // A settlement recorded from the customers/suppliers screen is allocated to
    // the party's open invoices (their paidAmount is updated), so only the
    // unallocated remainder (e.g. against the opening balance) may reduce the
    // balance here. Counting the allocated part again would double-collect.
    // Legacy settlements have no allocatedAmount and keep counting in full,
    // because they never updated any invoice.
    const allocatedRaw = (tx as { allocatedAmount?: unknown }).allocatedAmount;
    const allocated =
      typeof allocatedRaw === 'number' && Number.isFinite(allocatedRaw)
        ? Math.min(Math.max(0, allocatedRaw), Math.max(0, tx.amount))
        : 0;
    const unallocated = roundMoney(Math.max(0, tx.amount - allocated));
    if (tx.type === 'وارد') {
      settlementsReceived += unallocated;
    } else {
      settlementsPaid += unallocated;
    }
  }

  const totalVolume = roundMoney(salesVolume + purchasesVolume);
  const paidOnInvoices = roundMoney(salesPaid + purchasesPaid);
  const directSettlements = roundMoney(settlementsReceived + settlementsPaid);

  let rawNet = 0;
  if (party.type === 'عميل') {
    rawNet = openingBalance + (salesVolume - salesPaid) - settlementsReceived + settlementsPaid;
  } else if (party.type === 'مورد') {
    rawNet = -(
      openingBalance +
      (purchasesVolume - purchasesPaid) -
      settlementsPaid +
      settlementsReceived
    );
  } else {
    // عميل ومورد: المبيعات والرصيد الافتتاحي تزيد المستحق لنا، والمشتريات تزيد المستحق له، مع مقاصة السداد والتحصيل
    rawNet =
      openingBalance +
      (salesVolume - salesPaid) -
      (purchasesVolume - purchasesPaid) -
      settlementsReceived +
      settlementsPaid;
  }

  const netBalance = roundMoney(rawNet);
  const balanceDirection: BalanceDirection =
    netBalance > 0.005 ? 'receivable' : netBalance < -0.005 ? 'payable' : 'settled';
  const remainingBalance = roundMoney(Math.abs(netBalance));

  let receivableBalance: number;
  let payableBalance: number;
  if (party.type === 'عميل' || party.type === 'مورد') {
    receivableBalance = roundMoney(Math.max(0, rawNet));
    payableBalance = roundMoney(Math.max(0, -rawNet));
  } else {
    const rawCustomerSide = openingBalance + (salesVolume - salesPaid) - settlementsReceived;
    const rawSupplierSide = (purchasesVolume - purchasesPaid) - settlementsPaid;
    if (rawCustomerSide < 0 && rawSupplierSide < 0) {
      receivableBalance = roundMoney(Math.max(0, rawNet));
      payableBalance = roundMoney(Math.max(0, -rawNet));
    } else {
      receivableBalance = roundMoney(Math.max(0, rawCustomerSide - Math.min(0, rawSupplierSide)));
      payableBalance = roundMoney(Math.max(0, rawSupplierSide - Math.min(0, rawCustomerSide)));
    }
  }

  // Per currency+branch nets from ALL matching rows, so a foreign-currency
  // or other-branch balance is visible separately instead of being folded
  // into the headline (scoped) balance at face value.
  const groupMap = new Map<string, { currency: string; branchId: string; customerSide: number; supplierSide: number }>();
  const groupFor = (row: { currency?: string; branchId?: string }) => {
    const currency = rowCurrency(row.currency);
    const branchId = normalizeBranchId(row.branchId);
    const key = `${currency}|${branchId}`;
    let g = groupMap.get(key);
    if (!g) { g = { currency, branchId, customerSide: 0, supplierSide: 0 }; groupMap.set(key, g); }
    return g;
  };
  if (party.openingBalance) {
    const g = groupFor({ currency: shopCurrency, branchId: MAIN_BRANCH_ID });
    if (party.type === 'مورد') g.supplierSide += party.openingBalance;
    else g.customerSide += party.openingBalance;
  }
  for (const inv of allMatchingSales) groupFor(inv).customerSide += inv.total - inv.paidAmount;
  for (const inv of allMatchingPurchases) groupFor(inv).supplierSide += inv.total - inv.paidAmount;
  for (const tx of allMatchingSettlements) {
    const allocatedRaw = (tx as { allocatedAmount?: unknown }).allocatedAmount;
    const allocated =
      typeof allocatedRaw === 'number' && Number.isFinite(allocatedRaw)
        ? Math.min(Math.max(0, allocatedRaw), Math.max(0, tx.amount))
        : 0;
    const unallocated = roundMoney(Math.max(0, tx.amount - allocated));
    if (tx.type === 'وارد') groupFor(tx).customerSide -= unallocated;
    else groupFor(tx).supplierSide -= unallocated;
  }
  const balancesByCurrencyBranch: PartyCurrencyBranchBalance[] = [...groupMap.values()]
    .map((g) => {
      const net = roundMoney(g.customerSide - g.supplierSide);
      return {
        currency: g.currency,
        branchId: g.branchId,
        netBalance: net,
        receivableBalance: roundMoney(Math.max(0, g.customerSide - Math.min(0, g.supplierSide))),
        payableBalance: roundMoney(Math.max(0, g.supplierSide - Math.min(0, g.customerSide))),
      };
    })
    .filter((g) => Math.abs(g.netBalance) > 0.005 || g.receivableBalance > 0.005 || g.payableBalance > 0.005)
    .sort((a, b) => a.currency.localeCompare(b.currency) || a.branchId.localeCompare(b.branchId));

  return {
    party,
    balancesByCurrencyBranch,
    ambiguousNameInvoices,
    invoicesCount: matchingSales.length + matchingPurchases.length,
    cashVolume: roundMoney(cashVolume),
    creditVolume: roundMoney(creditVolume),
    totalVolume,
    salesVolume: roundMoney(salesVolume),
    purchasesVolume: roundMoney(purchasesVolume),
    paidOnInvoices,
    directSettlements,
    settlementsReceived: roundMoney(settlementsReceived),
    settlementsPaid: roundMoney(settlementsPaid),
    netBalance,
    receivableBalance,
    payableBalance,
    balanceDirection,
    remainingBalance,
    matchingSales,
    matchingPurchases,
    matchingSettlements,
  };
}

export function computeGlobalReceivablesAndPayables(
  parties: PartyAccount[],
  sales: SaleInvoice[],
  purchases: PurchaseInvoice[],
  treasury: TreasuryTransaction[],
  options?: Omit<PartyLedgerOptions, 'parties'>,
): { customerReceivables: number; supplierPayables: number } {
  const customerParties = parties.filter((p) => isCustomerRole(p.type));
  const supplierParties = parties.filter((p) => isSupplierRole(p.type));

  // A name-only invoice is linked only when exactly one party on that side
  // carries the name; a shared name leaves it unlinked so it is counted
  // exactly once below instead of in every same-name ledger.
  const uniqueNames = (list: PartyAccount[]) => {
    const counts = new Map<string, number>();
    for (const p of list) {
      const key = normalizePartyNameKey(p.name);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, n]) => n === 1).map(([k]) => k));
  };
  const customerNames = uniqueNames(customerParties);
  const customerIds = new Set(customerParties.map((p) => p.id));
  const supplierNames = uniqueNames(supplierParties);
  const supplierIds = new Set(supplierParties.map((p) => p.id));
  const shopCurrency = (options?.shopCurrency || options?.currency || '').trim();
  const inScope = (row: { currency?: string; branchId?: string }) =>
    (!options?.currency || ((row.currency || '').trim() || shopCurrency) === options.currency) &&
    (!options?.branchId || normalizeBranchId(row.branchId) === normalizeBranchId(options.branchId));

  let customerReceivables = 0;
  let supplierPayables = 0;

  for (const party of parties) {
    const ledger = computePartyLedger(party, sales, purchases, treasury, { ...options, parties });
    if (ledger.netBalance > 0) {
      customerReceivables += ledger.netBalance;
    } else if (ledger.netBalance < 0) {
      supplierPayables += Math.abs(ledger.netBalance);
    }
  }

  // Add unlinked credit sales (for walk-in/ad-hoc customers not saved in parties).
  // Any non-cancelled invoice with a remaining balance counts, whatever its
  // stored status, so an unregistered credit customer is never dropped from
  // receivables (legacy rows may carry a stale status).
  for (const s of sales) {
    if (s.status === 'ملغاة' || !inScope(s)) continue;
    if (roundMoney(s.total - s.paidAmount) <= 0.005) continue;
    const linkedById = Boolean(s.customerId && customerIds.has(s.customerId));
    const linkedByName = !s.customerId && customerNames.has(normalizePartyNameKey(s.customerName));
    if (!linkedById && !linkedByName) {
      customerReceivables += Math.max(0, s.total - s.paidAmount);
    }
  }

  for (const p of purchases) {
    if (p.status === 'ملغاة' || !inScope(p)) continue;
    if (roundMoney(p.total - p.paidAmount) <= 0.005) continue;
    const linkedById = Boolean(p.supplierId && supplierIds.has(p.supplierId));
    const linkedByName = !p.supplierId && supplierNames.has(normalizePartyNameKey(p.supplierName));
    if (!linkedById && !linkedByName) {
      supplierPayables += Math.max(0, p.total - p.paidAmount);
    }
  }

  return {
    customerReceivables: roundMoney(customerReceivables),
    supplierPayables: roundMoney(supplierPayables),
  };
}

export type PartyMovementKind =
  | 'opening'
  | 'prior'
  | 'sale'
  | 'purchase'
  | 'collection'
  | 'payment';

export interface PartyMovementItemSummary {
  itemName: string;
  qty: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
  sizeName?: string;
}

export interface PartyMovementRow {
  id: string;
  date: string;
  kind: PartyMovementKind;
  kindLabel: string;
  ref: string;
  paymentMethod: string;
  status?: string;
  notes?: string;
  items: PartyMovementItemSummary[];
  itemsSummaryText: string;
  /** Total invoice value (null for direct settlements / opening / prior balance) */
  invoiceTotal: number | null;
  /** Full cash/bank amount paid/collected on this invoice or via this settlement */
  paidAmount: number;
  /** Remaining unpaid amount on this invoice (0 for settlements/opening/prior) */
  remainingAmount: number;
  /** For direct settlements: portion allocated to open invoices (already counted in invoice paidAmount) */
  allocatedSettlementAmount?: number;
  /** For direct settlements: portion applied directly to party balance / opening balance */
  unallocatedSettlementAmount?: number;
  /** Signed impact on netBalance (shop POV: >0 party owes shop more, <0 shop owes party more) */
  balanceDelta: number;
  /** Running netBalance after this movement (shop POV) */
  runningNetBalance: number;
  /** Absolute value of runningNetBalance */
  runningRemaining: number;
  /** Direction of runningNetBalance */
  runningDirection: BalanceDirection;
  currency: string;
}

export interface PartyMovementStatement {
  ledger: PartyLedgerSummary;
  rows: PartyMovementRow[];
  /** Net balance strictly before the requested period (0 when unfiltered) */
  priorNetBalance: number;
  /** Net balance at the end of the requested period (equals ledger.netBalance when unfiltered) */
  closingNetBalance: number;
  closingDirection: BalanceDirection;
  closingRemaining: number;
  /** Period totals */
  periodSalesCount: number;
  periodPurchasesCount: number;
  periodSettlementsCount: number;
  periodSalesTotal: number;
  periodPurchasesTotal: number;
  periodSalesPaid: number;
  periodPurchasesPaid: number;
  periodCollectionsTotal: number;
  periodPaymentsTotal: number;
  cancelledSalesCount: number;
  cancelledPurchasesCount: number;
}

function directionForNet(net: number): BalanceDirection {
  return net > 0.005 ? 'receivable' : net < -0.005 ? 'payable' : 'settled';
}

function formatQtyCompact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : String(roundMoney(n));
}

function buildItemsSummaryText(items: PartyMovementItemSummary[]): string {
  if (items.length === 0) return '';
  return items
    .map((it) => {
      const name = it.sizeName ? `${it.itemName} (${it.sizeName})` : it.itemName;
      return `${name} × ${formatQtyCompact(it.qty)} ${it.unit}`;
    })
    .join(' · ');
}

function getTxAllocatedAmount(tx: TreasuryTransaction): { allocated: number; unallocated: number } {
  const allocatedRaw = (tx as { allocatedAmount?: unknown }).allocatedAmount;
  const allocated =
    typeof allocatedRaw === 'number' && Number.isFinite(allocatedRaw)
      ? Math.min(Math.max(0, allocatedRaw), Math.max(0, tx.amount))
      : 0;
  const unallocated = roundMoney(Math.max(0, tx.amount - allocated));
  return { allocated: roundMoney(allocated), unallocated };
}

/**
 * Builds a chronological, detailed movement statement for a customer, supplier,
 * or dual-role party using the exact same matching & balance rules as computePartyLedger.
 */
export function buildPartyMovementStatement(
  party: PartyAccount,
  sales: SaleInvoice[],
  purchases: PurchaseInvoice[],
  treasury: TreasuryTransaction[],
  shopCurrency: string,
  dateRange?: { from: string; to: string } | null,
  parties?: PartyAccount[],
): PartyMovementStatement {
  // Statement headline/rows are shop-currency only; other currencies and
  // branches appear in ledger.balancesByCurrencyBranch, never folded in.
  const ledger = computePartyLedger(party, sales, purchases, treasury, {
    currency: shopCurrency,
    shopCurrency,
    parties,
  });
  const normalizedName = normalizePartyNameKey(party.name);
  const canBeCustomer = isCustomerRole(party.type);
  const canBeSupplier = isSupplierRole(party.type);

  const cancelledSalesCount = canBeCustomer
    ? sales.filter(
        (s) =>
          s.status === 'ملغاة' &&
          ((s.customerId && s.customerId === party.id) ||
            (!s.customerId && normalizePartyNameKey(s.customerName) === normalizedName)),
      ).length
    : 0;

  const cancelledPurchasesCount = canBeSupplier
    ? purchases.filter(
        (p) =>
          p.status === 'ملغاة' &&
          ((p.supplierId && p.supplierId === party.id) ||
            (!p.supplierId && normalizePartyNameKey(p.supplierName) === normalizedName)),
      ).length
    : 0;

  // Determine signed opening balance from shop POV (matches computePartyLedger)
  const signedOpening =
    party.openingBalance > 0
      ? party.type === 'مورد'
        ? -roundMoney(party.openingBalance)
        : roundMoney(party.openingBalance)
      : 0;

  type InternalEntry = Omit<
    PartyMovementRow,
    'runningNetBalance' | 'runningRemaining' | 'runningDirection'
  > & { sortOrder: number; createdAtMs: number };

  const entries: InternalEntry[] = [];

  for (const s of ledger.matchingSales) {
    const remaining = roundMoney(Math.max(0, s.total - s.paidAmount));
    const items: PartyMovementItemSummary[] = (s.items || []).map((it) => ({
      itemName: it.itemName,
      qty: it.qty,
      unit: it.unit,
      unitPrice: it.unitPrice,
      lineTotal: it.lineTotal,
      ...(it.sizeName ? { sizeName: it.sizeName } : {}),
    }));
    const createdAtMs =
      typeof s.createdAt?.toMillis === 'function'
        ? s.createdAt.toMillis()
        : s.createdIso
          ? Date.parse(s.createdIso) || 0
          : 0;
    entries.push({
      id: `sale-${s.id}`,
      date: s.invoiceDate,
      kind: 'sale',
      kindLabel: 'فاتورة بيع',
      ref: s.invoiceNumber,
      paymentMethod: s.paymentMethod,
      status: s.status,
      notes: s.notes || undefined,
      items,
      itemsSummaryText: buildItemsSummaryText(items),
      invoiceTotal: roundMoney(s.total),
      paidAmount: roundMoney(s.paidAmount),
      remainingAmount: remaining,
      balanceDelta: roundMoney(s.total - s.paidAmount),
      currency: s.currency || shopCurrency,
      sortOrder: 1,
      createdAtMs,
    });
  }

  for (const p of ledger.matchingPurchases) {
    const remaining = roundMoney(Math.max(0, p.total - p.paidAmount));
    const items: PartyMovementItemSummary[] = (p.items || []).map((it) => ({
      itemName: it.itemName,
      qty: it.qty,
      unit: it.unit,
      unitPrice: it.unitCost,
      lineTotal: it.lineTotal,
    }));
    const createdAtMs =
      typeof p.createdAt?.toMillis === 'function' ? p.createdAt.toMillis() : 0;
    entries.push({
      id: `pur-${p.id}`,
      date: p.invoiceDate,
      kind: 'purchase',
      kindLabel: 'فاتورة شراء',
      ref: p.invoiceNumber,
      paymentMethod: p.paymentMethod,
      status: p.status,
      notes: p.notes || undefined,
      items,
      itemsSummaryText: buildItemsSummaryText(items),
      invoiceTotal: roundMoney(p.total),
      paidAmount: roundMoney(p.paidAmount),
      remainingAmount: remaining,
      balanceDelta: -roundMoney(p.total - p.paidAmount),
      currency: p.currency || shopCurrency,
      sortOrder: 2,
      createdAtMs,
    });
  }

  for (const tx of ledger.matchingSettlements) {
    const { allocated, unallocated } = getTxAllocatedAmount(tx);
    const isIncoming = tx.type === 'وارد';
    const createdAtMs =
      typeof tx.createdAtMs === 'number' && Number.isFinite(tx.createdAtMs)
        ? tx.createdAtMs
        : typeof tx.createdAt?.toMillis === 'function'
          ? tx.createdAt.toMillis()
          : 0;
    entries.push({
      id: `tx-${tx.id}`,
      date: tx.txDate,
      kind: isIncoming ? 'collection' : 'payment',
      kindLabel: isIncoming ? 'تحصيل / قبض' : 'سداد / دفع',
      ref: tx.description || tx.category,
      paymentMethod: tx.paymentMethod || tx.type,
      items: [],
      itemsSummaryText: '',
      invoiceTotal: null,
      paidAmount: roundMoney(tx.amount),
      remainingAmount: 0,
      allocatedSettlementAmount: allocated,
      unallocatedSettlementAmount: unallocated,
      balanceDelta: isIncoming ? -unallocated : unallocated,
      currency: tx.currency || shopCurrency,
      sortOrder: 3,
      createdAtMs,
    });
  }

  entries.sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    if (d !== 0) return d;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.id.localeCompare(b.id);
  });

  const hasFilter = Boolean(dateRange && dateRange.from && dateRange.to);
  const from = hasFilter ? dateRange!.from : '1970-01-01';
  const to = hasFilter ? dateRange!.to : '2999-12-31';
  const isBoundedStart = hasFilter && from > '1970-01-01';

  let running = signedOpening;
  let priorNetBalance = 0;
  const rows: PartyMovementRow[] = [];

  let periodSalesCount = 0;
  let periodPurchasesCount = 0;
  let periodSettlementsCount = 0;
  let periodSalesTotal = 0;
  let periodPurchasesTotal = 0;
  let periodSalesPaid = 0;
  let periodPurchasesPaid = 0;
  let periodCollectionsTotal = 0;
  let periodPaymentsTotal = 0;

  if (!isBoundedStart && Math.abs(signedOpening) > 0.005) {
    rows.push({
      id: 'opening-balance',
      date: '—',
      kind: 'opening',
      kindLabel: 'رصيد أول المدة',
      ref: 'رصيد افتتاحي مسجل على الحساب',
      paymentMethod: 'افتتاحي',
      items: [],
      itemsSummaryText: '',
      invoiceTotal: roundMoney(party.openingBalance),
      paidAmount: 0,
      remainingAmount: roundMoney(party.openingBalance),
      balanceDelta: signedOpening,
      runningNetBalance: roundMoney(running),
      runningRemaining: roundMoney(Math.abs(running)),
      runningDirection: directionForNet(running),
      currency: shopCurrency,
    });
  }

  let priorRowAdded = false;
  for (const e of entries) {
    if (hasFilter && e.date < from) {
      running = roundMoney(running + e.balanceDelta);
      continue;
    }
    if (hasFilter && e.date > to) {
      continue;
    }

    if (isBoundedStart && !priorRowAdded) {
      priorRowAdded = true;
      priorNetBalance = roundMoney(running);
      if (Math.abs(priorNetBalance) > 0.005) {
        rows.push({
          id: 'prior-balance',
          date: from,
          kind: 'prior',
          kindLabel: 'رصيد سابق',
          ref: `الرصيد المرحّل قبل ${from}`,
          paymentMethod: 'ترحيل',
          items: [],
          itemsSummaryText: '',
          invoiceTotal: null,
          paidAmount: 0,
          remainingAmount: roundMoney(Math.abs(priorNetBalance)),
          balanceDelta: priorNetBalance,
          runningNetBalance: priorNetBalance,
          runningRemaining: roundMoney(Math.abs(priorNetBalance)),
          runningDirection: directionForNet(priorNetBalance),
          currency: shopCurrency,
        });
      }
    }

    running = roundMoney(running + e.balanceDelta);

    if (e.kind === 'sale') {
      periodSalesCount += 1;
      periodSalesTotal += e.invoiceTotal ?? 0;
      periodSalesPaid += e.paidAmount;
    } else if (e.kind === 'purchase') {
      periodPurchasesCount += 1;
      periodPurchasesTotal += e.invoiceTotal ?? 0;
      periodPurchasesPaid += e.paidAmount;
    } else if (e.kind === 'collection') {
      periodSettlementsCount += 1;
      periodCollectionsTotal += e.paidAmount;
    } else if (e.kind === 'payment') {
      periodSettlementsCount += 1;
      periodPaymentsTotal += e.paidAmount;
    }

    const { sortOrder: _sortOrder, createdAtMs: _createdAtMs, ...rowBase } = e;
    rows.push({
      ...rowBase,
      runningNetBalance: running,
      runningRemaining: roundMoney(Math.abs(running)),
      runningDirection: directionForNet(running),
    });
  }

  // Handle case where period has no matching movements, but prior balance exists
  if (isBoundedStart && !priorRowAdded) {
    priorNetBalance = roundMoney(running);
    if (Math.abs(priorNetBalance) > 0.005) {
      rows.push({
        id: 'prior-balance',
        date: from,
        kind: 'prior',
        kindLabel: 'رصيد سابق',
        ref: `الرصيد المرحّل قبل ${from}`,
        paymentMethod: 'ترحيل',
        items: [],
        itemsSummaryText: '',
        invoiceTotal: null,
        paidAmount: 0,
        remainingAmount: roundMoney(Math.abs(priorNetBalance)),
        balanceDelta: priorNetBalance,
        runningNetBalance: priorNetBalance,
        runningRemaining: roundMoney(Math.abs(priorNetBalance)),
        runningDirection: directionForNet(priorNetBalance),
        currency: shopCurrency,
      });
    }
  }

  const closingNetBalance = roundMoney(running);

  return {
    ledger,
    rows,
    priorNetBalance: roundMoney(priorNetBalance),
    closingNetBalance,
    closingDirection: directionForNet(closingNetBalance),
    closingRemaining: roundMoney(Math.abs(closingNetBalance)),
    periodSalesCount,
    periodPurchasesCount,
    periodSettlementsCount,
    periodSalesTotal: roundMoney(periodSalesTotal),
    periodPurchasesTotal: roundMoney(periodPurchasesTotal),
    periodSalesPaid: roundMoney(periodSalesPaid),
    periodPurchasesPaid: roundMoney(periodPurchasesPaid),
    periodCollectionsTotal: roundMoney(periodCollectionsTotal),
    periodPaymentsTotal: roundMoney(periodPaymentsTotal),
    cancelledSalesCount,
    cancelledPurchasesCount,
  };
}

