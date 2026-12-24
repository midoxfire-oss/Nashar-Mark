import { roundMoney } from './format';
import type { PaymentMethod, SaleInvoice, TreasuryTransaction } from '../types/shop';

/**
 * Amounts actually received for a sale, net per payment channel, from its
 * treasury entries. Cancelling must reverse these — not paidAmount, which
 * includes platform commission that never entered the drawer/bank
 * (settled delivery: paidAmount 25, actual bank receipt 20.50).
 */
export function computeSaleReversal(
  sale: Pick<SaleInvoice, 'id' | 'paidAmount' | 'paymentMethod' | 'platformCommissionSettled'>,
  treasury: Pick<TreasuryTransaction, 'referenceType' | 'referenceId' | 'type' | 'amount' | 'paymentMethod'>[],
): { amount: number; paymentMethod: PaymentMethod }[] {
  const net = new Map<PaymentMethod, number>();
  let matched = false;
  for (const t of treasury) {
    if (t.referenceType !== 'sale' || t.referenceId !== sale.id) continue;
    matched = true;
    const method = (t.paymentMethod || 'نقدي') as PaymentMethod;
    const delta = t.type === 'وارد' ? t.amount : -t.amount;
    net.set(method, roundMoney((net.get(method) || 0) + delta));
  }
  const entries = [...net.entries()]
    .filter(([, amount]) => amount > 0.001)
    .map(([paymentMethod, amount]) => ({ amount, paymentMethod }));
  if (matched) return entries; // already reversed (net zero) -> no second reversal
  // Legacy sale with no treasury entries: fall back to paidAmount/channel,
  // minus commission settled without a bank/cash movement (zero-net close).
  const received = roundMoney(sale.paidAmount - Math.max(0, sale.platformCommissionSettled || 0));
  return received > 0.001
    ? [{ amount: received, paymentMethod: sale.paymentMethod || 'نقدي' }]
    : [];
}

/** Closed shifts are final snapshots: a stale whole-state write must not revert them. */
export function preserveClosedShifts<T extends { id: string; status: string }>(
  existing: T[],
  incoming: T[],
): T[] {
  const closed = new Map(existing.filter((s) => s.status === 'مغلقة').map((s) => [s.id, s]));
  if (closed.size === 0) return incoming;
  const seen = new Set<string>();
  const merged = incoming.map((s) => {
    seen.add(s.id);
    return closed.get(s.id) ?? s;
  });
  for (const [id, shift] of closed) if (!seen.has(id)) merged.push(shift);
  return merged;
}
