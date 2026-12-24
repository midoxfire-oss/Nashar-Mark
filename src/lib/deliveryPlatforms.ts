export type CommissionType = 'percent' | 'fixed';
export interface DeliveryPlatform {
  name: string;
  commissionPercent: number;
  commissionType?: CommissionType;
  commissionFixedAmount?: number;
}
// Decimal half-up to cents via the shortest decimal repr, avoiding float
// error (17.5% of 103 must be 18.03, not 18.02).
export function roundHalfUpCents(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  const s = Math.abs(raw).toString();
  if (/[eE]/.test(s)) return Math.round(Math.abs(raw) * 100) / 100;
  const [int, frac = ''] = s.split('.');
  let cents = Number(int) * 100 + Number((frac + '00').slice(0, 2));
  if (Number(frac[2] || '0') >= 5) cents += 1;
  return (raw < 0 ? -cents : cents) / 100;
}
export function clampFixedCommission(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return roundHalfUpCents(Math.max(0, Math.min(10000000, raw)));
}
export function commissionLabel(p: { commissionType?: string; commissionPercent?: number; commissionFixedAmount?: number }, currency = ''): string {
  return p.commissionType === 'fixed'
    ? `${clampFixedCommission(Number(p.commissionFixedAmount) || 0).toFixed(2)}${currency ? ' ' + currency : ''} ثابت`
    : `${clampCommissionPercent(Number(p.commissionPercent) || 0)}%`;
}

/** Clean a stored/restored platform list: names trimmed, % clamped 0-100, dupes dropped. */
export function sanitizeDeliveryPlatforms(raw: unknown): DeliveryPlatform[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DeliveryPlatform[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const name = String((entry as DeliveryPlatform).name || '').trim().slice(0, 40);
    const pct = Number((entry as DeliveryPlatform).commissionPercent);
    if (!name || !Number.isFinite(pct) || seen.has(name)) continue;
    seen.add(name);
    const fixed = (entry as DeliveryPlatform).commissionType === 'fixed';
    out.push({ name, commissionPercent: roundHalfUpCents(Math.max(0, Math.min(100, pct))),
      ...(fixed ? { commissionType: 'fixed' as const, commissionFixedAmount: clampFixedCommission(Number((entry as DeliveryPlatform).commissionFixedAmount) || 0) } : {}) });
    if (out.length >= 20) break;
  }
  return out;
}

export const DEFAULT_DELIVERY_PLATFORMS: DeliveryPlatform[] = [
  { name: 'طلبات', commissionPercent: 18 },
  { name: 'هنقرستيشن', commissionPercent: 18 },
  { name: 'جاهز', commissionPercent: 18 },
  { name: 'مرسول', commissionPercent: 18 },
  { name: 'تو يو', commissionPercent: 18 },
  { name: 'المنيوز', commissionPercent: 18 },
  { name: 'أخرى', commissionPercent: 18 },
];

export function getDeliveryPlatformOptions(raw: unknown): DeliveryPlatform[] {
  const saved = sanitizeDeliveryPlatforms(raw);
  return saved.length > 0 ? saved : DEFAULT_DELIVERY_PLATFORMS;
}

export function clampCommissionPercent(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return roundHalfUpCents(Math.max(0, Math.min(100, raw)));
}

export function computeDeliveryCommission(
  baseAmount: number,
  commissionPercent: number,
  commissionType: CommissionType = 'percent',
  commissionFixedAmount = 0,
): { commissionPercent: number; commissionType: CommissionType; commissionFixedAmount: number; commissionAmount: number; netAfterCommission: number } {
  const safeBase = Math.max(0, Number.isFinite(baseAmount) ? baseAmount : 0);
  const pct = clampCommissionPercent(commissionPercent);
  const fixedAmt = clampFixedCommission(commissionFixedAmount);
  // Integer cents x hundredths-of-percent: exact decimal half-up per invoice.
  const baseCents = Math.round(roundHalfUpCents(safeBase) * 100);
  const commissionCents = commissionType === 'fixed'
    ? Math.min(Math.round(fixedAmt * 100), baseCents)
    : Math.floor((baseCents * Math.round(pct * 100) + 5000) / 10000);
  const commissionAmount = commissionCents / 100;
  const netAfterCommission = Math.max(0, baseCents - commissionCents) / 100;
  return { commissionPercent: pct, commissionType, commissionFixedAmount: fixedAmt, commissionAmount, netAfterCommission };
}


export interface DeliverySettlementLike {
  platformName: string; subtotal: number; commissionAmount: number; netAmount: number;
  orderDate: string; status: string; settlementStatus?: string;
}
export function isDeliveryOrderSettled(d: { settlementStatus?: string }): boolean {
  return d.settlementStatus === 'مسوّى';
}
export function filterDeliveryOrdersByPeriod<T extends { orderDate: string }>(orders: T[], from: string, to: string): T[] {
  return orders.filter((d) => (!from || d.orderDate >= from) && (!to || d.orderDate <= to));
}
export function summarizeDeliveryPlatforms(orders: DeliverySettlementLike[]) {
  const map = new Map<string, { count: number; gross: number; commission: number; net: number; outstandingCount: number; outstandingNet: number }>();
  const r = (n: number) => Math.round(n * 100) / 100;
  for (const d of orders) {
    if (d.status === 'ملغي') continue;
    const p = map.get(d.platformName) || { count: 0, gross: 0, commission: 0, net: 0, outstandingCount: 0, outstandingNet: 0 };
    const settled = isDeliveryOrderSettled(d);
    map.set(d.platformName, {
      count: p.count + 1, gross: r(p.gross + d.subtotal), commission: r(p.commission + d.commissionAmount),
      net: r(p.net + d.netAmount), outstandingCount: p.outstandingCount + (settled ? 0 : 1),
      outstandingNet: r(p.outstandingNet + (settled ? 0 : d.netAmount)),
    });
  }
  return Array.from(map.entries());
}
