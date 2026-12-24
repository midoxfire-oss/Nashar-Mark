import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChefHat,
  Clock,
  Printer,
  Radio,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatQty, stripTablePrefix } from '../../lib/format';
import { updateOrderKitchenStatus } from '../../services/restaurantService';
import type { KitchenStatus, RestaurantOrder, ShopProfile } from '../../types/shop';
import { PrintKitchenTicketModal } from '../PrintKitchenTicketModal';

interface KdsViewProps {
  uid: string;
  shop: ShopProfile;
  orders: RestaurantOrder[];
  onOpenIntercom?: () => void;
  intercomUnread?: number;
}

function playChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // Ignore audio errors
  }
}

function formatElapsed(iso: string, nowMs: number): { label: string; minutes: number } {
  const start = Date.parse(iso) || nowMs;
  const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return { label: `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`, minutes: m };
}

export function KdsView({ uid, shop, orders, onOpenIntercom, intercomUnread = 0 }: KdsViewProps) {
  const [filter, setFilter] = useState<'الكل' | KitchenStatus>('الكل');
  const [soundOn, setSoundOn] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [printOrder, setPrintOrder] = useState<RestaurantOrder | null>(null);
  const seenNewIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const kitchenOrders = useMemo(
    () =>
      orders
        .filter(
          (o) =>
            (o.status === 'مفتوح' || o.status === 'معلق') &&
            o.kitchenStatus !== 'تم التسليم' &&
            o.lines.some((l) => l.sentToKitchen),
        )
        .sort((a, b) => a.openedAtIso.localeCompare(b.openedAtIso)),
    [orders],
  );

  useEffect(() => {
    let hasBrandNew = false;
    for (const o of kitchenOrders) {
      if (o.kitchenStatus === 'جديد' && !seenNewIdsRef.current.has(o.id)) {
        if (seenNewIdsRef.current.size > 0) hasBrandNew = true;
        seenNewIdsRef.current.add(o.id);
      }
    }
    if (hasBrandNew && soundOn) playChime();
  }, [kitchenOrders, soundOn]);

  const visibleOrders = useMemo(
    () => (filter === 'الكل' ? kitchenOrders : kitchenOrders.filter((o) => o.kitchenStatus === filter)),
    [kitchenOrders, filter],
  );

  async function advance(order: RestaurantOrder, next: KitchenStatus) {
    await updateOrderKitchenStatus(uid, order, next);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">شاشة المطبخ (KDS)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            تحديث فوري للطلبات المرسلة من الصالة والكاشير. يمكن فتحها على أي جهاز لوحي بنفس الحساب.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200 text-xs">
            {(['الكل', 'جديد', 'قيد التحضير', 'جاهز'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilter(st)}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                  filter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          {onOpenIntercom && (
            <button
              type="button"
              onClick={onOpenIntercom}
              className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              title="التواصل الصوتي والنصي المُعلن مع الكاشير والمالك"
            >
              <Radio className="w-4 h-4" />
              <span>تواصل</span>
              {intercomUnread > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none">
                  {intercomUnread}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSoundOn((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            {soundOn ? <Volume2 className="w-4 h-4 text-sky-700" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            <span>{soundOn ? 'التنبيه الصوتي مفعّل' : 'صامت'}</span>
          </button>
        </div>
      </div>

      {visibleOrders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2">
          <ChefHat className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-semibold text-slate-600">لا توجد طلبات قيد الانتظار في المطبخ حالياً</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {visibleOrders.map((order) => {
            const elapsed = formatElapsed(order.updatedAtIso || order.openedAtIso, nowMs);
            const sentLines = order.lines.filter((l) => l.sentToKitchen);
            const timerColor =
              elapsed.minutes >= 20
                ? 'bg-red-100 text-red-800 border-red-200'
                : elapsed.minutes >= 10
                  ? 'bg-amber-100 text-amber-900 border-amber-200'
                  : 'bg-slate-100 text-slate-700 border-slate-200';
            return (
              <div
                key={order.id}
                className={`bg-white rounded-xl border-2 overflow-hidden flex flex-col justify-between ${
                  order.kitchenStatus === 'جاهز'
                    ? 'border-emerald-500'
                    : order.kitchenStatus === 'قيد التحضير'
                      ? 'border-sky-500'
                      : 'border-amber-400'
                }`}
              >
                <div>
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-display font-bold text-sm text-slate-900">
                        #{order.orderNumber}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-600">
                        {order.orderType}
                        {stripTablePrefix(order.tableName) ? ` · طاولة ${stripTablePrefix(order.tableName)}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        dir="ltr"
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-mono text-xs font-bold tabular-nums ${timerColor}`}
                      >
                        <Clock className="w-3 h-3" />
                        {elapsed.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPrintOrder(order)}
                        className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 cursor-pointer"
                        title="طباعة"
                      >
                        <Printer className="w-3.5 h-3.5 text-slate-600" />
                      </button>
                    </div>
                  </div>

                  <div className="p-4 divide-y divide-slate-100 text-xs">
                    {sentLines.map((l) => (
                      <div key={l.lineId} className="py-2 space-y-1">
                        <div className="flex items-start justify-between gap-2 font-bold text-slate-900">
                          <span>
                            {l.itemName}
                            {l.sizeName ? ` (${l.sizeName})` : ''}
                          </span>
                          <span className="font-mono text-sm tabular-nums whitespace-nowrap">
                            × {formatQty(l.qty)}
                          </span>
                        </div>
                        {l.kitchenNote && (
                          <div className="px-2 py-1 rounded bg-amber-50 border border-amber-200 text-amber-950 font-semibold">
                            {l.kitchenNote}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border-t border-slate-200">
                  {order.kitchenStatus === 'جديد' && (
                    <button
                      type="button"
                      onClick={() => void advance(order, 'قيد التحضير')}
                      className="w-full py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold cursor-pointer"
                    >
                      بدء التحضير
                    </button>
                  )}
                  {order.kitchenStatus === 'قيد التحضير' && (
                    <button
                      type="button"
                      onClick={() => void advance(order, 'جاهز')}
                      className="w-full py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                    >
                      جاهز للتقديم
                    </button>
                  )}
                  {order.kitchenStatus === 'جاهز' && (
                    <button
                      type="button"
                      onClick={() => void advance(order, 'تم التسليم')}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>تم التسليم</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {printOrder && (
        <PrintKitchenTicketModal
          shopName={shop.shopName}
          shopPhone={shop.phone}
          order={printOrder}
          onlyLines={printOrder.lines.filter((l) => l.sentToKitchen)}
          defaultPaperSize={shop.printPaperSize || '80mm'}
          onClose={() => setPrintOrder(null)}
        />
      )}
    </div>
  );
}
