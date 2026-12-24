import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChefHat,
  Edit3,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatMoney,
  formatQty,
  generateId,
  monthStartDateStr,
  todayDateStr,
} from '../../lib/format';
import { getBusinessTypeConfig } from '../../lib/businessTypes';
import {
  computeActualVsTheoretical,
  computeDishProfitability,
  computeRecipeCost,
  computeWeightedAverageCosts,
  getCompatibleUnits,
} from '../../lib/recipeUtils';
import { deleteDishRecipe, saveDishRecipe } from '../../services/restaurantService';
import type {
  DishRecipe,
  DishSizeOption,
  FishItem,
  FishUnit,
  PurchaseInvoice,
  RecipeIngredient,
  SaleInvoice,
  ShopProfile,
  StockMovement,
} from '../../types/shop';

interface RecipesViewProps {
  uid: string;
  shop: ShopProfile;
  items: FishItem[];
  recipes: DishRecipe[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  movements: StockMovement[];
}

type SubTab = 'recipes' | 'profitability' | 'variance';

/** Shows service errors only when they are already Arabic; otherwise an Arabic fallback. */
function arabicErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && /[\u0600-\u06FF]/.test(err.message) ? err.message : fallback;
}

/** Recipe yield must be a positive whole number of servings (no silent 0->1 or 2.5->3). */
function parsePositiveInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function RecipesView({
  uid,
  shop,
  items,
  recipes,
  sales,
  purchases,
  movements,
}: RecipesViewProps) {
  const [subTab, setSubTab] = useState<SubTab>('recipes');
  const [fromDate, setFromDate] = useState(monthStartDateStr());
  const [toDate, setToDate] = useState(todayDateStr());

  const [editingId, setEditingId] = useState<string | null>(null);
  const [dishItemId, setDishItemId] = useState('');
  const [baseQty, setBaseQty] = useState('1');
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>([]);
  const [sizes, setSizes] = useState<DishSizeOption[]>([]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const method = shop.foodCostMethod || 'lastPurchase';
  const alertPercent = shop.foodCostAlertPercent ?? 35;

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const weightedMap = useMemo(
    () => (method === 'weightedAvg' ? computeWeightedAverageCosts(items, purchases) : undefined),
    [items, purchases, method],
  );
  const dishCandidates = useMemo(
    () => items.filter((i) => i.id === dishItemId || (i.active && i.itemKind !== 'خام ومخزون')),
    [items, dishItemId],
  );
  const ingredientCandidates = useMemo(
    () =>
      items
        .filter((i) => i.id !== dishItemId)
        .sort((a, b) => {
          const aRaw = a.itemKind === 'خام ومخزون' ? 0 : 1;
          const bRaw = b.itemKind === 'خام ومخزون' ? 0 : 1;
          if (aRaw !== bRaw) return aRaw - bRaw;
          return a.name.localeCompare(b.name, 'ar');
        }),
    [items, dishItemId],
  );

  const draftRecipe: DishRecipe | null = useMemo(() => {
    if (!dishItemId) return null;
    const dish = itemMap.get(dishItemId);
    return {
      id: editingId || `rcp_${dishItemId}`,
      ownerId: uid,
      dishItemId,
      dishName: dish?.name || '',
      baseQty: parsePositiveInteger(baseQty) ?? 1,
      ingredients,
      sizes,
      notes,
    };
  }, [dishItemId, itemMap, editingId, uid, baseQty, ingredients, sizes, notes]);

  const draftSummary = useMemo(() => {
    if (!draftRecipe) return null;
    return computeRecipeCost({
      recipe: draftRecipe,
      itemMap,
      method,
      weightedMap,
      alertPercent,
    });
  }, [draftRecipe, itemMap, method, weightedMap, alertPercent]);

  const profitabilityRows = useMemo(
    () => computeDishProfitability({ sales, recipes, fromDate, toDate }),
    [sales, recipes, fromDate, toDate],
  );

  const varianceRows = useMemo(
    () => computeActualVsTheoretical({ items, movements, fromDate, toDate }),
    [items, movements, fromDate, toDate],
  );

  function resetForm() {
    setEditingId(null);
    setDishItemId('');
    setBaseQty('1');
    setIngredients([]);
    setSizes([]);
    setNotes('');
    setFeedback(null);
  }

  function startEdit(r: DishRecipe) {
    setEditingId(r.id);
    setDishItemId(r.dishItemId);
    setBaseQty(String(r.baseQty || 1));
    setIngredients(r.ingredients.map((i) => ({ ...i })));
    setSizes(
      r.sizes.map((s) => ({
        ...s,
        customIngredients: s.customIngredients ? s.customIngredients.map((c) => ({ ...c })) : undefined,
      })),
    );
    setNotes(r.notes || '');
    setFeedback(null);
    setSubTab('recipes');
  }

  function addIngredientRow() {
    const first = ingredientCandidates[0];
    if (!first) return;
    setIngredients((prev) => [
      ...prev,
      {
        ingredientItemId: first.id,
        ingredientName: first.name,
        qty: 1,
        unit: getCompatibleUnits(first.unit)[0],
        wastePercent: 0,
      },
    ]);
  }

  function updateIngredient(idx: number, patch: Partial<RecipeIngredient>) {
    setIngredients((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.ingredientItemId) {
          const found = itemMap.get(patch.ingredientItemId);
          if (found) {
            next.ingredientName = found.name;
            const compat = getCompatibleUnits(found.unit);
            if (!compat.includes(next.unit)) next.unit = compat[0];
          }
        }
        return next;
      }),
    );
  }

  function addSizeRow() {
    const dish = itemMap.get(dishItemId);
    setSizes((prev) => [
      ...prev,
      {
        id: generateId('sz'),
        name: prev.length === 0 ? 'وسط' : prev.length === 1 ? 'كبير' : `حجم ${prev.length + 1}`,
        multiplier: prev.length === 0 ? 1 : 1.5,
        sellPrice: dish ? Math.round(dish.sellPrice * (prev.length === 0 ? 1 : 1.5)) : 0,
      },
    ]);
  }

  function toggleSizeCustomIngredients(sizeIdx: number, enabled: boolean) {
    setSizes((prev) =>
      prev.map((s, i) => {
        if (i !== sizeIdx) return s;
        if (!enabled) {
          const { customIngredients: _removed, ...rest } = s;
          void _removed;
          return rest;
        }
        return {
          ...s,
          customIngredients: ingredients.map((ing) => ({ ...ing })),
        };
      }),
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!dishItemId) {
      setFeedback({ type: 'err', text: 'يرجى اختيار صنف البيع (الطبق).' });
      return;
    }
    if (ingredients.length === 0) {
      setFeedback({ type: 'err', text: 'أضف مكوناً واحداً على الأقل للوصفة.' });
      return;
    }
    const parsedBaseQty = parsePositiveInteger(baseQty);
    if (parsedBaseQty === null) {
      setFeedback({
        type: 'err',
        text: 'كمية الإنتاج يجب أن تكون عدداً صحيحاً موجباً من الوجبات (مثال: 1 أو 10) — لا تقبل الصفر أو الكسور.',
      });
      return;
    }
    const dish = itemMap.get(dishItemId);
    setSaving(true);
    try {
      await saveDishRecipe(uid, {
        id: editingId || `rcp_${dishItemId}`,
        dishItemId,
        dishName: dish?.name || 'طبق',
        baseQty: parsedBaseQty,
        ingredients,
        sizes,
        notes,
      });
      setFeedback({ type: 'ok', text: `تم حفظ وصفة "${dish?.name || 'الطبق'}" بنجاح.` });
      resetForm();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: arabicErrorMessage(err, 'تعذر حفظ الوصفة. يرجى المحاولة مرة أخرى.'),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(recipeId: string) {
    try {
      await deleteDishRecipe(uid, recipeId);
      setConfirmDeleteId(null);
      if (editingId === recipeId) resetForm();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: arabicErrorMessage(err, 'تعذر حذف الوصفة. يرجى المحاولة مرة أخرى.'),
      });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            الوصفات وتكلفة الأطباق
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            التسعير الحالي:{' '}
            <strong>{method === 'weightedAvg' ? 'المتوسط المرجح للمشتريات' : 'سعر آخر شراء'}</strong>{' '}
            · حد التنبيه: <strong className="tabular-nums">{alertPercent}%</strong> (قابل للتعديل
            من الإعدادات)
          </p>
        </div>

        <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200 text-xs">
          {(
            [
              { id: 'recipes', label: 'الوصفات والتكلفة' },
              { id: 'profitability', label: 'ربحية الأطباق' },
              { id: 'variance', label: 'الفعلي مقابل النظري' },
            ] as { id: SubTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'recipes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Form */}
          <form
            noValidate
            onSubmit={handleSave}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <ChefHat className="w-4 h-4 text-sky-700" />
                <span>{editingId ? 'تعديل وصفة طبق' : 'إضافة / ربط وصفة لطبق'}</span>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  إلغاء التعديل
                </button>
              )}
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  صنف البيع (الطبق) *
                </label>
                <select
                  value={dishItemId}
                  disabled={Boolean(editingId)}
                  onChange={(e) => {
                    const id = e.target.value;
                    const existing = recipes.find((r) => r.dishItemId === id);
                    if (existing) startEdit(existing);
                    else setDishItemId(id);
                  }}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg disabled:bg-slate-100"
                >
                  <option value="">اختر طبقاً...</option>
                  {dishCandidates.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} — {formatMoney(i.sellPrice, shop.currency)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  كمية الإنتاج (وجبات)
                </label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  dir="ltr"
                  value={baseQty}
                  onChange={(e) => setBaseQty(e.target.value)}
                  aria-invalid={parsePositiveInteger(baseQty) === null}
                  className={`w-full px-3 py-2 text-xs font-mono border rounded-lg ${
                    parsePositiveInteger(baseQty) === null
                      ? 'border-red-400 bg-red-50/40'
                      : 'border-slate-200'
                  }`}
                />
                {parsePositiveInteger(baseQty) === null && (
                  <p role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                    أدخل عدداً صحيحاً موجباً من الوجبات (بدون صفر أو كسور).
                  </p>
                )}
              </div>
            </div>

            {/* Ingredients */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-800">المكونات من المخزون</label>
                <button
                  type="button"
                  disabled={ingredientCandidates.length === 0}
                  onClick={addIngredientRow}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة مكون</span>
                </button>
              </div>
              {ingredients.length === 0 ? (
                <div className="p-3 rounded-lg bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-500 text-center">
                  أضف المكونات الخام التي تُخصم تلقائياً عند بيع هذا الطبق.
                </div>
              ) : (
                <div className="space-y-2">
                  {ingredients.map((ing, idx) => {
                    const item = itemMap.get(ing.ingredientItemId);
                    const compatUnits = item ? getCompatibleUnits(item.unit) : [ing.unit];
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-12 gap-1.5 items-center bg-slate-50 p-2 rounded-lg border border-slate-200"
                      >
                        <select
                          value={ing.ingredientItemId}
                          onChange={(e) =>
                            updateIngredient(idx, { ingredientItemId: e.target.value })
                          }
                          className="col-span-4 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded"
                        >
                          {ingredientCandidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.unit})
                              {!c.active
                                ? ' — غير متاح بنقطة البيع'
                                : c.itemKind === 'خام ومخزون'
                                  ? ' — خام'
                                  : ''}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0.001}
                          step="any"
                          dir="ltr"
                          value={ing.qty}
                          onChange={(e) =>
                            updateIngredient(idx, { qty: Math.max(0, Number(e.target.value)) })
                          }
                          placeholder="الكمية"
                          className="col-span-2 px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                        />
                        <select
                          value={ing.unit}
                          onChange={(e) =>
                            updateIngredient(idx, { unit: e.target.value as FishUnit })
                          }
                          className="col-span-2 px-1.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                        >
                          {compatUnits.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                        <div className="col-span-3 flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={90}
                            step="1"
                            dir="ltr"
                            value={ing.wastePercent}
                            onChange={(e) =>
                              updateIngredient(idx, {
                                wastePercent: Math.max(0, Math.min(90, Number(e.target.value))),
                              })
                            }
                            title="نسبة الهالك %"
                            className="w-full px-1.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                          />
                          <span className="text-[10px] text-slate-500 whitespace-nowrap">% هالك</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setIngredients((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="col-span-1 p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer flex justify-center"
                          aria-label="حذف"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sizes */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-800">
                  الأحجام المتعددة (اختياري)
                </label>
                <button
                  type="button"
                  onClick={addSizeRow}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة حجم</span>
                </button>
              </div>
              {sizes.map((sz, sIdx) => {
                const hasCustom = Boolean(sz.customIngredients && sz.customIngredients.length > 0);
                return (
                  <div
                    key={sz.id}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs"
                  >
                    <div className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        value={sz.name}
                        onChange={(e) =>
                          setSizes((p) =>
                            p.map((x, i) => (i === sIdx ? { ...x, name: e.target.value } : x)),
                          )
                        }
                        placeholder="الاسم (صغير/كبير)"
                        className="col-span-4 px-2 py-1.5 bg-white border border-slate-200 rounded"
                      />
                      <input
                        type="number"
                        min={0.1}
                        step="0.1"
                        dir="ltr"
                        disabled={hasCustom}
                        value={sz.multiplier}
                        onChange={(e) =>
                          setSizes((p) =>
                            p.map((x, i) =>
                              i === sIdx ? { ...x, multiplier: Number(e.target.value) || 1 } : x,
                            ),
                          )
                        }
                        title="مضاعف المكونات"
                        className="col-span-3 px-2 py-1.5 font-mono bg-white border border-slate-200 rounded disabled:bg-slate-100"
                      />
                      <input
                        type="number"
                        min={0}
                        step="any"
                        dir="ltr"
                        value={sz.sellPrice}
                        onChange={(e) =>
                          setSizes((p) =>
                            p.map((x, i) =>
                              i === sIdx ? { ...x, sellPrice: Number(e.target.value) || 0 } : x,
                            ),
                          )
                        }
                        placeholder="سعر البيع"
                        className="col-span-4 px-2 py-1.5 font-mono bg-white border border-slate-200 rounded"
                      />
                      <button
                        type="button"
                        onClick={() => setSizes((p) => p.filter((_, i) => i !== sIdx))}
                        className="col-span-1 p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer flex justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hasCustom}
                        onChange={(e) => toggleSizeCustomIngredients(sIdx, e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-slate-300"
                      />
                      <span>مكونات مخصصة لهذا الحجم بدل المضاعف</span>
                    </label>
                    {hasCustom && sz.customIngredients && (
                      <div className="space-y-1 pr-3 border-r-2 border-slate-200">
                        {sz.customIngredients.map((ci, ciIdx) => (
                          <div key={ciIdx} className="grid grid-cols-12 gap-1 items-center">
                            <span className="col-span-6 truncate text-[11px] text-slate-700">
                              {ci.ingredientName}
                            </span>
                            <input
                              type="number"
                              min={0.001}
                              step="any"
                              dir="ltr"
                              value={ci.qty}
                              onChange={(e) =>
                                setSizes((p) =>
                                  p.map((x, i) =>
                                    i === sIdx && x.customIngredients
                                      ? {
                                          ...x,
                                          customIngredients: x.customIngredients.map((c, j) =>
                                            j === ciIdx
                                              ? { ...c, qty: Number(e.target.value) || 0 }
                                              : c,
                                          ),
                                        }
                                      : x,
                                  ),
                                )
                              }
                              className="col-span-3 px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
                            />
                            <span className="col-span-3 text-[11px] text-slate-500">{ci.unit}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                ملاحظات التحضير (اختياري)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                placeholder={getBusinessTypeConfig(shop.businessType).recipeNotePlaceholder}
              />
            </div>

            {draftSummary && (
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                  draftSummary.isAboveAlert
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : 'bg-sky-50 border-sky-200 text-sky-950'
                }`}
              >
                <div className="flex items-center justify-between font-bold">
                  <span>معاينة تكلفة الطبق الواحد</span>
                  {draftSummary.isAboveAlert && (
                    <span className="inline-flex items-center gap-1 text-red-700">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>تجاوزت {alertPercent}%</span>
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 tabular-nums">
                  <div>
                    <div className="text-[11px] opacity-75">التكلفة</div>
                    <div className="font-mono font-bold">
                      {formatMoney(draftSummary.unitCost, shop.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] opacity-75">الهامش</div>
                    <div className="font-mono font-bold">
                      {formatMoney(draftSummary.margin, shop.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] opacity-75">نسبة التكلفة</div>
                    <div className="font-mono font-bold">{draftSummary.foodCostPercent}%</div>
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'جارٍ الحفظ...' : 'حفظ الوصفة'}</span>
            </button>
          </form>

          {/* Recipes List */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900">
                الوصفات المسجلة ({recipes.length})
              </h3>
            </div>
            {recipes.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                لم تُضف أي وصفات بعد. اربط أطباق البيع بمكوناتها ليتم خصم المخزون تلقائياً عند البيع.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recipes.map((r) => {
                  const summary = computeRecipeCost({
                    recipe: r,
                    itemMap,
                    method,
                    weightedMap,
                    alertPercent,
                  });
                  return (
                    <div key={r.id} className="p-4 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-slate-900">{r.dishName}</span>
                            {summary.isAboveAlert && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-semibold whitespace-nowrap">
                                <AlertTriangle className="w-3 h-3" />
                                <span>تكلفة مرتفعة</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {r.ingredients.length} مكونات
                            {r.sizes.length > 0 ? ` · ${r.sizes.length} أحجام` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEdit(r)}
                            className="p-1.5 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                            title="تعديل"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteId(confirmDeleteId === r.id ? null : r.id)
                            }
                            className="p-1.5 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                            title="حذف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-2 bg-slate-50 rounded-lg p-2.5 tabular-nums">
                        <div>
                          <div className="text-[10px] text-slate-500">سعر البيع</div>
                          <div className="font-mono font-semibold text-slate-900">
                            {formatMoney(summary.sellPrice, shop.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">التكلفة</div>
                          <div className="font-mono font-semibold text-slate-900">
                            {formatMoney(summary.unitCost, shop.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">الهامش</div>
                          <div
                            className={`font-mono font-semibold ${summary.margin >= 0 ? 'text-emerald-700' : 'text-red-700'}`}
                          >
                            {formatMoney(summary.margin, shop.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">نسبة تكلفة الطعام %</div>
                          <div
                            className={`font-mono font-bold ${summary.isAboveAlert ? 'text-red-700' : 'text-sky-800'}`}
                          >
                            {summary.foodCostPercent}%
                          </div>
                        </div>
                      </div>

                      {r.sizes.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {r.sizes.map((sz) => {
                            const sSum = computeRecipeCost({
                              recipe: r,
                              itemMap,
                              method,
                              weightedMap,
                              alertPercent,
                              sizeId: sz.id,
                            });
                            return (
                              <span
                                key={sz.id}
                                className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] text-slate-700 tabular-nums"
                              >
                                {sz.name}: {formatMoney(sz.sellPrice, shop.currency)} (تكلفة{' '}
                                {sSum.foodCostPercent}%)
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {confirmDeleteId === r.id && (
                        <div className="p-2 rounded bg-red-50 border border-red-200 flex items-center justify-between gap-2">
                          <span className="text-red-800 font-semibold">حذف هذه الوصفة؟</span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-white border border-slate-200 text-slate-700 cursor-pointer"
                            >
                              تراجع
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(r.id)}
                              className="px-2 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer"
                            >
                              حذف
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {(subTab === 'profitability' || subTab === 'variance') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <h3 className="font-bold text-slate-900">
              {subTab === 'profitability'
                ? 'تقرير أكثر الأطباق ربحية ومبيعاً'
                : 'تكلفة الطعام الفعلية مقابل النظرية'}
            </h3>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg"
              />
              <span className="text-slate-400">إلى</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          {subTab === 'profitability' ? (
            profitabilityRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                لا توجد مبيعات أطباق في هذه الفترة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-4 text-right font-semibold">الطبق</th>
                      <th className="py-2.5 px-4 text-right font-semibold">الكمية المباعة</th>
                      <th className="py-2.5 px-4 text-right font-semibold">الإيرادات</th>
                      <th className="py-2.5 px-4 text-right font-semibold">التكلفة</th>
                      <th className="py-2.5 px-4 text-right font-semibold">الربح</th>
                      <th className="py-2.5 px-4 text-right font-semibold">نسبة التكلفة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {profitabilityRows.map((row) => (
                      <tr key={row.dishItemId}>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{row.dishName}</td>
                        <td className="py-2.5 px-4 font-mono">{formatQty(row.qtySold)}</td>
                        <td className="py-2.5 px-4 font-mono">
                          {formatMoney(row.revenue, shop.currency)}
                        </td>
                        <td className="py-2.5 px-4 font-mono">
                          {formatMoney(row.cost, shop.currency)}
                        </td>
                        <td
                          className={`py-2.5 px-4 font-mono font-bold ${row.profit >= 0 ? 'text-emerald-700' : 'text-red-700'}`}
                        >
                          {formatMoney(row.profit, shop.currency)}
                        </td>
                        <td
                          className={`py-2.5 px-4 font-mono font-semibold ${row.foodCostPercent > alertPercent ? 'text-red-700' : 'text-slate-700'}`}
                        >
                          {row.foodCostPercent}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : varianceRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              لا توجد حركات استهلاك وصفات أو إتلاف أو تسويات في هذه الفترة.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4 text-right font-semibold">المكون / الصنف</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الاستهلاك النظري</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الإتلاف</th>
                    <th className="py-2.5 px-4 text-right font-semibold">عجز الجرد</th>
                    <th className="py-2.5 px-4 text-right font-semibold">الفعلي</th>
                    <th className="py-2.5 px-4 text-right font-semibold">قيمة الفرق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {varianceRows.map((row) => (
                    <tr key={row.itemId}>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{row.itemName}</td>
                      <td className="py-2.5 px-4 font-mono">
                        {formatQty(row.theoreticalQty)} {row.unit}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-amber-800">
                        {formatQty(row.wasteQty)} {row.unit}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-red-700">
                        {formatQty(row.stocktakeDiffQty)} {row.unit}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold">
                        {formatQty(row.actualQty)} {row.unit}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-bold text-red-700">
                        {formatMoney(row.varianceValue, shop.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
