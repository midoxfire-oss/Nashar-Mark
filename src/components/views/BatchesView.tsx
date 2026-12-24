import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { formatMoney, formatQty, roundMoney, roundQty, todayDateStr } from '../../lib/format';
import { formatMovementKindLabel } from '../../lib/businessTypes';
import { isWholeNumberUnit, validateUnitQty } from '../../lib/qtyRules';
import { isLocalOfflineUid } from '../../services/localOfflineStore';
import { createStockBatch, recordBatchWaste } from '../../services/restaurantService';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from '../BranchTargetBanner';
import { BRANCH_CHANGED_ERROR_MESSAGE, MAIN_BRANCH_ID } from '../../lib/branches';
import { adjustItemStock, logAuditEvent } from '../../services/shopService';
import type {
  AuditActor,
  FishItem,
  ShopProfile,
  StockBatch,
  StockMovement,
  StockMovementKind,
} from '../../types/shop';

interface BatchesViewProps {
  uid: string;
  shop: ShopProfile;
  items: FishItem[];
  batches: StockBatch[];
  movements: StockMovement[];
  actor: AuditActor;
  branchContext?: BranchWriteContext;
  canViewCost?: boolean;
}

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const MOVEMENT_KINDS: ('الكل' | StockMovementKind)[] = [
  'الكل',
  'شراء',
  'بيع',
  'استهلاك وصفة',
  'إتلاف',
  'تسوية',
  'إلغاء بيع',
];

export function BatchesView({
  uid,
  shop,
  items,
  batches,
  movements,
  actor,
  branchContext,
  canViewCost = true,
}: BatchesViewProps) {
  const [tab, setTab] = useState<'batches' | 'movements'>('batches');
  const [filterStatus, setFilterStatus] = useState<'active' | 'soon' | 'expired' | 'all'>('active');
  const [movFilter, setMovFilter] = useState<'الكل' | StockMovementKind>('الكل');

  // Add manual batch
  const [showAdd, setShowAdd] = useState(false);
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [batchBranchId, setBatchBranchId] = useState<string>(
    branchContext?.selectedBranchId || MAIN_BRANCH_ID,
  );
  const [batchBranchConfirmed, setBatchBranchConfirmed] = useState(false);

  useEffect(() => {
    if (!showAdd) {
      setBatchBranchId(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
      setBatchBranchConfirmed(false);
    }
  }, [showAdd, branchContext?.selectedBranchId]);

  // Waste modal
  const [wasteTarget, setWasteTarget] = useState<StockBatch | null>(null);
  const [wasteQty, setWasteQty] = useState('');
  const [wasteReason, setWasteReason] = useState('');
  const [wasteBusy, setWasteBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const today = todayDateStr();
  const soonDate = addDays(3);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const kpis = useMemo(() => {
    const active = batches.filter((b) => b.qtyRemaining > 0);
    const expired = active.filter((b) => b.expiryDate && b.expiryDate < today);
    const soon = active.filter((b) => b.expiryDate && b.expiryDate >= today && b.expiryDate <= soonDate);
    const totalWasteCost = movements
      .filter((m) => m.kind === 'إتلاف')
      .reduce((acc, m) => acc + Math.abs(m.totalCost), 0);
    return {
      activeCount: active.length,
      soonCount: soon.length,
      expiredCount: expired.length,
      totalWasteCost: roundMoney(totalWasteCost),
    };
  }, [batches, movements, today, soonDate]);

  const filteredBatches = useMemo(() => {
    return batches.filter((b) => {
      if (filterStatus === 'active') return b.qtyRemaining > 0;
      if (filterStatus === 'expired') return b.qtyRemaining > 0 && b.expiryDate && b.expiryDate < today;
      if (filterStatus === 'soon')
        return b.qtyRemaining > 0 && b.expiryDate && b.expiryDate >= today && b.expiryDate <= soonDate;
      return true;
    });
  }, [batches, filterStatus, today, soonDate]);

  const filteredMovements = useMemo(
    () => (movFilter === 'الكل' ? movements : movements.filter((m) => m.kind === movFilter)),
    [movements, movFilter],
  );

  async function handleAddBatch(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const branchState = evaluateLockedBranch(branchContext, batchBranchId);
    if (!branchState.valid) {
      setFeedback({ type: 'err', text: branchState.errorMessage });
      return;
    }
    if (branchState.changed && !batchBranchConfirmed) {
      setFeedback({ type: 'err', text: BRANCH_CHANGED_ERROR_MESSAGE });
      return;
    }
    const item = itemMap.get(itemId);
    const numQty = Number(qty);
    if (!item || !Number.isFinite(numQty) || numQty <= 0) {
      setFeedback({ type: 'err', text: 'اختر الصنف وأدخل كمية صحيحة أكبر من صفر.' });
      return;
    }
    const unitErr = validateUnitQty(numQty, item.unit, `كمية الدفعة للصنف "${item.name}"`);
    if (unitErr) {
      setFeedback({ type: 'err', text: unitErr });
      return;
    }
    setSaving(true);
    try {
      const resolvedUnitCost =
        Number(unitCost) >= 0 && unitCost !== '' ? Number(unitCost) : item.buyPrice;
      const batchId = await createStockBatch(uid, {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        qty: numQty,
        unitCost: resolvedUnitCost,
        receivedDate: today,
        expiryDate,
        notes,
        actorName: actor.name,
        branchId: batchBranchId,
      });
      await adjustItemStock(uid, item.id, roundQty(item.stockQty + numQty), actor, {
        skipAudit: true,
        branchId: batchBranchId,
      });
      await logAuditEvent(uid, {
        actor,
        action: 'إضافة دفعة',
        entityType: 'دفعة مخزون',
        entityId: batchId,
        entityLabel: `${item.name} (${formatQty(numQty)} ${item.unit})`,
        branchId: batchBranchId,
        details: [
          `إضافة دفعة يدوية بكمية ${formatQty(numQty)} ${item.unit} بتكلفة وحدة ${roundMoney(resolvedUnitCost)} ${shop.currency}`,
          expiryDate ? `تاريخ الانتهاء: ${expiryDate}` : '',
          notes.trim() ? `ملاحظات: ${notes.trim()}` : '',
        ]
          .filter(Boolean)
          .join(' — '),
      });
      setItemId('');
      setQty('');
      setUnitCost('');
      setExpiryDate('');
      setNotes('');
      setBatchBranchConfirmed(false);
      setShowAdd(false);
      setFeedback({
        type: 'ok',
        text: `تم تسجيل الدفعة الجديدة وتحديث رصيد المخزون${branchState.targetBranchName ? ` في فرع «${branchState.targetBranchName}»` : ''} وتوثيقها في سجل التدقيق.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تسجيل الدفعة.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmWaste(e: React.FormEvent) {
    e.preventDefault();
    if (!wasteTarget) return;
    const numQty = Number(wasteQty);
    if (!Number.isFinite(numQty) || numQty <= 0 || numQty > wasteTarget.qtyRemaining) {
      setFeedback({ type: 'err', text: 'الكمية غير صالحة أو تتجاوز المتبقي في الدفعة.' });
      return;
    }
    const wasteUnitErr = validateUnitQty(numQty, wasteTarget.unit, `كمية الإتلاف للصنف "${wasteTarget.itemName}"`);
    if (wasteUnitErr) {
      setFeedback({ type: 'err', text: wasteUnitErr });
      return;
    }
    if (!wasteReason.trim()) {
      setFeedback({ type: 'err', text: 'يرجى كتابة سبب الإتلاف.' });
      return;
    }
    setWasteBusy(true);
    setFeedback(null);
    try {
      const item = itemMap.get(wasteTarget.itemId);
      const currentItemStock = item?.stockQty ?? wasteTarget.qtyRemaining;
      const nextItemStock = roundQty(Math.max(0, currentItemStock - numQty));
      await recordBatchWaste({
        uid,
        batch: wasteTarget,
        qty: numQty,
        reason: wasteReason.trim(),
        actor,
        currentItemStock,
      });
      const wasteBranchId = wasteTarget.branchId || MAIN_BRANCH_ID;
      if (isLocalOfflineUid(uid)) {
        await adjustItemStock(uid, wasteTarget.itemId, nextItemStock, actor, {
          skipAudit: true,
          branchId: wasteBranchId,
        });
        await logAuditEvent(uid, {
          actor,
          action: 'إتلاف مخزون',
          entityType: 'دفعة مخزون',
          entityId: wasteTarget.id,
          entityLabel: `${wasteTarget.itemName} (${numQty} ${wasteTarget.unit})`,
          branchId: wasteBranchId,
          details: `إتلاف كمية ${numQty} ${wasteTarget.unit} بتكلفة ${roundMoney(numQty * wasteTarget.unitCost)} — السبب: ${wasteReason.trim()}`,
        });
      }
      setWasteTarget(null);
      setWasteQty('');
      setWasteReason('');
      setFeedback({ type: 'ok', text: 'تم توثيق عملية الإتلاف وخصم الكمية وتسجيلها في السجل.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تنفيذ الإتلاف.' });
    } finally {
      setWasteBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            الصلاحية والدفعات (FEFO)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            يُصرف المخزون عند البيع وحركات الصرف من الدفعة الأقرب انتهاءً أولاً.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setTab('batches')}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                tab === 'batches' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              الدفعات ({batches.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('movements')}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                tab === 'movements' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              حركات المخزون والهالك ({movements.length})
            </button>
          </div>
          {tab === 'batches' && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة دفعة</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">دفعات نشطة</div>
          <div className="font-mono text-xl font-bold text-slate-900 mt-1 tabular-nums">
            {kpis.activeCount}
          </div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4">
          <div className="text-xs text-amber-800">تنتهي خلال 3 أيام</div>
          <div className="font-mono text-xl font-bold text-amber-700 mt-1 tabular-nums">
            {kpis.soonCount}
          </div>
        </div>
        <div className="bg-white border border-red-200 rounded-xl p-4">
          <div className="text-xs text-red-700">منتهية الصلاحية</div>
          <div className="font-mono text-xl font-bold text-red-700 mt-1 tabular-nums">
            {kpis.expiredCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي تكلفة الهالك</div>
          <div className="font-mono text-xl font-bold text-slate-900 mt-1 tabular-nums">
            {canViewCost ? formatMoney(kpis.totalWasteCost, shop.currency) : '—'}
          </div>
        </div>
      </div>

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

      {showAdd && tab === 'batches' && (
        <form
          noValidate
          onSubmit={handleAddBatch}
          className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs items-end"
        >
          <div className="sm:col-span-6">
            <BranchTargetBanner
              branchContext={branchContext}
              lockedBranchId={batchBranchId}
              compact
              onKeepOriginalBranch={() => {
                setBatchBranchConfirmed(true);
                setFeedback(null);
              }}
              onConfirmSwitchBranch={(nextId) => {
                setBatchBranchId(nextId);
                setBatchBranchConfirmed(false);
                setFeedback(null);
              }}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">الصنف *</label>
            <select
              required
              value={itemId}
              onChange={(e) => {
                setItemId(e.target.value);
                const it = itemMap.get(e.target.value);
                if (it) setUnitCost(String(it.buyPrice));
              }}
              className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg"
            >
              <option value="">اختر صنفاً...</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.unit})
                  {!i.active ? ' — غير متاح بنقطة البيع' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">الكمية *</label>
            <input
              type="number"
              required
              inputMode={isWholeNumberUnit(itemMap.get(itemId)?.unit) ? 'numeric' : 'decimal'}
              min={isWholeNumberUnit(itemMap.get(itemId)?.unit) ? 1 : 0.001}
              step={isWholeNumberUnit(itemMap.get(itemId)?.unit) ? 1 : 'any'}
              dir="ltr"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full px-2.5 py-2 font-mono border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">التكلفة للوحدة</label>
            <input
              type="number"
              min={0}
              step="any"
              dir="ltr"
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
              className="w-full px-2.5 py-2 font-mono border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">تاريخ الصلاحية</label>
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-200 rounded-lg"
            />
          </div>
          <div className="flex gap-1.5">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'حفظ...' : 'حفظ'}
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-2.5 py-2 rounded-lg border border-slate-200 text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="sm:col-span-6">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات اختيارية..."
              className="w-full px-3 py-1.5 border border-slate-200 rounded-lg"
            />
          </div>
        </form>
      )}

      {tab === 'batches' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2 text-xs">
            {(
              [
                { id: 'active', label: 'النشطة' },
                { id: 'soon', label: 'تنتهي خلال 3 أيام' },
                { id: 'expired', label: 'منتهية الصلاحية' },
                { id: 'all', label: 'الكل' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterStatus(f.id)}
                className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                  filterStatus === f.id
                    ? 'bg-sky-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredBatches.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              لا توجد دفعات مطابقة لهذا الفلتر. تُنشأ الدفعات تلقائياً عند تسجيل فواتير المشتريات أو
              يدوياً من الزر أعلاه.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4 text-right font-semibold">الصنف</th>
                    <th className="py-2.5 px-4 text-right font-semibold">تاريخ الاستلام</th>
                    <th className="py-2.5 px-4 text-right font-semibold">تاريخ الانتهاء</th>
                    <th className="py-2.5 px-4 text-right font-semibold">المتبقي / الأصلي</th>
                    <th className="py-2.5 px-4 text-right font-semibold">تكلفة الوحدة</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الحالة</th>
                    <th className="py-2.5 px-4 text-left font-semibold">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {filteredBatches.map((b) => {
                    const isExpired = b.qtyRemaining > 0 && b.expiryDate && b.expiryDate < today;
                    const isSoon =
                      b.qtyRemaining > 0 &&
                      b.expiryDate &&
                      b.expiryDate >= today &&
                      b.expiryDate <= soonDate;
                    return (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{b.itemName}</td>
                        <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                          {b.receivedDate}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                          {b.expiryDate || 'غير محدد'}
                        </td>
                        <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                          <strong>{formatQty(b.qtyRemaining)}</strong> / {formatQty(b.qtyInitial)}{' '}
                          {b.unit}
                        </td>
                        <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                          {canViewCost ? formatMoney(b.unitCost, shop.currency) : '—'}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {b.qtyRemaining <= 0 ? (
                            <span className="text-slate-500">مستهلكة</span>
                          ) : isExpired ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              <span>منتهية</span>
                            </span>
                          ) : isSoon ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                              <CalendarClock className="w-3 h-3" />
                              <span>قريبة الانتهاء</span>
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-semibold">صالحة</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-left whitespace-nowrap">
                          {b.qtyRemaining > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setWasteTarget(b);
                                setWasteQty(String(b.qtyRemaining));
                                setWasteReason(isExpired ? 'انتهاء الصلاحية' : '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>إتلاف</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-1.5 text-xs">
            {MOVEMENT_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setMovFilter(k)}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  movFilter === k
                    ? 'bg-sky-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {k === 'الكل' ? k : formatMovementKindLabel(k)}
              </button>
            ))}
          </div>
          {filteredMovements.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              لا توجد حركات مخزون مسجلة بعد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4 text-right font-semibold">التاريخ</th>
                    <th className="py-2.5 px-4 text-right font-semibold">النوع</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الصنف</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الكمية</th>
                    <th className="py-2.5 px-4 text-right font-semibold">التكلفة</th>
                    <th className="py-2.5 px-4 text-right font-semibold">السبب / المرجع</th>
                    <th className="py-2.5 px-4 text-right font-semibold">بواسطة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {filteredMovements.slice(0, 200).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 px-4 text-slate-500 whitespace-nowrap">
                        {m.movementDate}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap font-semibold text-slate-800">
                        {formatMovementKindLabel(m.kind)}
                      </td>
                      <td className="py-2 px-4 font-semibold text-slate-900">{m.itemName}</td>
                      <td
                        dir="ltr"
                        className={`py-2 px-4 font-mono font-bold whitespace-nowrap text-right ${
                          m.qtyDelta >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {m.qtyDelta >= 0 ? '+' : ''}
                        {formatQty(m.qtyDelta)} {m.unit}
                      </td>
                      <td className="py-2 px-4 font-mono whitespace-nowrap">
                        {canViewCost ? formatMoney(Math.abs(m.totalCost), shop.currency) : '—'}
                      </td>
                      <td className="py-2 px-4 text-slate-600 max-w-[220px] truncate">
                        {m.reason}
                      </td>
                      <td className="py-2 px-4 text-slate-500 whitespace-nowrap">{m.actorName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {wasteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <form
            noValidate
            onSubmit={handleConfirmWaste}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display font-bold text-sm text-slate-900">
                توثيق إتلاف دفعة مخزون
              </h3>
              <button
                type="button"
                onClick={() => setWasteTarget(null)}
                className="p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="font-bold text-slate-900">{wasteTarget.itemName}</div>
              <div className="text-slate-600 tabular-nums">
                المتبقي: {formatQty(wasteTarget.qtyRemaining)} {wasteTarget.unit}
                {wasteTarget.expiryDate ? ` · الانتهاء: ${wasteTarget.expiryDate}` : ''}
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                الكمية المراد إتلافها *
              </label>
              <input
                type="number"
                required
                inputMode={isWholeNumberUnit(wasteTarget.unit) ? 'numeric' : 'decimal'}
                min={isWholeNumberUnit(wasteTarget.unit) ? 1 : 0.001}
                max={wasteTarget.qtyRemaining}
                step={isWholeNumberUnit(wasteTarget.unit) ? 1 : 'any'}
                dir="ltr"
                value={wasteQty}
                onChange={(e) => setWasteQty(e.target.value)}
                className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">سبب الإتلاف *</label>
              <input
                type="text"
                required
                value={wasteReason}
                onChange={(e) => setWasteReason(e.target.value)}
                placeholder="مثال: انتهاء الصلاحية / تلف تبريد"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setWasteTarget(null)}
                className="px-3 py-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={wasteBusy}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                {wasteBusy ? 'جارٍ التسجيل...' : 'تأكيد الإتلاف'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
