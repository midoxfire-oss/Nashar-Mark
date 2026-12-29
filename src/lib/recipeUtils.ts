import { roundMoney, roundQty } from './format';
import { getSaleLineNetRevenue, purchaseCostExclVat } from './taxUtils';
import type {
  DishRecipe,
  FishItem,
  FishUnit,
  FoodCostMethod,
  PurchaseInvoice,
  RecipeIngredient,
  SaleInvoice,
  StockMovement,
} from '../types/shop';

/**
 * Converts a quantity from `fromUnit` into `toUnit` for compatible unit pairs
 * (كجم ↔ جم, لتر ↔ مل). Returns null if incompatible.
 */
export function convertUnitQty(qty: number, fromUnit: FishUnit, toUnit: FishUnit): number | null {
  if (!Number.isFinite(qty)) return 0;
  if (fromUnit === toUnit) return qty;
  if (fromUnit === 'جم' && toUnit === 'كجم') return qty / 1000;
  if (fromUnit === 'كجم' && toUnit === 'جم') return qty * 1000;
  if (fromUnit === 'مل' && toUnit === 'لتر') return qty / 1000;
  if (fromUnit === 'لتر' && toUnit === 'مل') return qty * 1000;
  return null;
}

export function getCompatibleUnits(baseUnit: FishUnit): FishUnit[] {
  if (baseUnit === 'كجم' || baseUnit === 'جم') return ['جم', 'كجم'];
  if (baseUnit === 'لتر' || baseUnit === 'مل') return ['مل', 'لتر'];
  return [baseUnit];
}

export function computeWeightedAverageCosts(
  items: FishItem[],
  purchases: PurchaseInvoice[],
): Map<string, number> {
  const totals = new Map<string, { qty: number; cost: number }>();
  const itemById = new Map(items.map((i) => [i.id, i]));
  for (const p of purchases) {
    if (p.status === 'ملغاة') continue;
    for (const line of p.items) {
      const prev = totals.get(line.itemId) || { qty: 0, cost: 0 };
      // Cost excludes recoverable input VAT (inclusive taxable lines).
      const lineCost = purchaseCostExclVat(line.lineTotal, {
        taxExempt: itemById.get(line.itemId)?.taxExempt,
        enabled: typeof p.taxRate === 'number' && p.taxRate > 0,
        rate: p.taxRate || 0,
        inclusive: p.taxInclusive !== false,
      });
      totals.set(line.itemId, {
        qty: prev.qty + line.qty,
        cost: prev.cost + lineCost,
      });
    }
  }
  const result = new Map<string, number>();
  for (const item of items) {
    const agg = totals.get(item.id);
    if (agg && agg.qty > 0) {
      result.set(item.id, roundMoney(agg.cost / agg.qty));
    } else {
      result.set(item.id, item.buyPrice);
    }
  }
  return result;
}

export function getEffectiveIngredientUnitCost(
  item: FishItem | undefined,
  method: FoodCostMethod,
  weightedMap?: Map<string, number>,
): number {
  if (!item) return 0;
  if (method === 'weightedAvg' && weightedMap && weightedMap.has(item.id)) {
    return weightedMap.get(item.id)!;
  }
  return item.buyPrice;
}

export interface IngredientConsumption {
  ingredientItemId: string;
  ingredientName: string;
  itemUnit: FishUnit;
  grossQtyInItemUnit: number;
  unitCost: number;
  lineCost: number;
  unitMismatch: boolean;
}

export function resolveRecipeConsumption(
  ingredients: RecipeIngredient[],
  itemMap: Map<string, FishItem>,
  multiplier = 1,
  method: FoodCostMethod = 'lastPurchase',
  weightedMap?: Map<string, number>,
): IngredientConsumption[] {
  const out: IngredientConsumption[] = [];
  for (const ing of ingredients) {
    const item = itemMap.get(ing.ingredientItemId);
    const targetUnit: FishUnit = item?.unit || ing.unit;
    const wasteFactor = 1 + Math.max(0, Math.min(90, Number(ing.wastePercent) || 0)) / 100;
    const rawQty = Math.max(0, ing.qty) * Math.max(0, multiplier) * wasteFactor;
    const converted = convertUnitQty(rawQty, ing.unit, targetUnit);
    const unitMismatch = converted === null;
    const grossQty = roundQty(unitMismatch ? rawQty : converted);
    const unitCost = getEffectiveIngredientUnitCost(item, method, weightedMap);
    out.push({
      ingredientItemId: ing.ingredientItemId,
      ingredientName: item?.name || ing.ingredientName,
      itemUnit: targetUnit,
      grossQtyInItemUnit: grossQty,
      unitCost,
      lineCost: roundMoney(grossQty * unitCost),
      unitMismatch,
    });
  }
  return out;
}

export interface RecipeCostSummary {
  totalCost: number;
  unitCost: number;
  sellPrice: number;
  margin: number;
  foodCostPercent: number;
  isAboveAlert: boolean;
  breakdown: IngredientConsumption[];
}

export function computeRecipeCost(params: {
  recipe: DishRecipe;
  itemMap: Map<string, FishItem>;
  method?: FoodCostMethod;
  weightedMap?: Map<string, number>;
  alertPercent?: number;
  sizeId?: string;
  overrideSellPrice?: number;
}): RecipeCostSummary {
  const { recipe, itemMap, method = 'lastPurchase', weightedMap, alertPercent = 35 } = params;
  const size = params.sizeId ? recipe.sizes.find((s) => s.id === params.sizeId) : undefined;
  const ingredients =
    size && size.customIngredients && size.customIngredients.length > 0
      ? size.customIngredients
      : recipe.ingredients;
  const mult = size && (!size.customIngredients || size.customIngredients.length === 0)
    ? size.multiplier
    : 1;
  const breakdown = resolveRecipeConsumption(ingredients, itemMap, mult, method, weightedMap);
  const totalCost = roundMoney(breakdown.reduce((acc, b) => acc + b.lineCost, 0));
  const baseQty = Math.max(1, recipe.baseQty || 1);
  const unitCost = roundMoney(totalCost / baseQty);
  const dishItem = itemMap.get(recipe.dishItemId);
  const sellPrice =
    params.overrideSellPrice !== undefined
      ? params.overrideSellPrice
      : size
        ? size.sellPrice
        : dishItem?.sellPrice || 0;
  const margin = roundMoney(sellPrice - unitCost);
  const foodCostPercent = sellPrice > 0 ? roundMoney((unitCost / sellPrice) * 100) : 0;
  return {
    totalCost,
    unitCost,
    sellPrice,
    margin,
    foodCostPercent,
    isAboveAlert: sellPrice > 0 && foodCostPercent > alertPercent,
    breakdown,
  };
}

/**
 * Computes aggregated raw-ingredient deductions for a list of sold lines.
 */
export function buildSaleIngredientDeductions(params: {
  lines: { itemId: string; qty: number; sizeName?: string; sizeMultiplier?: number }[];
  recipes: DishRecipe[];
  items: FishItem[];
  method?: FoodCostMethod;
  weightedMap?: Map<string, number>;
}): Map<string, { itemId: string; qty: number; unitCost: number; itemName: string; unit: FishUnit }> {
  const recipeByDish = new Map(params.recipes.map((r) => [r.dishItemId, r]));
  const itemMap = new Map(params.items.map((i) => [i.id, i]));
  const totals = new Map<
    string,
    { itemId: string; qty: number; unitCost: number; itemName: string; unit: FishUnit }
  >();

  for (const line of params.lines) {
    const recipe = recipeByDish.get(line.itemId);
    if (!recipe || recipe.ingredients.length === 0) continue;
    const size = line.sizeName
      ? recipe.sizes.find((s) => s.name === line.sizeName)
      : undefined;
    const ingredients =
      size && size.customIngredients && size.customIngredients.length > 0
        ? size.customIngredients
        : recipe.ingredients;
    const sizeMult =
      size && (!size.customIngredients || size.customIngredients.length === 0)
        ? size.multiplier
        : line.sizeMultiplier && line.sizeMultiplier > 0
          ? line.sizeMultiplier
          : 1;
    const totalMult = (Math.max(0, line.qty) / Math.max(1, recipe.baseQty || 1)) * sizeMult;
    const breakdown = resolveRecipeConsumption(
      ingredients,
      itemMap,
      totalMult,
      params.method || 'lastPurchase',
      params.weightedMap,
    );
    for (const row of breakdown) {
      if (!itemMap.has(row.ingredientItemId)) {
        throw new Error(`مكوّن الوصفة «${row.ingredientName}» غير موجود في المخزون. لم يُخصم شيء.`);
      }
      if (row.unitMismatch) {
        // Raw qty is in the recipe unit, not the item unit (e.g. 500 جم
        // against a قطعة item): deducting it raw would corrupt stock.
        const ing = ingredients.find((i) => i.ingredientItemId === row.ingredientItemId);
        throw new Error(
          `وحدة مكوّن الوصفة «${row.ingredientName}» (${ing?.unit || ''}) لا تتوافق مع وحدة الصنف في المخزون (${row.itemUnit}). صحّح وحدة الوصفة أو الصنف أولاً؛ لم يُخصم شيء.`,
        );
      }
      if (row.grossQtyInItemUnit <= 0) continue;
      const prev = totals.get(row.ingredientItemId);
      totals.set(row.ingredientItemId, {
        itemId: row.ingredientItemId,
        itemName: row.ingredientName,
        unit: row.itemUnit,
        unitCost: row.unitCost,
        qty: roundQty((prev?.qty || 0) + row.grossQtyInItemUnit),
      });
    }
  }
  return totals;
}

export interface TheoreticalVsActualRow {
  itemId: string;
  itemName: string;
  unit: FishUnit;
  theoreticalQty: number;
  wasteQty: number;
  stocktakeDiffQty: number;
  actualQty: number;
  varianceQty: number;
  unitCost: number;
  varianceValue: number;
}

export function computeActualVsTheoretical(params: {
  items: FishItem[];
  movements: StockMovement[];
  fromDate: string;
  toDate: string;
}): TheoreticalVsActualRow[] {
  const inRange = params.movements.filter(
    (m) => m.movementDate >= params.fromDate && m.movementDate <= params.toDate,
  );
  const byItem = new Map<
    string,
    { theoretical: number; waste: number; stocktakeOut: number; itemName: string; unit: FishUnit; unitCost: number }
  >();
  for (const m of inRange) {
    const prev = byItem.get(m.itemId) || {
      theoretical: 0,
      waste: 0,
      stocktakeOut: 0,
      itemName: m.itemName,
      unit: m.unit,
      unitCost: m.unitCost,
    };
    if (m.kind === 'استهلاك وصفة') {
      prev.theoretical = roundQty(prev.theoretical + Math.abs(m.qtyDelta));
    } else if (m.kind === 'إتلاف') {
      prev.waste = roundQty(prev.waste + Math.abs(m.qtyDelta));
    } else if (m.kind === 'تسوية' && m.qtyDelta < 0) {
      prev.stocktakeOut = roundQty(prev.stocktakeOut + Math.abs(m.qtyDelta));
    }
    byItem.set(m.itemId, prev);
  }
  const itemMap = new Map(params.items.map((i) => [i.id, i]));
  const rows: TheoreticalVsActualRow[] = [];
  for (const [itemId, agg] of byItem.entries()) {
    if (agg.theoretical === 0 && agg.waste === 0 && agg.stocktakeOut === 0) continue;
    const item = itemMap.get(itemId);
    const unitCost = item?.buyPrice ?? agg.unitCost;
    const actualQty = roundQty(agg.theoretical + agg.waste + agg.stocktakeOut);
    const varianceQty = roundQty(actualQty - agg.theoretical);
    rows.push({
      itemId,
      itemName: item?.name || agg.itemName,
      unit: item?.unit || agg.unit,
      theoreticalQty: agg.theoretical,
      wasteQty: agg.waste,
      stocktakeDiffQty: agg.stocktakeOut,
      actualQty,
      varianceQty,
      unitCost,
      varianceValue: roundMoney(varianceQty * unitCost),
    });
  }
  return rows.sort((a, b) => Math.abs(b.varianceValue) - Math.abs(a.varianceValue));
}

export interface DishProfitabilityRow {
  dishItemId: string;
  dishName: string;
  qtySold: number;
  revenue: number;
  cost: number;
  profit: number;
  foodCostPercent: number;
}

export function computeDishProfitability(params: {
  sales: SaleInvoice[];
  recipes: DishRecipe[];
  fromDate: string;
  toDate: string;
}): DishProfitabilityRow[] {
  const recipeIds = new Set(params.recipes.map((r) => r.dishItemId));
  const byDish = new Map<string, { name: string; qty: number; rev: number; cost: number }>();
  for (const s of params.sales) {
    if (s.status === 'ملغاة') continue;
    if (s.invoiceDate < params.fromDate || s.invoiceDate > params.toDate) continue;
    for (const line of s.items) {
      if (recipeIds.size > 0 && !recipeIds.has(line.itemId)) continue;
      const prev = byDish.get(line.itemId) || { name: line.itemName, qty: 0, rev: 0, cost: 0 };
      const sign = s.isReturn ? -1 : 1;
      byDish.set(line.itemId, {
        name: line.itemName,
        qty: roundQty(prev.qty + sign * line.qty),
        rev: roundMoney(prev.rev + getSaleLineNetRevenue(s, line)),
        cost: roundMoney(prev.cost + sign * line.costPrice * line.qty),
      });
    }
  }
  return Array.from(byDish.entries())
    .map(([dishItemId, d]) => ({
      dishItemId,
      dishName: d.name,
      qtySold: d.qty,
      revenue: d.rev,
      cost: d.cost,
      profit: roundMoney(d.rev - d.cost),
      foodCostPercent: d.rev > 0 ? roundMoney((d.cost / d.rev) * 100) : 0,
    }))
    .sort((a, b) => b.profit - a.profit);
}
