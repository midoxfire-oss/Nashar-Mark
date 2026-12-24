import type { FishItem } from '../types/shop';
import { todayDateStr } from './format';
/** Scheduled offer price when today is inside [startsAt, endsAt] (open ends allowed). */
export function effectiveSellPrice(item: Pick<FishItem,'sellPrice'|'offerPrice'|'offerStartsAt'|'offerEndsAt'>, today = todayDateStr()): number {
  const offer = Number(item.offerPrice) || 0;
  if (offer <= 0 || offer >= item.sellPrice) return item.sellPrice;
  if (item.offerStartsAt && today < item.offerStartsAt) return item.sellPrice;
  if (item.offerEndsAt && today > item.offerEndsAt) return item.sellPrice;
  return offer;
}
export const hasActiveOffer = (item: Parameters<typeof effectiveSellPrice>[0], today?: string) =>
  effectiveSellPrice(item, today) < item.sellPrice;
