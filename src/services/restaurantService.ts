import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  clampStr,
  generateId,
  normalizeTableNameKey,
  roundMoney,
  roundQty,
  todayDateStr,
} from '../lib/format';
import { buildSaleIngredientDeductions, computeWeightedAverageCosts } from '../lib/recipeUtils';
import { markSyncError, reportPendingWrites } from '../lib/syncState';
import { subscribeCappedCollection } from '../lib/cloudSubscription';
import {
  isConcreteBranchId,
  MAIN_BRANCH_ID,
  makeBranchStockDocId,
  resolveWriteBranchId,
} from '../lib/branches';
import { preservedShiftBankFields } from '../lib/shiftBankFields';
import { clampCommissionPercent, clampFixedCommission, computeDeliveryCommission } from '../lib/deliveryPlatforms';
import {
  assertValidUnitPrice,
  isLocalOfflineUid,
  LOCAL_OFFLINE_UID,
  normalizeDuplicateNameKey,
  assertLocalItemStockIncrement,
  incrementLocalItemStock,
  LOCAL_DB_KEY,
  restoreLocalBranchStockDelta,
} from './localOfflineStore';
import { assertResultingStockQty, assertUnitQty } from '../lib/qtyRules';
import {
  SCHEMA_LIMITS,
  type AuditActor,
  type CashierShift,
  type DeliveryPlatformOrder,
  type DishRecipe,
  type DishSizeOption,
  type DriverStatus,
  type FishItem,
  type FishUnit,
  type FoodCostMethod,
  type KitchenStatus,
  type OrderLineItem,
  type OrderStatus,
  type OrderType,
  type PublicMenuDoc,
  type PublicMenuItem,
  type PurchaseInvoice,
  type RecipeIngredient,
  type RestaurantOrder,
  type RestaurantTable,
  type SaleInvoice,
  type ShopProfile,
  type StockBatch,
  type StockMovement,
  type StockMovementKind,
  type TableStatus,
  type TreasuryTransaction,
} from '../types/shop';
import { assertNotReadOnly } from '../lib/readOnlyGuard';
import { preserveClosedShifts } from '../lib/saleReversal';
import {
  planPurchaseBatchAdjustment,
  type PurchaseEditLine,
} from '../lib/purchaseReversal';
import { journalStorage } from '../lib/storageJournal';

export const LOCAL_REST_KEY = 'mersaa_restaurant_db_v1';
const LOCAL_PUBLIC_MENU_KEY = 'mersaa_local_public_menu_v1';

async function commitRestWrite(
  writePromise: Promise<unknown>,
  options?: { ignoreOnlineError?: boolean },
): Promise<void> {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline) {
    // Offline: keep the write queued in Firestore persistent cache without
    // blocking the UI until connectivity returns.
    let caughtRejection: unknown = null;
    void writePromise.catch((err) => {
      caughtRejection = err;
      markSyncError('فيه عملية اترفضت من السحابة وما اتحفظتش. راجع البيانات قبل الخروج من البرنامج.');
    });
    await new Promise((r) => setTimeout(r, 40));
    if (caughtRejection) throw caughtRejection;
    return;
  }
  if (options?.ignoreOnlineError) {
    await writePromise.catch(() => {});
    return;
  }
  await writePromise;
}

export interface LocalRestaurantState {
  recipes: DishRecipe[];
  batches: StockBatch[];
  stockMovements: StockMovement[];
  shifts: CashierShift[];
  tables: RestaurantTable[];
  orders: RestaurantOrder[];
  deliveryOrders: DeliveryPlatformOrder[];
}

function emptyRestState(): LocalRestaurantState {
  return {
    recipes: [],
    batches: [],
    stockMovements: [],
    shifts: [],
    tables: [],
    orders: [],
    deliveryOrders: [],
  };
}

function nowTs(): Timestamp {
  return Timestamp.fromMillis(Date.now());
}

function loadRestState(): LocalRestaurantState {
  const raw = localStorage.getItem(LOCAL_REST_KEY);
  if (!raw) return emptyRestState();
  try {
    const parsed = JSON.parse(raw) as Partial<LocalRestaurantState>;
    return {
      recipes: Array.isArray(parsed.recipes) ? parsed.recipes : [],
      batches: Array.isArray(parsed.batches) ? parsed.batches : [],
      stockMovements: Array.isArray(parsed.stockMovements) ? parsed.stockMovements : [],
      shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
      tables: Array.isArray(parsed.tables) ? parsed.tables : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      deliveryOrders: Array.isArray(parsed.deliveryOrders) ? parsed.deliveryOrders : [],
    };
  } catch {
    // Corrupt persisted state must fail loud and stay untouched: returning
    // empty here let the next whole-state save wipe shifts/tables/orders.
    throw new Error('تعذّرت قراءة بيانات التشغيل المحلية المحفوظة، ولم يتم حذف أي شيء. أعد فتح التطبيق، وإن تكرر الخطأ استعد نسخة احتياطية.');
  }
}

const restListeners = new Set<(state: LocalRestaurantState) => void>();

function saveRestState(state: LocalRestaurantState, opts?: { allowClosedShiftOverwrite?: boolean }): void {
  if (!opts?.allowClosedShiftOverwrite) {
    state = { ...state, shifts: preserveClosedShifts(loadRestState().shifts, state.shifts) };
  }
  try {
    const raw = JSON.stringify(state);
    localStorage.setItem(LOCAL_REST_KEY, raw);
    journalStorage('save', LOCAL_REST_KEY, raw);
    if (localStorage.getItem(LOCAL_REST_KEY) !== raw) {
      throw new Error('عدم تطابق البيانات المحفوظة.');
    }
  } catch (err) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(`تعذّر حفظ بيانات التشغيل محلياً.${detail}`);
  }
  restListeners.forEach((cb) => cb(state));
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === LOCAL_REST_KEY) {
      restListeners.forEach((cb) => cb(loadRestState()));
    }
  });
}

function subscribeLocalRest<T>(
  selector: (s: LocalRestaurantState) => T,
  onData: (val: T) => void,
): Unsubscribe {
  onData(selector(loadRestState()));
  const handler = (s: LocalRestaurantState) => onData(selector(s));
  restListeners.add(handler);
  return () => {
    restListeners.delete(handler);
  };
}

function sortByIsoDesc<T>(arr: T[], getter: (x: T) => string): T[] {
  return [...arr].sort((a, b) => getter(b).localeCompare(getter(a)));
}

const REST_ORDER: Record<string, { field: string; dir: 'asc' | 'desc'; labelAr: string }> = {
  recipes: { field: 'dishName', dir: 'asc', labelAr: 'الوصفات' },
  batches: { field: 'receivedDate', dir: 'desc', labelAr: 'الدفعات' },
  stockMovements: { field: 'movementDate', dir: 'desc', labelAr: 'حركات المخزون' },
  shifts: { field: 'openedAtIso', dir: 'desc', labelAr: 'الورديات' },
  tables: { field: 'sortOrder', dir: 'asc', labelAr: 'الطاولات' },
  orders: { field: 'updatedAtIso', dir: 'desc', labelAr: 'الطلبات' },
  deliveryOrders: { field: 'orderDate', dir: 'desc', labelAr: 'طلبات التوصيل' },
};

function subscribeOwnerCollection<T>(
  uid: string,
  colName: string,
  maxDocs: number,
  onData: (rows: T[]) => void,
  sortFn?: (rows: T[]) => T[],
  branchIdFilter?: string,
): Unsubscribe {
  const order = REST_ORDER[colName] || { field: 'createdAt', dir: 'desc' as const, labelAr: colName };
  return subscribeCappedCollection({
    uid, col: colName, cap: maxDocs, labelAr: order.labelAr,
    orderField: order.field, orderDir: order.dir, pendingKey: `rest:${colName}`,
    branchIdFilter,
    onRows: (rows) => {
      const list = rows.map((r) => ({ ...(r.data as Omit<T, 'id'>), id: r.id }) as T);
      onData(sortFn ? sortFn(list) : list);
    },
  });
}

// ---------- Subscriptions ----------
export function subscribeRecipes(uid: string, onData: (rows: DishRecipe[]) => void): Unsubscribe {
  if (isLocalOfflineUid(uid)) return subscribeLocalRest((s) => s.recipes, onData);
  return subscribeOwnerCollection<DishRecipe>(uid, 'recipes', 500, onData, (r) =>
    [...r].sort((a, b) => a.dishName.localeCompare(b.dishName, 'ar')),
  );
}

export function subscribeBatches(
  uid: string,
  onData: (rows: StockBatch[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalRest((s) => sortByExpiryFefo(s.batches), onData);
  }
  return subscribeOwnerCollection<StockBatch>(
    uid,
    'batches',
    1000,
    onData,
    sortByExpiryFefo,
    branchIdFilter,
  );
}

export function subscribeStockMovements(
  uid: string,
  onData: (rows: StockMovement[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalRest((s) => [...s.stockMovements].reverse(), onData);
  }
  return subscribeOwnerCollection<StockMovement>(
    uid,
    'stockMovements',
    1500,
    onData,
    (r) => sortByIsoDesc(r, (x) => x.movementDate + '_' + x.id),
    branchIdFilter,
  );
}

export function subscribeShifts(
  uid: string,
  onData: (rows: CashierShift[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalRest((s) => sortByIsoDesc(s.shifts, (x) => x.openedAtIso), onData);
  }
  return subscribeOwnerCollection<CashierShift>(
    uid,
    'shifts',
    500,
    onData,
    (r) => sortByIsoDesc(r, (x) => x.openedAtIso),
    branchIdFilter,
  );
}

export function subscribeTables(
  uid: string,
  onData: (rows: RestaurantTable[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalRest(
      (s) => [...s.tables].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar')),
      onData,
    );
  }
  return subscribeOwnerCollection<RestaurantTable>(
    uid,
    'tables',
    200,
    onData,
    (r) => [...r].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar')),
    branchIdFilter,
  );
}

export function subscribeOrders(
  uid: string,
  onData: (rows: RestaurantOrder[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalRest((s) => sortByIsoDesc(s.orders, (x) => x.updatedAtIso), onData);
  }
  return subscribeOwnerCollection<RestaurantOrder>(
    uid,
    'orders',
    400,
    onData,
    (r) => sortByIsoDesc(r, (x) => x.updatedAtIso),
    branchIdFilter,
  );
}

export function subscribeDeliveryOrders(
  uid: string,
  onData: (rows: DeliveryPlatformOrder[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalRest((s) => sortByIsoDesc(s.deliveryOrders, (x) => x.orderDate + x.id), onData);
  }
  return subscribeOwnerCollection<DeliveryPlatformOrder>(
    uid,
    'deliveryOrders',
    800,
    onData,
    (r) => sortByIsoDesc(r, (x) => x.orderDate + x.id),
    branchIdFilter,
  );
}

export function sortByExpiryFefo(batches: StockBatch[]): StockBatch[] {
  return [...batches].sort((a, b) => {
    const aExp = a.expiryDate || '9999-12-31';
    const bExp = b.expiryDate || '9999-12-31';
    if (aExp !== bExp) return aExp.localeCompare(bExp);
    return a.receivedDate.localeCompare(b.receivedDate);
  });
}

// ---------- Phase 1: Recipes ----------
export async function saveDishRecipe(
  uid: string,
  input: {
    id?: string;
    dishItemId: string;
    dishName: string;
    baseQty: number;
    ingredients: RecipeIngredient[];
    sizes: DishSizeOption[];
    notes: string;
  },
): Promise<string> {
  assertNotReadOnly();
  // Recipe yield (baseQty) must be a positive whole number of portions.
  if (!Number.isSafeInteger(input.baseQty) || input.baseQty <= 0) {
    throw new Error('كمية إنتاج الوصفة (عدد الحصص) يجب أن تكون عدداً صحيحاً أكبر من صفر.');
  }
  for (const ing of input.ingredients) {
    if (!Number.isFinite(ing.qty) || ing.qty <= 0) {
      throw new Error('كمية كل مكوّن في الوصفة يجب أن تكون أكبر من صفر.');
    }
    if (!Number.isFinite(ing.wastePercent) || ing.wastePercent < 0 || ing.wastePercent > 90) {
      throw new Error('نسبة الهالك في الوصفة يجب أن تكون بين 0 و90%.');
    }
  }
  for (const size of input.sizes) {
    if (!Number.isFinite(size.multiplier) || size.multiplier <= 0) {
      throw new Error('مضاعف حجم الطبق يجب أن يكون أكبر من صفر.');
    }
    assertValidUnitPrice(size.sellPrice, 'سعر حجم الطبق');
  }
  const id = input.id || `rcp_${input.dishItemId}`;
  const cleanIngredients = input.ingredients.slice(0, SCHEMA_LIMITS.MAX_RECIPE_INGREDIENTS).map((i) => ({
    ingredientItemId: i.ingredientItemId,
    ingredientName: clampStr(i.ingredientName, SCHEMA_LIMITS.ITEM_NAME_MAX),
    qty: roundQty(i.qty),
    unit: i.unit,
    wastePercent: roundMoney(i.wastePercent),
  }));
  const cleanSizes = input.sizes.slice(0, SCHEMA_LIMITS.MAX_RECIPE_SIZES).map((s) => ({
    id: s.id || generateId('sz'),
    name: clampStr(s.name, 40) || 'حجم',
    multiplier: roundQty(s.multiplier),
    sellPrice: roundMoney(s.sellPrice),
    ...(s.customIngredients && s.customIngredients.length > 0
      ? {
          customIngredients: s.customIngredients.slice(0, SCHEMA_LIMITS.MAX_RECIPE_INGREDIENTS),
        }
      : {}),
  }));
  const baseQty = input.baseQty;
  const dishName = clampStr(input.dishName, SCHEMA_LIMITS.ITEM_NAME_MAX) || 'طبق';
  const notes = clampStr(input.notes || '', SCHEMA_LIMITS.NOTES_MAX);

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    const exists = state.recipes.some((r) => r.id === id);
    const rec: DishRecipe = {
      id,
      ownerId: LOCAL_OFFLINE_UID,
      dishItemId: input.dishItemId,
      dishName,
      baseQty,
      ingredients: cleanIngredients,
      sizes: cleanSizes,
      notes,
      createdAt: ts,
      updatedAt: ts,
    };
    state.recipes = exists ? state.recipes.map((r) => (r.id === id ? rec : r)) : [...state.recipes, rec];
    saveRestState(state);
    return id;
  }

  const ref = doc(db, 'shops', uid, 'recipes', id);
  const path = `shops/${uid}/recipes/${id}`;
  try {
    const snap = await getDoc(ref).catch(() => null);
    if (snap && snap.exists()) {
      await commitRestWrite(updateDoc(ref, {
        dishItemId: input.dishItemId,
        dishName,
        baseQty,
        ingredients: cleanIngredients,
        sizes: cleanSizes,
        notes,
        updatedAt: serverTimestamp(),
      }));
    } else {
      await commitRestWrite(setDoc(ref, {
        ownerId: uid,
        dishItemId: input.dishItemId,
        dishName,
        baseQty,
        ingredients: cleanIngredients,
        sizes: cleanSizes,
        notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteDishRecipe(uid: string, recipeId: string): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    state.recipes = state.recipes.filter((r) => r.id !== recipeId);
    saveRestState(state);
    return;
  }
  const path = `shops/${uid}/recipes/${recipeId}`;
  try {
    await commitRestWrite(deleteDoc(doc(db, 'shops', uid, 'recipes', recipeId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- Phase 2: Batches & FEFO & Movements ----------
export async function createStockBatch(
  uid: string,
  input: {
    itemId: string;
    itemName: string;
    unit: FishUnit;
    qty: number;
    unitCost: number;
    receivedDate?: string;
    expiryDate?: string;
    purchaseId?: string;
    notes?: string;
    actorName?: string;
    branchId?: string;
    /** Manual batch entry adds to item stock; purchase batches must not (purchase already did). */
    addToStock?: boolean;
    minStock?: number;
  },
): Promise<string> {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(input.branchId);
  if (!Number.isFinite(input.qty) || input.qty <= 0) {
    throw new Error('كمية دفعة المخزون يجب أن تكون أكبر من صفر.');
  }
  assertUnitQty(input.qty, input.unit, `كمية دفعة الصنف «${input.itemName}»`);
  assertValidUnitPrice(input.unitCost, 'تكلفة وحدة الدفعة');
  const id = generateId('bat');
  const qty = roundQty(input.qty);
  const unitCost = roundMoney(input.unitCost);
  const receivedDate = input.receivedDate || todayDateStr();
  const expiryDate = (input.expiryDate || '').trim();
  const payload = {
    ownerId: isLocalOfflineUid(uid) ? LOCAL_OFFLINE_UID : uid,
    branchId,
    itemId: input.itemId,
    itemName: clampStr(input.itemName, SCHEMA_LIMITS.ITEM_NAME_MAX) || 'صنف',
    unit: input.unit,
    qtyInitial: qty,
    qtyRemaining: qty,
    unitCost,
    receivedDate,
    expiryDate,
    purchaseId: clampStr(input.purchaseId || '', 128),
    notes: clampStr(input.notes || '', SCHEMA_LIMITS.NOTES_MAX),
  };

  if (isLocalOfflineUid(uid)) {
    // Validate the resulting stock balance BEFORE any write: a fractional
    // legacy balance (e.g. 3.5 piece) + 2 must reject with zero trace,
    // not after the batch/movement were already saved.
    if (input.addToStock) assertLocalItemStockIncrement(payload.itemId, qty, branchId);
    const prevRestRaw = localStorage.getItem(LOCAL_REST_KEY);
    const prevDbRaw = localStorage.getItem(LOCAL_DB_KEY);
    try {
    const state = loadRestState();
    const ts = nowTs();
    state.batches.push({ id, ...payload, createdAt: ts, updatedAt: ts });
    state.stockMovements.push({
      id: generateId('mov'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId,
      itemId: payload.itemId,
      itemName: payload.itemName,
      unit: payload.unit,
      kind: 'شراء',
      qtyDelta: qty,
      unitCost,
      totalCost: roundMoney(qty * unitCost),
      batchId: id,
      referenceId: payload.purchaseId,
      reason: payload.notes || 'استلام دفعة مخزون',
      movementDate: receivedDate,
      actorName: clampStr(input.actorName || 'المدير العام', 80) || 'المدير العام',
      createdAt: ts,
    });
    saveRestState(state);
    if (input.addToStock) incrementLocalItemStock(payload.itemId, qty, branchId);
    return id;
    } catch (err) {
      // Batch/movement (restaurant key) and item/branch stock (offline key)
      // are one operation: roll both back so rejection/retry leaves no trace.
      try {
        if (prevRestRaw === null) localStorage.removeItem(LOCAL_REST_KEY);
        else localStorage.setItem(LOCAL_REST_KEY, prevRestRaw);
        if (prevDbRaw === null) localStorage.removeItem(LOCAL_DB_KEY);
        else localStorage.setItem(LOCAL_DB_KEY, prevDbRaw);
      } catch { /* surface original error */ }
      throw err;
    }
  }

  const path = `shops/${uid}/batches/${id}`;
  try {
    if (input.addToStock) {
      // Pre-validate resulting item/branch balances before any write; the
      // writeBatch below then commits batch+movement+stock atomically, so
      // a rejection (here or in rules) leaves no partial trace to retry over.
      const itemSnap = await getDoc(doc(db, 'shops', uid, 'items', payload.itemId));
      if (!itemSnap.exists()) throw new Error('الصنف المختار غير موجود بالمخزون.');
      const itemData = itemSnap.data() as { stockQty?: number; unit?: FishUnit; name?: string };
      const label = `كمية الصنف «${itemData.name || payload.itemName}»`;
      if (branchId === MAIN_BRANCH_ID) {
        assertResultingStockQty(Number(itemData.stockQty) || 0, qty, itemData.unit || payload.unit, label);
      }
      const branchSnap = await getDoc(
        doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(branchId, payload.itemId)),
      );
      const branchQty = branchSnap.exists()
        ? Number((branchSnap.data() as { stockQty?: number }).stockQty) || 0
        : 0;
      assertResultingStockQty(branchQty, qty, itemData.unit || payload.unit, label);
    }
    const batch = writeBatch(db);
    batch.set(doc(db, 'shops', uid, 'batches', id), {
      ...payload,
      branchId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const movId = generateId('mov');
    batch.set(doc(db, 'shops', uid, 'stockMovements', movId), {
      ownerId: uid,
      branchId,
      itemId: payload.itemId,
      itemName: payload.itemName,
      unit: payload.unit,
      kind: 'شراء' as StockMovementKind,
      qtyDelta: qty,
      unitCost,
      totalCost: roundMoney(qty * unitCost),
      batchId: id,
      referenceId: payload.purchaseId,
      reason: payload.notes || 'استلام دفعة مخزون',
      movementDate: receivedDate,
      actorName: clampStr(input.actorName || 'المدير العام', 80) || 'المدير العام',
      createdAt: serverTimestamp(),
    });
    if (input.addToStock) {
      if (branchId === MAIN_BRANCH_ID) {
        batch.update(doc(db, 'shops', uid, 'items', payload.itemId), { stockQty: increment(qty), updatedAt: serverTimestamp() });
      }
      batch.set(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(branchId, payload.itemId)),
        { ownerId: uid, branchId, itemId: payload.itemId, itemName: payload.itemName, unit: payload.unit, stockQty: increment(qty), minStock: Math.max(0, Number(input.minStock) || 0), updatedAt: serverTimestamp() },
        { merge: true });
    }
    await commitRestWrite(batch.commit());
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordBatchesForPurchase(
  uid: string,
  purchaseId: string,
  invoiceNumber: string,
  invoiceDate: string,
  lines: { itemId: string; itemName: string; unit: FishUnit; qty: number; unitCost: number; expiryDate?: string }[],
  actorName?: string,
  branchId?: string,
): Promise<void> {
  assertNotReadOnly();
  const safeBranchId = resolveWriteBranchId(branchId);
  for (const line of lines) {
    await createStockBatch(uid, {
      itemId: line.itemId,
      itemName: line.itemName,
      unit: line.unit,
      qty: line.qty,
      unitCost: line.unitCost,
      receivedDate: invoiceDate,
      expiryDate: line.expiryDate || '',
      purchaseId,
      notes: `فاتورة مشتريات ${invoiceNumber}`,
      actorName,
      branchId: safeBranchId,
    });
  }
}

async function loadPurchaseBatches(uid: string, purchaseId: string): Promise<StockBatch[]> {
  if (isLocalOfflineUid(uid)) {
    return loadRestState().batches.filter((b) => b.purchaseId === purchaseId);
  }
  const snap = await getDocsFromServer(
    query(collection(db, 'shops', uid, 'batches'), where('purchaseId', '==', purchaseId), limit(200)),
  );
  return snap.docs.map((d) => ({ ...(d.data() as Omit<StockBatch, 'id'>), id: d.id }));
}

/** Read-only FEFO check before editing a purchase; throws, writes nothing. */
export async function validateBatchesForPurchaseEdit(
  uid: string,
  purchaseId: string,
  oldLines: { itemId: string; itemName?: string; qty: number }[],
  newLines: PurchaseEditLine[],
): Promise<void> {
  const batches = await loadPurchaseBatches(uid, purchaseId);
  const plan = planPurchaseBatchAdjustment(batches, oldLines, newLines);
  if (!plan.ok) throw new Error(plan.message);
}

/** Applies the FEFO batch adjustment after a purchase edit succeeds. */
export async function adjustBatchesForPurchaseEdit(
  uid: string,
  purchaseId: string,
  invoiceNumber: string,
  invoiceDate: string,
  oldLines: { itemId: string; itemName?: string; qty: number }[],
  newLines: PurchaseEditLine[],
  actorName?: string,
  branchId?: string,
): Promise<void> {
  assertNotReadOnly();
  const batches = await loadPurchaseBatches(uid, purchaseId);
  const plan = planPurchaseBatchAdjustment(batches, oldLines, newLines);
  if (!plan.ok) throw new Error(plan.message);
  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    const byId = new Map(plan.updates.map((u) => [u.batchId, u]));
    state.batches = state.batches.map((b) => {
      const u = byId.get(b.id);
      return u ? { ...b, qtyInitial: u.qtyInitial, qtyRemaining: u.qtyRemaining, unitCost: u.unitCost, updatedAt: ts } : b;
    });
    saveRestState(state);
  } else if (plan.updates.length > 0) {
    const wb = writeBatch(db);
    for (const u of plan.updates) {
      wb.update(doc(db, 'shops', uid, 'batches', u.batchId), {
        qtyInitial: u.qtyInitial,
        qtyRemaining: u.qtyRemaining,
        unitCost: u.unitCost,
        updatedAt: serverTimestamp(),
      });
    }
    await commitRestWrite(wb.commit());
  }
  for (const line of plan.creates) {
    await createStockBatch(uid, {
      itemId: line.itemId,
      itemName: line.itemName || 'صنف',
      unit: (line.unit || 'كجم') as FishUnit,
      qty: line.qty,
      unitCost: line.unitCost,
      receivedDate: invoiceDate,
      expiryDate: line.expiryDate || '',
      purchaseId,
      notes: `فاتورة مشتريات ${invoiceNumber}`,
      actorName,
      branchId,
    });
  }
}


/** FEFO deduction from the original purchase's batches for a purchase return. */
function planPurchaseReturnBatchDeductions(
  batches: StockBatch[],
  qtyByItem: Map<string, number>,
): { batch: StockBatch; qty: number }[] {
  const need = new Map(qtyByItem);
  const out: { batch: StockBatch; qty: number }[] = [];
  const sorted = [...batches].sort((a, b) =>
    (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31'));
  for (const batch of sorted) {
    const want = need.get(batch.itemId) || 0;
    if (want <= 0.0005 || batch.qtyRemaining <= 0.0005) continue;
    const qty = roundQty(Math.min(want, batch.qtyRemaining));
    if (qty > 0.0005) {
      out.push({ batch, qty });
      need.set(batch.itemId, roundQty(want - qty));
    }
  }
  return out;
}

/** Local: deduct original-purchase batches + record movements (rest state). */
export function deductLocalBatchesForPurchaseReturn(params: {
  purchaseId: string;
  returnId: string;
  returnNumber: string;
  qtyByItem: Map<string, number>;
  branchId?: string;
}): void {
  assertNotReadOnly();
  const state = loadRestState();
  const deductions = planPurchaseReturnBatchDeductions(
    state.batches.filter((b) => b.purchaseId === params.purchaseId),
    params.qtyByItem,
  );
  if (deductions.length === 0) return;
  const ts = nowTs();
  const deductByBatch = new Map(deductions.map((d) => [d.batch.id, d.qty]));
  state.batches = state.batches.map((b) => {
    const qty = deductByBatch.get(b.id);
    return qty ? { ...b, qtyRemaining: roundQty(Math.max(0, b.qtyRemaining - qty)), updatedAt: ts } : b;
  });
  for (const { batch, qty } of deductions) {
    state.stockMovements.push({
      id: generateId('mov'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId: params.branchId && isConcreteBranchId(params.branchId) ? params.branchId : MAIN_BRANCH_ID,
      itemId: batch.itemId,
      itemName: batch.itemName,
      unit: batch.unit,
      kind: 'تسوية',
      qtyDelta: -qty,
      unitCost: batch.unitCost,
      totalCost: -roundMoney(qty * batch.unitCost),
      batchId: batch.id,
      referenceId: params.returnId,
      reason: `مرتجع مشتريات ${params.returnNumber} — خصم من دفعة الشراء الأصلية`,
      movementDate: todayDateStr(),
      actorName: 'النظام',
      createdAt: ts,
    });
  }
  saveRestState(state);
}

/** Cloud: read-only plan; caller adds writes to its own atomic batch. */
export async function planCloudBatchesForPurchaseReturn(params: {
  uid: string;
  purchaseId: string;
  returnId: string;
  returnNumber: string;
  qtyByItem: Map<string, number>;
  branchId: string;
}): Promise<{ applyToBatch: (wb: ReturnType<typeof writeBatch>) => void } | null> {
  const batches = await loadPurchaseBatches(params.uid, params.purchaseId);
  const deductions = planPurchaseReturnBatchDeductions(batches, params.qtyByItem);
  if (deductions.length === 0) return null;
  return {
    applyToBatch: (wb) => {
      for (const { batch, qty } of deductions) {
        wb.update(doc(db, 'shops', params.uid, 'batches', batch.id), {
          qtyRemaining: roundQty(Math.max(0, batch.qtyRemaining - qty)),
          updatedAt: serverTimestamp(),
        });
        wb.set(doc(db, 'shops', params.uid, 'stockMovements', generateId('mov')), {
          ownerId: params.uid,
          branchId: params.branchId,
          itemId: batch.itemId,
          itemName: batch.itemName,
          unit: batch.unit,
          kind: 'تسوية' as StockMovementKind,
          qtyDelta: -qty,
          unitCost: batch.unitCost,
          totalCost: -roundMoney(qty * batch.unitCost),
          batchId: batch.id,
          referenceId: params.returnId,
          reason: `مرتجع مشتريات ${params.returnNumber} — خصم من دفعة الشراء الأصلية`,
          movementDate: todayDateStr(),
          actorName: 'النظام',
          createdAt: serverTimestamp(),
        });
      }
    },
  };
}

/**
 * Blocks a sale whose recipe ingredients cannot actually be deducted:
 * unit mismatch / missing ingredient (from buildSaleIngredientDeductions)
 * or required qty above available stock. Call BEFORE creating the sale so
 * a blocked deduction never leaves a saved invoice behind; applyPostSale
 * re-checks as a second line of defence.
 */
export function assertRecipeDeductionsAvailable(params: {
  lines: { itemId: string; qty: number; sizeName?: string; sizeMultiplier?: number }[];
  items: FishItem[];
  recipes: DishRecipe[];
}): void {
  const deductions = buildSaleIngredientDeductions({
    lines: params.lines,
    recipes: params.recipes,
    items: params.items,
  });
  const itemMap = new Map(params.items.map((i) => [i.id, i]));
  for (const ded of deductions.values()) {
    const ingItem = itemMap.get(ded.itemId);
    if (!ingItem) {
      throw new Error(`مكوّن الوصفة «${ded.itemName}» غير موجود في المخزون. لم يُحفظ البيع.`);
    }
    if (roundQty(ded.qty) > roundQty(ingItem.stockQty) + 0.0005) {
      throw new Error(
        `مخزون مكوّن الوصفة «${ingItem.name}» غير كافٍ: المطلوب ${roundQty(ded.qty)} ${ingItem.unit} والمتاح ${roundQty(ingItem.stockQty)} ${ingItem.unit}. لم يُخصم شيء ولم يُحفظ البيع.`,
      );
    }
  }
}

/**
 * Applies FEFO batch consumption and recipe ingredient deductions after a sale is created.
 * - For direct non-recipe items: `createSaleInvoice` already deducted `items.stockQty`, so we only deduct matching batches (FEFO) and record a `بيع` movement.
 * - For recipe-backed dishes: deduct each raw ingredient's `items.stockQty`, consume its batches (FEFO), and record `استهلاك وصفة` movement.
 */
export async function applyPostSaleInventoryEffects(params: {
  uid: string;
  saleId: string;
  invoiceNumber: string;
  invoiceDate: string;
  lines: { itemId: string; qty: number; sizeName?: string; sizeMultiplier?: number }[];
  items: FishItem[];
  recipes: DishRecipe[];
  batches: StockBatch[];
  purchases: PurchaseInvoice[];
  method?: FoodCostMethod;
  actorName?: string;
  branchId?: string;
  adjustItemStockFn: (itemId: string, newQty: number) => Promise<void>;
}): Promise<void> {
  assertNotReadOnly();
  const activeBranchId = resolveWriteBranchId(params.branchId);
  const { uid, saleId, invoiceNumber, invoiceDate, lines, items, recipes, batches, purchases } = params;
  const recipeByDish = new Map(recipes.map((r) => [r.dishItemId, r]));
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const weightedMap =
    params.method === 'weightedAvg' ? computeWeightedAverageCosts(items, purchases) : undefined;
  const actorName = clampStr(params.actorName || 'المدير العام', 80) || 'المدير العام';

  const workingBatches = sortByExpiryFefo(batches).map((b) => ({ ...b }));
  const batchUpdates = new Map<string, number>();
  const movements: Omit<StockMovement, 'id' | 'ownerId' | 'createdAt'>[] = [];
  const itemQtyChanges = new Map<string, number>();

  const consumeFefo = (
    itemId: string,
    itemName: string,
    unit: FishUnit,
    qtyNeeded: number,
    unitCost: number,
    kind: StockMovementKind,
    reason: string,
  ) => {
    let remaining = roundQty(qtyNeeded);
    const matching = workingBatches.filter((b) => b.itemId === itemId && b.qtyRemaining > 0);
    if (matching.length === 0) {
      movements.push({
        itemId,
        itemName,
        unit,
        kind,
        qtyDelta: -remaining,
        unitCost,
        totalCost: roundMoney(-remaining * unitCost),
        batchId: '',
        referenceId: saleId,
        reason,
        movementDate: invoiceDate,
        actorName,
      });
      return;
    }
    for (const b of matching) {
      if (remaining <= 0) break;
      const take = roundQty(Math.min(b.qtyRemaining, remaining));
      b.qtyRemaining = roundQty(b.qtyRemaining - take);
      batchUpdates.set(b.id, b.qtyRemaining);
      remaining = roundQty(remaining - take);
      movements.push({
        itemId,
        itemName,
        unit,
        kind,
        qtyDelta: -take,
        unitCost: b.unitCost || unitCost,
        totalCost: roundMoney(-take * (b.unitCost || unitCost)),
        batchId: b.id,
        referenceId: saleId,
        reason,
        movementDate: invoiceDate,
        actorName,
      });
    }
    if (remaining > 0) {
      movements.push({
        itemId,
        itemName,
        unit,
        kind,
        qtyDelta: -remaining,
        unitCost,
        totalCost: roundMoney(-remaining * unitCost),
        batchId: '',
        referenceId: saleId,
        reason: `${reason} (خارج الدفعات)`,
        movementDate: invoiceDate,
        actorName,
      });
    }
  };

  // 1) Recipe ingredient deductions
  const deductions = buildSaleIngredientDeductions({
    lines,
    recipes,
    items,
    method: params.method,
    weightedMap,
  });
  for (const ded of deductions.values()) {
    const ingItem = itemMap.get(ded.itemId);
    if (!ingItem) {
      throw new Error(`مكوّن الوصفة «${ded.itemName}» غير موجود في المخزون. لم يُخصم شيء.`);
    }
    const prevBase = itemQtyChanges.has(ingItem.id) ? itemQtyChanges.get(ingItem.id)! : ingItem.stockQty;
    // Never clamp silently at zero: deducting more than stock would record
    // a movement for qty never taken, and cancelling would restore it all.
    if (roundQty(ded.qty) > roundQty(prevBase) + 0.0005) {
      throw new Error(
        `مخزون مكوّن الوصفة «${ingItem.name}» غير كافٍ: المطلوب ${roundQty(ded.qty)} ${ingItem.unit} والمتاح ${roundQty(prevBase)} ${ingItem.unit}. لم يُخصم شيء.`,
      );
    }
    const nextQty = roundQty(Math.max(0, prevBase - ded.qty));
    itemQtyChanges.set(ingItem.id, nextQty);
    consumeFefo(
      ingItem.id,
      ingItem.name,
      ingItem.unit,
      ded.qty,
      ded.unitCost,
      'استهلاك وصفة',
      `استهلاك وصفة — فاتورة ${invoiceNumber}`,
    );
  }

  // 2) Direct (non-recipe) item FEFO batch tracking
  for (const line of lines) {
    if (recipeByDish.has(line.itemId)) continue;
    const item = itemMap.get(line.itemId);
    if (!item) continue;
    consumeFefo(
      item.id,
      item.name,
      item.unit,
      line.qty,
      item.buyPrice,
      'بيع',
      `فاتورة مبيعات ${invoiceNumber}`,
    );
  }

  // Persist ingredient stock reductions
  for (const [itemId, nextQty] of itemQtyChanges.entries()) {
    await params.adjustItemStockFn(itemId, nextQty); // errors surface, never swallowed
  }

  if (batchUpdates.size === 0 && movements.length === 0) return;

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    state.batches = state.batches.map((b) =>
      batchUpdates.has(b.id) ? { ...b, qtyRemaining: batchUpdates.get(b.id)!, updatedAt: ts } : b,
    );
    for (const m of movements) {
      state.stockMovements.push({
        id: generateId('mov'),
        ownerId: LOCAL_OFFLINE_UID,
        branchId: activeBranchId,
        ...m,
        createdAt: ts,
      });
    }
    saveRestState(state);
    return;
  }

  const batch = writeBatch(db);
  for (const [batchId, qtyRemaining] of batchUpdates.entries()) {
    batch.update(doc(db, 'shops', uid, 'batches', batchId), {
      qtyRemaining,
      updatedAt: serverTimestamp(),
    });
  }
  for (const m of movements) {
    batch.set(doc(db, 'shops', uid, 'stockMovements', generateId('mov')), {
      ownerId: uid,
      branchId: activeBranchId,
      ...m,
      createdAt: serverTimestamp(),
    });
  }
  await commitRestWrite(batch.commit());
}

/**
 * Restores FEFO batch quantities consumed by a sale being cancelled, based on
 * the stock movements recorded for that sale (بيع / استهلاك وصفة with
 * referenceId = saleId). Recipe-ingredient item stock deducted by
 * applyPostSaleInventoryEffects is restored too; direct line-item stock is
 * restored by cancelSaleInvoice itself, so it is not touched here.
 * Idempotent: prior إلغاء بيع reversal movements for the sale are netted out,
 * so calling this twice (or for a legacy already-cancelled sale) is safe.
 */

export interface PartialReturnRestore {
  /** Direct-line returned qty per itemId (caps بيع batch restore). */
  qtyByItem: Map<string, number>;
  /** Cumulative returned share of the original sale (recipe-ingredient restore). */
  shareCum: number;
  returnNumber?: string;
}

type RestoreGroup = {
  batchId: string; itemId: string; itemName: string; unit: FishUnit;
  unitCost: number; kind: 'بيع' | 'استهلاك وصفة'; qty: number;
};

/** Groups still to restore for a sale, optionally capped to a partial return. */
function planRestoreGroups(
  movements: StockMovement[],
  saleId: string,
  partial?: PartialReturnRestore,
): RestoreGroup[] {
  const consumed = new Map<string, RestoreGroup>();
  const reversed = new Map<string, number>();
  for (const m of movements) {
    if (m.referenceId !== saleId) continue;
    if ((m.kind === 'بيع' || m.kind === 'استهلاك وصفة') && m.qtyDelta < 0) {
      const key = `${m.batchId}|${m.itemId}|${m.kind}`;
      const prev = consumed.get(key);
      if (prev) prev.qty = roundQty(prev.qty - m.qtyDelta);
      else consumed.set(key, {
        batchId: m.batchId, itemId: m.itemId, itemName: m.itemName, unit: m.unit,
        unitCost: m.unitCost, kind: m.kind, qty: roundQty(-m.qtyDelta),
      });
    } else if (m.kind === 'إلغاء بيع' && m.qtyDelta > 0) {
      const kind = m.reason.includes('مكوّن وصفة') ? 'استهلاك وصفة' : 'بيع';
      const key = `${m.batchId}|${m.itemId}|${kind}`;
      reversed.set(key, roundQty((reversed.get(key) || 0) + m.qtyDelta));
    }
  }
  const need = partial ? new Map(partial.qtyByItem) : null;
  const groups: RestoreGroup[] = [];
  for (const [key, group] of consumed.entries()) {
    const already = reversed.get(key) || 0;
    const remaining = roundQty(group.qty - already);
    let qty = remaining;
    if (partial && group.kind === 'بيع') {
      qty = roundQty(Math.min(remaining, need!.get(group.itemId) || 0));
      need!.set(group.itemId, roundQty((need!.get(group.itemId) || 0) - qty));
    } else if (partial) {
      // Ingredient: cumulative target so successive partial returns sum exact.
      const target = roundQty(group.qty * Math.min(1, partial.shareCum));
      qty = roundQty(Math.max(0, Math.min(remaining, target - already)));
    }
    if (qty > 0.0005) groups.push({ ...group, qty });
  }
  return groups;
}

export async function restoreBatchesForCancelledSale(
  uid: string,
  saleId: string,
  invoiceNumber = '',
  partial?: PartialReturnRestore,
): Promise<{ batchesRestored: number; qtyRestored: number; ingredientQtyRestored: number }> {
  assertNotReadOnly();
  const today = todayDateStr();
  const label = invoiceNumber ? `فاتورة ${invoiceNumber}` : 'الفاتورة الملغاة';


  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const groups = planRestoreGroups(state.stockMovements, saleId, partial);
    if (groups.length === 0) return { batchesRestored: 0, qtyRestored: 0, ingredientQtyRestored: 0 };
    const ts = nowTs();
    const batchAdd = new Map<string, number>();
    const ingredientAdd = new Map<string, number>();
    let qtyRestored = 0;
    let ingredientQtyRestored = 0;
    for (const g of groups) {
      if (g.batchId) batchAdd.set(g.batchId, roundQty((batchAdd.get(g.batchId) || 0) + g.qty));
      if (g.kind === 'استهلاك وصفة') {
        ingredientAdd.set(g.itemId, roundQty((ingredientAdd.get(g.itemId) || 0) + g.qty));
        ingredientQtyRestored = roundQty(ingredientQtyRestored + g.qty);
      }
      qtyRestored = roundQty(qtyRestored + g.qty);
      state.stockMovements.push({
        id: generateId('mov'),
        ownerId: LOCAL_OFFLINE_UID,
        itemId: g.itemId,
        itemName: g.itemName,
        unit: g.unit,
        kind: 'إلغاء بيع',
        qtyDelta: g.qty,
        unitCost: g.unitCost,
        totalCost: roundMoney(g.qty * g.unitCost),
        batchId: g.batchId,
        referenceId: saleId,
        reason: partial
          ? g.kind === 'استهلاك وصفة'
            ? `مرتجع مبيعات ${partial.returnNumber || ''} — استرجاع مكوّن وصفة إلى الدفعة والمخزون (${label})`
            : `مرتجع مبيعات ${partial.returnNumber || ''} — استرجاع كمية إلى الدفعة (${label})`
          : g.kind === 'استهلاك وصفة'
            ? `إلغاء بيع — استرجاع مكوّن وصفة إلى الدفعة والمخزون (${label})`
            : `إلغاء بيع — استرجاع كمية إلى الدفعة (${label})`,
        movementDate: today,
        actorName: 'النظام',
        createdAt: ts,
      });
    }
    let batchesRestored = 0;
    state.batches = state.batches.map((b) => {
      const add = batchAdd.get(b.id);
      if (!add) return b;
      batchesRestored += 1;
      return {
        ...b,
        qtyRemaining: roundQty(Math.min(b.qtyInitial, b.qtyRemaining + add)),
        updatedAt: ts,
      };
    });
    saveRestState(state);
    // Recipe-ingredient stock lives in the local shop DB under the sale's branchId.
    if (ingredientAdd.size > 0) {
      try {
        const saleMovBranch =
          state.stockMovements.find((m) => m.referenceId === saleId && m.branchId)?.branchId ||
          MAIN_BRANCH_ID;
        restoreLocalBranchStockDelta(
          isConcreteBranchId(saleMovBranch) ? saleMovBranch : MAIN_BRANCH_ID,
          ingredientAdd,
        );
      } catch (err) {
        // Surface it: a silent failure would leave ingredient stock short
        // while the reversal movements claim it was restored.
        throw err instanceof Error ? err : new Error('تعذر استرجاع مخزون مكوّنات الوصفة عند إلغاء البيع.');
      }
    }
    return { batchesRestored, qtyRestored, ingredientQtyRestored };
  }

  const plan = await planCloudRestoreForCancelledSale(uid, saleId, invoiceNumber, undefined, partial);
  if (!plan) return { batchesRestored: 0, qtyRestored: 0, ingredientQtyRestored: 0 };
  const wb = writeBatch(db);
  plan.applyToBatch(wb);
  try {
    await wb.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shops/${uid}/batches`);
  }
  return plan.result;
}

export interface CancelRestorePlan {
  ingredientAdd: Map<string, number>;
  result: { batchesRestored: number; qtyRestored: number; ingredientQtyRestored: number };
  /** Adds batch/movement/ingredient writes to the caller's batch (no commit).
   *  Ingredient items in handledIngredientIds are skipped here because the
   *  caller merges their qty into its own stock update for the same doc. */
  applyToBatch: (wb: ReturnType<typeof writeBatch>, handledIngredientIds?: Set<string>) => void;
}

/**
 * Read-only plan for restoring a cancelled sale's batches/ingredients.
 * All reads are server-confirmed and branch-scoped (rules require
 * ownerId+branchId for branch cashiers); the legacy owner-only query runs
 * only when the scoped server result is truly empty. A failed ingredient
 * read throws, so no reversal marker is ever written for a qty that was
 * not restored. Nothing is written here — the caller commits one batch.
 */
export async function planCloudRestoreForCancelledSale(
  uid: string,
  saleId: string,
  invoiceNumber = '',
  branchId?: string,
  partial?: PartialReturnRestore,
): Promise<CancelRestorePlan | null> {
  const today = todayDateStr();
  const label = invoiceNumber ? `فاتورة ${invoiceNumber}` : 'الفاتورة الملغاة';

  const scoped = branchId && isConcreteBranchId(branchId) ? branchId : '';
  let movSnap = await getDocsFromServer(query(
    collection(db, 'shops', uid, 'stockMovements'),
    where('ownerId', '==', uid),
    ...(scoped ? [where('branchId', '==', scoped)] : []),
    where('referenceId', '==', saleId), limit(1500),
  ));
  if (movSnap.empty && scoped) {
    // Legacy movements without branchId; only on a truly empty server result.
    movSnap = await getDocsFromServer(query(
      collection(db, 'shops', uid, 'stockMovements'),
      where('ownerId', '==', uid), where('referenceId', '==', saleId), limit(1500),
    ));
  }
  const movements = movSnap.docs.map(
    (d) => ({ ...(d.data() as Omit<StockMovement, 'id'>), id: d.id }) as StockMovement,
  );
  const groups = planRestoreGroups(movements, saleId, partial);
  if (groups.length === 0) return null;

  let batchSnap = await getDocsFromServer(query(
    collection(db, 'shops', uid, 'batches'),
    where('ownerId', '==', uid),
    ...(scoped ? [where('branchId', '==', scoped)] : []),
    limit(1000),
  ));
  if (batchSnap.empty && scoped) {
    batchSnap = await getDocsFromServer(query(
      collection(db, 'shops', uid, 'batches'), where('ownerId', '==', uid), limit(1000),
    ));
  }
  const batchById = new Map(
    batchSnap.docs.map((d) => [d.id, { ...(d.data() as Omit<StockBatch, 'id'>), id: d.id }]),
  );

  const batchAdd = new Map<string, number>();
  const ingredientAdd = new Map<string, number>();
  let qtyRestored = 0;
  let ingredientQtyRestored = 0;
  for (const g of groups) {
    if (g.batchId) batchAdd.set(g.batchId, roundQty((batchAdd.get(g.batchId) || 0) + g.qty));
    if (g.kind === 'استهلاك وصفة') {
      ingredientAdd.set(g.itemId, roundQty((ingredientAdd.get(g.itemId) || 0) + g.qty));
      ingredientQtyRestored = roundQty(ingredientQtyRestored + g.qty);
    }
    qtyRestored = roundQty(qtyRestored + g.qty);
  }

  // Server-confirmed ingredient reads; failure/missing aborts before any
  // write, so the reversal marker below only exists with its qty update.
  const ingredientSnaps = new Map<string, { ref: ReturnType<typeof doc>; stockQty: number }>();
  for (const itemId of ingredientAdd.keys()) {
    const itemSnap = await getDocFromServer(doc(db, 'shops', uid, 'items', itemId));
    if (!itemSnap.exists()) throw new Error('تعذر استرجاع مكوّن وصفة: الصنف غير موجود. لم يُلغَ البيع.');
    ingredientSnaps.set(itemId, { ref: itemSnap.ref, stockQty: (itemSnap.data() as FishItem).stockQty });
  }

  let batchesRestored = 0;
  for (const batchId of batchAdd.keys()) if (batchById.has(batchId)) batchesRestored += 1;

  return {
    ingredientAdd,
    result: { batchesRestored, qtyRestored, ingredientQtyRestored },
    applyToBatch: (wb, handledIngredientIds) => {
      for (const [batchId, add] of batchAdd.entries()) {
        const target = batchById.get(batchId);
        if (!target) continue;
        wb.update(doc(db, 'shops', uid, 'batches', batchId), {
          qtyRemaining: roundQty(Math.min(target.qtyInitial, target.qtyRemaining + add)),
          updatedAt: serverTimestamp(),
        });
      }
      for (const [itemId, add] of ingredientAdd.entries()) {
        if (handledIngredientIds?.has(itemId)) continue;
        const snap = ingredientSnaps.get(itemId)!;
        wb.update(snap.ref, {
          stockQty: roundQty(snap.stockQty + add),
          updatedAt: serverTimestamp(),
        });
      }
      for (const g of groups) {
        wb.set(doc(db, 'shops', uid, 'stockMovements', generateId('mov')), {
          ownerId: uid,
          ...(scoped ? { branchId: scoped } : {}),
          itemId: g.itemId,
          itemName: g.itemName,
          unit: g.unit,
          kind: 'إلغاء بيع' as StockMovementKind,
          qtyDelta: g.qty,
          unitCost: g.unitCost,
          totalCost: roundMoney(g.qty * g.unitCost),
          batchId: g.batchId,
          referenceId: saleId,
          reason: partial
            ? g.kind === 'استهلاك وصفة'
              ? `مرتجع مبيعات ${partial.returnNumber || ''} — استرجاع مكوّن وصفة إلى الدفعة والمخزون (${label})`
              : `مرتجع مبيعات ${partial.returnNumber || ''} — استرجاع كمية إلى الدفعة (${label})`
            : g.kind === 'استهلاك وصفة'
              ? `إلغاء بيع — استرجاع مكوّن وصفة إلى الدفعة والمخزون (${label})`
              : `إلغاء بيع — استرجاع كمية إلى الدفعة (${label})`,
          movementDate: today,
          actorName: 'النظام',
          createdAt: serverTimestamp(),
        });
      }
    },
  };
}

export async function recordBatchWaste(params: {
  uid: string;
  batch: StockBatch;
  qty: number;
  reason: string;
  actor: AuditActor;
  currentItemStock: number;
}): Promise<void> {
  assertNotReadOnly();
  const { uid, batch: target, reason, actor } = params;
  if (!Number.isFinite(params.qty) || params.qty <= 0) {
    throw new Error('كمية الإتلاف يجب أن تكون أكبر من صفر.');
  }
  assertUnitQty(params.qty, target.unit, `كمية إتلاف الصنف «${target.itemName}»`);
  if (roundQty(params.qty) > roundQty(target.qtyRemaining) + 0.0005) {
    throw new Error(
      `كمية الإتلاف (${roundQty(params.qty)}) أكبر من المتبقي في الدفعة (${roundQty(target.qtyRemaining)}).`,
    );
  }
  const qty = roundQty(params.qty);
  const cleanReason = clampStr(reason, SCHEMA_LIMITS.NOTES_MAX);
  if (!cleanReason) throw new Error('يرجى كتابة سبب الإتلاف.');
  const nextRemaining = roundQty(Math.max(0, target.qtyRemaining - qty));
  const nextItemStock = roundQty(Math.max(0, params.currentItemStock - qty));
  const today = todayDateStr();
  const costLoss = roundMoney(qty * target.unitCost);

  const batchBranchId =
    target.branchId && isConcreteBranchId(target.branchId)
      ? target.branchId
      : MAIN_BRANCH_ID;
  const isMainBranch = batchBranchId === MAIN_BRANCH_ID;

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    state.batches = state.batches.map((b) =>
      b.id === target.id ? { ...b, qtyRemaining: nextRemaining, updatedAt: ts } : b,
    );
    state.stockMovements.push({
      id: generateId('mov'),
      ownerId: LOCAL_OFFLINE_UID,
      branchId: batchBranchId,
      itemId: target.itemId,
      itemName: target.itemName,
      unit: target.unit,
      kind: 'إتلاف',
      qtyDelta: -qty,
      unitCost: target.unitCost,
      totalCost: -costLoss,
      batchId: target.id,
      referenceId: target.id,
      reason: cleanReason,
      movementDate: today,
      actorName: actor.name,
      createdAt: ts,
    });
    saveRestState(state);
    return;
  }

  const wb = writeBatch(db);
  wb.update(doc(db, 'shops', uid, 'batches', target.id), {
    qtyRemaining: nextRemaining,
    updatedAt: serverTimestamp(),
  });
  if (isMainBranch) {
    wb.update(doc(db, 'shops', uid, 'items', target.itemId), {
      stockQty: nextItemStock,
      updatedAt: serverTimestamp(),
    });
  }
  wb.set(
    doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(batchBranchId, target.itemId)),
    {
      ownerId: uid,
      branchId: batchBranchId,
      itemId: target.itemId,
      itemName: target.itemName.slice(0, 100),
      unit: target.unit,
      stockQty: nextItemStock,
      minStock: 0,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  wb.set(doc(db, 'shops', uid, 'stockMovements', generateId('mov')), {
    ownerId: uid,
    branchId: batchBranchId,
    itemId: target.itemId,
    itemName: target.itemName,
    unit: target.unit,
    kind: 'إتلاف' as StockMovementKind,
    qtyDelta: -qty,
    unitCost: target.unitCost,
    totalCost: -costLoss,
    batchId: target.id,
    referenceId: target.id,
    reason: cleanReason,
    movementDate: today,
    actorName: actor.name,
    createdAt: serverTimestamp(),
  });
  wb.set(doc(db, 'shops', uid, 'auditLogs', generateId('aud')), {
    ownerId: uid,
    branchId: batchBranchId,
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'إتلاف مخزون',
    entityType: 'دفعة مخزون',
    entityId: target.id,
    entityLabel: `${target.itemName} (${qty} ${target.unit})`,
    details: `إتلاف كمية ${qty} ${target.unit} بتكلفة ${costLoss} — السبب: ${cleanReason}`,
    eventDate: today,
    createdAt: serverTimestamp(),
  });
  try {
    await commitRestWrite(wb.commit());
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shops/${uid}/batches/${target.id}`);
  }
}

// ---------- Phase 3: Cashier Shifts ----------
export function computeShiftTotals(
  shift: CashierShift,
  sales: SaleInvoice[],
  treasury: TreasuryTransaction[],
) {
  const shiftSales = sales.filter((s) => s.shiftId === shift.id && s.status !== 'ملغاة');
  const shiftTxs = treasury.filter((t) => t.shiftId === shift.id);
  // Sales with a shift-tagged treasury entry are counted from those entries
  // (initial payment / later collection / cancellation reversal, each in the
  // shift where the money actually moved). Counting paidAmount instead would
  // put a platform settlement's commission in the drawer: paidAmount closes
  // the debt (net bank transfer + commission), only the net was received.
  const taggedSaleIds = new Set(
    treasury
      .filter((t) => t.referenceType === 'sale' && t.shiftId)
      .map((t) => t.referenceId),
  );
  let cashSalesTotal = 0;
  let bankSalesTotal = 0;
  let creditSalesTotal = 0;
  let totalSales = 0;
  let totalTax = 0;
  let totalDiscounts = 0;

  for (const s of shiftSales) {
    totalSales += s.total;
    totalTax += s.taxAmount || 0;
    totalDiscounts += s.discount || 0;
    creditSalesTotal += s.isReturn ? s.total - s.paidAmount : Math.max(0, s.total - s.paidAmount);
    if (taggedSaleIds.has(s.id)) continue;
    // Legacy sale with no shift-tagged entry: actual received excludes any
    // platform commission settled without a bank/cash movement (zero-net
    // settlement received 0); a settled platform net lands in the bank.
    const commissionSettled = Math.max(0, s.platformCommissionSettled || 0);
    const received = roundMoney(Math.max(0, s.paidAmount - commissionSettled));
    if (s.paymentMethod === 'تحويل بنكي' || commissionSettled > 0) bankSalesTotal += received;
    else cashSalesTotal += received;
  }

  let cashInOther = 0;
  let cashOutOther = 0;
  let bankInOther = 0;
  let bankOutOther = 0;
  for (const t of shiftTxs) {
    // Bank-transfer movements never enter/leave the cash drawer; they are
    // tracked separately (legacy txs without paymentMethod count as cash).
    const isBank = (t as { paymentMethod?: string }).paymentMethod === 'تحويل بنكي';
    const delta = t.type === 'وارد' ? t.amount : -t.amount;
    if (t.referenceType === 'sale') {
      // Sale money in this shift: initial payment, collection (incl. the
      // platform net transfer) or cancellation reversal (منصرف subtracts).
      if (isBank) bankSalesTotal += delta;
      else cashSalesTotal += delta;
    } else if (isBank) {
      if (t.type === 'وارد') bankInOther += t.amount;
      else bankOutOther += t.amount;
    } else if (t.type === 'وارد') cashInOther += t.amount;
    else cashOutOther += t.amount;
  }

  const expectedCash = roundMoney(shift.openingFloat + cashSalesTotal + cashInOther - cashOutOther);
  const expectedBank = roundMoney(bankSalesTotal + bankInOther - bankOutOther);
  return {
    salesCount: shiftSales.filter((s) => !s.isReturn).length,
    cashSalesTotal: roundMoney(cashSalesTotal),
    bankSalesTotal: roundMoney(bankSalesTotal),
    creditSalesTotal: roundMoney(creditSalesTotal),
    totalSales: roundMoney(totalSales),
    totalTax: roundMoney(totalTax),
    totalDiscounts: roundMoney(totalDiscounts),
    cashInOther: roundMoney(cashInOther),
    cashOutOther: roundMoney(cashOutOther),
    bankInOther: roundMoney(bankInOther),
    bankOutOther: roundMoney(bankOutOther),
    expectedBank,
    expectedCash,
  };
}

export async function openCashierShift(
  uid: string,
  input: { registerName: string; openingFloat: number; actor: AuditActor },
): Promise<string> {
  assertNotReadOnly();
  if (!Number.isFinite(input.openingFloat) || input.openingFloat < 0) {
    throw new Error('العهدة الافتتاحية للوردية لا يمكن أن تكون سالبة.');
  }
  const id = generateId('shf');
  const openingFloat = roundMoney(input.openingFloat);
  const registerName = clampStr(input.registerName || 'كاشير 1', 60) || 'كاشير 1';
  const openedAtIso = new Date().toISOString();
  const shiftDate = todayDateStr();
  const payload = {
    ownerId: isLocalOfflineUid(uid) ? LOCAL_OFFLINE_UID : uid,
    branchId: resolveWriteBranchId(),
    registerName,
    openedById: input.actor.id,
    openedByName: input.actor.name,
    openedAtIso,
    openingFloat,
    status: 'مفتوحة' as const,
    closedByName: '',
    closedAtIso: '',
    expectedCash: openingFloat,
    countedCash: 0,
    variance: 0,
    varianceReason: '',
    salesCount: 0,
    cashSalesTotal: 0,
    bankSalesTotal: 0,
    creditSalesTotal: 0,
    totalSales: 0,
    totalTax: 0,
    totalDiscounts: 0,
    cashInOther: 0,
    cashOutOther: 0,
    shiftDate,
  };

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    state.shifts.push({ id, ...payload, createdAt: ts, updatedAt: ts });
    saveRestState(state);
    return id;
  }

  const path = `shops/${uid}/shifts/${id}`;
  try {
    const wb = writeBatch(db);
    wb.set(doc(db, 'shops', uid, 'shifts', id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    wb.set(doc(db, 'shops', uid, 'auditLogs', generateId('aud')), {
      ownerId: uid,
      branchId: payload.branchId,
      actorId: input.actor.id,
      actorName: input.actor.name,
      actorRole: input.actor.role,
      action: 'فتح وردية',
      entityType: 'وردية',
      entityId: id,
      entityLabel: registerName,
      details: `فتح وردية (${registerName}) بعهدة افتتاحية ${openingFloat}`,
      eventDate: shiftDate,
      createdAt: serverTimestamp(),
    });
    await commitRestWrite(wb.commit());
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function closeCashierShift(
  uid: string,
  shift: CashierShift,
  input: {
    countedCash: number;
    varianceReason: string;
    actor: AuditActor;
    sales: SaleInvoice[];
    treasury: TreasuryTransaction[];
  },
): Promise<CashierShift> {
  assertNotReadOnly();
  // Duplicate close is idempotent: the stored closed snapshot wins before
  // any validation of the new counted amount. Server-confirmed read, so a
  // stale cache cannot reopen/overwrite a closed shift; failure aborts.
  if (isLocalOfflineUid(uid)) {
    const stored = loadRestState().shifts.find((s) => s.id === shift.id);
    if (stored?.status === 'مغلقة') return stored;
  } else {
    const existingSnap = await getDocFromServer(doc(db, 'shops', uid, 'shifts', shift.id));
    if (existingSnap.exists() && (existingSnap.data() as CashierShift).status === 'مغلقة') {
      return { ...(existingSnap.data() as CashierShift), id: shift.id };
    }
  }
  if (!Number.isFinite(input.countedCash) || input.countedCash < 0) {
    throw new Error('النقدية المعدودة عند إقفال الوردية لا يمكن أن تكون سالبة.');
  }
  const totals = computeShiftTotals(shift, input.sales, input.treasury);
  const countedCash = roundMoney(input.countedCash);
  const variance = roundMoney(countedCash - totals.expectedCash);
  const varianceReason = clampStr(input.varianceReason || '', SCHEMA_LIMITS.NOTES_MAX);
  if (Math.abs(variance) >= 0.01 && !varianceReason) {
    throw new Error('يرجى كتابة سبب الفرق (العجز أو الزيادة) قبل إقفال الوردية.');
  }
  const closedAtIso = new Date().toISOString();
  const patch = {
    status: 'مغلقة' as const,
    closedByName: input.actor.name,
    closedAtIso,
    countedCash,
    variance,
    varianceReason,
    ...totals,
  };

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    const updated: CashierShift = { ...(state.shifts.find((s) => s.id === shift.id) || shift), ...patch, updatedAt: ts };
    state.shifts = state.shifts.map((s) => (s.id === shift.id ? updated : s));
    saveRestState(state);
    return updated;
  }

  const path = `shops/${uid}/shifts/${shift.id}`;
  try {
    const wb = writeBatch(db);
    wb.update(doc(db, 'shops', uid, 'shifts', shift.id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    wb.set(doc(db, 'shops', uid, 'auditLogs', generateId('aud')), {
      ownerId: uid,
      branchId: shift.branchId && isConcreteBranchId(shift.branchId) ? shift.branchId : MAIN_BRANCH_ID,
      actorId: input.actor.id,
      actorName: input.actor.name,
      actorRole: input.actor.role,
      action: 'إقفال وردية',
      entityType: 'وردية',
      entityId: shift.id,
      entityLabel: shift.registerName,
      details: `إقفال وردية (${shift.registerName}) — المتوقع: ${totals.expectedCash} · المعدود: ${countedCash} · الفرق: ${variance}${varianceReason ? ` (${varianceReason})` : ''}`,
      eventDate: todayDateStr(),
      createdAt: serverTimestamp(),
    });
    await wb.commit();
    return { ...shift, ...patch };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Phase 4 & 5: Tables & Orders ----------
export async function saveRestaurantTable(
  uid: string,
  input: {
    id?: string;
    name: string;
    section?: string;
    seats: number;
    status?: TableStatus;
    activeOrderId?: string;
    sortOrder?: number;
    branchId?: string;
    existingTables?: Array<{ id: string; name: string }>;
  },
): Promise<string> {
  assertNotReadOnly();
  const id = input.id || generateId('tbl');
  const name = clampStr(input.name.replace(/\s+/g, ' '), 40);
  if (!name) throw new Error('يرجى إدخال اسم أو رقم الطاولة.');
  const targetKey = normalizeTableNameKey(name);
  if (!targetKey) throw new Error('يرجى إدخال اسم أو رقم طاولة صالح.');
  const section = clampStr(input.section || 'الصالة الرئيسية', 40);
  if (!Number.isSafeInteger(input.seats) || input.seats < 1 || input.seats > 50) {
    throw new Error('عدد مقاعد الطاولة يجب أن يكون عدداً صحيحاً بين 1 و50.');
  }
  const seats = input.seats;
  const status: TableStatus = input.status || 'فارغة';
  const activeOrderId = clampStr(input.activeOrderId || '', 128);
  const sortOrder = Math.max(0, Math.min(10000, Math.round(Number(input.sortOrder) || 0)));
  const branchId = input.id && !input.branchId ? MAIN_BRANCH_ID : resolveWriteBranchId(input.branchId);

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const dup = state.tables.find(
      (t) => t.id !== id && normalizeTableNameKey(t.name) === targetKey,
    );
    if (dup) {
      throw new Error(`يوجد بالفعل طاولة بنفس الاسم («${dup.name}»). يرجى اختيار اسم أو رقم مختلف.`);
    }
    const ts = nowTs();
    const existing = state.tables.find((t) => t.id === id);
    const exists = Boolean(existing);
    const tbl: RestaurantTable = {
      id,
      ownerId: LOCAL_OFFLINE_UID,
      branchId: existing?.branchId || branchId,
      name,
      section,
      seats,
      status,
      activeOrderId,
      sortOrder,
      createdAt: ts,
      updatedAt: ts,
    };
    state.tables = exists ? state.tables.map((t) => (t.id === id ? tbl : t)) : [...state.tables, tbl];
    saveRestState(state);
    return id;
  }

  const ref = doc(db, 'shops', uid, 'tables', id);
  const path = `shops/${uid}/tables/${id}`;
  try {
    if (Array.isArray(input.existingTables)) {
      const dup = input.existingTables.find(
        (t) => t.id !== id && normalizeTableNameKey(t.name) === targetKey,
      );
      if (dup) {
        throw new Error(`يوجد بالفعل طاولة بنفس الاسم («${dup.name}»). يرجى اختيار اسم أو رقم مختلف.`);
      }
    } else {
      const snap = await getDocs(
        query(collection(db, 'shops', uid, 'tables'), where('ownerId', '==', uid), limit(500)),
      );
      const dupDoc = snap.docs.find((d) => {
        if (d.id === id) return false;
        const dName = String((d.data() as { name?: unknown }).name || '');
        return normalizeTableNameKey(dName) === targetKey;
      });
      if (dupDoc) {
        const dupName = String((dupDoc.data() as { name?: unknown }).name || name);
        throw new Error(`يوجد بالفعل طاولة بنفس الاسم («${dupName}»). يرجى اختيار اسم أو رقم مختلف.`);
      }
    }
    if (input.id) {
      await commitRestWrite(updateDoc(ref, {
        name,
        section,
        seats,
        status,
        activeOrderId,
        sortOrder,
        updatedAt: serverTimestamp(),
      }));
    } else {
      await commitRestWrite(setDoc(ref, {
        ownerId: uid,
        branchId,
        name,
        section,
        seats,
        status,
        activeOrderId,
        sortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }
    return id;
  } catch (err) {
    if (err instanceof Error && err.message.includes('يوجد بالفعل طاولة')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateTableStatus(
  uid: string,
  tableId: string,
  status: TableStatus,
  activeOrderId = '',
): Promise<void> {
  assertNotReadOnly();
  if (!tableId) return;
  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    state.tables = state.tables.map((t) =>
      t.id === tableId ? { ...t, status, activeOrderId, updatedAt: ts } : t,
    );
    saveRestState(state);
    return;
  }
  await commitRestWrite(updateDoc(doc(db, 'shops', uid, 'tables', tableId), {
    status,
    activeOrderId,
    updatedAt: serverTimestamp(),
  }));
}

export async function deleteRestaurantTable(uid: string, tableId: string): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    state.tables = state.tables.filter((t) => t.id !== tableId);
    saveRestState(state);
    return;
  }
  await commitRestWrite(deleteDoc(doc(db, 'shops', uid, 'tables', tableId)));
}

export async function saveRestaurantOrder(
  uid: string,
  input: {
    id?: string;
    orderNumber?: string;
    orderType: OrderType;
    tableId?: string;
    tableName?: string;
    status: OrderStatus;
    kitchenStatus: KitchenStatus;
    lines: OrderLineItem[];
    discount?: number;
    serviceFee?: number;
    deliveryFee?: number;
    deliveryPlatformName?: string;
    deliveryCommissionPercent?: number;
    deliveryCommissionType?: 'percent' | 'fixed';
    deliveryCommissionFixedAmount?: number;
    customerName?: string;
    customerPhone?: string;
    deliveryAddress?: string;
    driverName?: string;
    driverStatus?: DriverStatus;
    notes?: string;
    openedAtIso?: string;
    currentRound?: number;
    saleId?: string;
    shiftId?: string;
    branchId?: string;
  },
): Promise<string> {
  assertNotReadOnly();
  const branchId = input.id && !input.branchId ? MAIN_BRANCH_ID : resolveWriteBranchId(input.branchId);
  for (const line of input.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية كل صنف في الطلب يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitPrice, 'سعر صنف الطلب');
  }
  if (input.discount !== undefined && (!Number.isFinite(input.discount) || input.discount < 0)) {
    throw new Error('خصم الطلب لا يمكن أن يكون سالباً.');
  }
  const id = input.id || generateId('ord');
  const nowIso = new Date().toISOString();
  const cleanPayload = {
    orderType: input.orderType,
    tableId: clampStr(input.tableId || '', 128),
    tableName: clampStr(input.tableName || '', 60),
    status: input.status,
    kitchenStatus: input.kitchenStatus,
    lines: input.lines.slice(0, SCHEMA_LIMITS.MAX_ORDER_LINES),
    discount: roundMoney(Math.max(0, Number(input.discount) || 0)),
    serviceFee: roundMoney(Math.max(0, Number(input.serviceFee) || 0)),
    deliveryFee: roundMoney(Math.max(0, Number(input.deliveryFee) || 0)),
    ...(input.deliveryPlatformName !== undefined
      ? { deliveryPlatformName: clampStr(input.deliveryPlatformName || '', 40) }
      : {}),
    ...(input.deliveryCommissionPercent !== undefined
      ? {
          deliveryCommissionPercent: clampCommissionPercent(
            Number(input.deliveryCommissionPercent) || 0,
          ),
          deliveryCommissionType: (input.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent') as 'percent' | 'fixed',
          deliveryCommissionFixedAmount: clampFixedCommission(Number(input.deliveryCommissionFixedAmount) || 0),
        }
      : {}),
    customerName: clampStr(input.customerName || '', SCHEMA_LIMITS.PARTY_NAME_MAX),
    customerPhone: clampStr(input.customerPhone || '', SCHEMA_LIMITS.PHONE_MAX),
    deliveryAddress: clampStr(input.deliveryAddress || '', 200),
    driverName: clampStr(input.driverName || '', 80),
    driverStatus: (input.driverStatus || '') as DriverStatus,
    notes: clampStr(input.notes || '', SCHEMA_LIMITS.NOTES_MAX),
    updatedAtIso: nowIso,
    currentRound: Math.max(1, Math.min(100, Math.round(Number(input.currentRound) || 1))),
    saleId: clampStr(input.saleId || '', 128),
    shiftId: clampStr(input.shiftId || '', 128),
  };

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    const ts = nowTs();
    const existing = state.orders.find((o) => o.id === id);
    let orderNumber = existing?.orderNumber || clampStr(input.orderNumber || '', 40);
    if (!existing) {
      const usedNumbers = new Set(
        state.orders.map((o) => normalizeDuplicateNameKey(o.orderNumber || '')),
      );
      if (orderNumber) {
        if (usedNumbers.has(normalizeDuplicateNameKey(orderNumber))) {
          throw new Error(
            `رقم الطلب «${orderNumber}» مسجل بالفعل. يرجى استخدام رقم طلب مختلف حتى لا يتكرر الطلب.`,
          );
        }
      } else {
        let seq = state.orders.length + 1;
        orderNumber = `ORD-${String(seq).padStart(4, '0')}`;
        while (usedNumbers.has(normalizeDuplicateNameKey(orderNumber))) {
          seq += 1;
          orderNumber = `ORD-${String(seq).padStart(4, '0')}`;
        }
      }
    }
    const full: RestaurantOrder = existing
      ? { ...existing, ...cleanPayload, updatedAt: ts }
      : {
          id,
          ownerId: LOCAL_OFFLINE_UID,
          branchId,
          orderNumber,
          openedAtIso: input.openedAtIso || nowIso,
          ...cleanPayload,
          createdAt: ts,
          updatedAt: ts,
        };
    state.orders = existing
      ? state.orders.map((o) => (o.id === id ? full : o))
      : [...state.orders, full];
    saveRestState(state);
    return id;
  }

  const ref = doc(db, 'shops', uid, 'orders', id);
  const path = `shops/${uid}/orders/${id}`;
  try {
    if (input.id) {
      await commitRestWrite(updateDoc(ref, { ...cleanPayload, updatedAt: serverTimestamp() }));
    } else {
      const ordersSnap = await getDocs(
        query(collection(db, 'shops', uid, 'orders'), where('ownerId', '==', uid), limit(800)),
      );
      const usedNumbers = new Set(
        ordersSnap.docs.map((d) =>
          normalizeDuplicateNameKey(String((d.data() as RestaurantOrder).orderNumber || '')),
        ),
      );
      let orderNumber = clampStr(input.orderNumber || '', 40);
      if (orderNumber) {
        if (usedNumbers.has(normalizeDuplicateNameKey(orderNumber))) {
          throw new Error(
            `رقم الطلب «${orderNumber}» مسجل بالفعل. يرجى استخدام رقم طلب مختلف حتى لا يتكرر الطلب.`,
          );
        }
      } else {
        orderNumber = `ORD-${String(Date.now()).slice(-5)}`;
        let suffix = 1;
        while (usedNumbers.has(normalizeDuplicateNameKey(orderNumber))) {
          suffix += 1;
          orderNumber = `ORD-${String(Date.now()).slice(-5)}-${suffix}`;
        }
      }
      await commitRestWrite(setDoc(ref, {
        ownerId: uid,
        branchId,
        orderNumber,
        openedAtIso: input.openedAtIso || nowIso,
        ...cleanPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }
    return id;
  } catch (err) {
    if (err instanceof Error && err.message.includes('مسجل بالفعل')) throw err;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateOrderKitchenStatus(
  uid: string,
  order: RestaurantOrder,
  nextStatus: KitchenStatus,
): Promise<void> {
  assertNotReadOnly();
  const nextLines = order.lines.map((l) =>
    l.sentToKitchen && l.kitchenStatus === order.kitchenStatus ? { ...l, kitchenStatus: nextStatus } : l,
  );
  await saveRestaurantOrder(uid, {
    ...order,
    id: order.id,
    kitchenStatus: nextStatus,
    lines: nextLines,
  });
  if (order.tableId && order.status === 'مفتوح') {
    if (nextStatus === 'جاهز') {
      await updateTableStatus(uid, order.tableId, 'طلب جاهز', order.id).catch(() => {});
    } else if (nextStatus === 'تم التسليم') {
      await updateTableStatus(uid, order.tableId, 'مشغولة', order.id).catch(() => {});
    }
  }
}

// ---------- Phase 7: Delivery Platform Orders & Public QR Menu ----------
export async function saveDeliveryPlatformOrder(
  uid: string,
  input: {
    id?: string;
    platformName: string;
    externalOrderNumber: string;
    subtotal: number;
    commissionPercent: number;
    commissionType?: 'percent' | 'fixed';
    commissionFixedAmount?: number;
    orderDate: string;
    status?: 'مكتمل' | 'ملغي';
    settlementStatus?: 'غير مسوّى' | 'مسوّى';
    settledAt?: string;
    notes?: string;
    branchId?: string;
  },
): Promise<string> {
  assertNotReadOnly();
  if (!Number.isFinite(input.commissionPercent) || input.commissionPercent < 0 || input.commissionPercent > 100) {
    throw new Error('نسبة العمولة يجب أن تكون رقماً بين 0 و100%. يرجى تصحيحها قبل الحفظ.');
  }
  if (Math.abs(input.commissionPercent * 100 - Math.round(input.commissionPercent * 100)) > 1e-6) {
    throw new Error('نسبة العمولة يجب ألا تتجاوز منزلتين عشريتين.');
  }
  if (!Number.isFinite(input.subtotal) || input.subtotal < 0) {
    throw new Error('قيمة طلب التوصيل لا يمكن أن تكون سالبة.');
  }
  const branchId = input.id && !input.branchId ? MAIN_BRANCH_ID : resolveWriteBranchId(input.branchId);
  const id = input.id || generateId('dlv');
  const subtotal = roundMoney(input.subtotal);
  const comm = computeDeliveryCommission(subtotal, input.commissionPercent, input.commissionType === 'fixed' ? 'fixed' : 'percent', input.commissionFixedAmount || 0);
  const commissionPercent = comm.commissionPercent;
  const commissionAmount = comm.commissionAmount;
  const netAmount = comm.netAfterCommission;
  const payload = {
    platformName: clampStr(input.platformName, 60) || 'تطبيق توصيل',
    externalOrderNumber: clampStr(input.externalOrderNumber, 60) || id,
    subtotal,
    commissionPercent,
    commissionType: comm.commissionType,
    commissionFixedAmount: comm.commissionFixedAmount,
    commissionAmount,
    netAmount,
    orderDate: input.orderDate || todayDateStr(),
    status: (input.status === 'ملغي' ? 'ملغي' : 'مكتمل') as 'مكتمل' | 'ملغي',
    settlementStatus: (input.settlementStatus === 'مسوّى' ? 'مسوّى' : 'غير مسوّى') as 'غير مسوّى' | 'مسوّى',
    settledAt: input.settlementStatus === 'مسوّى' && /^\d{4}-\d{2}-\d{2}$/.test(input.settledAt || '') ? input.settledAt! : '',
    notes: clampStr(input.notes || '', SCHEMA_LIMITS.NOTES_MAX),
  };

  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    // Duplicate delivery order number on the same platform (non-cancelled).
    if (payload.status !== 'ملغي') {
      const self = input.id ? state.deliveryOrders.find((d) => d.id === input.id) : undefined;
      const selfKey = self
        ? `${normalizeDuplicateNameKey(self.platformName)}|${normalizeDuplicateNameKey(self.externalOrderNumber)}`
        : '';
      const newKey = `${normalizeDuplicateNameKey(payload.platformName)}|${normalizeDuplicateNameKey(payload.externalOrderNumber)}`;
      if (selfKey !== newKey) {
        const dup = state.deliveryOrders.find(
          (d) =>
            d.id !== id &&
            d.status !== 'ملغي' &&
            `${normalizeDuplicateNameKey(d.platformName)}|${normalizeDuplicateNameKey(d.externalOrderNumber)}` ===
              newKey,
        );
        if (dup) {
          throw new Error(
            `رقم الطلب «${payload.externalOrderNumber}» مسجل بالفعل على منصة ${payload.platformName} بتاريخ ${dup.orderDate}. لم يتم الحفظ حتى لا يتكرر الطلب.`,
          );
        }
      }
    }
    const ts = nowTs();
    const existing = input.id ? state.deliveryOrders.find((d) => d.id === input.id) : undefined;
    if (existing && input.settlementStatus === undefined) { payload.settlementStatus = existing.settlementStatus === 'مسوّى' ? 'مسوّى' : 'غير مسوّى'; payload.settledAt = existing.settledAt || ''; }
    const rec: DeliveryPlatformOrder = {
      id,
      ownerId: LOCAL_OFFLINE_UID,
      branchId: existing?.branchId || branchId,
      ...payload,
      createdAt: ts,
      updatedAt: ts,
    };
    state.deliveryOrders = input.id
      ? state.deliveryOrders.map((d) => (d.id === id ? rec : d))
      : [...state.deliveryOrders, rec];
    saveRestState(state);
    return id;
  }

  const ref = doc(db, 'shops', uid, 'deliveryOrders', id);
  try {
    if (payload.status !== 'ملغي') {
      const snap = await getDocs(
        query(
          collection(db, 'shops', uid, 'deliveryOrders'),
          where('ownerId', '==', uid),
          limit(800),
        ),
      );
      const newKey = `${normalizeDuplicateNameKey(payload.platformName)}|${normalizeDuplicateNameKey(payload.externalOrderNumber)}`;
      const selfDoc = input.id ? snap.docs.find((d) => d.id === input.id) : undefined;
      const selfData = selfDoc?.data() as DeliveryPlatformOrder | undefined;
      const selfKey = selfData
        ? `${normalizeDuplicateNameKey(selfData.platformName)}|${normalizeDuplicateNameKey(selfData.externalOrderNumber)}`
        : '';
      if (selfKey !== newKey) {
        const dupDoc = snap.docs.find((d) => {
          if (d.id === id) return false;
          const data = d.data() as DeliveryPlatformOrder;
          return (
            data.status !== 'ملغي' &&
            `${normalizeDuplicateNameKey(data.platformName)}|${normalizeDuplicateNameKey(data.externalOrderNumber)}` ===
              newKey
          );
        });
        if (dupDoc) {
          const dupData = dupDoc.data() as DeliveryPlatformOrder;
          throw new Error(
            `رقم الطلب «${payload.externalOrderNumber}» مسجل بالفعل على منصة ${payload.platformName} بتاريخ ${dupData.orderDate}. لم يتم الحفظ حتى لا يتكرر الطلب.`,
          );
        }
      }
    }
    if (input.id) {
      const { settlementStatus: _ss, settledAt: _sa, ...restPayload } = payload;
      await commitRestWrite(updateDoc(ref, { ...(input.settlementStatus === undefined ? restPayload : payload), updatedAt: serverTimestamp() }));
    } else {
      await commitRestWrite(setDoc(ref, {
        ownerId: uid,
        branchId,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    }
    return id;
  } catch (err) {
    if (err instanceof Error && err.message.includes('مسجل بالفعل')) throw err;
    handleFirestoreError(err, OperationType.WRITE, `shops/${uid}/deliveryOrders/${id}`);
  }
}


export async function setDeliveryPlatformOrderSettlement(uid: string, id: string, settled: boolean, settledAt = todayDateStr()): Promise<void> {
  assertNotReadOnly();
  const patch = { settlementStatus: (settled ? 'مسوّى' : 'غير مسوّى') as 'غير مسوّى' | 'مسوّى', settledAt: settled ? settledAt : '' };
  if (settled && !/^\d{4}-\d{2}-\d{2}$/.test(settledAt)) throw new Error('يرجى اختيار تاريخ تحويل صحيح.');
  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    state.deliveryOrders = state.deliveryOrders.map((d) => d.id === id ? { ...d, ...patch, updatedAt: nowTs() } : d);
    saveRestState(state);
    return;
  }
  await commitRestWrite(updateDoc(doc(db, 'shops', uid, 'deliveryOrders', id), { ...patch, updatedAt: serverTimestamp() }));
}

export async function deleteDeliveryPlatformOrder(uid: string, id: string): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    const state = loadRestState();
    state.deliveryOrders = state.deliveryOrders.filter((d) => d.id !== id);
    saveRestState(state);
    return;
  }
  await commitRestWrite(deleteDoc(doc(db, 'shops', uid, 'deliveryOrders', id)));
}

export async function publishPublicMenu(
  uid: string,
  shop: ShopProfile,
  items: FishItem[],
  recipes: DishRecipe[],
): Promise<number> {
  assertNotReadOnly();
  const recipeByDish = new Map(recipes.map((r) => [r.dishItemId, r]));
  const menuItems: PublicMenuItem[] = items
    .filter((i) => i.active && i.showInMenu !== false && i.itemKind !== 'خام ومخزون' && i.sellPrice > 0)
    .slice(0, SCHEMA_LIMITS.MAX_PUBLIC_MENU_ITEMS)
    .map((i) => {
      const r = recipeByDish.get(i.id);
      return {
        id: i.id,
        name: clampStr(i.name, SCHEMA_LIMITS.ITEM_NAME_MAX),
        category: i.category,
        unit: i.unit,
        sellPrice: roundMoney(i.sellPrice),
        ...(r && r.sizes.length > 0
          ? { sizes: r.sizes.map((s) => ({ name: s.name, sellPrice: roundMoney(s.sellPrice) })) }
          : {}),
      };
    });

  const payload = {
    ownerId: uid,
    shopName: clampStr(shop.shopName, SCHEMA_LIMITS.SHOP_NAME_MAX) || 'نشار',
    currency: clampStr(shop.currency, SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م',
    items: menuItems,
  };

  const updatedAtIso = new Date().toISOString();
  if (isLocalOfflineUid(uid)) {
    // Local-only data lives in this browser only: a QR link cannot reach
    // customers, so never report a false "published" state. Clear any
    // stale local preview saved by older versions and explain how to
    // enable real public publishing.
    try {
      localStorage.removeItem(LOCAL_PUBLIC_MENU_KEY);
    } catch {
      // Ignore
    }
    throw new Error(
      'النشر العام للمنيو غير متاح في وضع «محلي فقط» لأن البيانات محفوظة على هذا الجهاز فقط ولا تصل للعملاء. لتفعيل النشر العام: سجّل الدخول بحسابك وفعّل المزامنة السحابية، ثم انشر المنيو من جديد ليفتح الرابط لأي زائر بدون تسجيل دخول.',
    );
  }

  try {
    await setDoc(doc(db, 'publicMenus', uid), {
      ...payload,
      updatedAtIso,
      updatedAt: serverTimestamp(),
    });
    return menuItems.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `publicMenus/${uid}`);
  }
}

export async function unpublishPublicMenu(uid: string): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    try {
      localStorage.removeItem(LOCAL_PUBLIC_MENU_KEY);
    } catch {
      // Ignore
    }
    return;
  }
  try {
    await deleteDoc(doc(db, 'publicMenus', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `publicMenus/${uid}`);
  }
}

export async function fetchPublicMenu(shopId: string): Promise<PublicMenuDoc | null> {
  if (shopId === 'local' || shopId === LOCAL_OFFLINE_UID) {
    // Local-only mode has no public menu: never surface a stale local
    // preview as if it were published for customers.
    return null;
  }
  try {
    const snap = await getDoc(doc(db, 'publicMenus', shopId));
    if (!snap.exists()) return null;
    return snap.data() as PublicMenuDoc;
  } catch {
    return null;
  }
}

export interface RestaurantBackupSlice {
  recipes: Omit<DishRecipe, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  batches: Omit<StockBatch, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  stockMovements: Omit<StockMovement, 'ownerId' | 'createdAt'>[];
  shifts: Omit<CashierShift, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  tables: Omit<RestaurantTable, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  orders: Omit<RestaurantOrder, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  deliveryOrders: Omit<DeliveryPlatformOrder, 'ownerId' | 'createdAt' | 'updatedAt'>[];
}

export interface RestaurantRestoreCounts {
  recipesRestored: number;
  batchesRestored: number;
  stockMovementsRestored: number;
  shiftsRestored: number;
  tablesRestored: number;
  ordersRestored: number;
  deliveryOrdersRestored: number;
  /** Cloud ops that failed after per-record retry; >0 = partial restore. */
  failedRestoreOps?: number;
}

export function buildRestaurantBackupSlice(data: {
  recipes?: DishRecipe[];
  batches?: StockBatch[];
  stockMovements?: StockMovement[];
  shifts?: CashierShift[];
  tables?: RestaurantTable[];
  orders?: RestaurantOrder[];
  deliveryOrders?: DeliveryPlatformOrder[];
}): RestaurantBackupSlice {
  return {
    recipes: (data.recipes || []).map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...r }) => r),
    batches: (data.batches || []).map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...r }) => r),
    stockMovements: (data.stockMovements || []).map(({ ownerId: _o, createdAt: _c, ...r }) => r),
    shifts: (data.shifts || []).map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...r }) => r),
    tables: (data.tables || []).map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...r }) => r),
    orders: (data.orders || []).map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...r }) => r),
    deliveryOrders: (data.deliveryOrders || []).map(
      ({ ownerId: _o, createdAt: _c, updatedAt: _u, ...r }) => r,
    ),
  };
}

export function getLocalRestaurantSnapshot(): RestaurantBackupSlice {
  return buildRestaurantBackupSlice(loadRestState());
}

const VALID_REST_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
function cleanRestId(raw: unknown, prefix: string): string {
  return typeof raw === 'string' && VALID_REST_ID_RE.test(raw) ? raw : generateId(prefix);
}
const VALID_REST_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function cleanRestDate(raw: unknown): string {
  return typeof raw === 'string' && VALID_REST_DATE_RE.test(raw) ? raw : todayDateStr();
}
const VALID_UNITS: FishUnit[] = ['كجم', 'جم', 'لتر', 'مل', 'صندوق', 'قطعة', 'وجبة'];
function cleanRestUnit(raw: unknown): FishUnit {
  return VALID_UNITS.includes(raw as FishUnit) ? (raw as FishUnit) : 'كجم';
}

export function notifyLocalRestState(state: LocalRestaurantState): void {
  restListeners.forEach((cb) => cb(state));
}

export function notifyLocalRestFromStorage(): void {
  try {
    const state = loadRestState();
    restListeners.forEach((cb) => cb(state));
  } catch {
    // Keep silent during rollback notifications so caller's error stays primary.
  }
}

export function buildLocalRestaurantRestoreState(
  slice?: Partial<RestaurantBackupSlice>,
): { state: LocalRestaurantState; counts: RestaurantRestoreCounts } {
  const ts = nowTs();
  const next: LocalRestaurantState = emptyRestState();

  for (const r of Array.isArray(slice?.recipes) ? slice.recipes : []) {
    if (!r || typeof r !== 'object') continue;
    next.recipes.push({
      ...(r as Omit<DishRecipe, 'ownerId' | 'createdAt' | 'updatedAt'>),
      id: cleanRestId(r.id, 'rcp'),
      ownerId: LOCAL_OFFLINE_UID,
      dishItemId: clampStr(String(r.dishItemId || ''), 128) || 'item',
      dishName: clampStr(String(r.dishName || ''), 100) || 'طبق',
      baseQty: Math.max(0.001, Number(r.baseQty) || 1),
      ingredients: Array.isArray(r.ingredients) ? r.ingredients.slice(0, 40) : [],
      sizes: Array.isArray(r.sizes) ? r.sizes.slice(0, 10) : [],
      notes: clampStr(String(r.notes || ''), 300),
      createdAt: ts,
      updatedAt: ts,
    });
  }
  for (const b of Array.isArray(slice?.batches) ? slice.batches : []) {
    if (!b || typeof b !== 'object') continue;
    next.batches.push({
      ...(b as Omit<StockBatch, 'ownerId' | 'createdAt' | 'updatedAt'>),
      id: cleanRestId(b.id, 'bch'),
      ownerId: LOCAL_OFFLINE_UID,
      itemId: clampStr(String(b.itemId || ''), 128) || 'item',
      itemName: clampStr(String(b.itemName || ''), 100) || 'صنف',
      unit: cleanRestUnit(b.unit),
      qtyInitial: Math.max(0, roundQty(Number(b.qtyInitial) || 0)),
      qtyRemaining: Math.max(0, roundQty(Number(b.qtyRemaining) || 0)),
      unitCost: Math.max(0, roundMoney(Number(b.unitCost) || 0)),
      receivedDate: cleanRestDate(b.receivedDate),
      expiryDate: typeof b.expiryDate === 'string' && VALID_REST_DATE_RE.test(b.expiryDate) ? b.expiryDate : '',
      purchaseId: clampStr(String(b.purchaseId || ''), 128),
      notes: clampStr(String(b.notes || ''), 300),
      ...(typeof b.branchId === 'string' && b.branchId ? { branchId: clampStr(b.branchId, 128) } : {}),
      createdAt: ts,
      updatedAt: ts,
    });
  }
  const validKinds: StockMovementKind[] = ['شراء', 'بيع', 'استهلاك وصفة', 'إتلاف', 'تسوية', 'إلغاء بيع'];
  for (const m of Array.isArray(slice?.stockMovements) ? slice.stockMovements : []) {
    if (!m || typeof m !== 'object') continue;
    next.stockMovements.push({
      id: cleanRestId(m.id, 'mov'),
      ownerId: LOCAL_OFFLINE_UID,
      itemId: clampStr(String(m.itemId || ''), 128) || 'item',
      itemName: clampStr(String(m.itemName || ''), 100) || 'صنف',
      unit: cleanRestUnit(m.unit),
      kind: validKinds.includes(m.kind) ? m.kind : 'تسوية',
      qtyDelta: roundQty(Number(m.qtyDelta) || 0),
      unitCost: Math.max(0, roundMoney(Number(m.unitCost) || 0)),
      totalCost: roundMoney(Number(m.totalCost) || 0),
      batchId: clampStr(String(m.batchId || ''), 128),
      referenceId: clampStr(String(m.referenceId || ''), 128),
      reason: clampStr(String(m.reason || ''), 300),
      movementDate: cleanRestDate(m.movementDate),
      actorName: clampStr(String(m.actorName || 'المدير العام'), 80) || 'المدير العام',
      ...(typeof m.branchId === 'string' && m.branchId ? { branchId: clampStr(m.branchId, 128) } : {}),
      createdAt: ts,
    });
  }
  for (const s of Array.isArray(slice?.shifts) ? slice.shifts : []) {
    if (!s || typeof s !== 'object') continue;
    next.shifts.push({
      id: cleanRestId(s.id, 'shf'),
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof s.branchId === 'string' && s.branchId ? { branchId: clampStr(s.branchId, 128) } : {}),
      registerName: clampStr(String(s.registerName || 'الكاشير الرئيسي'), 60) || 'الكاشير الرئيسي',
      openedById: clampStr(String(s.openedById || 'owner'), 128) || 'owner',
      openedByName: clampStr(String(s.openedByName || 'المدير العام'), 80) || 'المدير العام',
      openedAtIso: clampStr(String(s.openedAtIso || new Date().toISOString()), 40) || new Date().toISOString(),
      openingFloat: Math.max(0, roundMoney(Number(s.openingFloat) || 0)),
      status: s.status === 'مغلقة' ? 'مغلقة' : 'مفتوحة',
      closedByName: clampStr(String(s.closedByName || ''), 80),
      closedAtIso: clampStr(String(s.closedAtIso || ''), 40),
      expectedCash: roundMoney(Number(s.expectedCash) || 0),
      countedCash: Math.max(0, roundMoney(Number(s.countedCash) || 0)),
      variance: roundMoney(Number(s.variance) || 0),
      varianceReason: clampStr(String(s.varianceReason || ''), 300),
      salesCount: Math.max(0, Math.round(Number(s.salesCount) || 0)),
      cashSalesTotal: Math.max(0, roundMoney(Number(s.cashSalesTotal) || 0)),
      bankSalesTotal: Math.max(0, roundMoney(Number(s.bankSalesTotal) || 0)),
      creditSalesTotal: Math.max(0, roundMoney(Number(s.creditSalesTotal) || 0)),
      totalSales: Math.max(0, roundMoney(Number(s.totalSales) || 0)),
      totalTax: Math.max(0, roundMoney(Number(s.totalTax) || 0)),
      totalDiscounts: Math.max(0, roundMoney(Number(s.totalDiscounts) || 0)),
      cashInOther: Math.max(0, roundMoney(Number(s.cashInOther) || 0)),
      cashOutOther: Math.max(0, roundMoney(Number(s.cashOutOther) || 0)),
      ...preservedShiftBankFields(s),
      shiftDate: cleanRestDate(s.shiftDate),
      createdAt: ts,
      updatedAt: ts,
    });
  }
  const validTblStatuses: TableStatus[] = ['فارغة', 'مشغولة', 'طلب جاهز', 'طلب الحساب'];
  for (const t of Array.isArray(slice?.tables) ? slice.tables : []) {
    if (!t || typeof t !== 'object') continue;
    next.tables.push({
      id: cleanRestId(t.id, 'tbl'),
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof t.branchId === 'string' && t.branchId ? { branchId: clampStr(t.branchId, 128) } : {}),
      name: clampStr(String(t.name || '1'), 40) || '1',
      section: clampStr(String(t.section || ''), 40),
      seats: Math.max(1, Math.min(50, Math.round(Number(t.seats) || 4))),
      status: validTblStatuses.includes(t.status) ? t.status : 'فارغة',
      activeOrderId: clampStr(String(t.activeOrderId || ''), 128),
      sortOrder: Math.max(0, Math.round(Number(t.sortOrder) || 0)),
      createdAt: ts,
      updatedAt: ts,
    });
  }
  const validOrderTypes: OrderType[] = ['صالة', 'سفري', 'توصيل', 'مباشر'];
  const validOrderStatuses: OrderStatus[] = ['مفتوح', 'معلق', 'مكتمل', 'ملغي'];
  const validKitchenStatuses: KitchenStatus[] = ['جديد', 'قيد التحضير', 'جاهز', 'تم التسليم'];
  const validDriverStatuses: DriverStatus[] = ['', 'قيد التجهيز', 'مع السائق', 'تم التوصيل'];
  for (const o of Array.isArray(slice?.orders) ? slice.orders : []) {
    if (!o || typeof o !== 'object') continue;
    next.orders.push({
      id: cleanRestId(o.id, 'ord'),
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof o.branchId === 'string' && o.branchId ? { branchId: clampStr(o.branchId, 128) } : {}),
      orderNumber: clampStr(String(o.orderNumber || o.id || 'ORD-1'), 40) || 'ORD-1',
      orderType: validOrderTypes.includes(o.orderType) ? o.orderType : 'صالة',
      tableId: clampStr(String(o.tableId || ''), 128),
      tableName: clampStr(String(o.tableName || ''), 60),
      status: validOrderStatuses.includes(o.status) ? o.status : 'مفتوح',
      kitchenStatus: validKitchenStatuses.includes(o.kitchenStatus) ? o.kitchenStatus : 'جديد',
      lines: Array.isArray(o.lines) ? o.lines.slice(0, 50) : [],
      discount: Math.max(0, roundMoney(Number(o.discount) || 0)),
      serviceFee: Math.max(0, roundMoney(Number(o.serviceFee) || 0)),
      deliveryFee: Math.max(0, roundMoney(Number(o.deliveryFee) || 0)),
      ...(o.deliveryPlatformName !== undefined
        ? { deliveryPlatformName: clampStr(String(o.deliveryPlatformName || ''), 40) }
        : {}),
      ...(o.deliveryCommissionPercent !== undefined
        ? {
            deliveryCommissionPercent: clampCommissionPercent(
              Number(o.deliveryCommissionPercent) || 0,
            ),
            deliveryCommissionType: o.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent',
            deliveryCommissionFixedAmount: clampFixedCommission(Number(o.deliveryCommissionFixedAmount) || 0),
          }
        : {}),
      customerName: clampStr(String(o.customerName || ''), 100),
      customerPhone: clampStr(String(o.customerPhone || ''), 30),
      deliveryAddress: clampStr(String(o.deliveryAddress || ''), 200),
      driverName: clampStr(String(o.driverName || ''), 80),
      driverStatus: validDriverStatuses.includes(o.driverStatus) ? o.driverStatus : '',
      notes: clampStr(String(o.notes || ''), 300),
      openedAtIso: clampStr(String(o.openedAtIso || new Date().toISOString()), 40) || new Date().toISOString(),
      updatedAtIso: clampStr(String(o.updatedAtIso || new Date().toISOString()), 40) || new Date().toISOString(),
      currentRound: Math.max(1, Math.min(100, Math.round(Number(o.currentRound) || 1))),
      saleId: clampStr(String(o.saleId || ''), 128),
      shiftId: clampStr(String(o.shiftId || ''), 128),
      createdAt: ts,
      updatedAt: ts,
    });
  }
  for (const d of Array.isArray(slice?.deliveryOrders) ? slice.deliveryOrders : []) {
    if (!d || typeof d !== 'object') continue;
    next.deliveryOrders.push({
      id: cleanRestId(d.id, 'dlv'),
      ownerId: LOCAL_OFFLINE_UID,
      ...(typeof d.branchId === 'string' && d.branchId ? { branchId: clampStr(d.branchId, 128) } : {}),
      platformName: clampStr(String(d.platformName || 'تطبيق توصيل'), 60) || 'تطبيق توصيل',
      externalOrderNumber: clampStr(String(d.externalOrderNumber || d.id || 'DLV'), 60) || 'DLV',
      subtotal: Math.max(0, roundMoney(Number(d.subtotal) || 0)),
      commissionPercent: Math.max(0, Math.min(100, roundMoney(Number(d.commissionPercent) || 0))),
      commissionType: d.commissionType === 'fixed' ? 'fixed' : 'percent',
      commissionFixedAmount: clampFixedCommission(Number(d.commissionFixedAmount) || 0),
      commissionAmount: Math.max(0, roundMoney(Number(d.commissionAmount) || 0)),
      netAmount: roundMoney(Number(d.netAmount) || 0),
      orderDate: cleanRestDate(d.orderDate),
      status: d.status === 'ملغي' ? 'ملغي' : 'مكتمل',
      settlementStatus: d.settlementStatus === 'مسوّى' ? 'مسوّى' : 'غير مسوّى',
      settledAt: d.settlementStatus === 'مسوّى' && VALID_REST_DATE_RE.test(String(d.settledAt || '')) ? String(d.settledAt) : '',
      notes: clampStr(String(d.notes || ''), 300),
      createdAt: ts,
      updatedAt: ts,
    });
  }

  return {
    state: next,
    counts: {
      recipesRestored: next.recipes.length,
      batchesRestored: next.batches.length,
      stockMovementsRestored: next.stockMovements.length,
      shiftsRestored: next.shifts.length,
      tablesRestored: next.tables.length,
      ordersRestored: next.orders.length,
      deliveryOrdersRestored: next.deliveryOrders.length,
    },
  };
}

export function verifyLocalRestaurantStored(
  rawExpected: string,
  expected: LocalRestaurantState,
): void {
  const storedRaw = localStorage.getItem(LOCAL_REST_KEY);
  if (storedRaw !== rawExpected) {
    throw new Error('عدم تطابق بيانات التشغيل المحفوظة بعد الاستعادة.');
  }
  const parsed = JSON.parse(storedRaw) as Partial<LocalRestaurantState>;
  const checkBranchLinks = <T extends { id: string; branchId?: string }>(
    label: string,
    expectedArr: T[],
    actualArr: unknown,
  ) => {
    if (!Array.isArray(actualArr) || actualArr.length !== expectedArr.length) {
      throw new Error(`عدم تطابق عدد سجلات ${label} بعد الاستعادة.`);
    }
    const actualById = new Map<string, { branchId?: string }>();
    for (const entry of actualArr) {
      if (entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string') {
        const rec = entry as { id: string; branchId?: string };
        actualById.set(rec.id, rec);
      }
    }
    for (const exp of expectedArr) {
      const act = actualById.get(exp.id);
      if (!act || (act.branchId || '') !== (exp.branchId || '')) {
        throw new Error(`فُقد ارتباط الفرع في سجل ${label} (${exp.id}) أثناء الاستعادة.`);
      }
    }
  };
  if (!Array.isArray(parsed.recipes) || parsed.recipes.length !== expected.recipes.length) {
    throw new Error('عدم تطابق عدد الوصفات بعد الاستعادة.');
  }
  checkBranchLinks('الدفعات', expected.batches, parsed.batches);
  checkBranchLinks('حركات المخزون', expected.stockMovements, parsed.stockMovements);
  checkBranchLinks('الورديات', expected.shifts, parsed.shifts);
  checkBranchLinks('الطاولات', expected.tables, parsed.tables);
  checkBranchLinks('الطلبات', expected.orders, parsed.orders);
  checkBranchLinks('طلبات التوصيل', expected.deliveryOrders, parsed.deliveryOrders);
}

export function replaceLocalRestaurantSnapshot(
  slice?: Partial<RestaurantBackupSlice>,
): RestaurantRestoreCounts {
  assertNotReadOnly();
  const { state, counts } = buildLocalRestaurantRestoreState(slice);
  const raw = JSON.stringify(state);
  saveRestState(state, { allowClosedShiftOverwrite: true });
  verifyLocalRestaurantStored(raw, state);
  return counts;
}

export async function replaceFirestoreRestaurantSnapshot(
  uid: string,
  slice?: Partial<RestaurantBackupSlice>,
): Promise<RestaurantRestoreCounts> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    return replaceLocalRestaurantSnapshot(slice);
  }
  const restCols = ['recipes', 'batches', 'stockMovements', 'shifts', 'tables', 'orders', 'deliveryOrders'] as const;
  // Partial-failure honesty: a rejected batch retries record-by-record and
  // returns failed indices, so callers report completed vs failed counts
  // instead of one opaque error after earlier batches already landed.
  const commitList = async (ops: ((b: ReturnType<typeof writeBatch>) => void)[]): Promise<number[]> => {
    const failed: number[] = [];
    const CHUNK = 350;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const slice = ops.slice(i, i + CHUNK);
      const wb = writeBatch(db);
      slice.forEach((fn) => fn(wb));
      try {
        await wb.commit();
      } catch {
        for (let j = 0; j < slice.length; j++) {
          const single = writeBatch(db);
          slice[j](single);
          try { await single.commit(); } catch { failed.push(i + j); }
        }
      }
    }
    return failed;
  };
  let failedRestoreOps = 0;
  for (const col of restCols) {
    for (;;) {
      const q = query(collection(db, 'shops', uid, col), where('ownerId', '==', uid), limit(1500));
      const snap = await getDocs(q).catch(() => null);
      if (!snap) { failedRestoreOps += 1; break; }
      if (snap.docs.length === 0) break;
      const failedPage = await commitList(snap.docs.map((d) => (b: ReturnType<typeof writeBatch>) => b.delete(d.ref)));
      failedRestoreOps += failedPage.length;
      if (failedPage.length > 0 || snap.docs.length < 1500) break;
    }
  }

  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
  const closeShiftOps: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
  let recipesRestored = 0;
  let batchesRestored = 0;
  let stockMovementsRestored = 0;
  let shiftsRestored = 0;
  let tablesRestored = 0;
  let ordersRestored = 0;
  let deliveryOrdersRestored = 0;

  for (const r of Array.isArray(slice?.recipes) ? slice.recipes : []) {
    if (!r || typeof r !== 'object') continue;
    const id = cleanRestId(r.id, 'rcp');
    const dishItemId = cleanRestId(r.dishItemId, 'fish');
    ops.push((b) =>
      b.set(doc(db, 'shops', uid, 'recipes', id), {
        ownerId: uid,
        dishItemId,
        dishName: clampStr(String(r.dishName || 'طبق'), 100) || 'طبق',
        baseQty: Math.max(0.001, Math.min(10000, Number(r.baseQty) || 1)),
        ingredients: Array.isArray(r.ingredients) ? r.ingredients.slice(0, 40) : [],
        sizes: Array.isArray(r.sizes) ? r.sizes.slice(0, 10) : [],
        notes: clampStr(String(r.notes || ''), 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    recipesRestored++;
  }

  for (const bt of Array.isArray(slice?.batches) ? slice.batches : []) {
    if (!bt || typeof bt !== 'object') continue;
    const id = cleanRestId(bt.id, 'bch');
    const itemId = cleanRestId(bt.itemId, 'fish');
    ops.push((b) =>
      b.set(doc(db, 'shops', uid, 'batches', id), {
        ownerId: uid,
        ...(typeof bt.branchId === 'string' && bt.branchId ? { branchId: clampStr(bt.branchId, 128) } : {}),
        itemId,
        itemName: clampStr(String(bt.itemName || 'صنف'), 100) || 'صنف',
        unit: cleanRestUnit(bt.unit),
        qtyInitial: Math.max(0, roundQty(Number(bt.qtyInitial) || 0)),
        qtyRemaining: Math.max(0, roundQty(Number(bt.qtyRemaining) || 0)),
        unitCost: Math.max(0, roundMoney(Number(bt.unitCost) || 0)),
        receivedDate: cleanRestDate(bt.receivedDate),
        expiryDate: typeof bt.expiryDate === 'string' && VALID_REST_DATE_RE.test(bt.expiryDate) ? bt.expiryDate : '',
        purchaseId: clampStr(String(bt.purchaseId || ''), 128),
        notes: clampStr(String(bt.notes || ''), 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    batchesRestored++;
  }

  const validKinds: StockMovementKind[] = ['شراء', 'بيع', 'استهلاك وصفة', 'إتلاف', 'تسوية', 'إلغاء بيع'];
  for (const m of Array.isArray(slice?.stockMovements) ? slice.stockMovements : []) {
    if (!m || typeof m !== 'object') continue;
    const id = cleanRestId(m.id, 'mov');
    const itemId = cleanRestId(m.itemId, 'fish');
    ops.push((b) =>
      b.set(doc(db, 'shops', uid, 'stockMovements', id), {
        ownerId: uid,
        itemId,
        itemName: clampStr(String(m.itemName || 'صنف'), 100) || 'صنف',
        unit: cleanRestUnit(m.unit),
        kind: validKinds.includes(m.kind) ? m.kind : 'تسوية',
        qtyDelta: roundQty(Number(m.qtyDelta) || 0),
        unitCost: Math.max(0, roundMoney(Number(m.unitCost) || 0)),
        totalCost: roundMoney(Number(m.totalCost) || 0),
        batchId: clampStr(String(m.batchId || ''), 128),
        referenceId: clampStr(String(m.referenceId || ''), 128),
        reason: clampStr(String(m.reason || ''), 300),
        movementDate: cleanRestDate(m.movementDate),
        actorName: clampStr(String(m.actorName || 'المدير العام'), 80) || 'المدير العام',
        ...(typeof m.branchId === 'string' && m.branchId ? { branchId: clampStr(m.branchId, 128) } : {}),
        createdAt: serverTimestamp(),
      }),
    );
    stockMovementsRestored++;
  }

  for (const s of Array.isArray(slice?.shifts) ? slice.shifts : []) {
    if (!s || typeof s !== 'object') continue;
    const id = cleanRestId(s.id, 'shf');
    const ref = doc(db, 'shops', uid, 'shifts', id);
    const wasClosed = s.status === 'مغلقة';
    ops.push((b) =>
      b.set(ref, {
        ownerId: uid,
        ...(typeof s.branchId === 'string' && s.branchId ? { branchId: clampStr(s.branchId, 128) } : {}),
        registerName: clampStr(String(s.registerName || 'الكاشير الرئيسي'), 60) || 'الكاشير الرئيسي',
        openedById: clampStr(String(s.openedById || 'owner'), 128) || 'owner',
        openedByName: clampStr(String(s.openedByName || 'المدير العام'), 80) || 'المدير العام',
        openedAtIso: clampStr(String(s.openedAtIso || new Date().toISOString()), 40) || new Date().toISOString(),
        openingFloat: Math.max(0, roundMoney(Number(s.openingFloat) || 0)),
        status: 'مفتوحة',
        closedByName: '',
        closedAtIso: '',
        expectedCash: roundMoney(Number(s.expectedCash) || 0),
        countedCash: Math.max(0, roundMoney(Number(s.countedCash) || 0)),
        variance: roundMoney(Number(s.variance) || 0),
        varianceReason: clampStr(String(s.varianceReason || ''), 300),
        salesCount: Math.max(0, Math.round(Number(s.salesCount) || 0)),
        cashSalesTotal: Math.max(0, roundMoney(Number(s.cashSalesTotal) || 0)),
        bankSalesTotal: Math.max(0, roundMoney(Number(s.bankSalesTotal) || 0)),
        creditSalesTotal: Math.max(0, roundMoney(Number(s.creditSalesTotal) || 0)),
        totalSales: Math.max(0, roundMoney(Number(s.totalSales) || 0)),
        totalTax: Math.max(0, roundMoney(Number(s.totalTax) || 0)),
        totalDiscounts: Math.max(0, roundMoney(Number(s.totalDiscounts) || 0)),
        cashInOther: Math.max(0, roundMoney(Number(s.cashInOther) || 0)),
        cashOutOther: Math.max(0, roundMoney(Number(s.cashOutOther) || 0)),
        ...preservedShiftBankFields(s),
        shiftDate: cleanRestDate(s.shiftDate),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    if (wasClosed) {
      closeShiftOps.push((b) =>
        b.update(ref, {
          status: 'مغلقة',
          closedByName: clampStr(String(s.closedByName || ''), 80),
          closedAtIso: clampStr(String(s.closedAtIso || ''), 40),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    shiftsRestored++;
  }

  const validTblStatuses: TableStatus[] = ['فارغة', 'مشغولة', 'طلب جاهز', 'طلب الحساب'];
  for (const t of Array.isArray(slice?.tables) ? slice.tables : []) {
    if (!t || typeof t !== 'object') continue;
    const id = cleanRestId(t.id, 'tbl');
    ops.push((b) =>
      b.set(doc(db, 'shops', uid, 'tables', id), {
        ownerId: uid,
        ...(typeof t.branchId === 'string' && t.branchId ? { branchId: clampStr(t.branchId, 128) } : {}),
        name: clampStr(String(t.name || '1'), 40) || '1',
        section: clampStr(String(t.section || ''), 40),
        seats: Math.max(1, Math.min(50, Math.round(Number(t.seats) || 4))),
        status: validTblStatuses.includes(t.status) ? t.status : 'فارغة',
        activeOrderId: clampStr(String(t.activeOrderId || ''), 128),
        sortOrder: Math.max(0, Math.min(10000, Math.round(Number(t.sortOrder) || 0))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    tablesRestored++;
  }

  const validOrderTypes: OrderType[] = ['صالة', 'سفري', 'توصيل', 'مباشر'];
  const validOrderStatuses: OrderStatus[] = ['مفتوح', 'معلق', 'مكتمل', 'ملغي'];
  const validKitchenStatuses: KitchenStatus[] = ['جديد', 'قيد التحضير', 'جاهز', 'تم التسليم'];
  const validDriverStatuses: DriverStatus[] = ['', 'قيد التجهيز', 'مع السائق', 'تم التوصيل'];
  for (const o of Array.isArray(slice?.orders) ? slice.orders : []) {
    if (!o || typeof o !== 'object') continue;
    const id = cleanRestId(o.id, 'ord');
    ops.push((b) =>
      b.set(doc(db, 'shops', uid, 'orders', id), {
        ownerId: uid,
        ...(typeof o.branchId === 'string' && o.branchId ? { branchId: clampStr(o.branchId, 128) } : {}),
        orderNumber: clampStr(String(o.orderNumber || id), 40) || id,
        orderType: validOrderTypes.includes(o.orderType) ? o.orderType : 'صالة',
        tableId: clampStr(String(o.tableId || ''), 128),
        tableName: clampStr(String(o.tableName || ''), 60),
        status: validOrderStatuses.includes(o.status) ? o.status : 'مفتوح',
        kitchenStatus: validKitchenStatuses.includes(o.kitchenStatus) ? o.kitchenStatus : 'جديد',
        lines: Array.isArray(o.lines) ? o.lines.slice(0, 50) : [],
        discount: Math.max(0, roundMoney(Number(o.discount) || 0)),
        serviceFee: Math.max(0, roundMoney(Number(o.serviceFee) || 0)),
        deliveryFee: Math.max(0, roundMoney(Number(o.deliveryFee) || 0)),
        ...(o.deliveryPlatformName !== undefined
          ? { deliveryPlatformName: clampStr(String(o.deliveryPlatformName || ''), 40) }
          : {}),
        ...(o.deliveryCommissionPercent !== undefined
          ? {
              deliveryCommissionPercent: clampCommissionPercent(
                Number(o.deliveryCommissionPercent) || 0,
              ),
              deliveryCommissionType: o.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent',
              deliveryCommissionFixedAmount: clampFixedCommission(Number(o.deliveryCommissionFixedAmount) || 0),
            }
          : {}),
        customerName: clampStr(String(o.customerName || ''), 100),
        customerPhone: clampStr(String(o.customerPhone || ''), 30),
        deliveryAddress: clampStr(String(o.deliveryAddress || ''), 200),
        driverName: clampStr(String(o.driverName || ''), 80),
        driverStatus: validDriverStatuses.includes(o.driverStatus) ? o.driverStatus : '',
        notes: clampStr(String(o.notes || ''), 300),
        openedAtIso: clampStr(String(o.openedAtIso || new Date().toISOString()), 40) || new Date().toISOString(),
        updatedAtIso: clampStr(String(o.updatedAtIso || new Date().toISOString()), 40) || new Date().toISOString(),
        currentRound: Math.max(1, Math.min(100, Math.round(Number(o.currentRound) || 1))),
        saleId: clampStr(String(o.saleId || ''), 128),
        shiftId: clampStr(String(o.shiftId || ''), 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    ordersRestored++;
  }

  for (const d of Array.isArray(slice?.deliveryOrders) ? slice.deliveryOrders : []) {
    if (!d || typeof d !== 'object') continue;
    const id = cleanRestId(d.id, 'dlv');
    ops.push((b) =>
      b.set(doc(db, 'shops', uid, 'deliveryOrders', id), {
        ownerId: uid,
        ...(typeof d.branchId === 'string' && d.branchId ? { branchId: clampStr(d.branchId, 128) } : {}),
        platformName: clampStr(String(d.platformName || 'تطبيق توصيل'), 60) || 'تطبيق توصيل',
        externalOrderNumber: clampStr(String(d.externalOrderNumber || id), 60) || id,
        subtotal: Math.max(0, roundMoney(Number(d.subtotal) || 0)),
        commissionPercent: Math.max(0, Math.min(100, roundMoney(Number(d.commissionPercent) || 0))),
        commissionType: d.commissionType === 'fixed' ? 'fixed' : 'percent',
        commissionFixedAmount: clampFixedCommission(Number(d.commissionFixedAmount) || 0),
        commissionAmount: Math.max(0, roundMoney(Number(d.commissionAmount) || 0)),
        netAmount: roundMoney(Number(d.netAmount) || 0),
        orderDate: cleanRestDate(d.orderDate),
        status: d.status === 'ملغي' ? 'ملغي' : 'مكتمل',
        settlementStatus: d.settlementStatus === 'مسوّى' ? 'مسوّى' : 'غير مسوّى',
        settledAt: d.settlementStatus === 'مسوّى' && VALID_REST_DATE_RE.test(String(d.settledAt || '')) ? String(d.settledAt) : '',
        notes: clampStr(String(d.notes || ''), 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    deliveryOrdersRestored++;
  }

  const failedOps = await commitList(ops);
  const failedClose = await commitList(closeShiftOps);
  failedRestoreOps += failedOps.length + failedClose.length;
  // Ops were pushed in category order; subtract failures so restored
  // counts are what actually landed, not what was attempted.
  const ranges: [number, number][] = [];
  let cursor = 0;
  for (const n of [recipesRestored, batchesRestored, stockMovementsRestored, shiftsRestored, tablesRestored, ordersRestored, deliveryOrdersRestored]) {
    ranges.push([cursor, cursor + n]); cursor += n;
  }
  const landed = ranges.map(([a, b], i) =>
    [recipesRestored, batchesRestored, stockMovementsRestored, shiftsRestored, tablesRestored, ordersRestored, deliveryOrdersRestored][i] -
    failedOps.filter((idx) => idx >= a && idx < b).length);
  return {
    recipesRestored: landed[0],
    batchesRestored: landed[1],
    stockMovementsRestored: landed[2],
    shiftsRestored: landed[3],
    tablesRestored: landed[4],
    ordersRestored: landed[5],
    deliveryOrdersRestored: landed[6],
    failedRestoreOps,
  };
}

export async function clearAllRestaurantData(
  uid: string,
  ids: {
    recipeIds: string[];
    batchIds: string[];
    movementIds: string[];
    shiftIds: string[];
    tableIds: string[];
    orderIds: string[];
    deliveryIds: string[];
  },
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    saveRestState(emptyRestState(), { allowClosedShiftOverwrite: true });
    return;
  }
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
  const push = (col: string, arr: string[]) => {
    for (const id of arr) ops.push((b) => b.delete(doc(db, 'shops', uid, col, id)));
  };
  push('recipes', ids.recipeIds);
  push('batches', ids.batchIds);
  push('stockMovements', ids.movementIds);
  push('shifts', ids.shiftIds);
  push('tables', ids.tableIds);
  push('orders', ids.orderIds);
  push('deliveryOrders', ids.deliveryIds);
  const CHUNK = 350;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const wb = writeBatch(db);
    ops.slice(i, i + CHUNK).forEach((fn) => fn(wb));
    await wb.commit().catch(() => {});
  }
}
