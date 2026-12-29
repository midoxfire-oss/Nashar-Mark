import { clampStr, roundMoney } from './format';
import { computePartyLedger } from './partyBalance';
import { returnedTotalAbs } from './returns';
import { isConcreteBranchId, MAIN_BRANCH_ID } from './branches';
import {
  CHEQUE_STATUSES,
  SCHEMA_LIMITS,
  type ChequeDirection,
  type ChequeRecord,
  type ChequeStatus,
  type PartyAccount,
  type PurchaseInvoice,
  type SaleInvoice,
  type TreasuryCategory,
  type TreasuryTransaction,
  type TreasuryType,
} from '../types/shop';

/**
 * Cheques (شيكات واردة/صادرة + سند قبض/سند دفع).
 *
 * Accounting model (single source of truth = existing treasury + invoices):
 * - Registering a cheque (pending, possibly deferred) moves NO money and
 *   does not change the party balance: the customer still owes / the shop
 *   still owes until the bank actually pays.
 * - Clearing creates exactly ONE bank treasury movement with the
 *   deterministic id `chqtx-<chequeId>` (idempotent: clearing twice is a
 *   no-op), paymentMethod 'تحويل بنكي' so it lands in the bank channel,
 *   never the cash drawer. When linked to a party it is allocated to that
 *   party's oldest open invoices (same rule as party settlements), so the
 *   invoice remaining drops once and cannot be collected again; any excess
 *   over the outstanding stays unallocated (advance / opening balance).
 * - Bouncing or cancelling a pending cheque creates no movement.
 * - Bouncing a cleared cheque creates the exact reversal movement
 *   (`chqtx-<chequeId>-rev`) and un-allocates the invoices, restoring bank
 *   and party balances. Cancelling a cleared cheque is forbidden (bounce
 *   it instead, so the reversal is recorded).
 */

/** Max stored cheque-photo data-URL length (~260KB binary). Mirrored in firestore.rules. */
export const CHEQUE_PHOTO_MAX_CHARS = 350_000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function validateChequePhotoUrl(photoUrl: unknown): string {
  if (photoUrl === undefined || photoUrl === null || photoUrl === '') return '';
  if (typeof photoUrl !== 'string' || !PHOTO_RE.test(photoUrl)) {
    throw new Error('صورة الشيك غير صالحة. اختر صورة JPG أو PNG أو WebP.');
  }
  if (photoUrl.length > CHEQUE_PHOTO_MAX_CHARS) {
    throw new Error('حجم صورة الشيك كبير جداً بعد الضغط. صوّر الشيك من مسافة أقرب أو اختر صورة أصغر.');
  }
  return photoUrl;
}

export interface ChequeInput {
  direction: ChequeDirection;
  amount: number;
  currency?: string;
  bankName: string;
  chequeNumber: string;
  partyId?: string;
  partyName: string;
  issueDate: string;
  dueDate: string;
  notes?: string;
  photoUrl?: string;
  branchId?: string;
}

export type NormalizedChequeInput = Omit<ChequeInput, 'currency' | 'notes' | 'photoUrl'> & {
  currency: string;
  notes: string;
  photoUrl: string;
};

export function normalizeChequeInput(input: ChequeInput, shopCurrency: string): NormalizedChequeInput {
  if (input.direction !== 'وارد' && input.direction !== 'صادر') {
    throw new Error('نوع الشيك غير صالح (وارد أو صادر).');
  }
  const amount = roundMoney(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('يجب أن يكون مبلغ الشيك أكبر من صفر.');
  }
  if (amount > 10_000_000) {
    throw new Error('مبلغ الشيك أكبر من الحد الأقصى المسموح (10,000,000).');
  }
  const partyName = clampStr(String(input.partyName || ''), SCHEMA_LIMITS.PARTY_NAME_MAX);
  if (!partyName) {
    throw new Error(input.direction === 'وارد' ? 'يرجى كتابة اسم العميل صاحب الشيك.' : 'يرجى كتابة اسم المورد المستفيد من الشيك.');
  }
  const bankName = clampStr(String(input.bankName || ''), 100);
  if (!bankName) throw new Error('يرجى كتابة اسم البنك / الحساب البنكي.');
  const chequeNumber = clampStr(String(input.chequeNumber || ''), 40);
  if (!chequeNumber) throw new Error('يرجى كتابة رقم الشيك.');
  if (!DATE_RE.test(input.issueDate || '')) throw new Error('تاريخ إصدار الشيك غير صالح.');
  if (!DATE_RE.test(input.dueDate || '')) throw new Error('تاريخ استحقاق الشيك غير صالح.');
  if (input.dueDate < input.issueDate) {
    throw new Error('تاريخ استحقاق الشيك لا يمكن أن يكون قبل تاريخ إصداره.');
  }
  return {
    direction: input.direction,
    amount,
    currency: clampStr(String(input.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX) || shopCurrency || 'ج.م',
    bankName,
    chequeNumber,
    ...(input.partyId ? { partyId: clampStr(String(input.partyId), 128) } : {}),
    partyName,
    issueDate: input.issueDate,
    dueDate: input.dueDate,
    notes: clampStr(String(input.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
    photoUrl: validateChequePhotoUrl(input.photoUrl),
    ...(input.branchId ? { branchId: input.branchId } : {}),
  };
}

/** سند قبض RV-#### for incoming, سند دفع PV-#### for outgoing. */
export function nextVoucherNumber(
  direction: ChequeDirection,
  existing: readonly { direction?: string; voucherNumber?: string }[],
): string {
  const prefix = direction === 'وارد' ? 'RV' : 'PV';
  const re = new RegExp(`^${prefix}-(\\d{1,7})$`, 'i');
  let max = 0;
  for (const c of existing) {
    const m = re.exec(String(c.voucherNumber || '').trim());
    if (m) max = Math.max(max, Number(m[1]) || 0);
  }
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

export function voucherLabel(direction: ChequeDirection): string {
  return direction === 'وارد' ? 'سند قبض' : 'سند دفع';
}

export type ChequeDueState = 'overdue' | 'due-today' | 'upcoming' | 'later' | 'settled';

export function chequeDueState(
  cheque: Pick<ChequeRecord, 'status' | 'dueDate'>,
  today: string,
): { state: ChequeDueState; daysUntilDue: number } {
  const ms = Date.parse(`${cheque.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  const daysUntilDue = Number.isFinite(ms) ? Math.round(ms / 86_400_000) : 0;
  if (cheque.status !== 'قيد التحصيل') return { state: 'settled', daysUntilDue };
  if (daysUntilDue < 0) return { state: 'overdue', daysUntilDue };
  if (daysUntilDue === 0) return { state: 'due-today', daysUntilDue };
  if (daysUntilDue <= 7) return { state: 'upcoming', daysUntilDue };
  return { state: 'later', daysUntilDue };
}

export function chequeTreasuryTxId(chequeId: string): string {
  return `chqtx-${chequeId}`;
}
export function chequeReversalTxId(chequeId: string): string {
  return `chqtx-${chequeId}-rev`;
}

export interface ChequeInvoiceUpdate {
  collection: 'sales' | 'purchases';
  invoiceId: string;
  newPaidAmount: number;
  newStatus: 'مكتملة' | 'آجل';
}

export interface ChequeTransitionPlan {
  status: ChequeStatus;
  /** True when the cheque already was in the target end state: write nothing. */
  alreadyDone: boolean;
  clearedDate?: string;
  treasuryTxId?: string;
  reversalTxId?: string;
  treasury: {
    id: string;
    type: TreasuryType;
    category: TreasuryCategory;
    amount: number;
    description: string;
    referenceType: 'party' | 'manual';
    referenceId: string;
    txDate: string;
    currency: string;
    paymentMethod: 'تحويل بنكي';
    branchId: string;
    allocatedAmount: number;
    allocations: { invoiceId: string; amount: number }[];
  } | null;
  invoiceUpdates: ChequeInvoiceUpdate[];
}

function chequeDescription(cheque: ChequeRecord, verb: string): string {
  const who = cheque.direction === 'وارد' ? `من ${cheque.partyName}` : `إلى ${cheque.partyName}`;
  return clampStr(
    `${voucherLabel(cheque.direction)} ${cheque.voucherNumber} — شيك ${cheque.direction} رقم ${cheque.chequeNumber} ${who} (${cheque.bankName}) ${verb}`,
    SCHEMA_LIMITS.TX_DESC_MAX,
  );
}

/**
 * Pure transition plan shared by the local store and the cloud service, so
 * both write exactly the same cheque patch + treasury movement + invoice
 * allocations. Throws Arabic errors for forbidden transitions.
 */
export function planChequeTransition(params: {
  cheque: ChequeRecord;
  action: 'clear' | 'bounce' | 'cancel';
  today: string;
  party?: PartyAccount | null;
  parties?: PartyAccount[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  shopCurrency: string;
}): ChequeTransitionPlan {
  const { cheque, action, today } = params;
  const branchId = isConcreteBranchId(cheque.branchId) ? cheque.branchId! : MAIN_BRANCH_ID;
  const isIncoming = cheque.direction === 'وارد';
  const base = {
    alreadyDone: false,
    treasury: null,
    invoiceUpdates: [] as ChequeInvoiceUpdate[],
  };

  if (action === 'cancel') {
    if (cheque.status === 'ملغي') return { ...base, status: 'ملغي', alreadyDone: true };
    if (cheque.status === 'تم التحصيل') {
      throw new Error(
        isIncoming
          ? 'لا يمكن إلغاء شيك تم تحصيله بالفعل. سجّل ارتجاعاً بعد التحصيل لعكس حركة البنك.'
          : 'لا يمكن إلغاء شيك تم صرفه بالفعل. سجّل ارتجاعاً بعد الصرف لعكس حركة البنك.',
      );
    }
    if (cheque.status === 'مرتد') throw new Error('الشيك مرتد بالفعل ولا يمكن إلغاؤه.');
    return { ...base, status: 'ملغي' };
  }

  if (action === 'bounce') {
    if (cheque.status === 'مرتد') return { ...base, status: 'مرتد', alreadyDone: true };
    if (cheque.status === 'ملغي') throw new Error('الشيك ملغي ولا يمكن تسجيله مرتداً.');
    if (cheque.status === 'قيد التحصيل') return { ...base, status: 'مرتد' };
    // Cleared -> bounced: exact reversal of the clearing movement.
    const originalId = cheque.treasuryTxId || chequeTreasuryTxId(cheque.id);
    const original = params.treasury.find((t) => t.id === originalId);
    const allocations = (original?.allocations || []).filter(
      (a) => a && a.invoiceId && Number.isFinite(Number(a.amount)) && Number(a.amount) > 0,
    );
    const docs = isIncoming ? params.sales : params.purchases;
    const invoiceUpdates: ChequeInvoiceUpdate[] = [];
    for (const alloc of allocations) {
      const inv = docs.find((d) => d.id === alloc.invoiceId);
      if (!inv || inv.isReturn || inv.status === 'ملغاة') continue;
      const newPaidAmount = roundMoney(Math.max(0, inv.paidAmount - Number(alloc.amount)));
      const netTotal = roundMoney(inv.total - returnedTotalAbs(inv.id, docs));
      invoiceUpdates.push({
        collection: isIncoming ? 'sales' : 'purchases',
        invoiceId: inv.id,
        newPaidAmount,
        newStatus: newPaidAmount >= netTotal - 0.005 ? 'مكتملة' : 'آجل',
      });
    }
    const allocatedAmount = roundMoney(
      Math.min(
        cheque.amount,
        Math.max(0, Number(original?.allocatedAmount) || 0),
      ),
    );
    return {
      ...base,
      status: 'مرتد',
      reversalTxId: chequeReversalTxId(cheque.id),
      treasury: {
        id: chequeReversalTxId(cheque.id),
        type: isIncoming ? 'منصرف' : 'وارد',
        category: isIncoming ? 'تحصيل آجل' : 'سداد مورد',
        amount: cheque.amount,
        description: chequeDescription(
          cheque,
          isIncoming ? 'ارتد بعد التحصيل — عكس حركة البنك' : 'ارتد بعد الصرف — عكس حركة البنك',
        ),
        referenceType: cheque.partyId ? 'party' : 'manual',
        referenceId: cheque.partyId || '',
        txDate: today,
        currency: cheque.currency || params.shopCurrency,
        paymentMethod: 'تحويل بنكي',
        branchId,
        allocatedAmount,
        allocations: allocations.map((a) => ({ invoiceId: a.invoiceId, amount: roundMoney(Number(a.amount)) })),
      },
      invoiceUpdates,
    };
  }

  // action === 'clear'
  if (cheque.status === 'تم التحصيل') return { ...base, status: 'تم التحصيل', alreadyDone: true };
  if (cheque.status === 'مرتد') throw new Error('الشيك مرتد ولا يمكن تحصيله. سجّل شيكاً جديداً إن استُبدل.');
  if (cheque.status === 'ملغي') throw new Error('الشيك ملغي ولا يمكن تحصيله.');

  // Allocate to the linked party's oldest open invoices in the cheque's
  // currency+branch, capped at what is actually outstanding; the remainder
  // stays unallocated so the party balance still settles exactly once.
  const invoiceUpdates: ChequeInvoiceUpdate[] = [];
  const allocations: { invoiceId: string; amount: number }[] = [];
  if (params.party && cheque.partyId === params.party.id) {
    const ledger = computePartyLedger(params.party, params.sales, params.purchases, params.treasury, {
      currency: cheque.currency || params.shopCurrency,
      branchId,
      shopCurrency: params.shopCurrency,
      parties: params.parties,
    });
    const docs = isIncoming ? params.sales : params.purchases;
    const open = (isIncoming ? ledger.matchingSales : ledger.matchingPurchases)
      .filter((inv) => !inv.isReturn && inv.status !== 'ملغاة')
      .map((inv) => ({
        inv,
        remaining: roundMoney(inv.total - returnedTotalAbs(inv.id, docs) - inv.paidAmount),
      }))
      .filter((x) => x.remaining > 0.005)
      .sort(
        (a, b) =>
          (a.inv.invoiceDate || '').localeCompare(b.inv.invoiceDate || '') ||
          a.inv.id.localeCompare(b.inv.id),
      );
    let left = cheque.amount;
    for (const { inv, remaining } of open) {
      if (left <= 0.005) break;
      const take = roundMoney(Math.min(left, remaining));
      if (take <= 0) continue;
      const newPaidAmount = roundMoney(inv.paidAmount + take);
      const netTotal = roundMoney(inv.total - returnedTotalAbs(inv.id, docs));
      allocations.push({ invoiceId: inv.id, amount: take });
      invoiceUpdates.push({
        collection: isIncoming ? 'sales' : 'purchases',
        invoiceId: inv.id,
        newPaidAmount,
        newStatus: newPaidAmount >= netTotal - 0.005 ? 'مكتملة' : 'آجل',
      });
      left = roundMoney(left - take);
    }
  }
  const allocatedAmount = roundMoney(allocations.reduce((s, a) => s + a.amount, 0));
  return {
    ...base,
    status: 'تم التحصيل',
    clearedDate: today,
    treasuryTxId: chequeTreasuryTxId(cheque.id),
    treasury: {
      id: chequeTreasuryTxId(cheque.id),
      type: isIncoming ? 'وارد' : 'منصرف',
      category: isIncoming ? 'تحصيل آجل' : 'سداد مورد',
      amount: cheque.amount,
      description: chequeDescription(cheque, 'تم تحصيله في البنك'),
      referenceType: cheque.partyId ? 'party' : 'manual',
      referenceId: cheque.partyId || '',
      txDate: today,
      currency: cheque.currency || params.shopCurrency,
      paymentMethod: 'تحويل بنكي',
      branchId,
      allocatedAmount,
      allocations,
    },
    invoiceUpdates,
  };
}

/** Sanitize one cheque from a backup file; null = unusable row, skipped. */
export function sanitizeRestoredCheque(
  raw: unknown,
  ownerId: string,
  fallbackCurrency: string,
  partyIdMap?: Map<string, string>,
): Omit<ChequeRecord, 'createdAt' | 'updatedAt'> | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const amount = roundMoney(Number(r.amount) || 0);
  if (amount <= 0 || amount > 10_000_000) return null;
  const direction: ChequeDirection = r.direction === 'صادر' ? 'صادر' : 'وارد';
  const partyName = clampStr(String(r.partyName || ''), SCHEMA_LIMITS.PARTY_NAME_MAX);
  if (!partyName) return null;
  const rawPartyId = clampStr(String(r.partyId || ''), 128);
  const partyId = rawPartyId ? (partyIdMap ? partyIdMap.get(rawPartyId) : rawPartyId) : undefined;
  let photoUrl = '';
  try {
    photoUrl = validateChequePhotoUrl(r.photoUrl);
  } catch {
    photoUrl = '';
  }
  const cleanDate = (v: unknown) => (typeof v === 'string' && DATE_RE.test(v) ? v : '');
  const issueDate = cleanDate(r.issueDate);
  const dueDate = cleanDate(r.dueDate) || issueDate;
  if (!issueDate || !dueDate) return null;
  return {
    id: clampStr(String(r.id || ''), 128),
    ownerId,
    ...(typeof r.branchId === 'string' && isConcreteBranchId(r.branchId)
      ? { branchId: r.branchId }
      : { branchId: MAIN_BRANCH_ID }),
    direction,
    voucherNumber:
      clampStr(String(r.voucherNumber || ''), 20) ||
      nextVoucherNumber(direction, []),
    amount,
    currency: clampStr(String(r.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX) || fallbackCurrency || 'ج.م',
    bankName: clampStr(String(r.bankName || ''), 100),
    chequeNumber: clampStr(String(r.chequeNumber || ''), 40),
    ...(partyId ? { partyId } : {}),
    partyName,
    issueDate,
    dueDate,
    status: CHEQUE_STATUSES.includes(r.status as ChequeStatus)
      ? (r.status as ChequeStatus)
      : 'قيد التحصيل',
    notes: clampStr(String(r.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
    ...(photoUrl ? { photoUrl } : {}),
    ...(cleanDate(r.clearedDate) ? { clearedDate: cleanDate(r.clearedDate) } : {}),
    ...(clampStr(String(r.treasuryTxId || ''), 128)
      ? { treasuryTxId: clampStr(String(r.treasuryTxId), 128) }
      : {}),
    ...(clampStr(String(r.reversalTxId || ''), 128)
      ? { reversalTxId: clampStr(String(r.reversalTxId), 128) }
      : {}),
  };
}
