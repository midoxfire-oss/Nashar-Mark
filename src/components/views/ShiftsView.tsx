import { useMemo, useState } from 'react';
import {
  Clock,
  Lock,
  Play,
  Printer,
  Users,
} from 'lucide-react';
import { formatMoney, formatSignedMoney, roundMoney } from '../../lib/format';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import { isLocalOfflineUid } from '../../services/localOfflineStore';
import {
  closeCashierShift,
  computeShiftTotals,
  openCashierShift,
} from '../../services/restaurantService';
import { logAuditEvent } from '../../services/shopService';
import type {
  AuditActor,
  CashierShift,
  SaleInvoice,
  ShopProfile,
  TreasuryTransaction,
} from '../../types/shop';
import { PrintZReportModal } from '../PrintZReportModal';

/** Shows service errors only when they are already Arabic; otherwise an Arabic fallback. */
function arabicErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && /[\u0600-\u06FF]/.test(err.message) ? err.message : fallback;
}

interface ShiftsViewProps {
  uid: string;
  shop: ShopProfile;
  shifts: CashierShift[];
  activeShift: CashierShift | null;
  sales: SaleInvoice[];
  treasury: TreasuryTransaction[];
  actor: AuditActor;
  permissions?: EffectiveStaffPermissions;
}

export function ShiftsView({
  uid,
  shop,
  shifts,
  activeShift,
  sales,
  treasury,
  actor,
  permissions,
}: ShiftsViewProps) {
  const canManageShifts = permissions ? permissions.canManageShifts : true;
  const [registerName, setRegisterName] = useState('كاشير 1');
  const [openingFloat, setOpeningFloat] = useState('0');
  const [countedCash, setCountedCash] = useState('');
  const [varianceReason, setVarianceReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [printShift, setPrintShift] = useState<CashierShift | null>(null);
  const [tab, setTab] = useState<'history' | 'staff'>('history');

  const liveTotals = useMemo(
    () => (activeShift ? computeShiftTotals(activeShift, sales, treasury) : null),
    [activeShift, sales, treasury],
  );

  const liveShiftTotalsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeShiftTotals>>();
    for (const s of shifts) {
      if (s.status !== 'مفتوحة') continue;
      map.set(
        s.id,
        activeShift && s.id === activeShift.id && liveTotals
          ? liveTotals
          : computeShiftTotals(s, sales, treasury),
      );
    }
    return map;
  }, [shifts, activeShift, liveTotals, sales, treasury]);

  const previewVariance = useMemo(() => {
    if (!liveTotals || countedCash === '') return null;
    const counted = Number(countedCash);
    if (!Number.isFinite(counted) || counted < 0) return null;
    return roundMoney(counted - liveTotals.expectedCash);
  }, [liveTotals, countedCash]);

  const staffComparison = useMemo(() => {
    const map = new Map<
      string,
      { name: string; count: number; totalSales: number; totalVariance: number; invoiceCount: number }
    >();
    for (const s of shifts) {
      if (s.status !== 'مغلقة') continue;
      const prev = map.get(s.openedByName) || {
        name: s.openedByName,
        count: 0,
        totalSales: 0,
        totalVariance: 0,
        invoiceCount: 0,
      };
      map.set(s.openedByName, {
        name: s.openedByName,
        count: prev.count + 1,
        totalSales: roundMoney(prev.totalSales + s.totalSales),
        totalVariance: roundMoney(prev.totalVariance + s.variance),
        invoiceCount: prev.invoiceCount + s.salesCount,
      });
    }
    return Array.from(map.values()).sort((a, b) => b.totalSales - a.totalSales);
  }, [shifts]);

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageShifts) {
      setFeedback({ type: 'err', text: 'ليس لديك صلاحية فتح أو إقفال الورديات.' });
      return;
    }
    setFeedback(null);
    const floatRaw = openingFloat.trim();
    const floatVal = floatRaw === '' ? NaN : Number(floatRaw);
    if (!Number.isFinite(floatVal) || floatVal < 0) {
      setFeedback({
        type: 'err',
        text: 'العهدة الافتتاحية لا يمكن أن تكون سالبة. أدخل مبلغاً صحيحاً (صفر أو أكثر) قبل فتح الوردية.',
      });
      return;
    }
    setBusy(true);
    try {
      const id = await openCashierShift(uid, {
        registerName: registerName.trim() || 'كاشير 1',
        openingFloat: floatVal,
        actor,
      });
      if (isLocalOfflineUid(uid)) {
        await logAuditEvent(uid, {
          actor,
          action: 'فتح وردية',
          entityType: 'وردية',
          entityId: id,
          entityLabel: registerName.trim() || 'كاشير 1',
          details: `فتح وردية (${registerName.trim() || 'كاشير 1'}) بعهدة افتتاحية ${floatVal}`,
        });
      }
      setOpeningFloat('0');
      setFeedback({ type: 'ok', text: 'تم فتح الوردية بنجاح.' });
    } catch (err) {
      setFeedback({ type: 'err', text: arabicErrorMessage(err, 'تعذر فتح الوردية. يرجى المحاولة مرة أخرى.') });
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageShifts) {
      setFeedback({ type: 'err', text: 'ليس لديك صلاحية فتح أو إقفال الورديات.' });
      return;
    }
    if (!activeShift || !liveTotals) return;
    setFeedback(null);
    if (countedCash === '') {
      setFeedback({ type: 'err', text: 'يرجى إدخال المبلغ النقدي المعدود فعلياً بالدرج.' });
      return;
    }
    const counted = Number(countedCash);
    if (!Number.isFinite(counted) || counted < 0) {
      setFeedback({
        type: 'err',
        text: 'المبلغ النقدي المعدود لا يمكن أن يكون سالباً. أدخل المبلغ الفعلي الموجود في الدرج (صفر أو أكثر).',
      });
      return;
    }
    const variance = roundMoney(counted - liveTotals.expectedCash);
    if (Math.abs(variance) >= 0.01 && !varianceReason.trim()) {
      setFeedback({ type: 'err', text: 'يرجى كتابة سبب الفرق (العجز أو الزيادة) قبل الإقفال.' });
      return;
    }
    setBusy(true);
    try {
      const closed = await closeCashierShift(uid, activeShift, {
        countedCash: counted,
        varianceReason: varianceReason.trim(),
        actor,
        sales,
        treasury,
      });
      if (isLocalOfflineUid(uid)) {
        await logAuditEvent(uid, {
          actor,
          action: 'إقفال وردية',
          entityType: 'وردية',
          entityId: activeShift.id,
          entityLabel: activeShift.registerName,
          details: `إقفال وردية (${activeShift.registerName}) — المتوقع: ${liveTotals.expectedCash} · المعدود: ${counted} · الفرق: ${variance}${varianceReason.trim() ? ` (${varianceReason.trim()})` : ''}`,
        });
      }
      setCountedCash('');
      setVarianceReason('');
      setPrintShift(closed);
      setFeedback({ type: 'ok', text: 'تم إقفال الوردية بنجاح ويمكنك طباعة تقرير Z الآن.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: arabicErrorMessage(err, 'تعذر إقفال الوردية. يرجى المحاولة مرة أخرى.'),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-lg font-bold text-slate-900">الورديات وإقفال الكاشير</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          افتح وردية بعهدة افتتاحية لربط الفواتير وحركات الخزينة بها، وأقفلها مع مطابقة النقدي وتقرير
          Z.
        </p>
      </div>

      {(() => {
        const shiftless = sales.filter((s) => !s.shiftId && s.status !== 'ملغاة');
        if (shiftless.length === 0) return null;
        const total = shiftless.reduce((a, s) => a + s.total, 0);
        return (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950">
            ⚠️ مبيعات بدون وردية: {shiftless.length} فاتورة بإجمالي {formatMoney(total, shop.currency)} — غير داخلة في حسابات أي وردية أو تقرير Z.
          </div>
        );
      })()}

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {!activeShift ? (
        !canManageShifts ? (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-xs text-amber-950 max-w-xl">
            لا توجد وردية مفتوحة حالياً. ليس لديك صلاحية فتح وردية جديدة — يرجى مراجعة المدير.
          </div>
        ) : (
        <form
          noValidate
          onSubmit={handleOpenShift}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 max-w-xl"
        >
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <Play className="w-4 h-4 text-sky-700" />
            <span>فتح وردية جديدة</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">اسم الكاشير / الدرج</label>
              <input
                type="text"
                required
                value={registerName}
                onChange={(e) => setRegisterName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                placeholder="كاشير 1"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                العهدة الافتتاحية ({shop.currency})
              </label>
              <input
                type="number"
                min={0}
                step="any"
                dir="ltr"
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
                className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="text-xs text-slate-500">
            المستخدم الحالي: <strong className="text-slate-800">{actor.name}</strong> ({actor.role})
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            <Play className="w-4 h-4" />
            <span>{busy ? 'جارٍ الفتح...' : 'فتح الوردية الآن'}</span>
          </button>
        </form>
        )
      ) : (
        liveTotals && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 bg-white border border-emerald-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-emerald-700" />
                  <div>
                    <div className="font-bold text-sm text-slate-900">
                      الوردية النشطة: {activeShift.registerName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      الكاشير: {activeShift.openedByName} · بدأت{' '}
                      {new Date(activeShift.openedAtIso).toLocaleTimeString('ar-EG', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-semibold whitespace-nowrap">
                  مفتوحة
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs tabular-nums">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">العهدة الافتتاحية</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(activeShift.openingFloat, shop.currency)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">عدد الفواتير</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {liveTotals.salesCount}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">إجمالي المبيعات</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(liveTotals.totalSales, shop.currency)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">مبيعات نقدي</div>
                  <div className="font-mono font-bold text-emerald-700 mt-1">
                    {formatMoney(liveTotals.cashSalesTotal, shop.currency)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">تحويل بنكي / بطاقة</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">
                    {formatMoney(liveTotals.bankSalesTotal, shop.currency)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">مبيعات آجل</div>
                  <div className="font-mono font-bold text-amber-800 mt-1">
                    {formatMoney(liveTotals.creditSalesTotal, shop.currency)}
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between text-xs tabular-nums">
                <span className="font-bold text-sky-950">النقدي المتوقع بالدرج الآن:</span>
                <span className="font-mono text-base font-bold text-sky-900">
                  {formatMoney(liveTotals.expectedCash, shop.currency)}
                </span>
              </div>
            </div>

            {canManageShifts ? (
            <form
              noValidate
              onSubmit={handleCloseShift}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
            >
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900 border-b border-slate-100 pb-3">
                <Lock className="w-4 h-4 text-red-600" />
                <span>إقفال الوردية وإصدار تقرير Z</span>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  النقدي المعدود فعلياً في الدرج ({shop.currency}) *
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  step="any"
                  dir="ltr"
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-base font-mono border border-slate-200 rounded-lg"
                />
              </div>

              {previewVariance !== null && (
                <div
                  className={`p-3 rounded-lg border flex items-center justify-between font-bold tabular-nums ${
                    Math.abs(previewVariance) < 0.01
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : previewVariance < 0
                        ? 'bg-red-50 border-red-200 text-red-700'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <span>
                    {Math.abs(previewVariance) < 0.01
                      ? 'الدرج مطابق تماماً'
                      : previewVariance < 0
                        ? 'عجز في الدرج:'
                        : 'زيادة في الدرج:'}
                  </span>
                  <span className="font-mono">
                    {formatSignedMoney(previewVariance, shop.currency)}
                  </span>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  سبب الفرق{' '}
                  {previewVariance !== null && Math.abs(previewVariance) >= 0.01
                    ? '* (إلزامي)'
                    : '(اختياري)'}
                </label>
                <textarea
                  rows={2}
                  required={previewVariance !== null && Math.abs(previewVariance) >= 0.01}
                  value={varianceReason}
                  onChange={(e) => setVarianceReason(e.target.value)}
                  placeholder="اذكر سبب العجز أو الزيادة..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                <span>{busy ? 'جارٍ الإقفال...' : 'تأكيد إقفال الوردية'}</span>
              </button>
            </form>
            ) : (
              <div className="lg:col-span-5 bg-amber-50 border border-amber-200 rounded-xl p-5 text-xs text-amber-950">
                عرض فقط — ليس لديك صلاحية إقفال الوردية. يرجى مراجعة المدير لإتمام الإقفال.
              </div>
            )}
          </div>
        )
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-lg bg-slate-100 text-xs">
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                tab === 'history' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              سجل الورديات ({shifts.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('staff')}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer inline-flex items-center gap-1 ${
                tab === 'staff' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>مقارنة الموظفين</span>
            </button>
          </div>
        </div>

        {tab === 'history' ? (
          shifts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">لا توجد ورديات مسجلة بعد.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4 text-right font-semibold">التاريخ</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الدرج</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الكاشير</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الفواتير</th>
                    <th className="py-2.5 px-4 text-right font-semibold">المبيعات</th>
                    <th className="py-2.5 px-4 text-right font-semibold">المتوقع / المعدود</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الفرق</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الحالة</th>
                    <th className="py-2.5 px-4 text-left font-semibold">تقرير Z</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {shifts.map((s) => {
                    const openLive = s.status === 'مفتوحة' ? liveShiftTotalsMap.get(s.id) : null;
                    const displayCount = openLive ? openLive.salesCount : s.salesCount;
                    const displaySales = openLive ? openLive.totalSales : s.totalSales;
                    const displayExpectedCash = openLive ? openLive.expectedCash : s.expectedCash;
                    return (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{s.shiftDate}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{s.registerName}</td>
                      <td className="py-2.5 px-4 text-slate-700">{s.openedByName}</td>
                      <td className="py-2.5 px-4 font-mono">{displayCount}</td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        {formatMoney(displaySales, shop.currency)}
                      </td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        {formatMoney(displayExpectedCash, shop.currency)} /{' '}
                        {s.status === 'مغلقة' ? formatMoney(s.countedCash, shop.currency) : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-4 font-mono font-bold whitespace-nowrap ${
                          s.status !== 'مغلقة'
                            ? 'text-slate-400'
                            : Math.abs(s.variance) < 0.01
                              ? 'text-emerald-700'
                              : s.variance < 0
                                ? 'text-red-700'
                                : 'text-amber-700'
                        }`}
                      >
                        {s.status === 'مغلقة'
                          ? formatSignedMoney(s.variance, shop.currency)
                          : '—'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            s.status === 'مفتوحة'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-left">
                        {s.status === 'مغلقة' && (
                          <button
                            type="button"
                            onClick={() => setPrintShift(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            <span>طباعة</span>
                          </button>
                        )}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : staffComparison.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            لا توجد ورديات مغلقة للمقارنة بعد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4 text-right font-semibold">الموظف</th>
                  <th className="py-2.5 px-4 text-right font-semibold">عدد الورديات</th>
                  <th className="py-2.5 px-4 text-right font-semibold">إجمالي الفواتير</th>
                  <th className="py-2.5 px-4 text-right font-semibold">إجمالي المبيعات</th>
                  <th className="py-2.5 px-4 text-right font-semibold">صافي الفروق</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {staffComparison.map((row) => (
                  <tr key={row.name}>
                    <td className="py-2.5 px-4 font-bold text-slate-900">{row.name}</td>
                    <td className="py-2.5 px-4 font-mono">{row.count}</td>
                    <td className="py-2.5 px-4 font-mono">{row.invoiceCount}</td>
                    <td className="py-2.5 px-4 font-mono">
                      {formatMoney(row.totalSales, shop.currency)}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-mono font-bold ${
                        Math.abs(row.totalVariance) < 0.01
                          ? 'text-emerald-700'
                          : row.totalVariance < 0
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {formatSignedMoney(row.totalVariance, shop.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {printShift && (
        <PrintZReportModal shop={shop} shift={printShift} onClose={() => setPrintShift(null)} />
      )}
    </div>
  );
}
