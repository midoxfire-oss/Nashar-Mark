import {
  collection,
  deleteDoc,
  documentId,
  deleteField,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  startAfter,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { arabicFirestoreMessage, auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  clampStr,
  collapseDuplicateTablePrefix,
  formatInvoiceSeq,
  generateId,
  isCustomerNameSameAsTable,
  roundMoney,
  roundQty,
  stripTablePrefix,
  todayDateStr,
} from '../lib/format';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_OWNER_ADMIN_ID,
  sanitizePermissionsForStorage,
} from '../lib/staffAuth';
import {
  clampCommissionPercent, clampFixedCommission,
  sanitizeDeliveryPlatforms,
  type DeliveryPlatform,
} from '../lib/deliveryPlatforms';
import { markSyncError, reportPendingWrites } from '../lib/syncState';
import {
  getOrCreateDeviceTag,
  invoiceReservationDocId,
  makeOfflineInvoiceNumber,
  nextSeqAfterRecords,
  normalizeInvoiceNumberKey,
  parsePlainSeq,
  type InvoiceKind,
} from '../lib/invoiceNumbers';
import { subscribeCappedCollection } from '../lib/cloudSubscription';
import {
  clearShopIdentityOverrideFields,
  mergeShopIdentityOverride,
  saveShopIdentityOverride,
  type ShopIdentityFields,
} from '../lib/shopIdentityOverride';
import { sanitizeSupportPhone } from '../lib/supportContact';
import {
  getActiveWriteBranchSelection,
  isConcreteBranchId,
  MAIN_BRANCH_ID,
  makeBranchStockDocId,
  resolveWriteBranchId,
} from '../lib/branches';
import { computePeriodClosingPreview } from '../lib/closingUtils';
import { computeSaleReversal } from '../lib/saleReversal';
import {
  computePurchaseReturn,
  computeSaleReturn,
  nextReturnNumber,
  returnedTotalAbs,
  type ReturnLineRequest,
} from '../lib/returns';
import {
  computePurchaseReversal,
  validatePurchaseCancelStock,
  validatePurchaseEditStock,
  type PurchaseStockCheckInput,
} from '../lib/purchaseReversal';
import { journalStorage } from '../lib/storageJournal';
import {
  collectMarketTaxNumbersFromSales,
  inferLegacyInvoiceSnapshot,
  inferLegacySellerSnapshot,
  purchaseCostExclVat,
  resolveTreasuryCurrency,
  sanitizeMarketTaxNumbers,
  treasuryCreatedAtMs,
  type ShopIdentitySnapshot,
} from '../lib/taxUtils';
import {
  getBusinessTypeConfig,
  getSampleItemsForBusiness,
  isValidBusinessType,
  resolveBusinessType,
  sanitizeCategory,
} from '../lib/businessTypes';
import {
  ACCOUNT_CLASSIFICATIONS,
  FISH_UNITS,
  PARTY_TYPES,
  PAYMENT_METHODS,
  SCHEMA_LIMITS,
  sanitizeInvoiceFooterMessage,
  sanitizeShopLogoUrl,
  STAFF_ROLES,
  type AccountClassification,
  type AuditActionType,
  type AuditActor,
  type AuditEntityType,
  type AuditLogEntry,
  type Branch,
  type BranchStockEntry,
  type BusinessType,
  type CashierShift,
  type ChequeRecord,
  type ClosingRecord,
  type DeliveryPlatformOrder,
  type DishRecipe,
  type FishCategory,
  type FishItem,
  type FishUnit,
  type FoodCostMethod,
  type ItemKind,
  type MarketCode,
  type OrderType,
  type PartyAccount,
  type PartyType,
  type PaymentMethod,
  type PrintPaperSize,
  type PurchaseInvoice,
  type PurchaseLineItem,
  type RestaurantOrder,
  type RestaurantTable,
  type SaleInvoice,
  type SaleLineItem,
  type ShopProfile,
  type StaffPermissions,
  type StaffRole,
  type StaffUser,
  type StockBatch,
  type StockMovement,
  type StocktakeLineItem,
  type StocktakeRecord,
  type StocktakeType,
  type TreasuryCategory,
  type TreasuryTransaction,
  type TreasuryType,
} from '../types/shop';
import {
  addLocalManualTreasuryTx,
  assertCollectionWithinRemaining,
  assertInvoiceDateNotFuture,
  assertPaidAmountWithinTotal,
  assertValidStockQty,
  assertValidUnitPrice,
  normalizeDuplicateNameKey,
  planPartySettlement,
  adjustLocalItemStock,
  backfillLocalLegacyInvoiceCurrencies,
  assertLocalSaleCancelSafeForPieceUnits,
  batchUpdateLocalItemImages,
  cancelLocalPurchaseInvoice,
  cancelLocalSaleInvoice,
  clearLocalDemoData,
  collectLocalSalePayment,
  commitLocalInventoryStocktake,
  createLocalPurchaseInvoice,
  createLocalSaleInvoice,
  deleteLocalFishItem,
  deleteLocalPartyAccount,
  deleteLocalStaffUser,
  ensureLocalDefaultOwnerAdmin,
  ensureLocalShopProfile,
  executeLocalPeriodClosing,
  factoryResetLocalShop,
  isLocalOfflineUid,
  logLocalAuditEvent,
  payLocalPurchaseBalance,
  createLocalPurchaseReturn,
  createLocalCheque,
  setLocalChequeStatus,
  subscribeLocalCheques,
  createLocalSaleReturn,
  readLocalDbSnapshot,
  recordLocalPartySettlement,
  buildLocalShopRestoreBundle,
  LOCAL_COUNTERS_KEY,
  LOCAL_DB_KEY,
  notifyLocalDbFromStorage,
  notifyLocalDbState,
  serializeLocalDbState,
  verifyLocalShopRestoreStored,
  allocateOfflineSeq,
  writeDurableCounters,
  saveLocalFishItem,
  saveLocalPartyAccount,
  saveLocalSaleEtaResult,
  saveLocalStaffUser,
  seedLocalSampleFishCatalog,
  subscribeLocalAuditLogs,
  subscribeLocalClosings,
  subscribeLocalItems,
  subscribeLocalParties,
  subscribeLocalPurchases,
  subscribeLocalSales,
  subscribeLocalShopProfile,
  subscribeLocalStaff,
  subscribeLocalStocktakes,
  subscribeLocalTreasury,
  unlockLocalPeriodClosing,
  updateLocalPurchaseInvoice,
  updateLocalSaleInvoice,
  updateLocalShopProfile,
} from './localOfflineStore';
import {
  buildLocalRestaurantRestoreState,
  buildRestaurantBackupSlice,
  LOCAL_REST_KEY,
  notifyLocalRestFromStorage,
  notifyLocalRestState,
  replaceFirestoreRestaurantSnapshot,
  planCloudRestoreForCancelledSale,
  restoreBatchesForCancelledSale,
  deductLocalBatchesForPurchaseReturn,
  planCloudBatchesForPurchaseReturn,
  verifyLocalRestaurantStored,
  type RestaurantBackupSlice,
  type RestaurantRestoreCounts,
} from './restaurantService';
import { emitLocalBranches, LOCAL_BRANCHES_KEY } from './branchService';
import { assertNotReadOnly } from '../lib/readOnlyGuard';
import {
  duplicateBarcodeErrorMessage,
  findDuplicateBarcodeItem,
} from '../lib/barcodeUtils';
import {
  normalizeChequeInput,
  nextVoucherNumber,
  planChequeTransition,
  sanitizeRestoredCheque,
  type ChequeInput,
} from '../lib/cheques';
import {
  assertCancelDoesNotCreateFractionalStock,
  assertUnitQty,
} from '../lib/qtyRules';
import {
  assertOrResolvePieceMigration,
  buildMigrationAdjustmentRecords,
  makeBranchMigrationKey,
  makeItemMigrationKey,
  resolveRestoredItemFieldFromMain,
  type PieceMigrationApproval,
} from '../lib/backupMigration';

export { computePeriodClosingPreview, buildRestaurantBackupSlice };

function isNetworkOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Arabic data-layer validation errors must reach the caller as-is. */
function isValidationError(error: unknown): boolean {
  return (
    error instanceof Error &&
    !error.message.includes('permission') &&
    /أكبر من|لا يمكن|يوجد بالفعل|مستخدم بالفعل|مسجل بالفعل|أرقاماً صحيحة|أرقام صحيحة|عدداً صحيحاً|معاينة الترحيل|كمية كسرية|تعارض|مرآة الصنف|تسوية مخزون مقصودة|منزلتين|ثلاث منازل|الحد الأقصى|في المستقبل|غير صالح|مكرر في الجرد/.test(
      error.message,
    )
  );
}

async function getDocSmart<T extends DocumentData>(
  ref: DocumentReference<T>,
): Promise<DocumentSnapshot<T>> {
  if (!isNetworkOnline()) {
    try {
      return await getDocFromCache(ref);
    } catch {
      return await getDoc(ref);
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      getDoc(ref),
      new Promise<DocumentSnapshot<T>>((_, reject) => {
        timer = setTimeout(() => reject(new Error('offline-timeout')), 2500);
      }),
    ]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('offline') || msg.includes('unavailable') || msg === 'offline-timeout') {
      return await getDocFromCache(ref);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Shop profile for invoice numbering: server-confirmed when online, so a
 * stale cache counter cannot reissue an existing invoice number. Offline
 * falls back to cache; the rules (+1 seq) reject a stale batch whole. */
async function getShopForNumbering(shopRef: DocumentReference): Promise<DocumentSnapshot> {
  if (!isNetworkOnline()) return getDocSmart(shopRef);
  try {
    return await getDocFromServer(shopRef);
  } catch {
    return getDocSmart(shopRef);
  }
}

/**
 * Custom-number uniqueness is shop-wide, not per branch (the old branch-scoped
 * check let two branches issue the same number). The owner can query the
 * whole shop; a branch device can only list its own branch under the rules,
 * so for it the create-only reservation doc below is the cross-branch guard.
 */
async function assertInvoiceNumberUnused(
  uid: string,
  colName: 'sales' | 'purchases',
  branchId: string,
  invoiceNumber: string,
  excludeId?: string,
): Promise<void> {
  const kind: InvoiceKind = colName === 'sales' ? 'sale' : 'purchase';
  const taken = () => {
    throw new Error(`رقم الفاتورة ${invoiceNumber} مستخدم بالفعل في فاتورة أخرى. اختر رقماً مختلفاً أو اتركه فارغاً للترقيم التلقائي.`);
  };
  // Reservation doc (normalized key) catches case/spacing variants and
  // numbers reserved by other branches. Missing under old rules = no-op here;
  // the batch reservation write then fails loud until new rules publish.
  try {
    const resSnap = await getDoc(doc(db, 'shops', uid, 'invoiceNumbers', invoiceReservationDocId(kind, invoiceNumber)));
    if (resSnap.exists() && (resSnap.data() as { recordId?: string }).recordId !== excludeId) taken();
  } catch (err) {
    if (err instanceof Error && err.message.includes('مستخدم بالفعل')) throw err;
  }
  const variants = [...new Set([invoiceNumber, normalizeInvoiceNumberKey(invoiceNumber)])];
  for (const variant of variants) {
    const constraints = isMasterOwnerCaller(uid)
      ? [where('ownerId', '==', uid), where('invoiceNumber', '==', variant), limit(2)]
      : [where('branchId', '==', branchId), where('invoiceNumber', '==', variant), limit(2)];
    const snap = await getDocs(query(collection(db, 'shops', uid, colName), ...constraints));
    if (snap.docs.some((d) => d.id !== excludeId)) taken();
  }
}

/** Create-only reservation doc: a second batch with the same custom number
 *  is denied whole by the rules instead of silently duplicating it. */
function addInvoiceNumberReservation(
  batch: ReturnType<typeof writeBatch>,
  uid: string,
  kind: InvoiceKind,
  branchId: string,
  invoiceNumber: string,
  recordId: string,
): void {
  batch.set(doc(db, 'shops', uid, 'invoiceNumbers', invoiceReservationDocId(kind, invoiceNumber)), {
    ownerId: uid,
    branchId,
    kind,
    invoiceNumber: normalizeInvoiceNumberKey(invoiceNumber),
    recordId,
    createdAt: serverTimestamp(),
  });
}

/**
 * Atomically reserve the next plain seq on the shop doc. Two devices can no
 * longer read the same counter and both issue INV-####: the transaction
 * serializes them. Returns null offline/unreachable (caller falls back to a
 * device-tagged number). A reserved seq whose save later fails leaves a gap,
 * never a duplicate.
 */
async function reserveInvoiceSeq(uid: string, kind: InvoiceKind): Promise<number | null> {
  if (!isNetworkOnline()) return null;
  const key = kind === 'sale' ? 'nextSaleSeq' : 'nextPurchaseSeq';
  const shopRef = doc(db, 'shops', uid);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const tx = runTransaction(db, async (transaction) => {
      const snap = await transaction.get(shopRef);
      if (!snap.exists()) throw new Error('shop-missing');
      const current = Math.max(1, Math.floor(Number((snap.data() as ShopProfile)[key]) || 1));
      transaction.update(shopRef, { [key]: current + 1, updatedAt: serverTimestamp() });
      return current;
    });
    tx.catch(() => { /* abandoned by timeout below: at worst a seq gap */ });
    return await Promise.race([
      tx,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 4000); }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Best-effort: move the plain counter past a custom plain number. */
async function advanceCounterPastCustom(uid: string, kind: InvoiceKind, invoiceNumber: string): Promise<void> {
  const seq = parsePlainSeq(kind === 'sale' ? 'INV' : 'PUR', invoiceNumber);
  if (!seq || !isNetworkOnline() || !isMasterOwnerCaller(uid)) return;
  const key = kind === 'sale' ? 'nextSaleSeq' : 'nextPurchaseSeq';
  try {
    await runTransaction(db, async (transaction) => {
      const shopRef = doc(db, 'shops', uid);
      const snap = await transaction.get(shopRef);
      if (!snap.exists()) return;
      const current = Math.max(1, Math.floor(Number((snap.data() as ShopProfile)[key]) || 1));
      if (current <= seq) transaction.update(shopRef, { [key]: seq + 1, updatedAt: serverTimestamp() });
    });
  } catch { /* auto allocation also skips reserved numbers */ }
}

async function allocateAutoInvoiceNumber(uid: string, kind: InvoiceKind, branchId: string): Promise<string> {
  const prefix = kind === 'sale' ? 'INV' : 'PUR';
  for (let attempt = 0; attempt < 10; attempt++) {
    const seq = await reserveInvoiceSeq(uid, kind);
    if (seq === null) break;
    const candidate = formatInvoiceSeq(prefix, seq);
    // A custom number may already hold this plain seq via its reservation.
    try {
      const resSnap = await getDoc(doc(db, 'shops', uid, 'invoiceNumbers', invoiceReservationDocId(kind, candidate)));
      if (resSnap.exists()) continue;
    } catch { /* old rules: reservation unreadable, counter still reserved */ }
    return candidate;
  }
  // Offline (or branch device before new rules publish): unique by
  // construction via branch + persistent device tag + durable device seq.
  return makeOfflineInvoiceNumber(prefix, branchId, getOrCreateDeviceTag(), allocateOfflineSeq(kind));
}

async function commitFirestoreWrite(writePromise: Promise<unknown>): Promise<void> {
  if (!isNetworkOnline()) {
    // Offline: the write stays queued in the persistent cache and syncs on
    // reconnect. Only an immediate rejection is surfaced here.
    let caughtRejection: unknown = null;
    void writePromise.catch((err) => {
      caughtRejection = err;
      // A late rules rejection must stay visible, not vanish: the write
      // already showed locally and would otherwise revert on re-login.
      markSyncError('فيه عملية اترفضت من السحابة وما اتحفظتش. راجع البيانات قبل الخروج من البرنامج.');
    });
    await new Promise((r) => setTimeout(r, 40));
    if (caughtRejection) throw caughtRejection;
    return;
  }
  // Online: wait for the server to actually accept the write. The old 2.5s
  // race reported success while a rules rejection landed afterwards, so the
  // pending write silently rolled back on the next logout/login (closed
  // shift reopened, invoice counter fell back and numbers duplicated).
  await writePromise;
}

function sortMillis(ts?: Timestamp | null): number {
  return ts ? ts.toMillis() : Number.MAX_SAFE_INTEGER;
}

/**
 * Pure/injectable read-only shop loader: reads server then cache, and returns
 * null when absent. Never calls setDoc or any write operation.
 */
export async function loadCloudShopProfileReadOnly<T>(deps: {
  getFromServer: () => Promise<{ exists: boolean; data: () => T | undefined }>;
  getFromCache: () => Promise<{ exists: boolean; data: () => T | undefined }>;
  onError?: (err: unknown) => never;
}): Promise<T | null> {
  let snap: { exists: boolean; data: () => T | undefined };
  try {
    snap = await deps.getFromServer();
  } catch (error) {
    try {
      const cached = await deps.getFromCache();
      if (cached.exists) return cached.data() ?? null;
    } catch { /* fall through to loud failure */ }
    if (deps.onError) deps.onError(error);
    throw error;
  }
  return snap.exists ? (snap.data() ?? null) : null;
}

/**
 * Strictly read-only shop profile lookup. Returns null when the shop document
 * does not exist yet and never creates or modifies any cloud document.
 */
export async function readShopProfileReadOnly(uid: string): Promise<ShopProfile | null> {
  if (isLocalOfflineUid(uid)) {
    return ensureLocalShopProfile();
  }
  const path = `shops/${uid}`;
  const shopRef = doc(db, 'shops', uid);
  return loadCloudShopProfileReadOnly<ShopProfile>({
    getFromServer: async () => {
      const snap = await getDocFromServer(shopRef);
      return { exists: snap.exists(), data: () => snap.data() as ShopProfile | undefined };
    },
    getFromCache: async () => {
      const snap = await getDocFromCache(shopRef);
      return { exists: snap.exists(), data: () => snap.data() as ShopProfile | undefined };
    },
    onError: (error) => handleFirestoreError(error, OperationType.GET, path),
  });
}

export async function ensureShopProfile(uid: string): Promise<ShopProfile> {
  if (isLocalOfflineUid(uid)) {
    return ensureLocalShopProfile();
  }

  const path = `shops/${uid}`;
  const shopRef = doc(db, 'shops', uid);
  // Only a server-confirmed missing document may be created. A slow read
  // falling back to an empty cache used to be treated as "missing" and the
  // setDoc below overwrote the real shop doc, resetting nextSaleSeq to 1
  // (duplicate invoice numbers after re-login). Offline with a cached
  // profile still enters; offline without one fails loud instead of wiping.
  let snap: DocumentSnapshot;
  try {
    snap = await getDocFromServer(shopRef);
  } catch (error) {
    try {
      const cached = await getDocFromCache(shopRef);
      if (cached.exists()) return cached.data() as ShopProfile;
    } catch { /* fall through to loud failure */ }
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (snap!.exists()) {
    return snap!.data() as ShopProfile;
  }

  const initial: Omit<ShopProfile, 'createdAt' | 'updatedAt'> & {
    createdAt: ReturnType<typeof serverTimestamp>;
    updatedAt: ReturnType<typeof serverTimestamp>;
  } = {
    ownerId: uid,
    shopName: 'نشار',
    currency: 'ج.م',
    businessType: 'general',
    phone: '',
    address: '',
    nextSaleSeq: 1,
    nextPurchaseSeq: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await commitFirestoreWrite(setDoc(shopRef, initial));
    try {
      const created = await getDocFromCache(shopRef);
      if (created.exists()) {
        return created.data() as ShopProfile;
      }
    } catch {
      // Fallback to local object if cache hasn't indexed yet
    }
    return {
      ownerId: uid,
      shopName: initial.shopName,
      currency: initial.currency,
      businessType: initial.businessType,
      phone: initial.phone,
      address: initial.address,
      nextSaleSeq: initial.nextSaleSeq,
      nextPurchaseSeq: initial.nextPurchaseSeq,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}


// PIN permission diagnostics (no secrets: booleans/counts/step/code only).
// Console-only: never appended to a customer-visible error message.
export interface StaffPinDiag {
  step: string;
  shopExists?: boolean;
  shopOwnerMatch?: boolean;
  staffExists?: boolean;
  staffKeys?: number;
  permKeys?: number;
  uidMatch?: boolean;
}
export function staffPinDiagSuffix(diag: StaffPinDiag, error: unknown): string {
  const code = (error as { code?: string } | null)?.code || 'unknown';
  console.warn('[staff-pin] diagnostic', {
    step: diag.step, code, shopExists: diag.shopExists,
    shopOwnerMatch: diag.shopOwnerMatch, staffExists: diag.staffExists,
    staffKeys: diag.staffKeys, permKeys: diag.permKeys,
    emailVerified: auth.currentUser?.emailVerified, authUidMatch: diag.uidMatch,
  });
  return '';
}

/**
 * Staff writes are gated in the rules by isShopMasterOwner(shopId), which
 * requires the shops/{uid} master document to exist with ownerId == uid.
 * Startup ensureShopProfile normally creates it, but a restore into a
 * workspace whose master doc is missing (or a startup read that fell back
 * to cache) leaves every staff write denied forever with only a generic
 * permissions message. Verify/repair the master doc right before a staff
 * write: create it (exact rule-compliant shape) only when truly missing;
 * a doc owned by a different account is never taken over.
 */
export async function ensureShopMasterDoc(uid: string, diag: StaffPinDiag = { step: 'shop-master-read' }): Promise<void> {
  diag.uidMatch = auth.currentUser?.uid === uid;
  if (isLocalOfflineUid(uid)) return;
  const shopRef = doc(db, 'shops', uid);
  let snap: DocumentSnapshot;
  try {
    // Server-confirmed only: a cache-miss "missing" must never trigger the
    // setDoc below over the real shop doc (it resets the invoice counter).
    snap = await getDocFromServer(shopRef);
  } catch (error) {
    console.error('[staff-pin] shop master read failed', {
      code: (error as { code?: string } | null)?.code || 'unknown',
    });
    diag.step = 'shop-master-read';
    throw new Error('تعذر التحقق من مستند المحل. تأكد من الإنترنت ومن تسجيل الدخول بحساب Google صاحب المحل، ثم حاول مرة أخرى.' + staffPinDiagSuffix(diag, error));
  }
  diag.shopExists = snap.exists();
  if (snap.exists()) {
    const data = snap.data() as Record<string, unknown>;
    diag.shopOwnerMatch = data.ownerId === uid;
    if (data.ownerId !== uid) {
      console.error('[staff-pin] shop master owner mismatch');
      diag.step = 'shop-master-owner';
      throw new Error('مستند المحل هذا مرتبط بحساب Google مختلف عن الحساب الحالي. سجل الدخول بنفس حساب Google صاحب المحل، ثم حاول مرة أخرى.' + staffPinDiagSuffix(diag, null));
    }
    return;
  }
  console.warn('[staff-pin] shop master doc missing, creating');
  // Plain await (not the 2.5s race): the staff write that follows is
  // denied by the rules until this document actually exists server-side.
  diag.step = 'shop-master-create';
  try {
  await setDoc(shopRef, {
    ownerId: uid,
    shopName: 'نشار',
    currency: 'ج.م',
    businessType: 'general',
    phone: '',
    address: '',
    nextSaleSeq: 1,
    nextPurchaseSeq: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  } catch (error) {
    throw new Error('تعذر إنشاء مستند المحل. تأكد من تسجيل الدخول بحساب Google صاحب المحل، ثم حاول مرة أخرى.' + staffPinDiagSuffix(diag, error));
  }
}

export async function ensureDefaultOwnerAdmin(uid: string): Promise<void> {
  if (isLocalOfflineUid(uid)) {
    ensureLocalDefaultOwnerAdmin();
    return;
  }
  await ensureShopMasterDoc(uid);
  const ref = doc(db, 'shops', uid, 'staff', DEFAULT_OWNER_ADMIN_ID);
  const path = `shops/${uid}/staff/${DEFAULT_OWNER_ADMIN_ID}`;
  try {
    // NEVER overwrite an existing manager: a slow/failed startup read
    // (getDocSmart 2.5s race -> empty cache) used to be treated as
    // "missing", and the setDoc below reset hasPin/pinHash on every
    // entry, forcing mandatory PIN setup again (live 2026-12-18).
    // Only a server-confirmed missing document may be created; any
    // read failure leaves the existing document untouched.
    const snap = await getDocFromServer(ref);
    if (snap.exists()) return;
    await setDoc(ref, {
        ownerId: uid,
        name: 'المدير العام',
        role: 'مدير',
        pinHash: '',
        hasPin: false,
        active: true,
        isOwnerAdmin: true,
        permissions: { ...DEFAULT_ADMIN_PERMISSIONS },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function logAuditEvent(
  uid: string,
  params: {
    actor?: AuditActor;
    action: AuditActionType;
    entityType: AuditEntityType;
    entityId: string;
    entityLabel: string;
    details: string;
    branchId?: string;
  },
): Promise<void> {
  if (isLocalOfflineUid(uid)) {
    logLocalAuditEvent(params);
    return;
  }
  const batch = writeBatch(db);
  addAuditLogToBatch(batch, uid, params);
  try {
    await commitFirestoreWrite(batch.commit());
  } catch {
    // Non-blocking audit write
  }
}

const UNIT_ALIASES: Record<string, FishUnit> = {
  'كيلو': 'كجم', 'كغ': 'كجم', 'kg': 'كجم', 'جرام': 'جم', 'غرام': 'جم', 'g': 'جم',
  'حبة': 'قطعة', 'حبات': 'قطعة', 'عدد': 'قطعة', 'pcs': 'قطعة',
};

export function validUnitOrDefault(unit: unknown): FishUnit {
  if (FISH_UNITS.includes(unit as FishUnit)) return unit as FishUnit;
  return UNIT_ALIASES[String(unit || '').trim().toLowerCase()] || 'قطعة';
}

const clampNum = (v: unknown, max: number) => Math.max(0, Math.min(max, Number(v) || 0));

/**
 * Full sanitized item document for stock writes. A stock-only update is
 * denied when the stored item carries legacy fields/values today's rules
 * reject (e.g. unit 'كيلو'), which failed every invoice save for the owner
 * after the local→cloud upload. Replacing with a fully valid document
 * self-heals the item; createdAt is preserved (rules require equality).
 * Returns null when createdAt is not a Timestamp (caller falls back to a
 * partial update, which the legacy rules branch accepts).
 */
export function sanitizedItemDoc(
  item: FishItem, uid: string, stockQty: number, buyPrice?: number,
): Record<string, unknown> | null {
  if (!(item.createdAt instanceof Timestamp)) return null;
  const doc: Record<string, unknown> = {
    ownerId: uid,
    name: clampStr(String(item.name || 'صنف'), 100) || 'صنف',
    category: clampStr(String(item.category || 'عام'), 40) || 'عام',
    unit: validUnitOrDefault(item.unit),
    buyPrice: clampNum(buyPrice !== undefined ? buyPrice : item.buyPrice, 1_000_000),
    sellPrice: clampNum(item.sellPrice, 1_000_000),
    stockQty: clampNum(stockQty, 1_000_000),
    minStock: clampNum(item.minStock, 100_000),
    active: item.active !== false,
    createdAt: item.createdAt,
    updatedAt: serverTimestamp(),
  };
  if (item.openingStock !== undefined) doc.openingStock = clampNum(item.openingStock, 1_000_000);
  if (typeof item.imageUrl === 'string' && item.imageUrl.length <= 45000) doc.imageUrl = item.imageUrl;
  if (typeof item.barcode === 'string') doc.barcode = item.barcode.slice(0, 64);
  if (item.isDemo !== undefined) doc.isDemo = Boolean(item.isDemo);
  if (item.itemKind && ['عادي', 'طبق بيع', 'خام ومخزون'].includes(item.itemKind)) doc.itemKind = item.itemKind;
  if (item.taxExempt !== undefined) doc.taxExempt = Boolean(item.taxExempt);
  if (item.showInMenu !== undefined) doc.showInMenu = Boolean(item.showInMenu);
  if (item.offerPrice !== undefined) doc.offerPrice = clampNum(item.offerPrice, 1_000_000);
  if (typeof item.offerStartsAt === 'string') doc.offerStartsAt = /^\d{4}-\d{2}-\d{2}$/.test(item.offerStartsAt) ? item.offerStartsAt : '';
  if (typeof item.offerEndsAt === 'string') doc.offerEndsAt = /^\d{4}-\d{2}-\d{2}$/.test(item.offerEndsAt) ? item.offerEndsAt : '';
  if (item.businessType && ['seafood', 'meat', 'poultry', 'grills', 'general', 'cafe'].includes(item.businessType)) {
    doc.businessType = item.businessType;
  }
  return doc;
}

/**
 * Full sanitized shop profile for counter bumps, same self-healing reason
 * as sanitizedItemDoc: a counter-only update is denied when the stored
 * profile carries legacy fields/values (or a non-integer other counter).
 */
export function sanitizedShopDoc(
  shop: ShopProfile, uid: string, counters: { nextSaleSeq?: number; nextPurchaseSeq?: number },
): Record<string, unknown> | null {
  if (!(shop.createdAt instanceof Timestamp)) return null;
  const seq = (v: unknown) => Math.max(1, Math.min(10_000_000, Math.floor(Number(v) || 1)));
  const doc: Record<string, unknown> = {
    ownerId: uid,
    shopName: clampStr(String(shop.shopName || 'نشار'), 100) || 'نشار',
    currency: clampStr(String(shop.currency || 'ج.م'), 12) || 'ج.م',
    phone: clampStr(String(shop.phone || ''), 30),
    address: clampStr(String(shop.address || ''), 150),
    nextSaleSeq: seq(counters.nextSaleSeq !== undefined ? counters.nextSaleSeq : shop.nextSaleSeq),
    nextPurchaseSeq: seq(counters.nextPurchaseSeq !== undefined ? counters.nextPurchaseSeq : shop.nextPurchaseSeq),
    createdAt: shop.createdAt,
    updatedAt: serverTimestamp(),
  };
  if (Number.isInteger(shop.idleLockMinutes) && shop.idleLockMinutes! >= 1 && shop.idleLockMinutes! <= 120) {
    doc.idleLockMinutes = shop.idleLockMinutes;
  }
  if (shop.onboardingCompleted !== undefined) doc.onboardingCompleted = Boolean(shop.onboardingCompleted);
  if (shop.market && ['EG', 'SA', 'OTHER'].includes(shop.market)) doc.market = shop.market;
  if (shop.businessType && ['seafood', 'meat', 'poultry', 'grills', 'general', 'cafe'].includes(shop.businessType)) {
    doc.businessType = shop.businessType;
  }
  if (shop.taxEnabled !== undefined) doc.taxEnabled = Boolean(shop.taxEnabled);
  if (typeof shop.taxRate === 'number' && Number.isFinite(shop.taxRate)) doc.taxRate = clampNum(shop.taxRate, 50);
  if (shop.taxInclusive !== undefined) doc.taxInclusive = Boolean(shop.taxInclusive);
  if (typeof shop.taxRegistrationNumber === 'string') doc.taxRegistrationNumber = shop.taxRegistrationNumber.slice(0, 40);
  if (shop.marketTaxNumbers && typeof shop.marketTaxNumbers === 'object') {
    const m: Record<string, string> = {};
    for (const k of ['EG', 'SA', 'OTHER'] as const) {
      const v = shop.marketTaxNumbers[k];
      if (typeof v === 'string') m[k] = v.slice(0, 40);
    }
    if (Object.keys(m).length) doc.marketTaxNumbers = m;
  }
  if (typeof shop.foodCostAlertPercent === 'number' && shop.foodCostAlertPercent >= 1 && shop.foodCostAlertPercent <= 100) {
    doc.foodCostAlertPercent = shop.foodCostAlertPercent;
  }
  if (shop.foodCostMethod && ['lastPurchase', 'weightedAvg'].includes(shop.foodCostMethod)) doc.foodCostMethod = shop.foodCostMethod;
  if (shop.requireOpenShift !== undefined) doc.requireOpenShift = Boolean(shop.requireOpenShift);
  if (typeof shop.maxDiscountWithoutPin === 'number' && Number.isFinite(shop.maxDiscountWithoutPin)) {
    doc.maxDiscountWithoutPin = clampNum(shop.maxDiscountWithoutPin, 100);
  }
  if (shop.printPaperSize && ['80mm', '58mm', 'a4'].includes(shop.printPaperSize)) doc.printPaperSize = shop.printPaperSize;
  if (sanitizeShopLogoUrl(shop.logoUrl)) doc.logoUrl = shop.logoUrl;
  if (shop.showKitchenPreview !== undefined) doc.showKitchenPreview = Boolean(shop.showKitchenPreview);
  if (shop.showMenuQrOnInvoice !== undefined) doc.showMenuQrOnInvoice = Boolean(shop.showMenuQrOnInvoice);
  if (shop.invoiceFooterMessage !== undefined) doc.invoiceFooterMessage = sanitizeInvoiceFooterMessage(shop.invoiceFooterMessage);
  if (shop.supportPhone !== undefined) doc.supportPhone = sanitizeSupportPhone(shop.supportPhone, shop.market);
  if (Array.isArray(shop.deliveryPlatforms)) doc.deliveryPlatforms = sanitizeDeliveryPlatforms(shop.deliveryPlatforms).slice(0, 20);
  if (shop.etaEnabled !== undefined) doc.etaEnabled = Boolean(shop.etaEnabled);
  if (shop.etaEnvironment && ['preprod', 'prod'].includes(shop.etaEnvironment)) doc.etaEnvironment = shop.etaEnvironment;
  const etaStr = (k: keyof ShopProfile, max: number) => {
    const v = shop[k];
    if (typeof v === 'string') doc[k] = v.slice(0, max);
  };
  etaStr('etaActivityCode', 20); etaStr('etaBranchId', 20); etaStr('etaDefaultItemCode', 64);
  etaStr('etaIssuerGovernorate', 60); etaStr('etaIssuerRegionCity', 60);
  etaStr('etaIssuerStreet', 120); etaStr('etaIssuerBuildingNumber', 30);
  if (shop.etaDocumentTypeVersion && ['0.9', '1.0'].includes(shop.etaDocumentTypeVersion)) doc.etaDocumentTypeVersion = shop.etaDocumentTypeVersion;
  if (shop.etaDefaultItemType && ['EGS', 'GS1'].includes(shop.etaDefaultItemType)) doc.etaDefaultItemType = shop.etaDefaultItemType;
  return doc;
}

function isMasterOwnerCaller(uid: string): boolean {
  return Boolean(!auth.currentUser || auth.currentUser.uid === uid);
}

function addAuditLogToBatch(
  batch: ReturnType<typeof writeBatch>,
  uid: string,
  params: {
    actor?: AuditActor;
    action: AuditActionType;
    entityType: AuditEntityType;
    entityId: string;
    entityLabel: string;
    details: string;
    branchId?: string;
  },
): void {
  const audId = generateId('aud');
  const activeSelection = getActiveWriteBranchSelection();
  const cleanBranchId =
    params.branchId && isConcreteBranchId(params.branchId)
      ? params.branchId
      : isConcreteBranchId(activeSelection)
        ? activeSelection
        : MAIN_BRANCH_ID;
  batch.set(doc(db, 'shops', uid, 'auditLogs', audId), {
    ownerId: uid,
    branchId: cleanBranchId,
    actorId: clampStr(params.actor?.id || 'owner', 128) || 'owner',
    actorName: clampStr(params.actor?.name || 'المدير العام', SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام',
    actorRole: clampStr(params.actor?.role || 'مدير', 30) || 'مدير',
    action: params.action,
    entityType: params.entityType,
    entityId: clampStr(params.entityId || '', 128),
    entityLabel: clampStr(params.entityLabel || 'سجل', SCHEMA_LIMITS.AUDIT_LABEL_MAX) || 'سجل',
    details: clampStr(params.details || params.action, SCHEMA_LIMITS.AUDIT_DETAILS_MAX) || params.action,
    eventDate: todayDateStr(),
    createdAt: serverTimestamp(),
  });
}

async function resolveShopCurrency(uid: string): Promise<string> {
  try {
    const snap = await getDocSmart(doc(db, 'shops', uid));
    if (snap.exists()) {
      const cur = clampStr(
        String((snap.data() as Partial<ShopProfile>).currency || ''),
        SCHEMA_LIMITS.CURRENCY_MAX,
      );
      if (cur) return cur;
    }
  } catch {
    // Fall back to default currency
  }
  return 'ج.م';
}

export async function backfillLegacyInvoiceCurrencies(
  uid: string,
  shopSnapshot?: ShopIdentitySnapshot | null,
): Promise<{ updated: number; completed: boolean }> {
  const fallbackCurrency = (shopSnapshot?.currency || '').trim() || 'ج.م';
  const fallbackMarket = shopSnapshot?.market;

  if (isLocalOfflineUid(uid)) {
    const updated = backfillLocalLegacyInvoiceCurrencies(shopSnapshot);
    return { updated, completed: true };
  }

  try {
    const [salesSnap, purchasesSnap, treasurySnap] = await Promise.all([
      getDocs(query(collection(db, 'shops', uid, 'sales'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'shops', uid, 'purchases'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'shops', uid, 'treasury'), where('ownerId', '==', uid))),
    ]);

    const pending: { ref: DocumentReference; data: Record<string, unknown> }[] = [];
    const saleCurrencyMap = new Map<string, string>();
    const purchaseCurrencyMap = new Map<string, string>();
    const fallbackMarketCode: MarketCode =
      fallbackMarket || (fallbackCurrency === 'ر.س' ? 'SA' : 'EG');
    const knownTaxByMarket = collectMarketTaxNumbersFromSales(
      salesSnap.docs.map((d) => d.data() as Partial<SaleInvoice>),
      fallbackMarketCode,
    );

    for (const d of salesSnap.docs) {
      const inv = d.data() as Partial<SaleInvoice>;
      const snap = inferLegacyInvoiceSnapshot(inv, fallbackCurrency, fallbackMarket);
      const resolvedCur = snap
        ? clampStr(snap.currency, SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م'
        : clampStr(inv.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) || fallbackCurrency;
      const resolvedMkt = snap?.market && !inv.market ? snap.market : inv.market;
      saleCurrencyMap.set(d.id, resolvedCur);

      const sellerPatch = inferLegacySellerSnapshot(
        inv,
        shopSnapshot,
        resolvedCur,
        resolvedMkt,
        knownTaxByMarket,
      );
      if (!snap && !sellerPatch) continue;

      const data: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (snap) {
        data.currency = resolvedCur;
        if (snap.market && !inv.market) data.market = snap.market;
      }
      if (sellerPatch) {
        if (sellerPatch.sellerName !== undefined) {
          data.sellerName = clampStr(sellerPatch.sellerName, SCHEMA_LIMITS.SHOP_NAME_MAX);
        }
        if (sellerPatch.sellerPhone !== undefined) {
          data.sellerPhone = clampStr(sellerPatch.sellerPhone, SCHEMA_LIMITS.PHONE_MAX);
        }
        if (sellerPatch.sellerAddress !== undefined) {
          data.sellerAddress = clampStr(sellerPatch.sellerAddress, SCHEMA_LIMITS.ADDRESS_MAX);
        }
        if (sellerPatch.sellerTaxNumber !== undefined) {
          data.sellerTaxNumber = clampStr(sellerPatch.sellerTaxNumber, SCHEMA_LIMITS.TAX_REG_MAX);
        }
      }
      pending.push({ ref: d.ref, data });
    }

    for (const d of purchasesSnap.docs) {
      const inv = d.data() as Partial<PurchaseInvoice>;
      const snap = inferLegacyInvoiceSnapshot(inv, fallbackCurrency, fallbackMarket);
      const resolvedCur = snap
        ? clampStr(snap.currency, SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م'
        : clampStr(inv.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) || fallbackCurrency;
      purchaseCurrencyMap.set(d.id, resolvedCur);
      if (!snap) continue;
      pending.push({
        ref: d.ref,
        data: {
          currency: resolvedCur,
          ...(snap.market && !inv.market ? { market: snap.market } : {}),
          updatedAt: serverTimestamp(),
        },
      });
    }

    for (const d of treasurySnap.docs) {
      const tx = d.data() as Partial<TreasuryTransaction>;
      if (typeof tx.currency === 'string' && tx.currency.trim().length > 0) continue;
      const txCur =
        clampStr(
          resolveTreasuryCurrency(tx, saleCurrencyMap, purchaseCurrencyMap, fallbackCurrency),
          SCHEMA_LIMITS.CURRENCY_MAX,
        ) || 'ج.م';
      pending.push({
        ref: d.ref,
        data: { currency: txCur },
      });
    }

    if (pending.length === 0) {
      return { updated: 0, completed: isNetworkOnline() };
    }

    let updated = 0;
    let allSucceeded = true;
    const CHUNK_SIZE = 400;

    for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
      const chunk = pending.slice(i, i + CHUNK_SIZE);
      try {
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.update(op.ref, op.data);
        }
        await commitFirestoreWrite(batch.commit());
        updated += chunk.length;
      } catch {
        for (const op of chunk) {
          try {
            await commitFirestoreWrite(updateDoc(op.ref, op.data));
            updated += 1;
          } catch {
            allSucceeded = false;
          }
        }
      }
    }

    return { updated, completed: allSucceeded && isNetworkOnline() };
  } catch {
    return { updated: 0, completed: false };
  }
}

export async function updateShopProfile(
  uid: string,
  updates: {
    shopName?: string;
    currency?: string;
    phone?: string;
    address?: string;
    idleLockMinutes?: number;
    onboardingCompleted?: boolean;
    market?: MarketCode;
    businessType?: BusinessType;
    taxEnabled?: boolean;
    taxRate?: number;
    taxInclusive?: boolean;
    taxRegistrationNumber?: string;
    marketTaxNumbers?: Partial<Record<MarketCode, string>>;
    foodCostAlertPercent?: number;
    foodCostMethod?: FoodCostMethod;
    requireOpenShift?: boolean;
    maxDiscountWithoutPin?: number;
    printPaperSize?: PrintPaperSize;
    logoUrl?: string;
    showKitchenPreview?: boolean;
    showMenuQrOnInvoice?: boolean;
    invoiceFooterMessage?: string;
    supportPhone?: string;
    deliveryPlatforms?: DeliveryPlatform[];
    etaEnabled?: boolean;
    etaEnvironment?: 'preprod' | 'prod';
    etaActivityCode?: string;
    etaBranchId?: string;
    etaDocumentTypeVersion?: '0.9' | '1.0';
    etaDefaultItemType?: 'EGS' | 'GS1';
    etaDefaultItemCode?: string;
    etaIssuerGovernorate?: string;
    etaIssuerRegionCity?: string;
    etaIssuerStreet?: string;
    etaIssuerBuildingNumber?: string;
  },
  actor?: AuditActor,
  options?: { skipAudit?: boolean },
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    updateLocalShopProfile(updates, actor, options);
    return;
  }

  const path = `shops/${uid}`;
  // Device-first: name/logo survive reopen + print even if published
  // Firestore rules reject the cloud write (e.g. predate logoUrl).
  if (
    updates.shopName !== undefined ||
    updates.logoUrl !== undefined ||
    updates.phone !== undefined ||
    updates.address !== undefined ||
    updates.invoiceFooterMessage !== undefined ||
    updates.supportPhone !== undefined
  ) {
    let identityBaseline: Partial<Record<string, string | null>> | undefined;
    try {
      const snap = await getDocSmart(doc(db, 'shops', uid));
      if (snap.exists()) {
        const cur = snap.data() as unknown as Record<string, unknown>;
        identityBaseline = Object.fromEntries(
          ['shopName', 'logoUrl', 'phone', 'address', 'invoiceFooterMessage', 'supportPhone']
            .map((k) => [k, typeof cur[k] === 'string' ? cur[k] : null]),
        );
      }
    } catch { /* no baseline: first-sighting newer-server rule applies */ }
    saveShopIdentityOverride(uid, {
      ...(updates.shopName !== undefined
        ? { shopName: clampStr(updates.shopName, SCHEMA_LIMITS.SHOP_NAME_MAX) || 'نشار' }
        : {}),
      ...(updates.logoUrl !== undefined ? { logoUrl: updates.logoUrl } : {}),
      ...(updates.phone !== undefined
        ? { phone: clampStr(updates.phone, SCHEMA_LIMITS.PHONE_MAX) }
        : {}),
      ...(updates.address !== undefined
        ? { address: clampStr(updates.address, SCHEMA_LIMITS.ADDRESS_MAX) }
        : {}),
      ...(updates.invoiceFooterMessage !== undefined
        ? { invoiceFooterMessage: sanitizeInvoiceFooterMessage(updates.invoiceFooterMessage) }
        : {}),
      ...(updates.supportPhone !== undefined
        ? { supportPhone: sanitizeSupportPhone(updates.supportPhone, updates.market) }
        : {}),
    }, identityBaseline);
  }
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.shopName !== undefined) {
    patch.shopName = clampStr(updates.shopName, SCHEMA_LIMITS.SHOP_NAME_MAX) || 'نشار';
  }
  if (updates.currency !== undefined) {
    patch.currency = clampStr(updates.currency, SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
  }
  if (updates.phone !== undefined) patch.phone = clampStr(updates.phone, SCHEMA_LIMITS.PHONE_MAX);
  if (updates.address !== undefined) patch.address = clampStr(updates.address, SCHEMA_LIMITS.ADDRESS_MAX);
  if (updates.idleLockMinutes !== undefined) {
    patch.idleLockMinutes = Math.max(1, Math.min(120, Math.round(Number(updates.idleLockMinutes) || 5)));
  }
  if (updates.onboardingCompleted !== undefined) {
    patch.onboardingCompleted = Boolean(updates.onboardingCompleted);
  }
  if (updates.market !== undefined) patch.market = updates.market;
  if (isValidBusinessType(updates.businessType)) patch.businessType = updates.businessType;
  if (updates.taxEnabled !== undefined) patch.taxEnabled = Boolean(updates.taxEnabled);
  if (updates.taxRate !== undefined) {
    patch.taxRate = roundMoney(Math.max(0, Math.min(50, Number(updates.taxRate) || 0)));
  }
  if (updates.taxInclusive !== undefined) patch.taxInclusive = Boolean(updates.taxInclusive);
  if (updates.taxRegistrationNumber !== undefined) {
    patch.taxRegistrationNumber = clampStr(updates.taxRegistrationNumber, SCHEMA_LIMITS.TAX_REG_MAX);
  }
  if (updates.foodCostAlertPercent !== undefined) {
    patch.foodCostAlertPercent = roundMoney(
      Math.max(1, Math.min(100, Number(updates.foodCostAlertPercent) || 35)),
    );
  }
  if (updates.foodCostMethod !== undefined) patch.foodCostMethod = updates.foodCostMethod;
  if (updates.requireOpenShift !== undefined) patch.requireOpenShift = Boolean(updates.requireOpenShift);
  if (updates.maxDiscountWithoutPin !== undefined) {
    patch.maxDiscountWithoutPin = roundMoney(
      Math.max(0, Math.min(100, Number(updates.maxDiscountWithoutPin) || 0)),
    );
  }
  if (
    updates.printPaperSize === '80mm' ||
    updates.printPaperSize === '58mm' ||
    updates.printPaperSize === 'a4'
  ) {
    patch.printPaperSize = updates.printPaperSize;
  }
  // Logo is written separately below: if published Firestore rules predate
  // logoUrl, its rejection must not roll back the whole settings save
  // (shop name included) — that made name+logo look erased on reopen.
  const logoPatch = updates.logoUrl !== undefined ? sanitizeShopLogoUrl(updates.logoUrl) : undefined;
  if (updates.showKitchenPreview !== undefined) {
    patch.showKitchenPreview = Boolean(updates.showKitchenPreview);
  }
  // Written separately below like logoUrl: older published rules reject
  // the new field and must not roll back the whole settings save.
  const menuQrPatch = updates.showMenuQrOnInvoice !== undefined ? Boolean(updates.showMenuQrOnInvoice) : undefined;
  const footerMessagePatch = updates.invoiceFooterMessage !== undefined ? sanitizeInvoiceFooterMessage(updates.invoiceFooterMessage) : undefined;
  const supportPhonePatch = updates.supportPhone !== undefined ? sanitizeSupportPhone(updates.supportPhone, updates.market) : undefined;
  if (updates.deliveryPlatforms !== undefined) {
    patch.deliveryPlatforms = sanitizeDeliveryPlatforms(updates.deliveryPlatforms);
  }
  if (updates.etaEnabled !== undefined) patch.etaEnabled = Boolean(updates.etaEnabled);
  if (updates.etaEnvironment === 'preprod' || updates.etaEnvironment === 'prod') {
    patch.etaEnvironment = updates.etaEnvironment;
  }
  if (updates.etaActivityCode !== undefined) patch.etaActivityCode = clampStr(updates.etaActivityCode, 20);
  if (updates.etaBranchId !== undefined) patch.etaBranchId = clampStr(updates.etaBranchId, 20);
  if (updates.etaDocumentTypeVersion === '0.9' || updates.etaDocumentTypeVersion === '1.0') {
    patch.etaDocumentTypeVersion = updates.etaDocumentTypeVersion;
  }
  if (updates.etaDefaultItemType === 'EGS' || updates.etaDefaultItemType === 'GS1') {
    patch.etaDefaultItemType = updates.etaDefaultItemType;
  }
  if (updates.etaDefaultItemCode !== undefined) patch.etaDefaultItemCode = clampStr(updates.etaDefaultItemCode, 64);
  if (updates.etaIssuerGovernorate !== undefined) patch.etaIssuerGovernorate = clampStr(updates.etaIssuerGovernorate, 60);
  if (updates.etaIssuerRegionCity !== undefined) patch.etaIssuerRegionCity = clampStr(updates.etaIssuerRegionCity, 60);
  if (updates.etaIssuerStreet !== undefined) patch.etaIssuerStreet = clampStr(updates.etaIssuerStreet, 120);
  if (updates.etaIssuerBuildingNumber !== undefined) patch.etaIssuerBuildingNumber = clampStr(updates.etaIssuerBuildingNumber, 30);

  try {
    let postBackfillShop: ShopProfile | null = null;
    if (
      updates.currency !== undefined ||
      updates.market !== undefined ||
      updates.shopName !== undefined ||
      updates.phone !== undefined ||
      updates.address !== undefined ||
      updates.taxRegistrationNumber !== undefined ||
      updates.marketTaxNumbers !== undefined
    ) {
      const currentSnap = await getDocSmart(doc(db, 'shops', uid));
      const currentShop = currentSnap.exists() ? (currentSnap.data() as ShopProfile) : null;
      if (currentShop) {
        const prevMarket: MarketCode =
          currentShop.market || (currentShop.currency === 'ر.س' ? 'SA' : 'EG');
        const nextCurrency = (patch.currency as string | undefined) ?? currentShop.currency;
        const nextMarket: MarketCode =
          (patch.market as MarketCode | undefined) ||
          (currentShop.market && patch.currency === undefined
            ? currentShop.market
            : nextCurrency === 'ر.س'
              ? 'SA'
              : nextCurrency === 'ج.م'
                ? 'EG'
                : prevMarket);
        if (
          updates.taxRegistrationNumber !== undefined ||
          updates.marketTaxNumbers !== undefined ||
          updates.market !== undefined
        ) {
          const merged = sanitizeMarketTaxNumbers(
            currentShop.marketTaxNumbers,
            SCHEMA_LIMITS.TAX_REG_MAX,
          );
          const prevReg = (currentShop.taxRegistrationNumber || '')
            .trim()
            .slice(0, SCHEMA_LIMITS.TAX_REG_MAX);
          if (prevReg && !merged[prevMarket]) {
            merged[prevMarket] = prevReg;
          }
          if (updates.marketTaxNumbers !== undefined) {
            const incomingMap = sanitizeMarketTaxNumbers(
              updates.marketTaxNumbers,
              SCHEMA_LIMITS.TAX_REG_MAX,
            );
            for (const code of ['EG', 'SA', 'OTHER'] as const) {
              if (incomingMap[code]) {
                merged[code] = incomingMap[code];
              } else if (Object.prototype.hasOwnProperty.call(updates.marketTaxNumbers, code)) {
                delete merged[code];
              }
            }
          }
          if (patch.taxRegistrationNumber !== undefined) {
            const nextReg = String(patch.taxRegistrationNumber)
              .trim()
              .slice(0, SCHEMA_LIMITS.TAX_REG_MAX);
            if (nextReg) {
              merged[nextMarket] = nextReg;
            } else {
              delete merged[nextMarket];
            }
          }
          patch.marketTaxNumbers = merged;
        }
        const prevSanitizedMap = sanitizeMarketTaxNumbers(
          currentShop.marketTaxNumbers,
          SCHEMA_LIMITS.TAX_REG_MAX,
        );
        const identityChanged =
          (patch.currency !== undefined && patch.currency !== currentShop.currency) ||
          (patch.market !== undefined && patch.market !== currentShop.market) ||
          (patch.shopName !== undefined && patch.shopName !== currentShop.shopName) ||
          (patch.phone !== undefined && patch.phone !== (currentShop.phone || '')) ||
          (patch.address !== undefined && patch.address !== (currentShop.address || '')) ||
          (patch.taxRegistrationNumber !== undefined &&
            patch.taxRegistrationNumber !== (currentShop.taxRegistrationNumber || '')) ||
          (patch.marketTaxNumbers !== undefined &&
            JSON.stringify(patch.marketTaxNumbers) !== JSON.stringify(prevSanitizedMap));
        if (identityChanged) {
          await backfillLegacyInvoiceCurrencies(uid, currentShop);
          const nextTaxReg =
            patch.taxRegistrationNumber !== undefined
              ? String(patch.taxRegistrationNumber)
              : currentShop.taxRegistrationNumber || '';
          const nextMarketMap =
            (patch.marketTaxNumbers as Partial<Record<MarketCode, string>> | undefined) ??
            currentShop.marketTaxNumbers;
          if (nextTaxReg.trim() || Object.keys(nextMarketMap || {}).length > 0) {
            postBackfillShop = {
              ...currentShop,
              ...(patch.shopName !== undefined ? { shopName: String(patch.shopName) } : {}),
              currency: nextCurrency,
              market: nextMarket,
              ...(patch.phone !== undefined ? { phone: String(patch.phone) } : {}),
              ...(patch.address !== undefined ? { address: String(patch.address) } : {}),
              taxRegistrationNumber: nextTaxReg,
              marketTaxNumbers: nextMarketMap,
            };
          }
        }
      }
    }

    // Offline writes only queue locally; the cloud has not accepted
    // anything yet, so the identity override must stay until a later
    // online save (or the cloud profile matching it) proves acceptance.
    const queuedOffline = !isNetworkOnline();
    const acceptedIdentity: ShopIdentityFields = {};
    if (!queuedOffline) {
      if (patch.shopName !== undefined) acceptedIdentity.shopName = String(patch.shopName);
      if (patch.phone !== undefined) acceptedIdentity.phone = String(patch.phone);
      if (patch.address !== undefined) acceptedIdentity.address = String(patch.address);
    }
    const batch = writeBatch(db);
    batch.update(doc(db, 'shops', uid), patch);
    if (!options?.skipAudit) {
      addAuditLogToBatch(batch, uid, {
        actor,
        action: 'تعديل',
        entityType: 'النظام',
        entityId: uid,
        entityLabel: String(patch.shopName || 'إعدادات المحل'),
        details: `تعديل إعدادات المحل${patch.currency ? ` · العملة: ${patch.currency}` : ''}`,
      });
    }
    await commitFirestoreWrite(batch.commit());
    if (logoPatch !== undefined) {
      try {
        await commitFirestoreWrite(updateDoc(doc(db, 'shops', uid), { logoUrl: logoPatch, updatedAt: serverTimestamp() }));
        if (!queuedOffline) acceptedIdentity.logoUrl = logoPatch;
      } catch {
        throw new Error('تم حفظ اسم المحل والإعدادات، لكن تعذّر حفظ الشعار سحابيًا. انشر ملف قواعد Firestore المحدّث ثم أعد إضافة الشعار وحفظه.');
      }
    }
    if (menuQrPatch !== undefined) {
      try {
        await commitFirestoreWrite(updateDoc(doc(db, 'shops', uid), { showMenuQrOnInvoice: menuQrPatch, updatedAt: serverTimestamp() }));
      } catch {
        throw new Error('تم حفظ الإعدادات، لكن تعذّر حفظ خيار رمز QR للمنيو سحابيًا. انشر ملف قواعد Firestore المحدّث ثم أعد الحفظ.');
      }
    }
    if (footerMessagePatch !== undefined) {
      try {
        await commitFirestoreWrite(updateDoc(doc(db, 'shops', uid), { invoiceFooterMessage: footerMessagePatch, updatedAt: serverTimestamp() }));
        if (!queuedOffline) acceptedIdentity.invoiceFooterMessage = footerMessagePatch;
      } catch {
        throw new Error('تم حفظ الإعدادات ورسالة التذييل على هذا الجهاز، لكن تعذّر حفظ الرسالة سحابيًا. انشر ملف قواعد Firestore المحدّث ثم أعد الحفظ.');
      }
    }
    if (supportPhonePatch !== undefined) {
      try {
        await commitFirestoreWrite(updateDoc(doc(db, 'shops', uid), { supportPhone: supportPhonePatch, updatedAt: serverTimestamp() }));
        if (!queuedOffline) acceptedIdentity.supportPhone = supportPhonePatch;
      } catch {
        throw new Error('تم حفظ الإعدادات ورقم التواصل / الدعم على هذا الجهاز، لكن تعذّر حفظ الرقم سحابيًا. انشر ملف قواعد Firestore المحدّث ثم أعد الحفظ.');
      }
    }
    // Clear only identity fields this save actually got accepted by
    // the cloud; other override fields (e.g. a logo rejected earlier)
    // and unrelated saves must not wipe them.
    if (Object.keys(acceptedIdentity).length > 0) {
      clearShopIdentityOverrideFields(uid, acceptedIdentity);
    }
    if (postBackfillShop) {
      await backfillLegacyInvoiceCurrencies(uid, postBackfillShop);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeShopProfile(
  uid: string,
  onData: (profile: ShopProfile | null) => void,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalShopProfile(onData);
  }

  const path = `shops/${uid}`;
  const shopRef = doc(db, 'shops', uid);
  let lastShop: ShopProfile | null = null;
  const onIdentity = (e: Event) => {
    if ((e as CustomEvent).detail === uid && lastShop) {
      onData(mergeShopIdentityOverride(uid, lastShop));
    }
  };
  window.addEventListener('marsaa-shop-identity', onIdentity);
  const unsub = onSnapshot(
    shopRef,
    { includeMetadataChanges: true },
    (snap) => {
      reportPendingWrites('shop:profile', snap.metadata.hasPendingWrites ? 1 : 0);
      lastShop = snap.exists() ? (snap.data() as ShopProfile) : null;
      onData(mergeShopIdentityOverride(uid, lastShop));
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    },
  );
  return () => {
    window.removeEventListener('marsaa-shop-identity', onIdentity);
    unsub();
    reportPendingWrites('shop:profile', 0);
  };
}

export function subscribeItems(
  uid: string,
  onData: (items: FishItem[]) => void,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalItems(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'items', cap: 500, labelAr: 'الأصناف',
    orderField: 'name', orderDir: 'asc', pendingKey: 'shop:items',
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<FishItem, 'id'>), id: r.id }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      onData(list);
    },
  });
}

export function subscribeParties(
  uid: string,
  onData: (parties: PartyAccount[]) => void,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalParties(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'parties', cap: 500, labelAr: 'العملاء/الموردون',
    orderField: 'name', orderDir: 'asc', pendingKey: 'shop:parties',
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<PartyAccount, 'id'>), id: r.id }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      onData(list);
    },
  });
}

export function subscribeStocktakes(
  uid: string,
  onData: (records: StocktakeRecord[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalStocktakes(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'stocktakes', cap: 300, labelAr: 'الجرد',
    orderField: 'createdAt', orderDir: 'desc', pendingKey: 'shop:stocktakes',
    branchIdFilter,
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<StocktakeRecord, 'id'>), id: r.id }))
        .sort((a, b) => sortMillis(b.createdAt) - sortMillis(a.createdAt));
      onData(list);
    },
  });
}

export function subscribeSales(
  uid: string,
  onData: (sales: SaleInvoice[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalSales(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'sales', cap: 1000, labelAr: 'المبيعات',
    orderField: 'createdAt', orderDir: 'desc', pendingKey: 'shop:sales',
    branchIdFilter,
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<SaleInvoice, 'id'>), id: r.id }))
        .sort((a, b) => sortMillis(b.createdAt) - sortMillis(a.createdAt));
      onData(list);
    },
  });
}

export function subscribePurchases(
  uid: string,
  onData: (purchases: PurchaseInvoice[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalPurchases(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'purchases', cap: 1000, labelAr: 'المشتريات',
    orderField: 'createdAt', orderDir: 'desc', pendingKey: 'shop:purchases',
    branchIdFilter,
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<PurchaseInvoice, 'id'>), id: r.id }))
        .sort((a, b) => sortMillis(b.createdAt) - sortMillis(a.createdAt));
      onData(list);
    },
  });
}

export function subscribeTreasury(
  uid: string,
  onData: (txs: TreasuryTransaction[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalTreasury(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'treasury', cap: 1500, labelAr: 'الخزينة',
    orderField: 'createdAt', orderDir: 'desc', pendingKey: 'shop:treasury',
    branchIdFilter,
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<TreasuryTransaction, 'id'>), id: r.id }))
        .sort((a, b) => sortMillis(b.createdAt) - sortMillis(a.createdAt));
      onData(list);
    },
  });
}

export function subscribeCheques(
  uid: string,
  onData: (cheques: ChequeRecord[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalCheques(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'cheques', cap: 1000, labelAr: 'الشيكات',
    orderField: 'createdAt', orderDir: 'desc', pendingKey: 'shop:cheques',
    branchIdFilter,
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<ChequeRecord, 'id'>), id: r.id }))
        .sort((a, b) => sortMillis(b.createdAt) - sortMillis(a.createdAt));
      onData(list);
    },
  });
}

export function subscribeStaff(
  uid: string,
  onData: (staff: StaffUser[]) => void,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalStaff(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'staff', cap: 100, labelAr: 'المستخدمون',
    orderField: 'name', orderDir: 'asc', pendingKey: 'shop:staff',
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<StaffUser, 'id'>), id: r.id }))
        .sort((a, b) => {
          if (a.isOwnerAdmin !== b.isOwnerAdmin) return a.isOwnerAdmin ? -1 : 1;
          return a.name.localeCompare(b.name, 'ar');
        });
      onData(list);
    },
  });
}

export function subscribeAuditLogs(
  uid: string,
  onData: (logs: AuditLogEntry[]) => void,
  branchIdFilter?: string,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalAuditLogs(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'auditLogs', cap: 500, labelAr: 'سجل التدقيق',
    orderField: 'createdAt', orderDir: 'desc', pendingKey: 'shop:auditLogs',
    branchIdFilter,
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<AuditLogEntry, 'id'>), id: r.id }))
        .sort((a, b) => sortMillis(b.createdAt) - sortMillis(a.createdAt));
      onData(list);
    },
  });
}

export function subscribeClosings(
  uid: string,
  onData: (closings: ClosingRecord[]) => void,
): Unsubscribe {
  if (isLocalOfflineUid(uid)) {
    return subscribeLocalClosings(onData);
  }
  return subscribeCappedCollection({
    uid, col: 'closings', cap: 100, labelAr: 'الإقفالات',
    orderField: 'toDate', orderDir: 'desc', pendingKey: 'shop:closings',
    onRows: (rows) => {
      const list = rows
        .map((r) => ({ ...(r.data as Omit<ClosingRecord, 'id'>), id: r.id }))
        .sort((a, b) => sortMillis(b.createdAt) - sortMillis(a.createdAt));
      onData(list);
    },
  });
}

export async function saveStaffUser(
  uid: string,
  input: {
    id?: string;
    name: string;
    role: StaffRole;
    pinHash?: string;
    hasPin?: boolean;
    allowEmptyPin?: boolean;
    active: boolean;
    isOwnerAdmin: boolean;
    assignedBranchId?: string | null;
    permissions: StaffPermissions;
  },
): Promise<string> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    return saveLocalStaffUser(input);
  }

  const staffId = input.id || generateId('usr');
  const path = `shops/${uid}/staff/${staffId}`;
  const staffRef = doc(db, 'shops', uid, 'staff', staffId);

  const sanitizedName = clampStr(input.name, SCHEMA_LIMITS.STAFF_NAME_MAX);
  if (!sanitizedName) {
    throw new Error('يرجى إدخال اسم المستخدم.');
  }

  const effectivePerms: StaffPermissions = sanitizePermissionsForStorage(
    input.permissions,
    input.role,
    input.isOwnerAdmin,
  );
  // undefined = preserve existing (PIN-change callers); null/'' = all branches.
  let assignedBranchId = input.isOwnerAdmin
    ? ''
    : input.assignedBranchId === undefined
      ? ''
      : clampStr(input.assignedBranchId || '', 128);

  const diag: StaffPinDiag = { step: 'shop-master-read', permKeys: Object.keys(effectivePerms).length, uidMatch: auth.currentUser?.uid === uid };
  try {
    await ensureShopMasterDoc(uid, diag);
    if (input.id) {
      let existingHash = '';
      let docExists = false;
      let existingData: Record<string, unknown> | null = null;
      try {
        diag.step = 'staff-read';
        const snap = await getDocSmart(staffRef);
        docExists = snap.exists();
        diag.staffExists = docExists;
        if (docExists) {
          existingData = snap.data() as Record<string, unknown>;
          diag.staffKeys = Object.keys(existingData).length;
          existingHash = String(existingData.pinHash || '');
          if (!input.isOwnerAdmin && input.assignedBranchId === undefined) {
            assignedBranchId =
              typeof existingData.assignedBranchId === 'string'
                ? clampStr(existingData.assignedBranchId, 128)
                : '';
          }
        }
      } catch (readError) {
        // Never guess "missing" on a read failure: setDoc over an existing
        // document is an update in the rules and would be denied for a new
        // createdAt, masking the real problem.
        console.error('[staff-pin] read failed', {
          staffId,
          code: (readError as { code?: string } | null)?.code || 'unknown',
        });
        throw new Error('تعذر التحقق من حساب المستخدم. تأكد من الإنترنت ومن تسجيل الدخول بحساب Google صاحب المحل، ثم حاول مرة أخرى.' + staffPinDiagSuffix(diag, readError));
      }
      const nextPinHash =
        input.pinHash !== undefined && input.pinHash.trim()
          ? clampStr(input.pinHash, 128)
          : existingHash;
      if (!docExists) {
        // The default owner-admin can be shown before its document exists
        // (e.g. its initial creation was denied or never ran). updateDoc on
        // a missing document is denied by the rules, so create the full
        // document instead; rules still require the verified shop owner.
        if (!nextPinHash && !input.allowEmptyPin) {
          throw new Error('رمز الدخول (PIN) إلزامي عند إنشاء مستخدم جديد (4 أرقام على الأقل).');
        }
        diag.step = 'staff-create';
        await setDoc(staffRef, {
            ownerId: uid,
            name: sanitizedName,
            role: input.isOwnerAdmin ? 'مدير' : input.role,
            pinHash: nextPinHash,
            hasPin: Boolean(nextPinHash),
            active: input.isOwnerAdmin ? true : Boolean(input.active),
            isOwnerAdmin: input.isOwnerAdmin,
            ...(assignedBranchId ? { assignedBranchId } : {}),
            permissions: effectivePerms,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        return staffId;
      }
      // The rules validate the FULL incoming document on update
      // (hasOnly exact field set, createdAt unchanged, ownerId unchanged).
      // A legacy/restored document carrying extra or missing fields, a
      // non-timestamp createdAt, or invalid permission keys is therefore
      // denied on every update forever, even for the verified owner.
      const STAFF_DOC_KEYS = [
        'ownerId', 'name', 'role', 'pinHash', 'hasPin', 'active',
        'isOwnerAdmin', 'assignedBranchId', 'permissions', 'createdAt', 'updatedAt',
      ];
      const existingKeys = existingData ? Object.keys(existingData) : [];
      const PERM_KEYS = ['canEdit','canDelete','canCancelInvoices','canStocktake','canAccessTreasury','canViewReports','canManageSettings','canViewDashboard','canViewDashboardBalances','canViewSales','canEditSales','canExportSales','canViewTables','canViewTreasury','canEditTreasury','canExportTreasury','canViewCustomers','canEditCustomers','canExportCustomers','canViewSuppliers','canEditSuppliers','canExportSuppliers','canViewItems','canEditItems','canEditPrices','canViewCostProfit','canExportItems','canViewPurchases','canEditPurchases','canExportPurchases','canViewReportsSection','canExportReports','canViewAuditLog','canExportAuditLog','canBackupRestore','canManageStaff','canManageLicenses','canClosePeriod','canManageShifts','canChangeBusinessType','canPublishMenu','canViewAllBranches','canManageBranches','canViewOtherBranchesStock','maxDiscountPercent'];
      const exPerms = (existingData?.permissions && typeof existingData.permissions === 'object')
        ? existingData.permissions as Record<string, unknown> : null;
      const permsInvalid = !exPerms ||
        Object.keys(exPerms).some((k) => !PERM_KEYS.includes(k)) ||
        PERM_KEYS.slice(0, 7).some((k) => typeof exPerms[k] !== 'boolean') ||
        Object.entries(exPerms).some(([k, v]) => k === 'maxDiscountPercent'
          ? !(typeof v === 'number' && v >= 0 && v <= 100)
          : typeof v !== 'boolean');
      const shapeInvalid =
        !existingData ||
        existingKeys.some((k) => !STAFF_DOC_KEYS.includes(k)) ||
        STAFF_DOC_KEYS.filter((k) => k !== 'assignedBranchId').some((k) => !(k in existingData)) ||
        ('assignedBranchId' in existingData &&
          (typeof existingData.assignedBranchId !== 'string' ||
            existingData.assignedBranchId.length > 128)) ||
        !(existingData.createdAt instanceof Timestamp) ||
        !(existingData.updatedAt instanceof Timestamp) ||
        typeof existingData.name !== 'string' || !existingData.name || existingData.name.length > 80 ||
        !['مدير', 'كاشير', 'أمين مخزن', 'محاسب', 'مخصص'].includes(String(existingData.role)) ||
        typeof existingData.pinHash !== 'string' || existingData.pinHash.length > 128 ||
        typeof existingData.hasPin !== 'boolean' ||
        typeof existingData.active !== 'boolean' ||
        typeof existingData.isOwnerAdmin !== 'boolean' ||
        permsInvalid;
      if (existingData && existingData.ownerId !== uid) {
        console.error('[staff-pin] owner mismatch', { staffId });
        diag.step = 'staff-owner';
        throw new Error('حساب المستخدم هذا مرتبط بحساب Google مختلف عن صاحب المحل الحالي. سجل الدخول بنفس حساب Google صاحب المحل، ثم حاول مرة أخرى.' + staffPinDiagSuffix(diag, null));
      }
      if (shapeInvalid) {
        // Delete+create of the exact-shape document. Rules still
        // gate both operations to the verified shop master owner; this
        // only drops legacy fields the update validator rejects.
        console.warn('[staff-pin] replacing legacy-shape staff doc', {
          staffId,
          existingKeys,
        });
        // Sequential (not one batch) so the second write is unambiguously
        // a create under the rules. If creation fails, the default
        // owner-admin is re-ensured on next load and PIN setup can retry.
        diag.step = 'staff-delete';
        await deleteDoc(staffRef);
        diag.step = 'staff-create';
        await setDoc(staffRef, {
          ownerId: uid,
          name: sanitizedName,
          role: input.isOwnerAdmin ? 'مدير' : input.role,
          pinHash: nextPinHash,
          hasPin: Boolean(nextPinHash),
          active: input.isOwnerAdmin ? true : Boolean(input.active),
          isOwnerAdmin: input.isOwnerAdmin,
          ...(assignedBranchId ? { assignedBranchId } : {}),
          permissions: effectivePerms,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return staffId;
      }
      console.info('[staff-pin] updating staff doc', { staffId });
      diag.step = 'staff-update';
      try {
        await updateDoc(staffRef, {
            name: sanitizedName,
            role: input.isOwnerAdmin ? 'مدير' : input.role,
            pinHash: nextPinHash,
            hasPin: Boolean(nextPinHash),
            active: input.isOwnerAdmin ? true : Boolean(input.active),
            isOwnerAdmin: input.isOwnerAdmin,
            assignedBranchId: assignedBranchId || deleteField(),
            permissions: effectivePerms,
            updatedAt: serverTimestamp(),
          });
      } catch (updateError) {
        // Live diagnostic (2026-12-18): step=staff-update
        // permission-denied with shop/staff existing, owner matching,
        // exact 10-key shape and 42 permission keys. The payload is
        // valid against the repo rules (update allowlist covers every
        // field sent), so the deployed rules' update validator differs.
        // Delete+create is gated by the same verified-master-owner
        // rules and recreates the exact-shape document, so fall back
        // to it instead of leaving PIN setup permanently blocked.
        if ((updateError as { code?: string } | null)?.code !== 'permission-denied') {
          throw updateError;
        }
        console.warn('[staff-pin] update denied, falling back to delete+create', { staffId });
        diag.step = 'staff-delete';
        await deleteDoc(staffRef);
        diag.step = 'staff-create';
        await setDoc(staffRef, {
          ownerId: uid,
          name: sanitizedName,
          role: input.isOwnerAdmin ? 'مدير' : input.role,
          pinHash: nextPinHash,
          hasPin: Boolean(nextPinHash),
          active: input.isOwnerAdmin ? true : Boolean(input.active),
          isOwnerAdmin: input.isOwnerAdmin,
          ...(assignedBranchId ? { assignedBranchId } : {}),
          permissions: effectivePerms,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      const nextPinHash = clampStr(input.pinHash || '', 128);
      if (!nextPinHash && !input.allowEmptyPin) {
        throw new Error('رمز الدخول (PIN) إلزامي عند إنشاء مستخدم جديد (4 أرقام على الأقل).');
      }
      diag.step = 'staff-create';
      await setDoc(staffRef, {
          ownerId: uid,
          name: sanitizedName,
          role: input.isOwnerAdmin ? 'مدير' : input.role,
          pinHash: nextPinHash,
          hasPin: Boolean(nextPinHash),
          active: input.isOwnerAdmin ? true : Boolean(input.active),
          isOwnerAdmin: input.isOwnerAdmin,
          ...(assignedBranchId ? { assignedBranchId } : {}),
          permissions: effectivePerms,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
    }
    return staffId;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('رمز الدخول') ||
        error.message.includes('حساب Google') ||
        error.message.includes('تعذر التحقق من حساب المستخدم') ||
        error.message.includes('تعذر التحقق من مستند المحل') ||
        error.message.includes('مستند المحل هذا مرتبط'))
    ) {
      throw error;
    }
    console.error('[staff-pin] save failed', {
      staffId,
      code: (error as { code?: string } | null)?.code || 'unknown',
    });
    throw new Error(arabicFirestoreMessage(error) + staffPinDiagSuffix(diag, error));
  }
}

export async function deleteStaffUser(uid: string, staffId: string): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    deleteLocalStaffUser(staffId);
    return;
  }

  const path = `shops/${uid}/staff/${staffId}`;
  try {
    const snap = await getDocSmart(doc(db, 'shops', uid, 'staff', staffId));
    if (snap.exists() && (snap.data() as StaffUser).isOwnerAdmin) {
      throw new Error('لا يمكن حذف حساب المدير الرئيسي للبرنامج.');
    }
    await commitFirestoreWrite(deleteDoc(doc(db, 'shops', uid, 'staff', staffId)));
  } catch (error) {
    if (error instanceof Error && error.message.includes('المدير الرئيسي')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveFishItem(
  uid: string,
  input: {
    id?: string;
    name: string;
    category: FishCategory;
    unit: FishUnit;
    buyPrice: number;
    sellPrice: number;
    openingStock?: number;
    stockQty: number;
    minStock: number;
    imageUrl?: string;
    barcode?: string;
    active: boolean;
    itemKind?: ItemKind;
    taxExempt?: boolean;
    showInMenu?: boolean;
    businessType?: BusinessType | null;
    isDemo?: boolean;
    offerPrice?: number;
    offerStartsAt?: string;
    offerEndsAt?: string;
  },
  actor?: AuditActor,
): Promise<string> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    return saveLocalFishItem(input, actor);
  }

  const itemId = input.id || generateId('fish');
  const path = `shops/${uid}/items/${itemId}`;
  const itemRef = doc(db, 'shops', uid, 'items', itemId);

  const sanitizedName = clampStr(input.name, SCHEMA_LIMITS.ITEM_NAME_MAX);
  if (!sanitizedName) {
    throw new Error('يرجى إدخال اسم الصنف.');
  }
  const resolvedUnit = validUnitOrDefault(input.unit);
  assertValidUnitPrice(input.buyPrice, 'سعر الشراء');
  assertValidUnitPrice(input.sellPrice, 'سعر البيع');
  assertValidStockQty(input.stockQty, 'كمية المخزون');
  assertUnitQty(input.stockQty, resolvedUnit, 'كمية المخزون', { allowZero: true });
  if (input.openingStock !== undefined) {
    assertValidStockQty(input.openingStock, 'رصيد أول المدة');
    assertUnitQty(input.openingStock, resolvedUnit, 'رصيد أول المدة', { allowZero: true });
  }
  assertValidStockQty(input.minStock, 'الحد الأدنى للمخزون');
  assertUnitQty(input.minStock, resolvedUnit, 'الحد الأدنى للمخزون', { allowZero: true });

  const cleanCategory = sanitizeCategory(input.category);
  const cleanStock = roundQty(input.stockQty);
  const cleanOpening = roundQty(
    input.openingStock !== undefined ? input.openingStock : cleanStock,
  );
  const cleanBuy = roundMoney(input.buyPrice);
  const cleanSell = roundMoney(input.sellPrice);
  const cleanMin = roundQty(input.minStock);
  const cleanImageUrl = clampStr(input.imageUrl || '', SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX);
  const optionalFields: Record<string, unknown> = {};
  if (input.barcode !== undefined) {
    optionalFields.barcode = clampStr(input.barcode, SCHEMA_LIMITS.BARCODE_MAX);
  }
  if (input.itemKind !== undefined) optionalFields.itemKind = input.itemKind;
  if (input.taxExempt !== undefined) optionalFields.taxExempt = Boolean(input.taxExempt);
  if (input.showInMenu !== undefined) optionalFields.showInMenu = Boolean(input.showInMenu);
  if (isValidBusinessType(input.businessType)) {
    optionalFields.businessType = input.businessType;
  } else if (input.id && Object.prototype.hasOwnProperty.call(input, 'businessType')) {
    optionalFields.businessType = deleteField();
  }
  if (input.isDemo !== undefined) optionalFields.isDemo = Boolean(input.isDemo);
  if (input.offerPrice !== undefined) optionalFields.offerPrice = roundMoney(Math.max(0, Number(input.offerPrice) || 0));
  if (input.offerStartsAt !== undefined) optionalFields.offerStartsAt = /^\d{4}-\d{2}-\d{2}$/.test(input.offerStartsAt) ? input.offerStartsAt : '';
  if (input.offerEndsAt !== undefined) optionalFields.offerEndsAt = /^\d{4}-\d{2}-\d{2}$/.test(input.offerEndsAt) ? input.offerEndsAt : '';

  try {
    // Duplicate item-name guard (legacy duplicates edited unchanged still pass).
    const allItemsSnap = await getDocs(
      query(collection(db, 'shops', uid, 'items'), where('ownerId', '==', uid), limit(1000)),
    );
    const nameKey = normalizeDuplicateNameKey(sanitizedName);
    const selfDoc = input.id ? allItemsSnap.docs.find((d) => d.id === input.id) : undefined;
    const selfName = selfDoc ? String((selfDoc.data() as FishItem).name || '') : '';
    if (!selfDoc || normalizeDuplicateNameKey(selfName) !== nameKey) {
      const dupDoc = allItemsSnap.docs.find(
        (d) =>
          d.id !== itemId &&
          normalizeDuplicateNameKey(String((d.data() as FishItem).name || '')) === nameKey,
      );
      if (dupDoc) {
        throw new Error(
          `يوجد بالفعل صنف بنفس الاسم («${String((dupDoc.data() as FishItem).name)}»). يرجى اختيار اسم مختلف.`,
        );
      }
    }
    const cleanBarcode =
      typeof optionalFields.barcode === 'string' ? optionalFields.barcode : undefined;
    if (cleanBarcode !== undefined && cleanBarcode !== '') {
      const existingBarcodeItems = allItemsSnap.docs.map((d) => ({
        id: d.id,
        name: String((d.data() as FishItem).name || ''),
        barcode: (d.data() as FishItem).barcode || '',
      }));
      const dupBarcode = findDuplicateBarcodeItem(existingBarcodeItems, cleanBarcode, itemId);
      if (dupBarcode) {
        throw new Error(duplicateBarcodeErrorMessage(cleanBarcode, dupBarcode.name));
      }
    }
    if (input.id) {
      let prev: FishItem | null = null;
      try {
        const snap = await getDocSmart(itemRef);
        if (snap.exists()) prev = { ...(snap.data() as Omit<FishItem, 'id'>), id: snap.id };
      } catch {
        // Offline cache fallback
      }

      const changes: string[] = [];
      if (prev) {
        if (prev.name !== sanitizedName) changes.push(`الاسم: ${prev.name} ← ${sanitizedName}`);
        if (prev.buyPrice !== cleanBuy) changes.push(`سعر الشراء: ${prev.buyPrice} ← ${cleanBuy}`);
        if (prev.sellPrice !== cleanSell) changes.push(`سعر البيع: ${prev.sellPrice} ← ${cleanSell}`);
        if (prev.stockQty !== cleanStock) changes.push(`الرصيد: ${prev.stockQty} ← ${cleanStock}`);
        if ((prev.imageUrl || '') !== cleanImageUrl) {
          changes.push(cleanImageUrl ? 'تحديث صورة الصنف' : 'إزالة صورة الصنف');
        }
        if (prev.active !== Boolean(input.active)) changes.push(input.active ? 'تفعيل الصنف' : 'إيقاف الصنف');
      }

      const batch = writeBatch(db);
      batch.update(itemRef, {
        name: sanitizedName,
        category: cleanCategory,
        unit: validUnitOrDefault(input.unit),
        buyPrice: cleanBuy,
        sellPrice: cleanSell,
        openingStock: cleanOpening,
        stockQty: cleanStock,
        minStock: cleanMin,
        imageUrl: cleanImageUrl,
        active: Boolean(input.active),
        ...optionalFields,
        updatedAt: serverTimestamp(),
      });
      addAuditLogToBatch(batch, uid, {
        actor,
        action: 'تعديل',
        entityType: 'صنف',
        entityId: itemId,
        entityLabel: sanitizedName,
        details: changes.length > 0 ? changes.join(' · ') : `تعديل بيانات الصنف "${sanitizedName}"`,
      });
      await commitFirestoreWrite(batch.commit());
    } else {
      await commitFirestoreWrite(
        setDoc(itemRef, {
          ownerId: uid,
          name: sanitizedName,
          category: cleanCategory,
          unit: validUnitOrDefault(input.unit),
          buyPrice: cleanBuy,
          sellPrice: cleanSell,
          openingStock: cleanOpening,
          stockQty: cleanStock,
          minStock: cleanMin,
          imageUrl: cleanImageUrl,
          active: Boolean(input.active),
          ...optionalFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    return itemId;
  } catch (error) {
    if (isValidationError(error)) throw error;
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function batchUpdateItemImages(
  uid: string,
  updates: Array<{ itemId: string; imageUrl: string }>,
  actor?: AuditActor,
): Promise<number> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    return batchUpdateLocalItemImages(updates, actor);
  }

  const cleanUpdates = updates
    .filter((u) => Boolean(u.itemId))
    .map((u) => ({
      itemId: u.itemId,
      imageUrl: clampStr(u.imageUrl || '', SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX),
    }));

  if (cleanUpdates.length === 0) return 0;

  const path = `shops/${uid}/items`;
  try {
    const chunkSize = 400;
    for (let i = 0; i < cleanUpdates.length; i += chunkSize) {
      const chunk = cleanUpdates.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        batch.update(doc(db, 'shops', uid, 'items', entry.itemId), {
          imageUrl: entry.imageUrl,
          updatedAt: serverTimestamp(),
        });
      }
      if (i === 0) {
        addAuditLogToBatch(batch, uid, {
          actor,
          action: 'تعديل',
          entityType: 'صنف',
          entityId: 'batch-images',
          entityLabel: `صور الأصناف (${cleanUpdates.length} صنف)`,
          details: `تعيين صور مشابهة بالذكاء الاصطناعي لـ ${cleanUpdates.length} صنف`,
        });
      }
      await commitFirestoreWrite(batch.commit());
    }
    return cleanUpdates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adjustItemStock(
  uid: string,
  itemId: string,
  newStockQty: number,
  actor?: AuditActor,
  options?: { skipAudit?: boolean; customReason?: string; branchId?: string },
): Promise<void> {
  assertNotReadOnly();
  const activeBranchId = resolveWriteBranchId(options?.branchId);
  if (isLocalOfflineUid(uid)) {
    adjustLocalItemStock(itemId, newStockQty, actor, { ...options, branchId: activeBranchId });
    return;
  }

  assertValidStockQty(newStockQty, 'كمية المخزون');
  const isMainBranch = activeBranchId === MAIN_BRANCH_ID;
  const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;
  const path = isMainBranch
    ? `shops/${uid}/items/${itemId}`
    : `shops/${uid}/branchStock/${makeBranchStockDocId(activeBranchId, itemId)}`;
  const itemRef = doc(db, 'shops', uid, 'items', itemId);
  const branchStockRef = doc(
    db,
    'shops',
    uid,
    'branchStock',
    makeBranchStockDocId(activeBranchId, itemId),
  );
  const cleanQty = roundQty(newStockQty);

  try {
    let prev: FishItem | null = null;
    try {
      const snap = await getDocSmart(itemRef);
      if (snap.exists()) prev = { ...(snap.data() as Omit<FishItem, 'id'>), id: snap.id };
    } catch {
      // Cache fallback
    }
    if (!prev) {
      throw new Error('الصنف المختار غير موجود بالمخزون.');
    }
    assertUnitQty(newStockQty, validUnitOrDefault(prev.unit), `كمية الصنف «${prev.name}»`, {
      allowZero: true,
    });

    let prevQty = roundQty(prev.stockQty);
    if (!isMainBranch) {
      try {
        const bSnap = await getDocSmart(branchStockRef);
        const bQty = bSnap.exists() ? Number((bSnap.data() as { stockQty?: unknown }).stockQty) : 0;
        prevQty = Number.isFinite(bQty) ? roundQty(bQty) : 0;
      } catch {
        prevQty = 0;
      }
    }

    const batch = writeBatch(db);
    if (canTouchMainItem) {
      batch.update(itemRef, {
        stockQty: cleanQty,
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(
      branchStockRef,
      {
        ownerId: uid,
        branchId: activeBranchId,
        itemId,
        itemName: prev.name.slice(0, 100),
        unit: validUnitOrDefault(prev.unit),
        stockQty: cleanQty,
        minStock: Math.max(0, Math.min(100_000, Number(prev.minStock) || 0)),
        updatedAt: serverTimestamp(),
      }
    );

    if (!options?.skipAudit) {
      addAuditLogToBatch(batch, uid, {
        actor,
        branchId: activeBranchId,
        action: 'تسوية مخزون',
        entityType: 'صنف',
        entityId: itemId,
        entityLabel: prev.name,
        details:
          options?.customReason ||
          `تسوية سريعة لرصيد المخزون: ${prevQty} ← ${cleanQty} ${prev.unit}`,
      });
    }
    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    if (isValidationError(error)) throw error;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFishItem(
  uid: string,
  itemId: string,
  actor?: AuditActor,
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    deleteLocalFishItem(itemId, actor);
    return;
  }

  const path = `shops/${uid}/items/${itemId}`;
  const itemRef = doc(db, 'shops', uid, 'items', itemId);
  try {
    let prev: FishItem | null = null;
    try {
      const snap = await getDocSmart(itemRef);
      if (snap.exists()) prev = { ...(snap.data() as Omit<FishItem, 'id'>), id: snap.id };
    } catch {
      // Cache fallback
    }

    const batch = writeBatch(db);
    batch.delete(itemRef);
    addAuditLogToBatch(batch, uid, {
      actor,
      action: 'حذف',
      entityType: 'صنف',
      entityId: itemId,
      entityLabel: prev?.name || 'صنف محذوف',
      details: prev
        ? `حذف الصنف "${prev.name}" (الرصيد وقت الحذف: ${prev.stockQty} ${prev.unit})`
        : 'حذف صنف من القائمة',
    });
    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function savePartyAccount(
  uid: string,
  input: {
    id?: string;
    name: string;
    phone: string;
    type: PartyType;
    accountType: AccountClassification;
    openingBalance: number;
    notes: string;
  },
  actor?: AuditActor,
): Promise<string> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    return saveLocalPartyAccount(input, actor);
  }

  const partyId = input.id || generateId('pty');
  const path = `shops/${uid}/parties/${partyId}`;
  const partyRef = doc(db, 'shops', uid, 'parties', partyId);

  const sanitizedName = clampStr(input.name, SCHEMA_LIMITS.PARTY_NAME_MAX);
  if (!sanitizedName) {
    throw new Error('يرجى إدخال الاسم.');
  }

  if (!Number.isFinite(input.openingBalance) || input.openingBalance < 0) {
    throw new Error('الرصيد الافتتاحي لا يمكن أن يكون سالباً.');
  }
  const cleanOpening = roundMoney(input.openingBalance);
  const cleanPhone = clampStr(input.phone, SCHEMA_LIMITS.PHONE_MAX);
  const cleanNotes = clampStr(input.notes, SCHEMA_LIMITS.NOTES_MAX);

  try {
    // Duplicate account-name guard (legacy duplicates edited unchanged still pass).
    const allPartiesSnap = await getDocs(
      query(collection(db, 'shops', uid, 'parties'), where('ownerId', '==', uid), limit(1000)),
    );
    const partyNameKey = normalizeDuplicateNameKey(sanitizedName);
    const selfPartyDoc = input.id
      ? allPartiesSnap.docs.find((d) => d.id === input.id)
      : undefined;
    const selfPartyName = selfPartyDoc
      ? String((selfPartyDoc.data() as PartyAccount).name || '')
      : '';
    if (!selfPartyDoc || normalizeDuplicateNameKey(selfPartyName) !== partyNameKey) {
      const dupPartyDoc = allPartiesSnap.docs.find(
        (d) =>
          d.id !== partyId &&
          normalizeDuplicateNameKey(String((d.data() as PartyAccount).name || '')) ===
            partyNameKey,
      );
      if (dupPartyDoc) {
        const dupData = dupPartyDoc.data() as PartyAccount;
        throw new Error(
          `يوجد بالفعل حساب بنفس الاسم («${dupData.name}» — ${dupData.type}). يرجى اختيار اسم مختلف أو استخدام الحساب الموجود.`,
        );
      }
    }
    if (input.id) {
      let prev: PartyAccount | null = null;
      try {
        const snap = await getDocSmart(partyRef);
        if (snap.exists()) prev = { ...(snap.data() as Omit<PartyAccount, 'id'>), id: snap.id };
      } catch {
        // Cache fallback
      }
      const changes: string[] = [];
      if (prev) {
        if (prev.name !== sanitizedName) changes.push(`الاسم: ${prev.name} ← ${sanitizedName}`);
        if (prev.type !== input.type) changes.push(`النوع: ${prev.type} ← ${input.type}`);
        if (prev.accountType !== input.accountType) changes.push(`التصنيف: ${prev.accountType} ← ${input.accountType}`);
        if (prev.openingBalance !== cleanOpening) changes.push(`أول المدة: ${prev.openingBalance} ← ${cleanOpening}`);
      }

      const batch = writeBatch(db);
      batch.update(partyRef, {
        name: sanitizedName,
        phone: cleanPhone,
        type: input.type,
        accountType: input.accountType,
        openingBalance: cleanOpening,
        notes: cleanNotes,
        updatedAt: serverTimestamp(),
      });
      addAuditLogToBatch(batch, uid, {
        actor,
        action: 'تعديل',
        entityType: 'عميل/مورد',
        entityId: partyId,
        entityLabel: sanitizedName,
        details: changes.length > 0 ? changes.join(' · ') : `تعديل بيانات الحساب "${sanitizedName}"`,
      });
      await commitFirestoreWrite(batch.commit());
    } else {
      await commitFirestoreWrite(
        setDoc(partyRef, {
          ownerId: uid,
          name: sanitizedName,
          phone: cleanPhone,
          type: input.type,
          accountType: input.accountType,
          openingBalance: cleanOpening,
          notes: cleanNotes,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    return partyId;
  } catch (error) {
    if (isValidationError(error)) throw error;
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deletePartyAccount(
  uid: string,
  partyId: string,
  actor?: AuditActor,
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    deleteLocalPartyAccount(partyId, actor);
    return;
  }

  const path = `shops/${uid}/parties/${partyId}`;
  const partyRef = doc(db, 'shops', uid, 'parties', partyId);
  try {
    let prev: PartyAccount | null = null;
    try {
      const snap = await getDocSmart(partyRef);
      if (snap.exists()) prev = { ...(snap.data() as Omit<PartyAccount, 'id'>), id: snap.id };
    } catch {
      // Cache fallback
    }

    const batch = writeBatch(db);
    batch.delete(partyRef);
    addAuditLogToBatch(batch, uid, {
      actor,
      action: 'حذف',
      entityType: 'عميل/مورد',
      entityId: partyId,
      entityLabel: prev?.name || 'حساب محذوف',
      details: prev
        ? `حذف حساب (${prev.type}): "${prev.name}"`
        : 'حذف حساب عميل/مورد',
    });
    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function recordPartySettlement(
  uid: string,
  party: PartyAccount,
  amount: number,
  txDate: string,
  notes: string,
  direction?: 'collect' | 'pay',
  currency?: string,
  paymentMethod?: PaymentMethod,
  branchIdOverride?: string,
): Promise<string> {
  assertNotReadOnly();
  const activeBranchId = resolveWriteBranchId(branchIdOverride);
  if (isLocalOfflineUid(uid)) {
    return recordLocalPartySettlement(
      party,
      amount,
      txDate,
      notes,
      direction,
      currency,
      paymentMethod,
      activeBranchId,
    );
  }

  const cleanAmount = roundMoney(amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error('يجب أن يكون المبلغ أكبر من صفر.');
  }

  const txId = generateId('tx');
  const path = `shops/${uid}/treasury/${txId}`;
  const isCollect = direction ? direction === 'collect' : party.type !== 'مورد';
  const noteSuffix = clampStr(notes, 80);
  const desc = clampStr(
    `${isCollect ? 'تحصيل من' : 'سداد إلى'} (${party.type}): ${party.name}${noteSuffix ? ` (${noteSuffix})` : ''}`,
    SCHEMA_LIMITS.TX_DESC_MAX,
  );

  try {
    const partySnap = await getDocSmart(doc(db, 'shops', uid, 'parties', party.id));
    if (!partySnap.exists()) {
      throw new Error('الحساب غير موجود.');
    }
    const storedParty = { ...(partySnap.data() as Omit<PartyAccount, 'id'>), id: partySnap.id };

    // Allocate to the party's open invoices (oldest first) in the same batch,
    // so invoice paidAmount/remaining is the single source of truth and the
    // same money cannot be collected again from the invoice screen.
    // planPartySettlement throws (Arabic) on over-collection beyond outstanding.
    const [salesSnap, purchasesSnap, treasurySnap, partiesSnap] = await Promise.all([
      getDocs(query(collection(db, 'shops', uid, 'sales'), where('ownerId', '==', uid), limit(1500))),
      getDocs(query(collection(db, 'shops', uid, 'purchases'), where('ownerId', '==', uid), limit(1500))),
      getDocs(query(collection(db, 'shops', uid, 'treasury'), where('ownerId', '==', uid), limit(1500))),
      getDocs(query(collection(db, 'shops', uid, 'parties'), where('ownerId', '==', uid), limit(1500))),
    ]);
    const shopCurrency = await resolveShopCurrency(uid);
    const txCurrency =
      clampStr(currency || '', SCHEMA_LIMITS.CURRENCY_MAX) || shopCurrency;
    const plan = planPartySettlement({
      party: storedParty,
      sales: salesSnap.docs.map((d) => ({ ...(d.data() as Omit<SaleInvoice, 'id'>), id: d.id })),
      purchases: purchasesSnap.docs.map(
        (d) => ({ ...(d.data() as Omit<PurchaseInvoice, 'id'>), id: d.id }),
      ),
      treasury: treasurySnap.docs.map(
        (d) => ({ ...(d.data() as Omit<TreasuryTransaction, 'id'>), id: d.id }),
      ),
      amount: cleanAmount,
      isCollect,
      currency: txCurrency,
      branchId: activeBranchId,
      shopCurrency,
      parties: partiesSnap.docs.map(
        (d) => ({ ...(d.data() as Omit<PartyAccount, 'id'>), id: d.id }),
      ),
    });
    const batch = writeBatch(db);
    for (const alloc of plan.allocations) {
      batch.update(
        doc(db, 'shops', uid, isCollect ? 'sales' : 'purchases', alloc.invoiceId),
        {
          paidAmount: alloc.newPaidAmount,
          status: alloc.newStatus,
          updatedAt: serverTimestamp(),
        },
      );
    }
    batch.set(doc(db, 'shops', uid, 'treasury', txId), {
      ownerId: uid,
      branchId: activeBranchId,
      type: isCollect ? 'وارد' : 'منصرف',
      category: isCollect ? 'تحصيل آجل' : 'سداد مورد',
      amount: cleanAmount,
      description: desc,
      referenceType: 'party',
      referenceId: party.id,
      txDate: txDate || todayDateStr(),
      currency: txCurrency,
      createdAt: serverTimestamp(),
      // Extra fields: allocated part already reduced invoice balances, so
      // partyBalance must not count it a second time.
      allocatedAmount: plan.allocatedAmount,
      allocations: plan.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount })),
      paymentMethod: paymentMethod || 'نقدي',
    });
    await commitFirestoreWrite(batch.commit());
    return txId;
  } catch (error) {
    if (error instanceof Error && error.message === 'الحساب غير موجود.') {
      throw error;
    }
    if (isValidationError(error)) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function commitInventoryStocktake(
  uid: string,
  payload: {
    type: StocktakeType;
    stocktakeDate: string;
    notes: string;
    lines: { itemId: string; actualQty: number }[];
    branchId?: string;
  },
  actor?: AuditActor,
): Promise<string> {
  assertNotReadOnly();
  const activeBranchId = resolveWriteBranchId(payload.branchId);
  if (isLocalOfflineUid(uid)) {
    return commitLocalInventoryStocktake({ ...payload, branchId: activeBranchId }, actor);
  }

  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_STOCKTAKE_LINES) {
    throw new Error('يجب أن يحتوي الجرد على صنف واحد على الأقل وبحد أقصى 200 صنف.');
  }
  const seenStocktakeItems = new Set<string>();
  for (const line of payload.lines) {
    if (seenStocktakeItems.has(line.itemId)) {
      throw new Error('يوجد صنف مكرر في الجرد. يرجى إدخال كل صنف مرة واحدة.');
    }
    seenStocktakeItems.add(line.itemId);
    if (!Number.isFinite(line.actualQty) || line.actualQty < 0) {
      throw new Error('الكمية الفعلية في الجرد لا يمكن أن تكون سالبة.');
    }
  }

  const stocktakeId = generateId('stk');
  const path = `shops/${uid}/stocktakes/${stocktakeId}`;
  const isMainBranch = activeBranchId === MAIN_BRANCH_ID;
  const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;

  try {
    const itemRefs = payload.lines.map((l) => doc(db, 'shops', uid, 'items', l.itemId));
    const snaps = await Promise.all(itemRefs.map((r) => getDocSmart(r)));
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        payload.lines.map((l) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(activeBranchId, l.itemId))),
        ),
      );
      bSnaps.forEach((bSnap, idx) => {
        if (bSnap.exists()) {
          const qty = Number((bSnap.data() as { stockQty?: unknown }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(payload.lines[idx].itemId, roundQty(qty));
        }
      });
    }

    const builtLines: StocktakeLineItem[] = [];
    let totalDiffValue = 0;

    for (let i = 0; i < snaps.length; i++) {
      const snap = snaps[i];
      if (!snap.exists()) {
        throw new Error('أحد الأصناف المختارة غير موجود بالمخزون.');
      }
      const item = snap.data() as Omit<FishItem, 'id'>;
      const itemUnit = validUnitOrDefault(item.unit);
      assertUnitQty(
        payload.lines[i].actualQty,
        itemUnit,
        `الكمية الفعلية للصنف «${item.name}»`,
        { allowZero: true },
      );
      const bookQty = isMainBranch ? roundQty(item.stockQty) : branchStockMap.get(snap.id) ?? 0;
      const actualQty = roundQty(payload.lines[i].actualQty);
      const diffQty = roundQty(actualQty - bookQty);
      const diffValue = roundMoney(diffQty * item.buyPrice);
      totalDiffValue = roundMoney(totalDiffValue + diffValue);

      builtLines.push({
        itemId: snap.id,
        itemName: item.name,
        unit: validUnitOrDefault(item.unit),
        bookQty,
        actualQty,
        diffQty,
        unitCost: item.buyPrice,
        diffValue,
      });
    }

    const batch = writeBatch(db);
    for (let i = 0; i < snaps.length; i++) {
      const snap = snaps[i];
      const item = snap.data() as Omit<FishItem, 'id'>;
      const actualQty = builtLines[i].actualQty;
      if (canTouchMainItem) {
        if (payload.type === 'رصيد أول المدة') {
          batch.update(snap.ref, {
            openingStock: actualQty,
            stockQty: actualQty,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(snap.ref, {
            stockQty: actualQty,
            updatedAt: serverTimestamp(),
          });
        }
      }
      batch.set(
        doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(activeBranchId, snap.id)),
        {
          ownerId: uid,
          branchId: activeBranchId,
          itemId: snap.id,
          itemName: item.name.slice(0, 100),
          unit: validUnitOrDefault(item.unit),
          stockQty: actualQty,
          minStock: Math.max(0, Math.min(100_000, Number(item.minStock) || 0)),
          updatedAt: serverTimestamp(),
        }
      );
    }

    batch.set(doc(db, 'shops', uid, 'stocktakes', stocktakeId), {
      ownerId: uid,
      branchId: activeBranchId,
      stocktakeDate: payload.stocktakeDate || todayDateStr(),
      type: payload.type,
      items: builtLines,
      totalDiffValue,
      notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
      createdAt: serverTimestamp(),
    });

    const changedCount = builtLines.filter((l) => Math.abs(l.diffQty) > 0.0001).length;
    addAuditLogToBatch(batch, uid, {
      actor,
      branchId: activeBranchId,
      action: 'تسوية مخزون',
      entityType: 'جرد ومخزون',
      entityId: stocktakeId,
      entityLabel: `${payload.type} (${payload.stocktakeDate || todayDateStr()})`,
      details: `اعتماد ${payload.type} لعدد ${builtLines.length} صنف (${changedCount} أصناف بها فروقات، صافي فرق القيمة ${totalDiffValue})`,
    });

    await commitFirestoreWrite(batch.commit());
    return stocktakeId;
  } catch (error) {
    if (error instanceof Error && error.message.includes('غير موجود')) {
      throw error;
    }
    if (isValidationError(error)) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createSaleInvoice(
  uid: string,
  payload: {
    invoiceNumber?: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    lines: {
      itemId: string;
      qty: number;
      unitPrice: number;
      lineTotal?: number;
      costPrice?: number;
      sizeName?: string;
      sizeMultiplier?: number;
      taxExempt?: boolean;
      grossWeight?: number;
      tareWeight?: number;
      netWeight?: number;
      cleaningYieldPercent?: number;
    }[];
    serviceFee: number;
    discount: number;
    paymentMethod: PaymentMethod;
    paidAmount: number;
    notes: string;
    invoiceDate: string;
    skipStockCheckItemIds?: string[];
    overrideCostByItemId?: Record<string, number>;
    shiftId?: string;
    orderType?: OrderType;
    tableName?: string;
    subtotalBeforeTax?: number;
    taxAmount?: number;
    taxRate?: number;
    taxInclusive?: boolean;
    deliveryFee?: number;
    deliveryPlatformName?: string;
    deliveryCommissionPercent?: number;
    deliveryCommissionType?: 'percent' | 'fixed';
    deliveryCommissionFixedAmount?: number;
    deliveryCommissionAmount?: number;
    currency?: string;
    market?: MarketCode;
    sellerName?: string;
    sellerPhone?: string;
    sellerAddress?: string;
    sellerTaxNumber?: string;
    createdIso?: string;
    cashierName?: string;
    overrideReason?: string;
    approvedByName?: string;
    branchId?: string;
  },
  actor?: AuditActor,
): Promise<{ saleId: string; invoiceNumber: string }> {
  assertNotReadOnly();
  const activeBranchId = resolveWriteBranchId(payload.branchId);
  if (isLocalOfflineUid(uid)) {
    return createLocalSaleInvoice({ ...payload, branchId: activeBranchId }, actor);
  }

  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }
  if (!Number.isFinite(payload.serviceFee) || payload.serviceFee < 0) {
    throw new Error('رسوم الخدمة لا يمكن أن تكون قيمة سالبة.');
  }
  if (!Number.isFinite(payload.discount) || payload.discount < 0) {
    throw new Error('قيمة الخصم لا يمكن أن تكون سالبة.');
  }
  if (payload.deliveryFee !== undefined && (!Number.isFinite(payload.deliveryFee) || payload.deliveryFee < 0)) {
    throw new Error('رسوم التوصيل لا يمكن أن تكون قيمة سالبة.');
  }
  if (
    payload.deliveryCommissionPercent !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionPercent) ||
      payload.deliveryCommissionPercent < 0 ||
      payload.deliveryCommissionPercent > 100)
  ) {
    throw new Error('نسبة عمولة شركة التوصيل يجب أن تكون بين 0 و 100.');
  }
  if (
    payload.deliveryCommissionAmount !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionAmount) || payload.deliveryCommissionAmount < 0)
  ) {
    throw new Error('قيمة عمولة شركة التوصيل لا يمكن أن تكون سالبة.');
  }
  assertInvoiceDateNotFuture(payload.invoiceDate);
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitPrice, 'سعر الصنف');
  }

  const saleId = generateId('sale');
  const path = `shops/${uid}/sales/${saleId}`;

  try {
    const shopRef = doc(db, 'shops', uid);
    const shopSnap = await getShopForNumbering(shopRef);
    if (!shopSnap.exists()) {
      throw new Error('تعذر العثور على ملف المحل.');
    }
    const shop = shopSnap.data() as ShopProfile;
    const customInvoiceNumber = clampStr(payload.invoiceNumber || '', 40);
    const isOwnerCaller = isMasterOwnerCaller(uid);
    const isMainBranch = activeBranchId === MAIN_BRANCH_ID;
    let invoiceNumber: string;
    if (customInvoiceNumber) {
      await assertInvoiceNumberUnused(uid, 'sales', activeBranchId, customInvoiceNumber);
      await advanceCounterPastCustom(uid, 'sale', customInvoiceNumber);
      invoiceNumber = customInvoiceNumber;
    } else {
      invoiceNumber = await allocateAutoInvoiceNumber(uid, 'sale', activeBranchId);
    }

    const uniqueIds = Array.from(new Set(payload.lines.map((l) => l.itemId)));
    const itemSnaps = await Promise.all(
      uniqueIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        uniqueIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(activeBranchId, id))),
        ),
      );
      bSnaps.forEach((bs, idx) => {
        if (bs.exists()) {
          const qty = Number((bs.data() as { stockQty?: number }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(uniqueIds[idx], qty);
        }
      });
    }

    const skipStockSet = new Set(payload.skipStockCheckItemIds || []);
    const neededByItem = new Map<string, number>();
    for (const line of payload.lines) {
      if (skipStockSet.has(line.itemId)) continue;
      const prev = neededByItem.get(line.itemId) || 0;
      neededByItem.set(line.itemId, roundQty(prev + line.qty));
    }

    const itemDataMap = new Map<string, FishItem>();
    itemSnaps.forEach((snap) => {
      if (!snap.exists()) {
        throw new Error('الصنف غير موجود في المخزون.');
      }
      const data = { ...(snap.data() as Omit<FishItem, 'id'>), id: snap.id };
      itemDataMap.set(snap.id, data);
      if (skipStockSet.has(snap.id)) return;
      const totalNeeded = neededByItem.get(snap.id) || 0;
      const availableQty = isMainBranch ? data.stockQty : branchStockMap.get(snap.id) ?? 0;
      if (availableQty < totalNeeded) {
        throw new Error(
          `الكمية المتوفرة من "${data.name}" في هذا الفرع (${availableQty} ${data.unit}) أقل من المطلوب (${totalNeeded}).`,
        );
      }
    });

    const builtLines: SaleLineItem[] = [];
    let subtotal = 0;
    let totalCost = 0;

    for (const line of payload.lines) {
      const item = itemDataMap.get(line.itemId)!;
      assertUnitQty(line.qty, item.unit, `كمية الصنف «${item.name}»`);
      const qty = roundQty(Math.max(0.001, line.qty));
      const hasExplicitTotal =
        typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
      const lineTotal = hasExplicitTotal
        ? roundMoney(line.lineTotal!)
        : roundMoney(qty * Math.max(0, line.unitPrice));
      const unitPrice = hasExplicitTotal
        ? roundMoney(lineTotal / qty)
        : roundMoney(Math.max(0, line.unitPrice));
      const effectiveCost =
        typeof line.costPrice === 'number' && Number.isFinite(line.costPrice) && line.costPrice >= 0
          ? roundMoney(line.costPrice)
          : payload.overrideCostByItemId && typeof payload.overrideCostByItemId[item.id] === 'number'
            ? roundMoney(Math.max(0, payload.overrideCostByItemId[item.id]))
            : item.buyPrice;
      subtotal = roundMoney(subtotal + lineTotal);
      totalCost = roundMoney(totalCost + qty * effectiveCost);
      builtLines.push({
        itemId: item.id,
        itemName: line.sizeName ? `${item.name} (${line.sizeName})` : item.name,
        unit: validUnitOrDefault(item.unit),
        qty,
        unitPrice,
        costPrice: effectiveCost,
        lineTotal,
        ...(line.sizeName ? { sizeName: line.sizeName } : {}),
        ...(line.sizeMultiplier ? { sizeMultiplier: line.sizeMultiplier } : {}),
        ...(line.taxExempt !== undefined ? { taxExempt: Boolean(line.taxExempt) } : item.taxExempt ? { taxExempt: true } : {}),
        ...(skipStockSet.has(item.id) ? { skipStock: true } : {}),
        ...(typeof line.grossWeight === 'number' && Number.isFinite(line.grossWeight) && line.grossWeight >= 0
          ? { grossWeight: roundQty(line.grossWeight) }
          : {}),
        ...(typeof line.tareWeight === 'number' && Number.isFinite(line.tareWeight) && line.tareWeight >= 0
          ? { tareWeight: roundQty(line.tareWeight) }
          : {}),
        ...(typeof line.netWeight === 'number' && Number.isFinite(line.netWeight) && line.netWeight >= 0
          ? { netWeight: roundQty(line.netWeight) }
          : {}),
        ...(typeof line.cleaningYieldPercent === 'number' &&
        Number.isFinite(line.cleaningYieldPercent) &&
        line.cleaningYieldPercent >= 0 &&
        line.cleaningYieldPercent <= 100
          ? { cleaningYieldPercent: roundMoney(line.cleaningYieldPercent) }
          : {}),
      });
    }

    const serviceFee = roundMoney(Math.max(0, payload.serviceFee));
    const deliveryFee = roundMoney(Math.max(0, payload.deliveryFee || 0));
    if (payload.discount > subtotal + serviceFee + deliveryFee + 0.001) {
      throw new Error('قيمة الخصم لا يمكن أن تتجاوز إجمالي الفاتورة.');
    }
    const discount = roundMoney(Math.max(0, Math.min(payload.discount, subtotal + serviceFee + deliveryFee)));
    const hasExplicitTax = typeof payload.taxAmount === 'number' && Number.isFinite(payload.taxAmount) && payload.taxAmount > 0;
    const taxInclusive = payload.taxInclusive !== undefined ? Boolean(payload.taxInclusive) : true;
    const taxAmount = hasExplicitTax ? roundMoney(Math.max(0, payload.taxAmount!)) : 0;
    const taxRate =
      typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
        ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
        : 0;
    const baseAfterDiscount = roundMoney(Math.max(0, subtotal + serviceFee + deliveryFee - discount));
    const total = hasExplicitTax && !taxInclusive ? roundMoney(baseAfterDiscount + taxAmount) : baseAfterDiscount;
    const subtotalBeforeTax =
      typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
        ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
        : hasExplicitTax && taxInclusive
          ? roundMoney(Math.max(0, total - taxAmount))
          : baseAfterDiscount;

    assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, total);
    const paidAmount =
      payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : total;
    const status = paidAmount >= total ? 'مكتملة' : 'آجل';

    const batch = writeBatch(db);
    for (const [itemId, qtyToDeduct] of neededByItem.entries()) {
      const item = itemDataMap.get(itemId)!;
      const prevQty = isMainBranch ? item.stockQty : branchStockMap.get(itemId) ?? 0;
      const nextQty = roundQty(Math.max(0, prevQty - qtyToDeduct));
      if (isOwnerCaller && isMainBranch) {
        const fullItem = sanitizedItemDoc(item, uid, nextQty);
        if (fullItem) {
          batch.set(doc(db, 'shops', uid, 'items', itemId), fullItem);
        } else {
          const partialItem = {
            stockQty: nextQty,
            updatedAt: serverTimestamp(),
          };
          batch.update(doc(db, 'shops', uid, 'items', itemId), partialItem);
        }
      }
      const bsDocId = makeBranchStockDocId(activeBranchId, itemId);
      const bsPayload = {
        ownerId: uid,
        branchId: activeBranchId,
        itemId: item.id,
        itemName: clampStr(item.name || 'صنف', 100) || 'صنف',
        unit: validUnitOrDefault(item.unit),
        stockQty: nextQty,
        minStock: Math.max(0, Math.min(100_000, Number(item.minStock) || 0)),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'shops', uid, 'branchStock', bsDocId), bsPayload);
    }

    if (customInvoiceNumber) {
      addInvoiceNumberReservation(batch, uid, 'sale', activeBranchId, invoiceNumber, saleId);
    }

    const cleanTableName = payload.tableName
      ? clampStr(stripTablePrefix(payload.tableName), 60)
      : '';
    const collapsedCustomer = collapseDuplicateTablePrefix(payload.customerName);
    const defaultCustomer =
      payload.orderType === 'توصيل'
        ? 'عميل توصيل'
        : payload.orderType === 'صالة'
          ? 'عميل صالة'
          : 'عميل نقدي';
    const customerName =
      clampStr(
        cleanTableName && isCustomerNameSameAsTable(collapsedCustomer, cleanTableName)
          ? defaultCustomer
          : collapsedCustomer,
        SCHEMA_LIMITS.PARTY_NAME_MAX,
      ) || defaultCustomer;
    const customerId = clampStr(payload.customerId || '', 128);
    let cleanShiftId = payload.shiftId ? clampStr(payload.shiftId, 128) : '';
    if (cleanShiftId) {
      if (!isNetworkOnline()) {
        // Offline: do not wait on a server shift check or attach a shift that
        // may close before reconnect (rules reject a queued sale targeting a
        // closed shift). It saves immediately as noShift and syncs cleanly.
        cleanShiftId = '';
      } else {
        // Attach only to a shift confirmed open; unknown/closed/missing -> unattached.
        try {
          const shiftSnap = await getDocFromServer(doc(db, 'shops', uid, 'shifts', cleanShiftId));
          if (!shiftSnap.exists() || (shiftSnap.data() as { status?: string }).status !== 'مفتوحة') cleanShiftId = '';
          else if ((shiftSnap.data() as { ownerId?: string }).ownerId !== uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanShiftId)) {
            cleanShiftId = '';
          }
        } catch { cleanShiftId = ''; }
      }
    }
    const invoiceCurrency =
      clampStr(payload.currency || shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
    const invoiceMarket: MarketCode | undefined =
      payload.market ||
      shop.market ||
      (invoiceCurrency === 'ر.س' ? 'SA' : invoiceCurrency === 'ج.م' ? 'EG' : undefined);
    const sellerName =
      clampStr(
        payload.sellerName !== undefined ? payload.sellerName : shop.shopName,
        SCHEMA_LIMITS.SHOP_NAME_MAX,
      ) || shop.shopName;
    const sellerPhone = clampStr(
      payload.sellerPhone !== undefined ? payload.sellerPhone : shop.phone || '',
      SCHEMA_LIMITS.PHONE_MAX,
    );
    const sellerAddress = clampStr(
      payload.sellerAddress !== undefined ? payload.sellerAddress : shop.address || '',
      SCHEMA_LIMITS.ADDRESS_MAX,
    );
    const sellerTaxNumber = clampStr(
      payload.sellerTaxNumber !== undefined
        ? payload.sellerTaxNumber
        : shop.taxRegistrationNumber || '',
      SCHEMA_LIMITS.TAX_REG_MAX,
    );

    const salePayload: Record<string, unknown> = {
      ownerId: uid,
      branchId: activeBranchId,
      invoiceNumber,
      customerId,
      customerName,
      customerPhone: clampStr(payload.customerPhone, SCHEMA_LIMITS.PHONE_MAX),
      items: builtLines,
      subtotal,
      serviceFee,
      discount,
      total,
      totalCost,
      paidAmount,
      paymentMethod: payload.paymentMethod,
      status,
      notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: payload.invoiceDate || todayDateStr(),
      ...(cleanShiftId ? { shiftId: cleanShiftId } : { noShift: true }),
      ...(payload.orderType ? { orderType: payload.orderType } : {}),
      ...(cleanTableName ? { tableName: cleanTableName } : {}),
      ...(deliveryFee > 0 ? { deliveryFee } : {}),
      ...(() => {
        const cleanPlatform = clampStr(payload.deliveryPlatformName || '', 40);
        if (!cleanPlatform) return {};
        return {
          deliveryPlatformName: cleanPlatform,
          deliveryCommissionPercent: clampCommissionPercent(Number(payload.deliveryCommissionPercent) || 0),
          deliveryCommissionType: payload.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent',
          deliveryCommissionFixedAmount: clampFixedCommission(Number(payload.deliveryCommissionFixedAmount) || 0),
          deliveryCommissionAmount: roundMoney(
            Math.max(0, Math.min(10000000, Number(payload.deliveryCommissionAmount) || 0)),
          ),
        };
      })(),
      subtotalBeforeTax,
      taxAmount,
      taxRate,
      taxInclusive,
      currency: invoiceCurrency,
      ...(invoiceMarket ? { market: invoiceMarket } : {}),
      sellerName,
      sellerPhone,
      sellerAddress,
      sellerTaxNumber,
      createdIso: payload.createdIso || new Date().toISOString(),
      ...(payload.cashierName ? { cashierName: clampStr(payload.cashierName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
      ...(payload.overrideReason ? { overrideReason: clampStr(payload.overrideReason, SCHEMA_LIMITS.OVERRIDE_REASON_MAX) } : {}),
      ...(payload.approvedByName ? { approvedByName: clampStr(payload.approvedByName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    batch.set(doc(db, 'shops', uid, 'sales', saleId), salePayload);

    if (paidAmount > 0) {
      const txId = generateId('tx');
      const treasuryPayload: Record<string, unknown> = {
        ownerId: uid,
        branchId: activeBranchId,
        type: 'وارد',
        category: 'مبيعات',
        amount: paidAmount,
        description: clampStr(
          `فاتورة مبيعات ${invoiceNumber} - ${customerName}`,
          SCHEMA_LIMITS.TX_DESC_MAX,
        ),
        referenceType: 'sale',
        referenceId: saleId,
        txDate: payload.invoiceDate || todayDateStr(),
        ...(cleanShiftId ? { shiftId: cleanShiftId } : {}),
        currency: invoiceCurrency,
        createdAt: serverTimestamp(),
        paymentMethod: payload.paymentMethod,
      };
      batch.set(doc(db, 'shops', uid, 'treasury', txId), treasuryPayload);
    }

    const hasAudit = Boolean(payload.overrideReason || payload.approvedByName);
    if (hasAudit) {
      addAuditLogToBatch(batch, uid, {
        actor,
        branchId: activeBranchId,
        action: 'تجاوز خصم/سعر',
        entityType: 'فاتورة مبيعات',
        entityId: saleId,
        entityLabel: `${invoiceNumber} — ${customerName}`,
        details: clampStr(
          `تجاوز سعر/خصم على ${invoiceNumber} · السبب: ${payload.overrideReason || 'غير محدد'} · الموافق: ${payload.approvedByName || 'المدير'} · الخصم: ${discount} · الإجمالي: ${total}`,
          SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
        ),
      });
    }

    await commitFirestoreWrite(batch.commit());
    return { saleId, invoiceNumber };
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && !error.message.includes('permission')) {
      if (
        error.message.includes('الكمية المتوفرة') ||
        error.message.includes('الصنف غير موجود') ||
        error.message.includes('ملف المحل') ||
        error.message.includes('لا يمكن أن تكون') ||
        error.message.includes('لا يمكن أن يكون') ||
        error.message.includes('لا يمكن أن تتجاوز') ||
        error.message.includes('أكبر من صفر') ||
        error.message.includes('تعذر الحفظ بسبب صلاحيات الأمان.')
      ) {
        throw error;
      }
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSaleInvoice(
  uid: string,
  saleId: string,
  payload: {
    invoiceNumber?: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    lines: {
      itemId: string;
      qty: number;
      unitPrice: number;
      lineTotal?: number;
      costPrice?: number;
      sizeName?: string;
      sizeMultiplier?: number;
      taxExempt?: boolean;
      skipStock?: boolean;
      grossWeight?: number;
      tareWeight?: number;
      netWeight?: number;
      cleaningYieldPercent?: number;
    }[];
    serviceFee: number;
    discount: number;
    paymentMethod: PaymentMethod;
    paidAmount: number;
    notes: string;
    invoiceDate: string;
    subtotalBeforeTax?: number;
    taxAmount?: number;
    taxRate?: number;
    taxInclusive?: boolean;
    deliveryFee?: number;
    deliveryPlatformName?: string;
    deliveryCommissionPercent?: number;
    deliveryCommissionType?: 'percent' | 'fixed';
    deliveryCommissionFixedAmount?: number;
    deliveryCommissionAmount?: number;
    cashierName?: string;
    overrideReason?: string;
    approvedByName?: string;
  },
  actor?: AuditActor,
): Promise<{ saleId: string; invoiceNumber: string }> {
  if (isLocalOfflineUid(uid)) {
  assertNotReadOnly();
    return updateLocalSaleInvoice(saleId, payload, actor);
  }

  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }
  if (!Number.isFinite(payload.serviceFee) || payload.serviceFee < 0) {
    throw new Error('رسوم الخدمة لا يمكن أن تكون قيمة سالبة.');
  }
  if (!Number.isFinite(payload.discount) || payload.discount < 0) {
    throw new Error('قيمة الخصم لا يمكن أن تكون سالبة.');
  }
  if (
    payload.deliveryCommissionPercent !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionPercent) ||
      payload.deliveryCommissionPercent < 0 ||
      payload.deliveryCommissionPercent > 100)
  ) {
    throw new Error('نسبة عمولة شركة التوصيل يجب أن تكون بين 0 و 100.');
  }
  if (
    payload.deliveryCommissionAmount !== undefined &&
    (!Number.isFinite(payload.deliveryCommissionAmount) || payload.deliveryCommissionAmount < 0)
  ) {
    throw new Error('قيمة عمولة شركة التوصيل لا يمكن أن تكون سالبة.');
  }
  assertInvoiceDateNotFuture(payload.invoiceDate);
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitPrice, 'سعر الصنف');
  }

  const path = `shops/${uid}/sales/${saleId}`;

  try {
    const saleRef = doc(db, 'shops', uid, 'sales', saleId);
    const saleSnap = await getDocSmart(saleRef);
    if (!saleSnap.exists()) {
      throw new Error('الفاتورة غير موجودة.');
    }
    const current = saleSnap.data() as SaleInvoice;
    if (current.isReturn) throw new Error('لا يمكن تعديل مستند مرتجع مبيعات.');
    if (current.status === 'ملغاة') {
      throw new Error('لا يمكن تعديل فاتورة ملغاة.');
    }
    {
      const bId = current.branchId && isConcreteBranchId(current.branchId) ? current.branchId : MAIN_BRANCH_ID;
      if ((await fetchReturnDocs(uid, 'sales', bId, saleId)).length > 0) {
        throw new Error('لا يمكن تعديل فاتورة عليها مرتجعات؛ المرتجع مرتبط بكمياتها وأسعارها الأصلية.');
      }
    }

    const oldLineSnapshotMap = new Map<string, SaleLineItem>();
    for (const oldLine of current.items) {
      if (!oldLineSnapshotMap.has(oldLine.itemId)) {
        oldLineSnapshotMap.set(oldLine.itemId, oldLine);
      }
    }

    const saleBranchId =
      current.branchId && isConcreteBranchId(current.branchId)
        ? current.branchId
        : MAIN_BRANCH_ID;
    const isMainBranch = saleBranchId === MAIN_BRANCH_ID;
    const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;

    const allItemIds = Array.from(
      new Set([...current.items.map((l) => l.itemId), ...payload.lines.map((l) => l.itemId)]),
    );
    const itemSnaps = await Promise.all(
      allItemIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        allItemIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(saleBranchId, id))),
        ),
      );
      bSnaps.forEach((bSnap, idx) => {
        if (bSnap.exists()) {
          const qty = Number((bSnap.data() as { stockQty?: unknown }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(allItemIds[idx], roundQty(qty));
        }
      });
    }

    const kindByItemId = new Map<string, string | undefined>();
    itemSnaps.forEach((snap) => {
      if (snap.exists()) kindByItemId.set(snap.id, (snap.data() as FishItem).itemKind);
    });
    const isSkipStockLine = (itemId: string, flag?: boolean) =>
      Boolean(flag) || kindByItemId.get(itemId) === 'طبق بيع';
    const oldQtyMap = new Map<string, number>();
    for (const oldLine of current.items) {
      if (isSkipStockLine(oldLine.itemId, oldLine.skipStock)) continue;
      oldQtyMap.set(oldLine.itemId, roundQty((oldQtyMap.get(oldLine.itemId) || 0) + oldLine.qty));
    }
    const newQtyMap = new Map<string, number>();
    for (const line of payload.lines) {
      const skip = line.skipStock ?? oldLineSnapshotMap.get(line.itemId)?.skipStock;
      if (isSkipStockLine(line.itemId, skip)) continue;
      const q = roundQty(Math.max(0.001, line.qty));
      newQtyMap.set(line.itemId, roundQty((newQtyMap.get(line.itemId) || 0) + q));
    }

    const itemDataMap = new Map<string, FishItem>();
    const nextStockByItem = new Map<string, number>();

    itemSnaps.forEach((snap, idx) => {
      const itemId = allItemIds[idx];
      const oldQty = oldQtyMap.get(itemId) || 0;
      const newQty = newQtyMap.get(itemId) || 0;
      const delta = roundQty(newQty - oldQty);

      if (!snap.exists()) {
        if (newQty > 0 && (delta > 0 || !oldLineSnapshotMap.has(itemId))) {
          throw new Error('أحد الأصناف المختارة غير موجود في المخزون.');
        }
        return;
      }

      const data = { ...(snap.data() as Omit<FishItem, 'id'>), id: snap.id };
      itemDataMap.set(snap.id, data);

      if (delta !== 0) {
        const availQty = isMainBranch ? roundQty(data.stockQty) : branchStockMap.get(itemId) ?? 0;
        const nextStock = roundQty(availQty - delta);
        if (nextStock < 0) {
          throw new Error(
            `الكمية المتوفرة من "${data.name}" (${availQty} ${data.unit}) لا تكفي لتعديل الكمية المطلوبة.`,
          );
        }
        nextStockByItem.set(itemId, nextStock);
      }
    });

    const builtLines: SaleLineItem[] = [];
    let subtotal = 0;
    let totalCost = 0;

    for (const line of payload.lines) {
      const catalogItem = itemDataMap.get(line.itemId);
      const oldSnap = oldLineSnapshotMap.get(line.itemId);
      const sizeName = line.sizeName ?? oldSnap?.sizeName;
      const itemName =
        line.sizeName && catalogItem
          ? `${catalogItem.name} (${line.sizeName})`
          : (oldSnap?.itemName ?? catalogItem?.name ?? 'صنف');
      const unit = catalogItem?.unit ?? oldSnap?.unit ?? 'كجم';
      assertUnitQty(line.qty, unit, `كمية الصنف «${itemName}»`);
      const costPrice =
        typeof line.costPrice === 'number' && Number.isFinite(line.costPrice) && line.costPrice >= 0
          ? roundMoney(line.costPrice)
          : (oldSnap?.costPrice ?? catalogItem?.buyPrice ?? 0);
      const taxExempt = line.taxExempt ?? oldSnap?.taxExempt ?? catalogItem?.taxExempt;
      const skipStock = isSkipStockLine(line.itemId, line.skipStock ?? oldSnap?.skipStock);

      const qty = roundQty(Math.max(0.001, line.qty));
      const hasExplicitTotal =
        typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
      const lineTotal = hasExplicitTotal
        ? roundMoney(line.lineTotal!)
        : roundMoney(qty * Math.max(0, line.unitPrice));
      const unitPrice = hasExplicitTotal
        ? roundMoney(lineTotal / qty)
        : roundMoney(Math.max(0, line.unitPrice));

      subtotal = roundMoney(subtotal + lineTotal);
      totalCost = roundMoney(totalCost + qty * costPrice);
      builtLines.push({
        itemId: line.itemId,
        itemName,
        unit,
        qty,
        unitPrice,
        costPrice,
        lineTotal,
        ...(sizeName ? { sizeName } : {}),
        ...((line.sizeMultiplier ?? oldSnap?.sizeMultiplier)
          ? { sizeMultiplier: line.sizeMultiplier ?? oldSnap?.sizeMultiplier }
          : {}),
        ...(taxExempt !== undefined ? { taxExempt: Boolean(taxExempt) } : {}),
        ...(skipStock ? { skipStock: true } : {}),
        ...(typeof line.grossWeight === 'number' && Number.isFinite(line.grossWeight) && line.grossWeight >= 0
          ? { grossWeight: roundQty(line.grossWeight) }
          : {}),
        ...(typeof line.tareWeight === 'number' && Number.isFinite(line.tareWeight) && line.tareWeight >= 0
          ? { tareWeight: roundQty(line.tareWeight) }
          : {}),
        ...(typeof line.netWeight === 'number' && Number.isFinite(line.netWeight) && line.netWeight >= 0
          ? { netWeight: roundQty(line.netWeight) }
          : {}),
        ...(typeof line.cleaningYieldPercent === 'number' &&
        Number.isFinite(line.cleaningYieldPercent) &&
        line.cleaningYieldPercent >= 0 &&
        line.cleaningYieldPercent <= 100
          ? { cleaningYieldPercent: roundMoney(line.cleaningYieldPercent) }
          : {}),
      });
    }

    const invoiceNumber = clampStr(payload.invoiceNumber || '', 40) || current.invoiceNumber;
    const numberChanged = normalizeInvoiceNumberKey(invoiceNumber) !== normalizeInvoiceNumberKey(current.invoiceNumber);
    if (numberChanged) {
      await assertInvoiceNumberUnused(uid, 'sales', saleBranchId, invoiceNumber, saleId);
      await advanceCounterPastCustom(uid, 'sale', invoiceNumber);
    }
    const serviceFee = roundMoney(Math.max(0, payload.serviceFee));
    if (payload.deliveryFee !== undefined && (!Number.isFinite(payload.deliveryFee) || payload.deliveryFee < 0)) {
      throw new Error('رسوم التوصيل لا يمكن أن تكون قيمة سالبة.');
    }
    const deliveryFee =
      payload.deliveryFee !== undefined
        ? roundMoney(Math.max(0, payload.deliveryFee))
        : roundMoney(Math.max(0, current.deliveryFee || 0));
    if (payload.discount > subtotal + serviceFee + deliveryFee + 0.001) {
      throw new Error('قيمة الخصم لا يمكن أن تتجاوز إجمالي الفاتورة.');
    }
    const discount = roundMoney(
      Math.max(0, Math.min(payload.discount, subtotal + serviceFee + deliveryFee)),
    );
    const baseAfterDiscount = roundMoney(
      Math.max(0, subtotal + serviceFee + deliveryFee - discount),
    );
    const hasTaxPayload = typeof payload.taxRate === 'number' || typeof payload.taxAmount === 'number';
    const taxInclusive = payload.taxInclusive !== undefined ? Boolean(payload.taxInclusive) : current.taxInclusive !== false;
    const taxRate =
      typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
        ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
        : typeof current.taxRate === 'number'
          ? current.taxRate
          : 0;
    const taxAmount = hasTaxPayload
      ? roundMoney(Math.max(0, Number(payload.taxAmount) || 0))
      : 0;
    const total = hasTaxPayload && !taxInclusive ? roundMoney(baseAfterDiscount + taxAmount) : baseAfterDiscount;
    const subtotalBeforeTax = hasTaxPayload
      ? typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
        ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
        : taxInclusive
          ? roundMoney(Math.max(0, total - taxAmount))
          : baseAfterDiscount
      : total;
    assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, total);
    const paidAmount =
      payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : total;
    const status = paidAmount >= total ? 'مكتملة' : 'آجل';

    const batch = writeBatch(db);
    if (numberChanged) {
      addInvoiceNumberReservation(batch, uid, 'sale', saleBranchId, invoiceNumber, saleId);
    }
    for (const [itemId, nextStock] of nextStockByItem.entries()) {
      const data = itemDataMap.get(itemId);
      if (canTouchMainItem) {
        const fullItem = data ? sanitizedItemDoc(data, uid, nextStock) : null;
        if (fullItem) batch.set(doc(db, 'shops', uid, 'items', itemId), fullItem);
        else batch.update(doc(db, 'shops', uid, 'items', itemId), {
          stockQty: nextStock,
          updatedAt: serverTimestamp(),
        });
      }
      if (data) {
        batch.set(
          doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(saleBranchId, itemId)),
          {
            ownerId: uid,
            branchId: saleBranchId,
            itemId,
            itemName: data.name.slice(0, 100),
            unit: validUnitOrDefault(data.unit),
            stockQty: nextStock,
            minStock: Math.max(0, Math.min(100_000, Number(data.minStock) || 0)),
            updatedAt: serverTimestamp(),
          }
        );
      }
    }

    const collapsedCustomer = collapseDuplicateTablePrefix(payload.customerName);
    const defaultCustomer =
      current.orderType === 'توصيل'
        ? 'عميل توصيل'
        : current.orderType === 'صالة'
          ? 'عميل صالة'
          : 'عميل نقدي';
    const customerName =
      clampStr(
        current.tableName && isCustomerNameSameAsTable(collapsedCustomer, current.tableName)
          ? defaultCustomer
          : collapsedCustomer,
        SCHEMA_LIMITS.PARTY_NAME_MAX,
      ) || defaultCustomer;
    const customerId = clampStr(payload.customerId || '', 128);
    const txDate = payload.invoiceDate || current.invoiceDate || todayDateStr();

    batch.update(saleRef, {
      invoiceNumber,
      customerId,
      customerName,
      customerPhone: clampStr(payload.customerPhone, SCHEMA_LIMITS.PHONE_MAX),
      items: builtLines,
      subtotal,
      serviceFee,
      discount,
      total,
      totalCost,
      paidAmount,
      paymentMethod: payload.paymentMethod,
      status,
      notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: txDate,
      deliveryFee,
      ...(hasTaxPayload ? { subtotalBeforeTax, taxAmount, taxRate, taxInclusive } : {}),
      ...(payload.deliveryPlatformName !== undefined
        ? (() => {
            const cleanPlatform = clampStr(payload.deliveryPlatformName || '', 40);
            return {
              deliveryPlatformName: cleanPlatform,
              deliveryCommissionPercent: cleanPlatform
                ? clampCommissionPercent(Number(payload.deliveryCommissionPercent) || 0)
                : 0,
              deliveryCommissionType: cleanPlatform && payload.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent',
              deliveryCommissionFixedAmount: cleanPlatform ? clampFixedCommission(Number(payload.deliveryCommissionFixedAmount) || 0) : 0,
              deliveryCommissionAmount: cleanPlatform
                ? roundMoney(Math.max(0, Math.min(10000000, Number(payload.deliveryCommissionAmount) || 0)))
                : 0,
            };
          })()
        : {}),
      ...(payload.cashierName ? { cashierName: clampStr(payload.cashierName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
      ...(payload.overrideReason ? { overrideReason: clampStr(payload.overrideReason, SCHEMA_LIMITS.OVERRIDE_REASON_MAX) } : {}),
      ...(payload.approvedByName ? { approvedByName: clampStr(payload.approvedByName, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
      updatedAt: serverTimestamp(),
    });

    const paidDiff = roundMoney(paidAmount - current.paidAmount);
    if (paidDiff !== 0) {
      const saleCurrency =
        clampStr(current.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) ||
        (await resolveShopCurrency(uid));
      const txId = generateId('tx');
      if (paidDiff > 0) {
        batch.set(doc(db, 'shops', uid, 'treasury', txId), {
          ownerId: uid,
          branchId: saleBranchId,
          type: 'وارد',
          category: 'مبيعات',
          amount: paidDiff,
          description: clampStr(
            `تعديل فاتورة مبيعات ${invoiceNumber} - ${customerName}`,
            SCHEMA_LIMITS.TX_DESC_MAX,
          ),
          referenceType: 'sale',
          referenceId: saleId,
          txDate,
          currency: saleCurrency,
          createdAt: serverTimestamp(),
          paymentMethod: payload.paymentMethod,
        });
      } else {
        batch.set(doc(db, 'shops', uid, 'treasury', txId), {
          ownerId: uid,
          branchId: saleBranchId,
          type: 'منصرف',
          category: 'استرداد',
          amount: roundMoney(Math.abs(paidDiff)),
          description: clampStr(
            `فرق تعديل فاتورة مبيعات ${invoiceNumber} - ${customerName}`,
            SCHEMA_LIMITS.TX_DESC_MAX,
          ),
          referenceType: 'sale',
          referenceId: saleId,
          txDate,
          currency: saleCurrency,
          createdAt: serverTimestamp(),
          paymentMethod: payload.paymentMethod,
        });
      }
    }

    addAuditLogToBatch(batch, uid, {
      actor,
      branchId: saleBranchId,
      action: 'تعديل',
      entityType: 'فاتورة مبيعات',
      entityId: saleId,
      entityLabel: `${invoiceNumber} — ${customerName}`,
      details: `تعديل فاتورة مبيعات ${invoiceNumber}: الإجمالي ${current.total} ← ${total} (المدفوع ${current.paidAmount} ← ${paidAmount})`,
    });

    if (payload.overrideReason || payload.approvedByName) {
      addAuditLogToBatch(batch, uid, {
        actor,
        branchId: saleBranchId,
        action: 'تجاوز خصم/سعر',
        entityType: 'فاتورة مبيعات',
        entityId: saleId,
        entityLabel: `${invoiceNumber} — ${customerName}`,
        details: clampStr(
          `تجاوز سعر/خصم عند تعديل ${invoiceNumber} · السبب: ${payload.overrideReason || 'غير محدد'} · الموافق: ${payload.approvedByName || 'المدير'}`,
          SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
        ),
      });
    }

    await commitFirestoreWrite(batch.commit());
    return { saleId, invoiceNumber };
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && !error.message.includes('permission')) {
      if (
        error.message.includes('الكمية المتوفرة') ||
        error.message.includes('غير موجود') ||
        error.message.includes('لا يمكن تعديل') ||
        error.message.includes('لا يمكن أن تكون') ||
        error.message.includes('لا يمكن أن يكون') ||
        error.message.includes('لا يمكن أن تتجاوز') ||
        error.message.includes('أكبر من صفر')
      ) {
        throw error;
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveSaleEtaResult(
  uid: string,
  saleId: string,
  patch: {
    etaStatus: 'pending' | 'submitted' | 'valid' | 'invalid' | 'rejected' | 'error';
    etaUuid?: string;
    etaSubmissionId?: string;
    etaLongId?: string;
    etaSubmittedAt?: string;
    etaResponseMessage?: string;
  },
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    saveLocalSaleEtaResult(saleId, patch);
    return;
  }
  const path = `shops/${uid}/sales/${saleId}`;
  const validStatuses = ['pending', 'submitted', 'valid', 'invalid', 'rejected', 'error'] as const;
  if (!validStatuses.includes(patch.etaStatus)) return;
  const data: Record<string, unknown> = {
    etaStatus: patch.etaStatus,
    updatedAt: serverTimestamp(),
  };
  if (patch.etaUuid !== undefined) data.etaUuid = clampStr(String(patch.etaUuid), 100);
  if (patch.etaSubmissionId !== undefined) data.etaSubmissionId = clampStr(String(patch.etaSubmissionId), 100);
  if (patch.etaLongId !== undefined) data.etaLongId = clampStr(String(patch.etaLongId), 150);
  if (patch.etaSubmittedAt !== undefined) data.etaSubmittedAt = clampStr(String(patch.etaSubmittedAt), 40);
  if (patch.etaResponseMessage !== undefined) data.etaResponseMessage = clampStr(String(patch.etaResponseMessage), 300);
  try {
    await commitFirestoreWrite(updateDoc(doc(db, 'shops', uid, 'sales', saleId), data));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function collectSalePayment(
  uid: string,
  sale: SaleInvoice,
  amountToCollect: number,
  options?: { paymentMethod?: PaymentMethod; platformSettlement?: boolean; shiftId?: string },
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    collectLocalSalePayment(sale, amountToCollect, options);
    return;
  }

  const path = `shops/${uid}/sales/${sale.id}`;
  try {
    const saleRef = doc(db, 'shops', uid, 'sales', sale.id);
    const snap = await getDocSmart(saleRef);
    if (!snap.exists()) throw new Error('الفاتورة غير موجودة.');
    const current = snap.data() as SaleInvoice;
    if (current.isReturn) throw new Error('مستند المرتجع لا يُحصَّل منه؛ التحصيل يكون على الفاتورة الأصلية.');
    if (current.status === 'ملغاة') throw new Error('لا يمكن تحصيل فاتورة ملغاة.');
    // Validate against the stored invoice (single source of truth), not the
    // possibly stale copy passed by the caller; over-collection is blocked.
    // Returns reduce what is still owed, so net them out of the remaining.
    const collectBranchId = current.branchId && isConcreteBranchId(current.branchId) ? current.branchId : MAIN_BRANCH_ID;
    const priorReturns = await fetchReturnDocs(uid, 'sales', collectBranchId, sale.id);
    const remaining = roundMoney(Math.max(0, current.total - returnedTotalAbs(sale.id, priorReturns) - current.paidAmount));
    const commission = options?.platformSettlement ? roundMoney(Math.max(0, current.deliveryCommissionAmount || 0)) : 0;
    if (options?.platformSettlement && commission <= 0) throw new Error('تسوية المنصة تتطلب عمولة توصيل أكبر من صفر.');
    if (remaining <= 0.001) throw new Error('هذه الفاتورة مسددة بالكامل؛ لا يمكن تسويتها مرة أخرى.');
    // Commission may cap at/above the remaining (zero net transfer): apply
    // only what closes the debt, collect 0, record no bank/cash movement.
    const commissionApplied = options?.platformSettlement ? Math.min(commission, remaining) : 0;
    const collect = commissionApplied >= remaining - 0.001 && options?.platformSettlement
      ? 0
      : assertCollectionWithinRemaining(amountToCollect, remaining - commissionApplied, 'مبلغ التحصيل');
    if (options?.platformSettlement && Math.abs(collect + commissionApplied - remaining) > 0.001) throw new Error('صافي تحويل المنصة + العمولة يجب أن يساوي المتبقي.');
    const newPaid = roundMoney(current.paidAmount + collect + commissionApplied);
    const newStatus = newPaid >= current.total - returnedTotalAbs(sale.id, priorReturns) ? 'مكتملة' : 'آجل';

    const batch = writeBatch(db);
    batch.update(saleRef, {
      paidAmount: newPaid,
      status: newStatus,
      ...(options?.platformSettlement
        ? { platformCommissionSettled: roundMoney(Math.max(0, current.platformCommissionSettled || 0) + commissionApplied) }
        : {}),
      updatedAt: serverTimestamp(),
    });

    const saleCurrency =
      clampStr(current.currency || sale.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) ||
      (await resolveShopCurrency(uid));
    const saleBranchId =
      current.branchId && isConcreteBranchId(current.branchId)
        ? current.branchId
        : MAIN_BRANCH_ID;
    const txId = generateId('tx');
    if (collect > 0) batch.set(doc(db, 'shops', uid, 'treasury', txId), {
      ownerId: uid,
      branchId: saleBranchId,
      type: 'وارد',
      category: 'تحصيل آجل',
      amount: collect,
      description: clampStr(
        `تحصيل آجل فاتورة ${current.invoiceNumber} - ${current.customerName}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'sale',
      referenceId: sale.id,
      txDate: todayDateStr(),
      // Money moves in the collecting shift, not the invoice's shift.
      ...(options?.shiftId ? { shiftId: clampStr(options.shiftId, 128) } : {}),
      currency: saleCurrency,
      createdAt: serverTimestamp(),
      paymentMethod: options?.platformSettlement ? 'تحويل بنكي' : options?.paymentMethod || 'نقدي',
    });

    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && error.message.includes('ملغاة')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelSaleInvoice(
  uid: string,
  sale: SaleInvoice,
  actor?: AuditActor,
  options?: { shiftId?: string },
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    const localSale = readLocalDbSnapshot().sales.find((x) => x.id === sale.id);
    if (localSale?.isReturn) throw new Error('لا يمكن إلغاء مستند مرتجع مبيعات.');
    if (readLocalDbSnapshot().sales.some((x) => x.isReturn && x.originalInvoiceId === sale.id && x.status !== 'ملغاة')) {
      throw new Error('لا يمكن إلغاء فاتورة عليها مرتجعات؛ أكمل الإرجاع بمرتجع مبيعات بدلاً من الإلغاء حتى لا يتضاعف رد المخزون والمال.');
    }
    // Guard BEFORE restoring FEFO batches/ingredients so a blocked fractional-piece
    // cancellation leaves batches, stock, treasury, and invoice status untouched.
    assertLocalSaleCancelSafeForPieceUnits(sale);
    // Restore FEFO batch quantities (and recipe-ingredient stock) first;
    // idempotent via reversal movements, then restore direct line stock.
    await restoreBatchesForCancelledSale(uid, sale.id, sale.invoiceNumber);
    cancelLocalSaleInvoice(sale, actor, options);
    return;
  }

  const path = `shops/${uid}/sales/${sale.id}`;
  try {
    const saleRef = doc(db, 'shops', uid, 'sales', sale.id);
    const saleSnap = await getDocSmart(saleRef);
    if (!saleSnap.exists()) throw new Error('الفاتورة غير موجودة.');
    const current = saleSnap.data() as SaleInvoice;
    if (current.isReturn) throw new Error('لا يمكن إلغاء مستند مرتجع مبيعات.');
    const saleBranchId =
      current.branchId && isConcreteBranchId(current.branchId)
        ? current.branchId
        : MAIN_BRANCH_ID;
    const isMainBranch = saleBranchId === MAIN_BRANCH_ID;
    const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;
    if (current.status !== 'ملغاة' && (await fetchReturnDocs(uid, 'sales', saleBranchId, sale.id)).length > 0) {
      throw new Error('لا يمكن إلغاء فاتورة عليها مرتجعات؛ أكمل الإرجاع بمرتجع مبيعات بدلاً من الإلغاء حتى لا يتضاعف رد المخزون والمال.');
    }

    // All-or-nothing: every read/validation first (server-confirmed where
    // money/stock reversal depends on it), then ONE batch commit with the
    // batch/ingredient restore, direct stock, treasury reversal, sale
    // status and audit. Any failure before commit writes nothing.
    const restorePlan = await planCloudRestoreForCancelledSale(
      uid, sale.id, current.invoiceNumber, saleBranchId,
    );
    if (current.status === 'ملغاة') {
      // Legacy repair only: restore anything not yet restored, atomically.
      if (restorePlan) {
        const repairBatch = writeBatch(db);
        restorePlan.applyToBatch(repairBatch);
        await commitFirestoreWrite(repairBatch.commit());
      }
      return;
    }

    const ingredientAdd = restorePlan?.ingredientAdd ?? new Map<string, number>();
    const itemIds = Array.from(new Set([
      ...current.items.map((l) => l.itemId),
      ...ingredientAdd.keys(),
    ]));
    const itemSnaps = await Promise.all(
      itemIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const kindByItemId = new Map<string, string | undefined>();
    itemSnaps.forEach((snap) => {
      if (snap.exists()) kindByItemId.set(snap.id, (snap.data() as FishItem).itemKind);
    });
    const restoreMap = new Map<string, number>();
    const lineNameMap = new Map<string, string>();
    const lineUnitMap = new Map<string, string>();
    for (const line of current.items) {
      if (line.skipStock || kindByItemId.get(line.itemId) === 'طبق بيع') continue;
      restoreMap.set(line.itemId, roundQty((restoreMap.get(line.itemId) || 0) + line.qty));
      if (!lineNameMap.has(line.itemId) && line.itemName) lineNameMap.set(line.itemId, line.itemName);
      if (!lineUnitMap.has(line.itemId) && line.unit) lineUnitMap.set(line.itemId, line.unit);
    }
    // Ingredient qty merges into the same stock update (one write per doc).
    for (const [itemId, add] of ingredientAdd.entries()) {
      restoreMap.set(itemId, roundQty((restoreMap.get(itemId) || 0) + add));
    }
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        itemIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(saleBranchId, id))),
        ),
      );
      bSnaps.forEach((bSnap, idx) => {
        if (bSnap.exists()) {
          const qty = Number((bSnap.data() as { stockQty?: unknown }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(itemIds[idx], roundQty(qty));
        }
      });
    }
    // Ingredient items must exist here too, else their marker would be
    // written without the qty (plan already verified them on the server).
    itemSnaps.forEach((snap, idx) => {
      if (ingredientAdd.has(itemIds[idx]) && !snap.exists()) {
        throw new Error('تعذر استرجاع مكوّن وصفة: الصنف غير موجود. لم يُلغَ البيع.');
      }
    });
    // Block cancelling historical invoices that would restore fractional 'قطعة'
    // quantities or leave a fractional balance — before any treasury/batch write.
    assertCancelDoesNotCreateFractionalStock(
      itemSnaps.flatMap((snap, idx) => {
        if (!snap.exists()) return [];
        const itemData = snap.data() as FishItem;
        const itemId = itemIds[idx];
        const addQty = restoreMap.get(itemId) || 0;
        if (!addQty) return [];
        const prevQty = isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0;
        return [{
          itemName: itemData.name || lineNameMap.get(itemId) || itemId,
          unit: itemData.unit || lineUnitMap.get(itemId),
          prevQty,
          deltaQty: addQty,
        }];
      }),
      'فاتورة البيع',
    );

    // Server-confirmed, branch-scoped treasury read (rules require
    // ownerId+branchId for branch cashiers). Legacy owner-only fallback
    // only when the scoped server result is truly empty and money was
    // actually paid. Read failure aborts — never fall back to paidAmount.
    let saleTxsSnap = await getDocsFromServer(query(
      collection(db, 'shops', uid, 'treasury'),
      where('ownerId', '==', uid),
      where('branchId', '==', saleBranchId),
      where('referenceId', '==', sale.id), limit(100),
    ));
    if (saleTxsSnap.empty && current.paidAmount > 0) {
      saleTxsSnap = await getDocsFromServer(query(
        collection(db, 'shops', uid, 'treasury'),
        where('ownerId', '==', uid),
        where('referenceId', '==', sale.id), limit(100),
      ));
    }
    const saleTxs = saleTxsSnap.docs.map((d) => d.data() as TreasuryTransaction);
    const reversals = computeSaleReversal(current, saleTxs);
    const saleCurrency =
      clampStr(current.currency || sale.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) ||
      (await resolveShopCurrency(uid));

    const batch = writeBatch(db);
    restorePlan?.applyToBatch(batch, new Set(ingredientAdd.keys()));
    itemSnaps.forEach((snap, idx) => {
      if (snap.exists()) {
        const itemData = snap.data() as FishItem;
        const itemId = itemIds[idx];
        const addQty = restoreMap.get(itemId) || 0;
        if (!addQty) return;
        const prevQty = isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0;
        const nextQty = roundQty(prevQty + addQty);
        if (canTouchMainItem) {
          batch.update(snap.ref, {
            stockQty: nextQty,
            updatedAt: serverTimestamp(),
          });
        }
        batch.set(
          doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(saleBranchId, itemId)),
          {
            ownerId: uid,
            branchId: saleBranchId,
            itemId,
            itemName: itemData.name.slice(0, 100),
            unit: validUnitOrDefault(itemData.unit),
            stockQty: nextQty,
            minStock: Math.max(0, Math.min(100_000, Number(itemData.minStock) || 0)),
            updatedAt: serverTimestamp(),
          }
        );
      }
    });

    batch.update(saleRef, {
      status: 'ملغاة',
      updatedAt: serverTimestamp(),
    });

    for (const reversal of reversals) {
      const txId = generateId('tx');
      batch.set(doc(db, 'shops', uid, 'treasury', txId), {
        ownerId: uid,
        branchId: saleBranchId,
        type: 'منصرف',
        category: 'استرداد',
        amount: reversal.amount,
        paymentMethod: reversal.paymentMethod,
        description: clampStr(
          `مرتجع / إلغاء فاتورة مبيعات ${current.invoiceNumber}`,
          SCHEMA_LIMITS.TX_DESC_MAX,
        ),
        referenceType: 'sale',
        referenceId: sale.id,
        txDate: todayDateStr(),
        // Refund leaves the drawer/bank in the cancelling shift.
        ...(options?.shiftId ? { shiftId: clampStr(options.shiftId, 128) } : {}),
        currency: saleCurrency,
        createdAt: serverTimestamp(),
      });
    }

    addAuditLogToBatch(batch, uid, {
      actor,
      branchId: saleBranchId,
      action: 'إلغاء',
      entityType: 'فاتورة مبيعات',
      entityId: sale.id,
      entityLabel: `${current.invoiceNumber} — ${current.customerName}`,
      details: `إلغاء فاتورة مبيعات بقيمة ${current.total} واسترجاع كميات الأصناف للمخزون`,
    });

    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    if (isValidationError(error)) throw error;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createPurchaseInvoice(
  uid: string,
  payload: {
    invoiceNumber?: string;
    supplierId?: string;
    supplierName: string;
    supplierPhone: string;
    lines: {
      itemId: string;
      qty: number;
      unitCost: number;
      lineTotal?: number;
      updateItemBuyPrice: boolean;
      expiryDate?: string;
    }[];
    paymentMethod: PaymentMethod;
    paidAmount: number;
    notes: string;
    invoiceDate: string;
    subtotalBeforeTax?: number;
    taxAmount?: number;
    taxRate?: number;
    taxInclusive?: boolean;
    currency?: string;
    market?: MarketCode;
    branchId?: string;
    shiftId?: string;
  },
): Promise<{ purchaseId: string; invoiceNumber: string }> {
  assertNotReadOnly();
  const activeBranchId = resolveWriteBranchId(payload.branchId);
  if (isLocalOfflineUid(uid)) {
    return createLocalPurchaseInvoice({ ...payload, branchId: activeBranchId });
  }

  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }
  assertInvoiceDateNotFuture(payload.invoiceDate, 'تاريخ فاتورة المشتريات');
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitCost, 'سعر شراء الصنف');
  }

  const purchaseId = generateId('pur');
  const path = `shops/${uid}/purchases/${purchaseId}`;

  try {
    const shopRef = doc(db, 'shops', uid);
    const shopSnap = await getShopForNumbering(shopRef);
    if (!shopSnap.exists()) throw new Error('تعذر العثور على ملف المحل.');
    const shop = shopSnap.data() as ShopProfile;
    const customInvoiceNumber = clampStr(payload.invoiceNumber || '', 40);
    const isOwnerCaller = isMasterOwnerCaller(uid);
    const isMainBranch = activeBranchId === MAIN_BRANCH_ID;
    let invoiceNumber: string;
    if (customInvoiceNumber) {
      await assertInvoiceNumberUnused(uid, 'purchases', activeBranchId, customInvoiceNumber);
      await advanceCounterPastCustom(uid, 'purchase', customInvoiceNumber);
      invoiceNumber = customInvoiceNumber;
    } else {
      invoiceNumber = await allocateAutoInvoiceNumber(uid, 'purchase', activeBranchId);
    }

    const uniqueIds = Array.from(new Set(payload.lines.map((l) => l.itemId)));
    const itemSnaps = await Promise.all(
      uniqueIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        uniqueIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(activeBranchId, id))),
        ),
      );
      bSnaps.forEach((bs, idx) => {
        if (bs.exists()) {
          const qty = Number((bs.data() as { stockQty?: number }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(uniqueIds[idx], qty);
        }
      });
    }

    const itemMap = new Map<string, FishItem>();
    itemSnaps.forEach((snap) => {
      if (!snap.exists()) throw new Error('أحد الأصناف المختارة غير موجود.');
      itemMap.set(snap.id, { ...(snap.data() as Omit<FishItem, 'id'>), id: snap.id });
    });

    const qtyAddMap = new Map<string, number>();
    const newBuyPriceMap = new Map<string, number>();
    const builtLines: PurchaseLineItem[] = [];
    let linesSum = 0;

    for (const line of payload.lines) {
      const item = itemMap.get(line.itemId)!;
      assertUnitQty(line.qty, item.unit, `كمية الصنف «${item.name}»`);
      const qty = roundQty(Math.max(0.01, line.qty));
      const hasExplicitTotal =
        typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
      const lineTotal = hasExplicitTotal
        ? roundMoney(line.lineTotal!)
        : roundMoney(qty * Math.max(0, line.unitCost));
      const unitCost = hasExplicitTotal
        ? roundMoney(lineTotal / qty)
        : roundMoney(Math.max(0, line.unitCost));
      linesSum = roundMoney(linesSum + lineTotal);

      qtyAddMap.set(item.id, roundQty((qtyAddMap.get(item.id) || 0) + qty));
      if (line.updateItemBuyPrice) {
        // Item cost excludes recoverable input VAT.
        newBuyPriceMap.set(item.id, purchaseCostExclVat(unitCost, {
          taxExempt: item.taxExempt,
          enabled: typeof payload.taxRate === 'number' && payload.taxRate > 0,
          rate: payload.taxRate || 0,
          inclusive: payload.taxInclusive !== false,
        }));
      }

      builtLines.push({
        itemId: item.id,
        itemName: item.name,
        unit: validUnitOrDefault(item.unit),
        qty,
        unitCost,
        lineTotal,
        ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}),
      });
    }

    const hasExplicitTax = typeof payload.taxAmount === 'number' && Number.isFinite(payload.taxAmount) && payload.taxAmount > 0;
    const taxInclusive = payload.taxInclusive !== undefined ? Boolean(payload.taxInclusive) : true;
    const taxAmount = hasExplicitTax ? roundMoney(Math.max(0, payload.taxAmount!)) : 0;
    const taxRate =
      typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
        ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
        : 0;
    const total = hasExplicitTax && !taxInclusive ? roundMoney(linesSum + taxAmount) : linesSum;
    const subtotalBeforeTax =
      typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
        ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
        : hasExplicitTax && taxInclusive
          ? roundMoney(Math.max(0, total - taxAmount))
          : linesSum;

    assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, total);
    const paidAmount =
      payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : total;
    const status = paidAmount >= total ? 'مكتملة' : 'آجل';

    const batch = writeBatch(db);
    for (const [itemId, qtyToAdd] of qtyAddMap.entries()) {
      const item = itemMap.get(itemId)!;
      const prevQty = isMainBranch ? item.stockQty : branchStockMap.get(itemId) ?? 0;
      const nextQty = roundQty(prevQty + qtyToAdd);
      if (isOwnerCaller && isMainBranch) {
        const fullItem = sanitizedItemDoc(item, uid, nextQty, newBuyPriceMap.get(itemId));
        if (fullItem) {
          batch.set(doc(db, 'shops', uid, 'items', itemId), fullItem);
        } else {
          const updatePayload: Record<string, unknown> = {
            stockQty: nextQty,
            updatedAt: serverTimestamp(),
          };
          if (newBuyPriceMap.has(itemId)) {
            updatePayload.buyPrice = newBuyPriceMap.get(itemId)!;
          }
          batch.update(doc(db, 'shops', uid, 'items', itemId), updatePayload);
        }
      }
      batch.set(
        doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(activeBranchId, itemId)),
        {
          ownerId: uid,
          branchId: activeBranchId,
          itemId: item.id,
          itemName: item.name.slice(0, 100),
          unit: validUnitOrDefault(item.unit),
          stockQty: nextQty,
          minStock: Math.max(0, Math.min(100_000, Number(item.minStock) || 0)),
          updatedAt: serverTimestamp(),
        }
      );
    }

    if (customInvoiceNumber) {
      addInvoiceNumberReservation(batch, uid, 'purchase', activeBranchId, invoiceNumber, purchaseId);
    }

    const supplierName =
      clampStr(payload.supplierName, SCHEMA_LIMITS.PARTY_NAME_MAX) ||
      getBusinessTypeConfig(shop?.businessType).defaultSupplierName;
    const supplierId = clampStr(payload.supplierId || '', 128);
    const invoiceCurrency =
      clampStr(payload.currency || shop.currency || 'ج.م', SCHEMA_LIMITS.CURRENCY_MAX) || 'ج.م';
    const invoiceMarket: MarketCode | undefined = payload.market || shop.market;

    batch.set(doc(db, 'shops', uid, 'purchases', purchaseId), {
      ownerId: uid,
      branchId: activeBranchId,
      invoiceNumber,
      supplierId,
      supplierName,
      supplierPhone: clampStr(payload.supplierPhone, SCHEMA_LIMITS.PHONE_MAX),
      items: builtLines,
      total,
      paidAmount,
      paymentMethod: payload.paymentMethod,
      status,
      notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: payload.invoiceDate || todayDateStr(),
      subtotalBeforeTax,
      taxAmount,
      taxRate,
      taxInclusive,
      currency: invoiceCurrency,
      ...(invoiceMarket ? { market: invoiceMarket } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (paidAmount > 0) {
      const txId = generateId('tx');
      batch.set(doc(db, 'shops', uid, 'treasury', txId), {
        ownerId: uid,
        branchId: activeBranchId,
        type: 'منصرف',
        category: 'مشتريات',
        amount: paidAmount,
        description: clampStr(
          `فاتورة مشتريات ${invoiceNumber} - ${supplierName}`,
          SCHEMA_LIMITS.TX_DESC_MAX,
        ),
        referenceType: 'purchase',
        referenceId: purchaseId,
        txDate: payload.invoiceDate || todayDateStr(),
        currency: invoiceCurrency,
        createdAt: serverTimestamp(),
        paymentMethod: payload.paymentMethod,
        ...(payload.shiftId ? { shiftId: clampStr(payload.shiftId,128) } : {}),
      });
    }

    await commitFirestoreWrite(batch.commit());
    return { purchaseId, invoiceNumber };
  } catch (error) {
    if (isValidationError(error)) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePurchaseInvoice(
  uid: string,
  purchaseId: string,
  payload: {
    invoiceNumber?: string;
    supplierId?: string;
    supplierName: string;
    supplierPhone: string;
    lines: {
      itemId: string;
      qty: number;
      unitCost: number;
      lineTotal?: number;
      updateItemBuyPrice: boolean;
      expiryDate?: string;
    }[];
    paymentMethod: PaymentMethod;
    paidAmount: number;
    notes: string;
    invoiceDate: string;
    subtotalBeforeTax?: number;
    taxAmount?: number;
    taxRate?: number;
    taxInclusive?: boolean;
  },
  actor?: AuditActor,
): Promise<{ purchaseId: string; invoiceNumber: string }> {
  if (isLocalOfflineUid(uid)) {
  assertNotReadOnly();
    return updateLocalPurchaseInvoice(purchaseId, payload, actor);
  }

  if (payload.lines.length === 0 || payload.lines.length > SCHEMA_LIMITS.MAX_INVOICE_LINES) {
    throw new Error('يجب أن تحتوي الفاتورة على صنف واحد على الأقل وبحد أقصى 30 صنفاً.');
  }
  assertInvoiceDateNotFuture(payload.invoiceDate, 'تاريخ فاتورة المشتريات');
  for (const line of payload.lines) {
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
    }
    assertValidUnitPrice(line.unitCost, 'سعر شراء الصنف');
  }

  const path = `shops/${uid}/purchases/${purchaseId}`;

  try {
    const purRef = doc(db, 'shops', uid, 'purchases', purchaseId);
    const purSnap = await getDocSmart(purRef);
    if (!purSnap.exists()) {
      throw new Error('فاتورة الشراء غير موجودة.');
    }
    const current = purSnap.data() as PurchaseInvoice;
    if (current.isReturn) throw new Error('لا يمكن تعديل مستند مرتجع مشتريات.');
    if (current.status === 'ملغاة') {
      throw new Error('لا يمكن تعديل فاتورة شراء ملغاة.');
    }
    {
      const bId = current.branchId && isConcreteBranchId(current.branchId) ? current.branchId : MAIN_BRANCH_ID;
      if ((await fetchReturnDocs(uid, 'purchases', bId, purchaseId)).length > 0) {
        throw new Error('لا يمكن تعديل فاتورة عليها مرتجعات؛ المرتجع مرتبط بكمياتها وأسعارها الأصلية.');
      }
    }

    const oldQtyMap = new Map<string, number>();
    const oldLineSnapshotMap = new Map<string, PurchaseLineItem>();
    for (const oldLine of current.items) {
      oldQtyMap.set(oldLine.itemId, roundQty((oldQtyMap.get(oldLine.itemId) || 0) + oldLine.qty));
      if (!oldLineSnapshotMap.has(oldLine.itemId)) {
        oldLineSnapshotMap.set(oldLine.itemId, oldLine);
      }
    }

    const newQtyMap = new Map<string, number>();
    for (const line of payload.lines) {
      const q = roundQty(Math.max(0.01, line.qty));
      newQtyMap.set(line.itemId, roundQty((newQtyMap.get(line.itemId) || 0) + q));
    }

    const purchaseBranchId =
      current.branchId && isConcreteBranchId(current.branchId)
        ? current.branchId
        : MAIN_BRANCH_ID;
    const isMainBranch = purchaseBranchId === MAIN_BRANCH_ID;
    const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;

    const allItemIds = Array.from(new Set([...oldQtyMap.keys(), ...newQtyMap.keys()]));
    const itemSnaps = await Promise.all(
      allItemIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        allItemIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(purchaseBranchId, id))),
        ),
      );
      bSnaps.forEach((bSnap, idx) => {
        if (bSnap.exists()) {
          const qty = Number((bSnap.data() as { stockQty?: unknown }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(allItemIds[idx], roundQty(qty));
        }
      });
    }

    const itemMap = new Map<string, FishItem>();
    itemSnaps.forEach((snap, idx) => {
      const itemId = allItemIds[idx];
      const oldQty = oldQtyMap.get(itemId) || 0;
      const newQty = newQtyMap.get(itemId) || 0;
      if (!snap.exists()) {
        if (newQty > 0 && (newQty !== oldQty || !oldLineSnapshotMap.has(itemId))) {
          throw new Error('أحد الأصناف المختارة غير موجود.');
        }
        return;
      }
      itemMap.set(snap.id, { ...(snap.data() as Omit<FishItem, 'id'>), id: snap.id });
    });

    const newBuyPriceMap = new Map<string, number>();
    const builtLines: PurchaseLineItem[] = [];
    let total = 0;

    for (const line of payload.lines) {
      const catalogItem = itemMap.get(line.itemId);
      const oldSnap = oldLineSnapshotMap.get(line.itemId);
      const itemName = catalogItem?.name ?? oldSnap?.itemName ?? 'صنف';
      const unit = catalogItem?.unit ?? oldSnap?.unit ?? 'كجم';
      assertUnitQty(line.qty, unit, `كمية الصنف «${itemName}»`);

      const qty = roundQty(Math.max(0.01, line.qty));
      const hasExplicitTotal =
        typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal) && line.lineTotal >= 0;
      const lineTotal = hasExplicitTotal
        ? roundMoney(line.lineTotal!)
        : roundMoney(qty * Math.max(0, line.unitCost));
      const unitCost = hasExplicitTotal
        ? roundMoney(lineTotal / qty)
        : roundMoney(Math.max(0, line.unitCost));
      total = roundMoney(total + lineTotal);

      if (line.updateItemBuyPrice && catalogItem) {
        newBuyPriceMap.set(line.itemId, purchaseCostExclVat(unitCost, {
          taxExempt: catalogItem.taxExempt,
          enabled:
            (typeof payload.taxRate === 'number' ? payload.taxRate : current.taxRate || 0) > 0,
          rate: typeof payload.taxRate === 'number' ? payload.taxRate : current.taxRate || 0,
          inclusive:
            payload.taxInclusive !== undefined ? payload.taxInclusive : current.taxInclusive !== false,
        }));
      }

      builtLines.push({
        itemId: line.itemId,
        itemName,
        unit,
        qty,
        unitCost,
        lineTotal,
        ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}),
      });
    }

    const invoiceNumber = clampStr(payload.invoiceNumber || '', 40) || current.invoiceNumber;
    const numberChanged = normalizeInvoiceNumberKey(invoiceNumber) !== normalizeInvoiceNumberKey(current.invoiceNumber);
    if (numberChanged) {
      await assertInvoiceNumberUnused(uid, 'purchases', purchaseBranchId, invoiceNumber, purchaseId);
      await advanceCounterPastCustom(uid, 'purchase', invoiceNumber);
    }

    // Reject (never clamp to zero) when part of the purchased qty was
    // already sold/consumed, mirroring purchase cancellation.
    const editStockCheck = validatePurchaseEditStock(
      allItemIds
        .filter((itemId) => itemMap.has(itemId))
        .map((itemId) => ({
          itemId,
          itemName: itemMap.get(itemId)!.name,
          requiredQty: Math.max(0, (oldQtyMap.get(itemId) || 0) - (newQtyMap.get(itemId) || 0)),
          availableQty: isMainBranch
            ? roundQty(itemMap.get(itemId)!.stockQty)
            : branchStockMap.get(itemId) ?? 0,
        })),
    );
    if (!editStockCheck.ok) throw new Error(editStockCheck.message);

    const batch = writeBatch(db);
    if (numberChanged) {
      addInvoiceNumberReservation(batch, uid, 'purchase', purchaseBranchId, invoiceNumber, purchaseId);
    }
    for (const itemId of allItemIds) {
      const catalogItem = itemMap.get(itemId);
      if (!catalogItem) continue;
      const oldQty = oldQtyMap.get(itemId) || 0;
      const newQty = newQtyMap.get(itemId) || 0;
      const delta = roundQty(newQty - oldQty);
      const updateBuyPrice = newBuyPriceMap.has(itemId);
      if (delta === 0 && !updateBuyPrice) continue;

      const prevQty = isMainBranch ? roundQty(catalogItem.stockQty) : branchStockMap.get(itemId) ?? 0;
      const nextQty = roundQty(prevQty + delta);
      if (canTouchMainItem || updateBuyPrice) {
        const updatePayload: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (canTouchMainItem && delta !== 0) {
          updatePayload.stockQty = nextQty;
        }
        if (updateBuyPrice) {
          updatePayload.buyPrice = newBuyPriceMap.get(itemId)!;
        }
        if (Object.keys(updatePayload).length > 1) {
          batch.update(doc(db, 'shops', uid, 'items', itemId), updatePayload);
        }
      }
      if (delta !== 0) {
        batch.set(
          doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(purchaseBranchId, itemId)),
          {
            ownerId: uid,
            branchId: purchaseBranchId,
            itemId,
            itemName: catalogItem.name.slice(0, 100),
            unit: validUnitOrDefault(catalogItem.unit),
            stockQty: nextQty,
            minStock: Math.max(0, Math.min(100_000, Number(catalogItem.minStock) || 0)),
            updatedAt: serverTimestamp(),
          }
        );
      }
    }

    const supplierName =
      clampStr(payload.supplierName, SCHEMA_LIMITS.PARTY_NAME_MAX) || 'مورد';
    const supplierId = clampStr(payload.supplierId || '', 128);
    const txDate = payload.invoiceDate || current.invoiceDate || todayDateStr();

    const hasTaxPayload = typeof payload.taxRate === 'number' || typeof payload.taxAmount === 'number';
    const oldLinesSum = current.items.reduce((acc, l) => acc + (l.lineTotal || 0), 0);
    const taxInclusive =
      payload.taxInclusive !== undefined
        ? Boolean(payload.taxInclusive)
        : current.taxInclusive !== undefined
          ? current.taxInclusive
          : !((current.taxAmount || 0) > 0 && current.total > oldLinesSum + 0.001);
    const taxRate =
      typeof payload.taxRate === 'number' && Number.isFinite(payload.taxRate)
        ? roundMoney(Math.max(0, Math.min(50, payload.taxRate)))
        : typeof current.taxRate === 'number'
          ? current.taxRate
          : 0;
    const taxAmount = hasTaxPayload ? roundMoney(Math.max(0, Number(payload.taxAmount) || 0)) : 0;
    const finalTotal = hasTaxPayload && !taxInclusive ? roundMoney(total + taxAmount) : total;
    const subtotalBeforeTax = hasTaxPayload
      ? typeof payload.subtotalBeforeTax === 'number' && Number.isFinite(payload.subtotalBeforeTax)
        ? roundMoney(Math.max(0, payload.subtotalBeforeTax))
        : taxInclusive
          ? roundMoney(Math.max(0, finalTotal - taxAmount))
          : total
      : finalTotal;
    assertPaidAmountWithinTotal(payload.paymentMethod, payload.paidAmount, finalTotal);
    const finalPaidAmount =
      payload.paymentMethod === 'آجل' ? roundMoney(payload.paidAmount) : finalTotal;
    const finalStatus = finalPaidAmount >= finalTotal ? 'مكتملة' : 'آجل';

    batch.update(purRef, {
      invoiceNumber,
      supplierId,
      supplierName,
      supplierPhone: clampStr(payload.supplierPhone, SCHEMA_LIMITS.PHONE_MAX),
      items: builtLines,
      total: finalTotal,
      paidAmount: finalPaidAmount,
      paymentMethod: payload.paymentMethod,
      status: finalStatus,
      notes: clampStr(payload.notes, SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: txDate,
      ...(hasTaxPayload ? { subtotalBeforeTax, taxAmount, taxRate } : {}),
      taxInclusive,
      updatedAt: serverTimestamp(),
    });

    const paidDiff = roundMoney(finalPaidAmount - current.paidAmount);
    if (paidDiff !== 0) {
      const purchaseCurrency =
        clampStr(current.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) ||
        (await resolveShopCurrency(uid));
      const txId = generateId('tx');
      if (paidDiff > 0) {
        batch.set(doc(db, 'shops', uid, 'treasury', txId), {
          ownerId: uid,
          branchId: purchaseBranchId,
          type: 'منصرف',
          category: 'مشتريات',
          amount: paidDiff,
          description: clampStr(
            `تعديل فاتورة مشتريات ${invoiceNumber} - ${supplierName}`,
            SCHEMA_LIMITS.TX_DESC_MAX,
          ),
          referenceType: 'purchase',
          referenceId: purchaseId,
          txDate,
          currency: purchaseCurrency,
          createdAt: serverTimestamp(),
          paymentMethod: payload.paymentMethod,
        });
      } else {
        batch.set(doc(db, 'shops', uid, 'treasury', txId), {
          ownerId: uid,
          branchId: purchaseBranchId,
          type: 'وارد',
          category: 'استرداد',
          amount: roundMoney(Math.abs(paidDiff)),
          description: clampStr(
            `فرق تعديل فاتورة مشتريات ${invoiceNumber} - ${supplierName}`,
            SCHEMA_LIMITS.TX_DESC_MAX,
          ),
          referenceType: 'purchase',
          referenceId: purchaseId,
          txDate,
          currency: purchaseCurrency,
          createdAt: serverTimestamp(),
          paymentMethod: payload.paymentMethod,
        });
      }
    }

    addAuditLogToBatch(batch, uid, {
      actor,
      branchId: purchaseBranchId,
      action: 'تعديل',
      entityType: 'فاتورة مشتريات',
      entityId: purchaseId,
      entityLabel: `${invoiceNumber} — ${supplierName}`,
      details: `تعديل فاتورة مشتريات ${invoiceNumber}: الإجمالي ${current.total} ← ${finalTotal} (المدفوع ${current.paidAmount} ← ${finalPaidAmount})`,
    });

    await commitFirestoreWrite(batch.commit());
    return { purchaseId, invoiceNumber };
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && !error.message.includes('permission')) {
      if (error.message.includes('غير موجود') || error.message.includes('لا يمكن تعديل')) {
        throw error;
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function payPurchaseBalance(
  uid: string,
  purchase: PurchaseInvoice,
  amountToPay: number,
  options?: { txDate?: string; notes?: string; paymentMethod?: PaymentMethod },
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    payLocalPurchaseBalance(purchase, amountToPay, options);
    return;
  }

  const path = `shops/${uid}/purchases/${purchase.id}`;
  try {
    const purRef = doc(db, 'shops', uid, 'purchases', purchase.id);
    const snap = await getDocSmart(purRef);
    if (!snap.exists()) throw new Error('فاتورة الشراء غير موجودة.');
    const current = snap.data() as PurchaseInvoice;
    if (current.isReturn) throw new Error('مستند المرتجع لا يُسدَّد؛ السداد يكون على الفاتورة الأصلية.');
    if (current.status === 'ملغاة') throw new Error('لا يمكن سداد فاتورة ملغاة.');
    const payBranchId = current.branchId && isConcreteBranchId(current.branchId) ? current.branchId : MAIN_BRANCH_ID;
    const priorReturns = await fetchReturnDocs(uid, 'purchases', payBranchId, purchase.id);
    const remaining = roundMoney(Math.max(0, current.total - returnedTotalAbs(purchase.id, priorReturns) - current.paidAmount));
    const pay = assertCollectionWithinRemaining(amountToPay, remaining, 'مبلغ السداد');

    const newPaid = roundMoney(current.paidAmount + pay);
    const newStatus = newPaid >= current.total - returnedTotalAbs(purchase.id, priorReturns) ? 'مكتملة' : 'آجل';
    const noteSuffix = clampStr(options?.notes || '', 60);

    const batch = writeBatch(db);
    batch.update(purRef, {
      paidAmount: newPaid,
      status: newStatus,
      updatedAt: serverTimestamp(),
    });

    const purchaseCurrency =
      clampStr(current.currency || purchase.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) ||
      (await resolveShopCurrency(uid));
    const purchaseBranchId =
      current.branchId && isConcreteBranchId(current.branchId)
        ? current.branchId
        : MAIN_BRANCH_ID;
    const txId = generateId('tx');
    batch.set(doc(db, 'shops', uid, 'treasury', txId), {
      ownerId: uid,
      branchId: purchaseBranchId,
      type: 'منصرف',
      category: 'سداد مورد',
      amount: pay,
      description: clampStr(
        `سداد آجل فاتورة ${current.invoiceNumber} - ${current.supplierName}${noteSuffix ? ` (${noteSuffix})` : ''}`,
        SCHEMA_LIMITS.TX_DESC_MAX,
      ),
      referenceType: 'purchase',
      referenceId: purchase.id,
      txDate: options?.txDate || todayDateStr(),
      currency: purchaseCurrency,
      createdAt: serverTimestamp(),
      paymentMethod: options?.paymentMethod || 'نقدي',
    });

    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && error.message.includes('ملغاة')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelPurchaseInvoice(
  uid: string,
  purchase: PurchaseInvoice,
  actor?: AuditActor,
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    cancelLocalPurchaseInvoice(purchase, actor);
    return;
  }

  const path = `shops/${uid}/purchases/${purchase.id}`;
  try {
    const purRef = doc(db, 'shops', uid, 'purchases', purchase.id);
    const purSnap = await getDocSmart(purRef);
    if (!purSnap.exists()) throw new Error('فاتورة الشراء غير موجودة.');
    const current = purSnap.data() as PurchaseInvoice;
    if (current.isReturn) throw new Error('لا يمكن إلغاء مستند مرتجع مشتريات.');
    if (current.status === 'ملغاة') return;

    const purchaseBranchId =
      current.branchId && isConcreteBranchId(current.branchId)
        ? current.branchId
        : MAIN_BRANCH_ID;
    const isMainBranch = purchaseBranchId === MAIN_BRANCH_ID;
    const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;
    if ((await fetchReturnDocs(uid, 'purchases', purchaseBranchId, purchase.id)).length > 0) {
      throw new Error('لا يمكن إلغاء فاتورة عليها مرتجعات؛ أكمل الإرجاع بمرتجع مشتريات بدلاً من الإلغاء حتى لا يتضاعف خصم المخزون والمال.');
    }

    const deductMap = new Map<string, number>();
    const lineNameMap = new Map<string, string>();
    const lineUnitMap = new Map<string, string>();
    for (const line of current.items) {
      deductMap.set(line.itemId, roundQty((deductMap.get(line.itemId) || 0) + line.qty));
      if (!lineNameMap.has(line.itemId) && line.itemName) lineNameMap.set(line.itemId, line.itemName);
      if (!lineUnitMap.has(line.itemId) && line.unit) lineUnitMap.set(line.itemId, line.unit);
    }
    const itemIds = Array.from(deductMap.keys());
    const itemSnaps = await Promise.all(
      itemIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        itemIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(purchaseBranchId, id))),
        ),
      );
      bSnaps.forEach((bSnap, idx) => {
        if (bSnap.exists()) {
          const qty = Number((bSnap.data() as { stockQty?: unknown }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(itemIds[idx], roundQty(qty));
        }
      });
    }

    // Validate sufficient stock for every line before mutating any record.
    const stockChecks: PurchaseStockCheckInput[] = [];
    itemSnaps.forEach((snap, idx) => {
      if (!snap.exists()) return;
      const itemData = snap.data() as FishItem;
      const itemId = itemIds[idx];
      const subQty = deductMap.get(itemId) || 0;
      const prevQty = isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0;
      stockChecks.push({
        itemId,
        itemName: itemData.name || lineNameMap.get(itemId) || itemId,
        requiredQty: subQty,
        availableQty: prevQty,
      });
    });
    // Block cancelling historical purchases that would deduct fractional 'قطعة'
    // quantities or leave a fractional balance — before any stock/treasury write.
    assertCancelDoesNotCreateFractionalStock(
      itemSnaps.flatMap((snap, idx) => {
        if (!snap.exists()) return [];
        const itemData = snap.data() as FishItem;
        const itemId = itemIds[idx];
        const subQty = deductMap.get(itemId) || 0;
        if (!subQty) return [];
        const prevQty = isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0;
        return [{
          itemName: itemData.name || lineNameMap.get(itemId) || itemId,
          unit: itemData.unit || lineUnitMap.get(itemId),
          prevQty,
          deltaQty: -subQty,
        }];
      }),
      'فاتورة الشراء',
    );
    const stockCheck = validatePurchaseCancelStock(stockChecks);
    if (!stockCheck.ok) {
      throw new Error(stockCheck.message);
    }

    // Read original purchase treasury movements from server so each payment
    // channel is refunded on its exact method and retry stays idempotent.
    let purchaseTxsSnap = await getDocsFromServer(
      query(
        collection(db, 'shops', uid, 'treasury'),
        where('ownerId', '==', uid),
        where('branchId', '==', purchaseBranchId),
        where('referenceId', '==', purchase.id),
        limit(100),
      ),
    );
    if (purchaseTxsSnap.empty && current.paidAmount > 0) {
      purchaseTxsSnap = await getDocsFromServer(
        query(
          collection(db, 'shops', uid, 'treasury'),
          where('ownerId', '==', uid),
          where('referenceId', '==', purchase.id),
          limit(100),
        ),
      );
    }
    const purchaseTxs = purchaseTxsSnap.docs.map((d) => d.data() as TreasuryTransaction);
    const reversals = computePurchaseReversal(current, purchaseTxs);

    const batch = writeBatch(db);
    itemSnaps.forEach((snap, idx) => {
      if (snap.exists()) {
        const itemData = snap.data() as FishItem;
        const itemId = itemIds[idx];
        const subQty = deductMap.get(itemId) || 0;
        const prevQty = isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0;
        const nextQty = roundQty(prevQty - subQty);
        if (canTouchMainItem) {
          batch.update(snap.ref, {
            stockQty: nextQty,
            updatedAt: serverTimestamp(),
          });
        }
        batch.set(
          doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(purchaseBranchId, itemId)),
          {
            ownerId: uid,
            branchId: purchaseBranchId,
            itemId,
            itemName: itemData.name.slice(0, 100),
            unit: validUnitOrDefault(itemData.unit),
            stockQty: nextQty,
            minStock: Math.max(0, Math.min(100_000, Number(itemData.minStock) || 0)),
            updatedAt: serverTimestamp(),
          }
        );
      }
    });

    batch.update(purRef, {
      status: 'ملغاة',
      updatedAt: serverTimestamp(),
    });

    if (reversals.length > 0) {
      const purchaseCurrency =
        clampStr(current.currency || purchase.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) ||
        (await resolveShopCurrency(uid));
      const txDate = todayDateStr();
      for (const entry of reversals) {
        const txId = generateId('tx');
        batch.set(doc(db, 'shops', uid, 'treasury', txId), {
          ownerId: uid,
          branchId: purchaseBranchId,
          type: 'وارد',
          category: 'استرداد',
          amount: entry.amount,
          description: clampStr(
            `استرداد إلغاء فاتورة مشتريات ${current.invoiceNumber} (${entry.paymentMethod})`,
            SCHEMA_LIMITS.TX_DESC_MAX,
          ),
          referenceType: 'purchase',
          referenceId: purchase.id,
          txDate,
          currency: purchaseCurrency,
          paymentMethod: entry.paymentMethod,
          createdAt: serverTimestamp(),
        });
      }
    }

    addAuditLogToBatch(batch, uid, {
      actor,
      branchId: purchaseBranchId,
      action: 'إلغاء',
      entityType: 'فاتورة مشتريات',
      entityId: purchase.id,
      entityLabel: `${current.invoiceNumber} — ${current.supplierName}`,
      details: `إلغاء فاتورة مشتريات بقيمة ${current.total} وخصم الكميات المضافة من المخزون`,
    });

    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    if (
      isValidationError(error) ||
      (error instanceof Error && error.message.includes('المخزون المتاح غير كافٍ'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- Sales / purchase returns (مرتجع مبيعات ومشتريات) ----------

/** Prior return documents for an original invoice (server-confirmed). */
async function fetchReturnDocs<T extends SaleInvoice | PurchaseInvoice>(
  uid: string,
  col: 'sales' | 'purchases',
  branchId: string,
  originalId: string,
): Promise<T[]> {
  const snap = await getDocsFromServer(query(
    collection(db, 'shops', uid, col),
    where('ownerId', '==', uid),
    where('branchId', '==', branchId),
    where('originalInvoiceId', '==', originalId),
    limit(200),
  ));
  return snap.docs
    .map((d) => ({ ...(d.data() as Omit<T, 'id'>), id: d.id }) as T)
    .filter((d) => d.isReturn && d.status !== 'ملغاة');
}

/**
 * Next SR-#### / PR-####: start after the highest existing return number,
 * then bump past any number already reserved (create-only reservation doc
 * in the write batch is the final cross-device guard).
 */
async function allocateReturnNumber(
  uid: string,
  kind: InvoiceKind,
  prefix: 'SR' | 'PR',
  col: 'sales' | 'purchases',
  branchId: string,
): Promise<string> {
  let candidate = `${prefix}-0001`;
  try {
    const snap = await getDocsFromServer(query(
      collection(db, 'shops', uid, col),
      where('ownerId', '==', uid),
      where('branchId', '==', branchId),
      where('isReturn', '==', true),
      limit(1000),
    ));
    candidate = nextReturnNumber(
      prefix,
      snap.docs.map((d) => d.data() as { invoiceNumber?: string }),
    );
  } catch { /* reservation bump below still finds a free number */ }
  let seq = Number(candidate.slice(3)) || 1;
  for (let attempt = 0; attempt < 100; attempt++) {
    const number = `${prefix}-${String(seq).padStart(4, '0')}`;
    try {
      const resSnap = await getDoc(
        doc(db, 'shops', uid, 'invoiceNumbers', invoiceReservationDocId(kind, number)),
      );
      if (!resSnap.exists()) return number;
    } catch {
      return number; // old rules: reservation unreadable, batch write decides
    }
    seq += 1;
  }
  throw new Error('تعذر تخصيص رقم مرتجع جديد. حاول مرة أخرى.');
}

export interface ReturnResult {
  returnId: string;
  returnNumber: string;
  refund: number;
  balanceReduction: number;
  totalAbs: number;
}

export async function createSaleReturn(
  uid: string,
  params: {
    saleId: string;
    lines: ReturnLineRequest[];
    reason?: string;
    refundMethod?: PaymentMethod;
    shiftId?: string;
    actor?: AuditActor;
  },
): Promise<ReturnResult> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    // Validate + compute from the local snapshot first, restore FEFO
    // batches/ingredients (partial cap), then save the return document.
    const snap = readLocalDbSnapshot();
    const current = snap.sales.find((x) => x.id === params.saleId);
    if (!current) throw new Error('الفاتورة الأصلية غير موجودة.');
    const existing = snap.sales.filter(
      (x) => x.isReturn && x.originalInvoiceId === current.id && x.status !== 'ملغاة',
    );
    const comp = computeSaleReturn(current, existing, params.lines);
    const returnNumber = nextReturnNumber('SR', snap.sales);
    await restoreBatchesForCancelledSale(uid, current.id, current.invoiceNumber, {
      qtyByItem: comp.qtyByItem,
      shareCum: comp.shareCum,
      returnNumber,
    });
    return createLocalSaleReturn({ ...params, returnNumber });
  }

  const path = `shops/${uid}/sales`;
  try {
    const saleRef = doc(db, 'shops', uid, 'sales', params.saleId);
    const saleSnap = await getDocSmart(saleRef);
    if (!saleSnap.exists()) throw new Error('الفاتورة الأصلية غير موجودة.');
    const current = { ...(saleSnap.data() as Omit<SaleInvoice, 'id'>), id: saleSnap.id } as SaleInvoice;
    const branchId = current.branchId && isConcreteBranchId(current.branchId)
      ? current.branchId : MAIN_BRANCH_ID;
    const isMainBranch = branchId === MAIN_BRANCH_ID;
    const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;

    const existing = await fetchReturnDocs<SaleInvoice>(uid, 'sales', branchId, current.id);
    const comp = computeSaleReturn(current, existing, params.lines);
    const returnNumber = await allocateReturnNumber(uid, 'sale', 'SR', 'sales', branchId);
    const returnId = generateId('sret');

    // FEFO batch / recipe-ingredient restore plan (partial), read-only.
    const restorePlan = await planCloudRestoreForCancelledSale(
      uid, current.id, current.invoiceNumber, branchId,
      { qtyByItem: comp.qtyByItem, shareCum: comp.shareCum, returnNumber },
    );
    const ingredientAdd = restorePlan?.ingredientAdd ?? new Map<string, number>();

    const itemIds = Array.from(new Set([...comp.qtyByItem.keys(), ...ingredientAdd.keys()]));
    const itemSnaps = await Promise.all(
      itemIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const kindByItemId = new Map<string, string | undefined>();
    itemSnaps.forEach((snap) => {
      if (snap.exists()) kindByItemId.set(snap.id, (snap.data() as FishItem).itemKind);
    });
    const restoreMap = new Map<string, number>();
    for (const line of comp.lines) {
      if (line.skipStock || kindByItemId.get(line.itemId) === 'طبق بيع') continue;
      restoreMap.set(line.itemId, roundQty((restoreMap.get(line.itemId) || 0) + line.qty));
    }
    for (const [itemId, add] of ingredientAdd.entries()) {
      restoreMap.set(itemId, roundQty((restoreMap.get(itemId) || 0) + add));
    }
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        itemIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(branchId, id)))),
      );
      bSnaps.forEach((bSnap, idx) => {
        if (bSnap.exists()) {
          const qty = Number((bSnap.data() as { stockQty?: unknown }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(itemIds[idx], roundQty(qty));
        }
      });
    }
    assertCancelDoesNotCreateFractionalStock(
      itemSnaps.flatMap((snap, idx) => {
        if (!snap.exists()) return [];
        const itemData = snap.data() as FishItem;
        const addQty = restoreMap.get(itemIds[idx]) || 0;
        if (!addQty) return [];
        return [{
          itemName: itemData.name || itemIds[idx],
          unit: itemData.unit,
          prevQty: isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemIds[idx]) ?? 0,
          deltaQty: addQty,
        }];
      }),
      'مرتجع المبيعات',
    );

    const currency = clampStr(current.currency || '', SCHEMA_LIMITS.CURRENCY_MAX)
      || (await resolveShopCurrency(uid));
    const batch = writeBatch(db);
    restorePlan?.applyToBatch(batch, new Set(ingredientAdd.keys()));
    itemSnaps.forEach((snap, idx) => {
      if (!snap.exists()) return;
      const itemData = snap.data() as FishItem;
      const itemId = itemIds[idx];
      const addQty = restoreMap.get(itemId) || 0;
      if (!addQty) return;
      const prevQty = isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0;
      const nextQty = roundQty(prevQty + addQty);
      if (canTouchMainItem) {
        batch.update(snap.ref, { stockQty: nextQty, updatedAt: serverTimestamp() });
      }
      batch.set(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(branchId, itemId)), {
        ownerId: uid,
        branchId,
        itemId,
        itemName: itemData.name.slice(0, 100),
        unit: validUnitOrDefault(itemData.unit),
        stockQty: nextQty,
        minStock: Math.max(0, Math.min(100_000, Number(itemData.minStock) || 0)),
        updatedAt: serverTimestamp(),
      });
    });

    batch.set(doc(db, 'shops', uid, 'sales', returnId), {
      ownerId: uid,
      branchId,
      invoiceNumber: returnNumber,
      ...(current.customerId ? { customerId: current.customerId } : {}),
      customerName: current.customerName,
      customerPhone: current.customerPhone,
      items: comp.lines,
      subtotal: comp.subtotal,
      serviceFee: comp.serviceFee,
      discount: comp.discount,
      total: comp.total,
      totalCost: comp.totalCost,
      paidAmount: comp.paidAmount,
      paymentMethod: comp.refund > 0 ? (params.refundMethod || 'نقدي') : 'آجل',
      status: 'مكتملة',
      notes: clampStr(params.reason || `مرتجع من فاتورة ${current.invoiceNumber}`, SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: todayDateStr(),
      ...(params.shiftId ? { shiftId: clampStr(params.shiftId, 128) } : { noShift: true }),
      subtotalBeforeTax: comp.subtotalBeforeTax,
      taxAmount: comp.taxAmount,
      ...(current.taxRate !== undefined ? { taxRate: current.taxRate } : {}),
      ...(current.taxInclusive !== undefined ? { taxInclusive: current.taxInclusive } : {}),
      deliveryFee: comp.deliveryFee,
      currency,
      ...(current.market ? { market: current.market } : {}),
      isReturn: true,
      originalInvoiceId: current.id,
      originalInvoiceNumber: current.invoiceNumber,
      createdIso: new Date().toISOString(),
      ...(params.actor?.name ? { cashierName: clampStr(params.actor.name, SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    addInvoiceNumberReservation(batch, uid, 'sale', branchId, returnNumber, returnId);

    if (comp.refund > 0) {
      batch.set(doc(db, 'shops', uid, 'treasury', generateId('tx')), {
        ownerId: uid,
        branchId,
        type: 'منصرف',
        category: 'استرداد',
        amount: comp.refund,
        paymentMethod: params.refundMethod || 'نقدي',
        description: clampStr(
          `مرتجع مبيعات ${returnNumber} من فاتورة ${current.invoiceNumber} - ${current.customerName}`,
          SCHEMA_LIMITS.TX_DESC_MAX,
        ),
        referenceType: 'sale',
        referenceId: returnId,
        txDate: todayDateStr(),
        ...(params.shiftId ? { shiftId: clampStr(params.shiftId, 128) } : {}),
        currency,
        createdAt: serverTimestamp(),
      });
    }
    addAuditLogToBatch(batch, uid, {
      actor: params.actor,
      branchId,
      action: 'إلغاء',
      entityType: 'فاتورة مبيعات',
      entityId: returnId,
      entityLabel: `${returnNumber} — مرتجع من ${current.invoiceNumber}`,
      details: `مرتجع مبيعات بقيمة ${Math.abs(comp.total)} (رد ${comp.refund} وتخفيض مستحق ${comp.receivableReduction}) واسترجاع الكميات للمخزون`,
    });
    await commitFirestoreWrite(batch.commit());
    return {
      returnId, returnNumber, refund: comp.refund,
      balanceReduction: comp.receivableReduction, totalAbs: Math.abs(comp.total),
    };
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && /مرتجع|الفاتورة الأصلية/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createPurchaseReturn(
  uid: string,
  params: {
    purchaseId: string;
    lines: ReturnLineRequest[];
    reason?: string;
    refundMethod?: PaymentMethod;
    actor?: AuditActor;
  },
): Promise<ReturnResult> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    // Validate stock from the snapshot before deducting batches, so a
    // rejected return leaves batches untouched.
    const snap = readLocalDbSnapshot();
    const current = snap.purchases.find((x) => x.id === params.purchaseId);
    if (!current) throw new Error('فاتورة الشراء الأصلية غير موجودة.');
    const existing = snap.purchases.filter(
      (x) => x.isReturn && x.originalInvoiceId === current.id && x.status !== 'ملغاة',
    );
    const comp = computePurchaseReturn(current, existing, params.lines);
    const branchId = current.branchId && isConcreteBranchId(current.branchId)
      ? current.branchId : MAIN_BRANCH_ID;
    for (const [itemId, subQty] of comp.qtyByItem.entries()) {
      const item = snap.items.find((i) => i.id === itemId);
      if (!item) throw new Error('أحد أصناف المرتجع غير موجود بالمخزون الحالي؛ لا يمكن إرجاعه. لم يتم حفظ أي شيء.');
      const entry = snap.branchStock.find((e) => e.branchId === branchId && e.itemId === itemId);
      const available = entry ? entry.stockQty : branchId === MAIN_BRANCH_ID ? item.stockQty : 0;
      if (roundQty(subQty) > roundQty(available) + 0.0005) {
        throw new Error(
          `لا يمكن عمل مرتجع مشتريات لأن المخزون المتاح من «${item.name}» (${roundQty(available)} ${item.unit}) أقل من كمية المرتجع (${roundQty(subQty)} ${item.unit}) بعد بيع أو استهلاك جزء منها. لم يتم تعديل أي شيء.`,
        );
      }
    }
    const returnNumber = nextReturnNumber('PR', snap.purchases);
    const returnId = generateId('pret');
    deductLocalBatchesForPurchaseReturn({
      purchaseId: current.id,
      returnId,
      returnNumber,
      qtyByItem: comp.qtyByItem,
      branchId,
    });
    return createLocalPurchaseReturn({ ...params, returnId, returnNumber });
  }

  const path = `shops/${uid}/purchases`;
  try {
    const purRef = doc(db, 'shops', uid, 'purchases', params.purchaseId);
    const purSnap = await getDocSmart(purRef);
    if (!purSnap.exists()) throw new Error('فاتورة الشراء الأصلية غير موجودة.');
    const current = { ...(purSnap.data() as Omit<PurchaseInvoice, 'id'>), id: purSnap.id } as PurchaseInvoice;
    const branchId = current.branchId && isConcreteBranchId(current.branchId)
      ? current.branchId : MAIN_BRANCH_ID;
    const isMainBranch = branchId === MAIN_BRANCH_ID;
    const canTouchMainItem = isMasterOwnerCaller(uid) && isMainBranch;

    const existing = await fetchReturnDocs<PurchaseInvoice>(uid, 'purchases', branchId, current.id);
    const comp = computePurchaseReturn(current, existing, params.lines);
    const returnNumber = await allocateReturnNumber(uid, 'purchase', 'PR', 'purchases', branchId);
    const returnId = generateId('pret');

    const itemIds = Array.from(comp.qtyByItem.keys());
    const itemSnaps = await Promise.all(
      itemIds.map((id) => getDocSmart(doc(db, 'shops', uid, 'items', id))),
    );
    const branchStockMap = new Map<string, number>();
    if (!isMainBranch) {
      const bSnaps = await Promise.all(
        itemIds.map((id) =>
          getDocSmart(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(branchId, id)))),
      );
      bSnaps.forEach((bSnap, idx) => {
        if (bSnap.exists()) {
          const qty = Number((bSnap.data() as { stockQty?: unknown }).stockQty);
          if (Number.isFinite(qty)) branchStockMap.set(itemIds[idx], roundQty(qty));
        }
      });
    }
    const stockChecks: PurchaseStockCheckInput[] = [];
    itemSnaps.forEach((snap, idx) => {
      const itemId = itemIds[idx];
      if (!snap.exists()) {
        throw new Error('أحد أصناف المرتجع غير موجود بالمخزون الحالي؛ لا يمكن إرجاعه. لم يتم حفظ أي شيء.');
      }
      const itemData = snap.data() as FishItem;
      stockChecks.push({
        itemId,
        itemName: itemData.name || itemId,
        requiredQty: comp.qtyByItem.get(itemId) || 0,
        availableQty: isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0,
      });
    });
    assertCancelDoesNotCreateFractionalStock(
      stockChecks.map((c) => {
        const snap = itemSnaps[itemIds.indexOf(c.itemId)];
        const itemData = snap.data() as FishItem;
        return { itemName: c.itemName, unit: itemData.unit, prevQty: c.availableQty, deltaQty: -c.requiredQty };
      }),
      'مرتجع المشتريات',
    );
    const stockCheck = validatePurchaseCancelStock(stockChecks);
    if (!stockCheck.ok) {
      throw new Error(stockCheck.message.replace('إلغاء فاتورة الشراء', 'مرتجع المشتريات'));
    }

    const batchPlan = await planCloudBatchesForPurchaseReturn({
      uid, purchaseId: current.id, returnId, returnNumber,
      qtyByItem: comp.qtyByItem, branchId,
    });
    const currency = clampStr(current.currency || '', SCHEMA_LIMITS.CURRENCY_MAX)
      || (await resolveShopCurrency(uid));
    const batch = writeBatch(db);
    batchPlan?.applyToBatch(batch);
    itemSnaps.forEach((snap, idx) => {
      const itemData = snap.data() as FishItem;
      const itemId = itemIds[idx];
      const subQty = comp.qtyByItem.get(itemId) || 0;
      const prevQty = isMainBranch ? roundQty(itemData.stockQty) : branchStockMap.get(itemId) ?? 0;
      const nextQty = roundQty(prevQty - subQty);
      if (canTouchMainItem) {
        batch.update(snap.ref, { stockQty: nextQty, updatedAt: serverTimestamp() });
      }
      batch.set(doc(db, 'shops', uid, 'branchStock', makeBranchStockDocId(branchId, itemId)), {
        ownerId: uid,
        branchId,
        itemId,
        itemName: itemData.name.slice(0, 100),
        unit: validUnitOrDefault(itemData.unit),
        stockQty: nextQty,
        minStock: Math.max(0, Math.min(100_000, Number(itemData.minStock) || 0)),
        updatedAt: serverTimestamp(),
      });
    });

    batch.set(doc(db, 'shops', uid, 'purchases', returnId), {
      ownerId: uid,
      branchId,
      invoiceNumber: returnNumber,
      ...(current.supplierId ? { supplierId: current.supplierId } : {}),
      supplierName: current.supplierName,
      supplierPhone: current.supplierPhone,
      items: comp.lines,
      total: comp.total,
      paidAmount: comp.paidAmount,
      paymentMethod: comp.refund > 0 ? (params.refundMethod || 'نقدي') : 'آجل',
      status: 'مكتملة',
      notes: clampStr(params.reason || `مرتجع من فاتورة ${current.invoiceNumber}`, SCHEMA_LIMITS.NOTES_MAX),
      invoiceDate: todayDateStr(),
      subtotalBeforeTax: comp.subtotalBeforeTax,
      taxAmount: comp.taxAmount,
      ...(current.taxRate !== undefined ? { taxRate: current.taxRate } : {}),
      ...(current.taxInclusive !== undefined ? { taxInclusive: current.taxInclusive } : {}),
      currency,
      ...(current.market ? { market: current.market } : {}),
      isReturn: true,
      originalInvoiceId: current.id,
      originalInvoiceNumber: current.invoiceNumber,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    addInvoiceNumberReservation(batch, uid, 'purchase', branchId, returnNumber, returnId);

    if (comp.refund > 0) {
      batch.set(doc(db, 'shops', uid, 'treasury', generateId('tx')), {
        ownerId: uid,
        branchId,
        type: 'وارد',
        category: 'استرداد',
        amount: comp.refund,
        paymentMethod: params.refundMethod || 'نقدي',
        description: clampStr(
          `مرتجع مشتريات ${returnNumber} من فاتورة ${current.invoiceNumber} - ${current.supplierName}`,
          SCHEMA_LIMITS.TX_DESC_MAX,
        ),
        referenceType: 'purchase',
        referenceId: returnId,
        txDate: todayDateStr(),
        currency,
        createdAt: serverTimestamp(),
      });
    }
    addAuditLogToBatch(batch, uid, {
      actor: params.actor,
      branchId,
      action: 'إلغاء',
      entityType: 'فاتورة مشتريات',
      entityId: returnId,
      entityLabel: `${returnNumber} — مرتجع من ${current.invoiceNumber}`,
      details: `مرتجع مشتريات بقيمة ${Math.abs(comp.total)} (استرداد ${comp.refund} وتخفيض مستحق للمورد ${comp.payableReduction}) وخصم الكميات من المخزون`,
    });
    await commitFirestoreWrite(batch.commit());
    return {
      returnId, returnNumber, refund: comp.refund,
      balanceReduction: comp.payableReduction, totalAbs: Math.abs(comp.total),
    };
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && /مرتجع|فاتورة الشراء الأصلية|المخزون المتاح/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function addManualTreasuryTx(
  uid: string,
  payload: {
    type: TreasuryType;
    category: TreasuryCategory;
    amount: number;
    description: string;
    txDate: string;
    shiftId?: string;
    currency?: string;
    paymentMethod?: PaymentMethod;
    branchId?: string;
  },
): Promise<string> {
  assertNotReadOnly();
  const activeBranchId = resolveWriteBranchId(payload.branchId);
  if (isLocalOfflineUid(uid)) {
    return addLocalManualTreasuryTx({ ...payload, branchId: activeBranchId });
  }

  const txId = generateId('tx');
  const path = `shops/${uid}/treasury/${txId}`;
  const cleanAmount = roundMoney(payload.amount);
  const cleanDesc = clampStr(payload.description, SCHEMA_LIMITS.TX_DESC_MAX);
  if (cleanAmount <= 0) {
    throw new Error('يجب أن يكون المبلغ أكبر من صفر.');
  }
  if (!cleanDesc) {
    throw new Error('يرجى كتابة بيان الحركة المالية.');
  }

  try {
    const txCurrency =
      clampStr(payload.currency || '', SCHEMA_LIMITS.CURRENCY_MAX) ||
      (await resolveShopCurrency(uid));
    await commitFirestoreWrite(
      setDoc(doc(db, 'shops', uid, 'treasury', txId), {
        ownerId: uid,
        branchId: activeBranchId,
        type: payload.type,
        category: payload.category,
        amount: cleanAmount,
        description: cleanDesc,
        referenceType: 'manual',
        referenceId: '',
        txDate: payload.txDate || todayDateStr(),
        ...(payload.shiftId ? { shiftId: clampStr(payload.shiftId, 128) } : {}),
        currency: txCurrency,
        createdAt: serverTimestamp(),
        paymentMethod: payload.paymentMethod || 'نقدي',
      }),
    );
    return txId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createCheque(uid: string, input: ChequeInput): Promise<ChequeRecord> {
  assertNotReadOnly();
  const branchId = resolveWriteBranchId(input.branchId);
  if (isLocalOfflineUid(uid)) {
    return createLocalCheque({ ...input, branchId });
  }
  const path = `shops/${uid}/cheques`;
  try {
    const shopCurrency = await resolveShopCurrency(uid);
    const clean = normalizeChequeInput({ ...input, branchId }, shopCurrency);
    if (clean.partyId) {
      const partySnap = await getDocSmart(doc(db, 'shops', uid, 'parties', clean.partyId));
      if (!partySnap.exists()) throw new Error('الحساب المرتبط بالشيك غير موجود.');
    }
    // Voucher number (سند قبض/دفع) after the highest existing one. A branch
    // device lists only its own branch (rules), so numbers are per-branch
    // there; the owner sees all branches and numbers shop-wide.
    let existing: { voucherNumber?: string }[] = [];
    try {
      const snap = await getDocs(
        query(collection(db, 'shops', uid, 'cheques'), where('ownerId', '==', uid), limit(1000)),
      );
      existing = snap.docs.map((d) => d.data() as { voucherNumber?: string });
    } catch {
      const snap = await getDocs(
        query(collection(db, 'shops', uid, 'cheques'), where('branchId', '==', branchId), limit(1000)),
      );
      existing = snap.docs.map((d) => d.data() as { voucherNumber?: string });
    }
    const chequeId = generateId('chq');
    const voucherNumber = nextVoucherNumber(clean.direction, existing);
    await commitFirestoreWrite(
      setDoc(doc(db, 'shops', uid, 'cheques', chequeId), {
        ownerId: uid,
        branchId,
        direction: clean.direction,
        voucherNumber,
        amount: clean.amount,
        currency: clean.currency,
        bankName: clean.bankName,
        chequeNumber: clean.chequeNumber,
        ...(clean.partyId ? { partyId: clean.partyId } : {}),
        partyName: clean.partyName,
        issueDate: clean.issueDate,
        dueDate: clean.dueDate,
        status: 'قيد التحصيل',
        notes: clean.notes,
        ...(clean.photoUrl ? { photoUrl: clean.photoUrl } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    return {
      id: chequeId,
      ownerId: uid,
      branchId,
      direction: clean.direction,
      voucherNumber,
      amount: clean.amount,
      currency: clean.currency,
      bankName: clean.bankName,
      chequeNumber: clean.chequeNumber,
      ...(clean.partyId ? { partyId: clean.partyId } : {}),
      partyName: clean.partyName,
      issueDate: clean.issueDate,
      dueDate: clean.dueDate,
      status: 'قيد التحصيل',
      notes: clean.notes,
      ...(clean.photoUrl ? { photoUrl: clean.photoUrl } : {}),
    };
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && /الشيك|الحساب المرتبط/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function setChequeStatus(
  uid: string,
  chequeId: string,
  action: 'clear' | 'bounce' | 'cancel',
): Promise<ChequeRecord> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    return setLocalChequeStatus(chequeId, action);
  }
  const path = `shops/${uid}/cheques/${chequeId}`;
  try {
    const chequeSnap = await getDocSmart(doc(db, 'shops', uid, 'cheques', chequeId));
    if (!chequeSnap.exists()) throw new Error('الشيك غير موجود.');
    const cheque = { ...(chequeSnap.data() as Omit<ChequeRecord, 'id'>), id: chequeSnap.id };
    const needsLedger = action === 'clear' || (action === 'bounce' && cheque.status === 'تم التحصيل');
    let party: PartyAccount | null = null;
    let parties: PartyAccount[] = [];
    let sales: SaleInvoice[] = [];
    let purchases: PurchaseInvoice[] = [];
    let treasury: TreasuryTransaction[] = [];
    if (needsLedger) {
      const [salesSnap, purchasesSnap, treasurySnap, partiesSnap] = await Promise.all([
        getDocs(query(collection(db, 'shops', uid, 'sales'), where('ownerId', '==', uid), limit(1500))),
        getDocs(query(collection(db, 'shops', uid, 'purchases'), where('ownerId', '==', uid), limit(1500))),
        getDocs(query(collection(db, 'shops', uid, 'treasury'), where('ownerId', '==', uid), limit(1500))),
        getDocs(query(collection(db, 'shops', uid, 'parties'), where('ownerId', '==', uid), limit(1500))),
      ]);
      sales = salesSnap.docs.map((d) => ({ ...(d.data() as Omit<SaleInvoice, 'id'>), id: d.id }));
      purchases = purchasesSnap.docs.map((d) => ({ ...(d.data() as Omit<PurchaseInvoice, 'id'>), id: d.id }));
      treasury = treasurySnap.docs.map((d) => ({ ...(d.data() as Omit<TreasuryTransaction, 'id'>), id: d.id }));
      parties = partiesSnap.docs.map((d) => ({ ...(d.data() as Omit<PartyAccount, 'id'>), id: d.id }));
      party = cheque.partyId ? parties.find((p) => p.id === cheque.partyId) || null : null;
    }
    const plan = planChequeTransition({
      cheque,
      action,
      today: todayDateStr(),
      party,
      parties,
      sales,
      purchases,
      treasury,
      shopCurrency: await resolveShopCurrency(uid),
    });
    if (plan.alreadyDone) return cheque;
    const batch = writeBatch(db);
    if (plan.treasury) {
      // Deterministic movement id + existence check: clearing/bouncing is
      // idempotent, the bank movement and invoice allocations land once.
      const txRef = doc(db, 'shops', uid, 'treasury', plan.treasury.id);
      const txSnap = await getDocSmart(txRef);
      if (!txSnap.exists()) {
        batch.set(txRef, {
          ownerId: uid,
          branchId: plan.treasury.branchId,
          type: plan.treasury.type,
          category: plan.treasury.category,
          amount: plan.treasury.amount,
          description: plan.treasury.description,
          referenceType: plan.treasury.referenceType,
          referenceId: plan.treasury.referenceId,
          txDate: plan.treasury.txDate,
          currency: plan.treasury.currency,
          paymentMethod: plan.treasury.paymentMethod,
          allocatedAmount: plan.treasury.allocatedAmount,
          allocations: plan.treasury.allocations,
          createdAt: serverTimestamp(),
        });
        for (const upd of plan.invoiceUpdates) {
          batch.update(doc(db, 'shops', uid, upd.collection, upd.invoiceId), {
            paidAmount: upd.newPaidAmount,
            status: upd.newStatus,
            updatedAt: serverTimestamp(),
          });
        }
      }
    }
    batch.update(doc(db, 'shops', uid, 'cheques', chequeId), {
      status: plan.status,
      ...(plan.clearedDate ? { clearedDate: plan.clearedDate } : {}),
      ...(plan.treasuryTxId ? { treasuryTxId: plan.treasuryTxId } : {}),
      ...(plan.reversalTxId ? { reversalTxId: plan.reversalTxId } : {}),
      updatedAt: serverTimestamp(),
    });
    await commitFirestoreWrite(batch.commit());
    return {
      ...cheque,
      status: plan.status,
      ...(plan.clearedDate ? { clearedDate: plan.clearedDate } : {}),
      ...(plan.treasuryTxId ? { treasuryTxId: plan.treasuryTxId } : {}),
      ...(plan.reversalTxId ? { reversalTxId: plan.reversalTxId } : {}),
    };
  } catch (error) {
    if (isValidationError(error)) throw error;
    if (error instanceof Error && /الشيك/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function seedSampleFishCatalog(
  uid: string,
  actor?: AuditActor,
  overrideBusinessType?: BusinessType,
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    seedLocalSampleFishCatalog(actor, overrideBusinessType);
    return;
  }

  const path = `shops/${uid}/items`;
  try {
    const checks = await Promise.all(
      ['items', 'sales', 'purchases', 'parties', 'treasury'].map((col) =>
        getDocs(query(collection(db, 'shops', uid, col), where('ownerId', '==', uid), limit(1))),
      ),
    );
    if (checks.some((snap) => !snap.empty)) {
      throw new Error('يمكن تحميل البيانات التجريبية في مساحة عمل فارغة فقط لحماية بياناتك الفعلية.');
    }

    const batch = writeBatch(db);
    let shopBusinessType: string | undefined;
    try {
      const shopSnap = await getDocSmart(doc(db, 'shops', uid));
      if (shopSnap.exists()) {
        shopBusinessType = (shopSnap.data() as ShopProfile).businessType;
      }
    } catch {
      // Fallback to default activity
    }
    const targetType = isValidBusinessType(overrideBusinessType)
      ? overrideBusinessType
      : shopBusinessType;
    const sampleItems = getSampleItemsForBusiness(targetType);
    const activityCfg = getBusinessTypeConfig(targetType);

    const resolvedSeedType = resolveBusinessType(targetType);
    for (const item of sampleItems) {
      const id = generateId('fish');
      batch.set(doc(db, 'shops', uid, 'items', id), {
        ownerId: uid,
        ...item,
        businessType: resolvedSeedType,
        openingStock: item.stockQty,
        active: true,
        isDemo: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // No demo opening capital: a fake 15000 treasury balance misled reports.

    addAuditLogToBatch(batch, uid, {
      actor,
      action: 'بيانات تجريبية',
      entityType: 'النظام',
      entityId: 'demo-seed',
      entityLabel: 'وضع التجربة',
      details: `إضافة أصناف تجريبية لنشاط ${activityCfg.shortLabel} (8 أصناف)`,
    });

    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    if (error instanceof Error && error.message.includes('مساحة عمل فارغة')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearDemoData(
  uid: string,
  demoItemIds: string[],
  demoTxIds: string[],
  actor?: AuditActor,
): Promise<{ itemsRemoved: number; txRemoved: number }> {
  if (isLocalOfflineUid(uid)) {
  assertNotReadOnly();
    return clearLocalDemoData(actor);
  }
  if (demoItemIds.length === 0 && demoTxIds.length === 0) {
    return { itemsRemoved: 0, txRemoved: 0 };
  }
  const path = `shops/${uid}/items`;
  try {
    const batch = writeBatch(db);
    for (const id of demoItemIds) {
      batch.delete(doc(db, 'shops', uid, 'items', id));
    }
    for (const id of demoTxIds) {
      batch.delete(doc(db, 'shops', uid, 'treasury', id));
    }
    addAuditLogToBatch(batch, uid, {
      actor,
      action: 'بيانات تجريبية',
      entityType: 'النظام',
      entityId: 'demo-clear',
      entityLabel: 'حذف البيانات التجريبية',
      details: `تم حذف ${demoItemIds.length} صنف تجريبي و ${demoTxIds.length} حركة خزينة تجريبية`,
    });
    await commitFirestoreWrite(batch.commit());
    return { itemsRemoved: demoItemIds.length, txRemoved: demoTxIds.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface BackupCompleteness {
  /** False = capped/branch/offline-cache export; never present as a full backup. */
  complete: boolean;
  scope: 'shop' | 'branch';
  branchId?: string;
  branchName?: string;
  cappedCollections?: string[];
  missingCollections?: string[];
  note?: string;
}

export interface ShopBackupPayload {
  version: number;
  exportedAt: string;
  completeness?: BackupCompleteness;
  shop: {
    /** Workspace the backup was exported from; staff PIN hashes are bound
     *  to it, so restore/login verification needs it as a candidate id. */
    ownerId?: string;
    shopName: string;
    currency: string;
    phone: string;
    address: string;
    nextSaleSeq: number;
    nextPurchaseSeq: number;
    idleLockMinutes?: number;
    onboardingCompleted?: boolean;
    market?: MarketCode;
    businessType?: BusinessType;
    taxEnabled?: boolean;
    taxRate?: number;
    taxInclusive?: boolean;
    taxRegistrationNumber?: string;
    marketTaxNumbers?: Partial<Record<MarketCode, string>>;
    foodCostAlertPercent?: number;
    foodCostMethod?: FoodCostMethod;
    requireOpenShift?: boolean;
    maxDiscountWithoutPin?: number;
    printPaperSize?: PrintPaperSize;
    logoUrl?: string;
    showKitchenPreview?: boolean;
    showMenuQrOnInvoice?: boolean;
    invoiceFooterMessage?: string;
    supportPhone?: string;
    deliveryPlatforms?: DeliveryPlatform[];
    etaEnabled?: boolean;
    etaEnvironment?: 'preprod' | 'prod';
    etaActivityCode?: string;
    etaBranchId?: string;
    etaDocumentTypeVersion?: '0.9' | '1.0';
    etaDefaultItemType?: 'EGS' | 'GS1';
    etaDefaultItemCode?: string;
    etaIssuerGovernorate?: string;
    etaIssuerRegionCity?: string;
    etaIssuerStreet?: string;
    etaIssuerBuildingNumber?: string;
  };
  items: Omit<FishItem, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  parties?: Omit<PartyAccount, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  stocktakes?: Omit<StocktakeRecord, 'ownerId' | 'createdAt'>[];
  sales: Omit<SaleInvoice, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  purchases: Omit<PurchaseInvoice, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  treasury: Omit<TreasuryTransaction, 'ownerId' | 'createdAt'>[];
  cheques?: Omit<ChequeRecord, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  // ownerId kept: the workspace each staff PIN hash is bound to.
  staff?: Omit<StaffUser, 'createdAt' | 'updatedAt'>[];
  auditLogs?: Omit<AuditLogEntry, 'ownerId' | 'createdAt'>[];
  closings?: Omit<ClosingRecord, 'ownerId' | 'createdAt' | 'unlockedAt'>[];
  branches?: Omit<Branch, 'ownerId' | 'createdAt' | 'updatedAt'>[];
  branchStock?: Omit<BranchStockEntry, 'ownerId' | 'updatedAt'>[];
  restaurant?: RestaurantBackupSlice;
}

export interface RestoreBackupResult extends RestaurantRestoreCounts {
  itemsRestored: number;
  partiesRestored: number;
  stocktakesRestored: number;
  salesRestored: number;
  purchasesRestored: number;
  treasuryRestored: number;
  chequesRestored: number;
  staffRestored: number;
  auditLogsRestored: number;
  closingsRestored: number;
  restoreWarnings?: string[];
  /** Cloud restore ops that failed (deletes/writes); >0 means partial, never full success. */
  failedRestoreOps?: number;
  migrationStocktakesCreated?: number;
  migrationAdjustedCount?: number;
}

export function createBackupSnapshot(data: {
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  stocktakes: StocktakeRecord[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  cheques?: ChequeRecord[];
  staff?: StaffUser[];
  auditLogs?: AuditLogEntry[];
  closings?: ClosingRecord[];
  branches?: Branch[];
  branchStock?: BranchStockEntry[];
  restaurant?: RestaurantBackupSlice;
  completeness?: BackupCompleteness;
}): ShopBackupPayload {
  const s = data.shop;
  return {
    version: 5,
    exportedAt: new Date().toISOString(),
    ...(data.completeness ? { completeness: data.completeness } : {}),
    shop: {
      ownerId: s.ownerId,
      shopName: s.shopName,
      currency: s.currency,
      phone: s.phone || '',
      address: s.address || '',
      nextSaleSeq: s.nextSaleSeq || 1,
      nextPurchaseSeq: s.nextPurchaseSeq || 1,
      ...(s.idleLockMinutes !== undefined ? { idleLockMinutes: s.idleLockMinutes } : {}),
      ...(s.onboardingCompleted !== undefined ? { onboardingCompleted: s.onboardingCompleted } : {}),
      ...(s.market !== undefined ? { market: s.market } : {}),
      ...(s.businessType !== undefined ? { businessType: s.businessType } : {}),
      ...(s.taxEnabled !== undefined ? { taxEnabled: s.taxEnabled } : {}),
      ...(s.taxRate !== undefined ? { taxRate: s.taxRate } : {}),
      ...(s.taxInclusive !== undefined ? { taxInclusive: s.taxInclusive } : {}),
      ...(s.taxRegistrationNumber !== undefined ? { taxRegistrationNumber: s.taxRegistrationNumber } : {}),
      ...(s.marketTaxNumbers !== undefined ? { marketTaxNumbers: { ...s.marketTaxNumbers } } : {}),
      ...(s.foodCostAlertPercent !== undefined ? { foodCostAlertPercent: s.foodCostAlertPercent } : {}),
      ...(s.foodCostMethod !== undefined ? { foodCostMethod: s.foodCostMethod } : {}),
      ...(s.requireOpenShift !== undefined ? { requireOpenShift: s.requireOpenShift } : {}),
      ...(s.maxDiscountWithoutPin !== undefined ? { maxDiscountWithoutPin: s.maxDiscountWithoutPin } : {}),
      ...(s.printPaperSize !== undefined ? { printPaperSize: s.printPaperSize } : {}),
      ...(sanitizeShopLogoUrl(s.logoUrl) ? { logoUrl: s.logoUrl } : {}),
      ...(s.showKitchenPreview !== undefined ? { showKitchenPreview: s.showKitchenPreview } : {}),
      ...(s.showMenuQrOnInvoice !== undefined ? { showMenuQrOnInvoice: s.showMenuQrOnInvoice } : {}),
      ...(s.invoiceFooterMessage !== undefined ? { invoiceFooterMessage: sanitizeInvoiceFooterMessage(s.invoiceFooterMessage) } : {}),
      ...(s.supportPhone !== undefined ? { supportPhone: sanitizeSupportPhone(s.supportPhone, s.market) } : {}),
      ...(s.deliveryPlatforms !== undefined ? { deliveryPlatforms: sanitizeDeliveryPlatforms(s.deliveryPlatforms) } : {}),
      ...(s.etaEnabled !== undefined ? { etaEnabled: s.etaEnabled } : {}),
      ...(s.etaEnvironment !== undefined ? { etaEnvironment: s.etaEnvironment } : {}),
      ...(s.etaActivityCode !== undefined ? { etaActivityCode: s.etaActivityCode } : {}),
      ...(s.etaBranchId !== undefined ? { etaBranchId: s.etaBranchId } : {}),
      ...(s.etaDocumentTypeVersion !== undefined ? { etaDocumentTypeVersion: s.etaDocumentTypeVersion } : {}),
      ...(s.etaDefaultItemType !== undefined ? { etaDefaultItemType: s.etaDefaultItemType } : {}),
      ...(s.etaDefaultItemCode !== undefined ? { etaDefaultItemCode: s.etaDefaultItemCode } : {}),
      ...(s.etaIssuerGovernorate !== undefined ? { etaIssuerGovernorate: s.etaIssuerGovernorate } : {}),
      ...(s.etaIssuerRegionCity !== undefined ? { etaIssuerRegionCity: s.etaIssuerRegionCity } : {}),
      ...(s.etaIssuerStreet !== undefined ? { etaIssuerStreet: s.etaIssuerStreet } : {}),
      ...(s.etaIssuerBuildingNumber !== undefined ? { etaIssuerBuildingNumber: s.etaIssuerBuildingNumber } : {}),
    },
    items: data.items.map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest),
    parties: data.parties.map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest),
    stocktakes: data.stocktakes.map(({ ownerId: _o, createdAt: _c, ...rest }) => rest),
    sales: data.sales.map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest),
    purchases: data.purchases.map(
      ({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest,
    ),
    treasury: data.treasury.map(({ ownerId: _o, createdAt: _c, ...rest }) => {
      // Preserve the movement's own payment method and original creation
      // time so running balances and cash/bank totals survive a restore.
      // Older movements without paymentMethod inherit it from the linked
      // invoice instead of silently becoming cash.
      const linkedMethod =
        rest.referenceType === 'sale'
          ? data.sales.find((s) => s.id === rest.referenceId)?.paymentMethod
          : rest.referenceType === 'purchase'
            ? data.purchases.find((p) => p.id === rest.referenceId)?.paymentMethod
            : undefined;
      const createdAtMs = treasuryCreatedAtMs({ createdAt: _c, createdAtMs: rest.createdAtMs });
      return {
        ...rest,
        ...(rest.paymentMethod || linkedMethod
          ? { paymentMethod: rest.paymentMethod || linkedMethod }
          : {}),
        ...(createdAtMs > 0 ? { createdAtMs } : {}),
      };
    }),
    cheques: (data.cheques || []).map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest),
    // Keep staff ownerId: it is the workspace each PIN hash is bound to.
    staff: (data.staff || []).map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    auditLogs: (data.auditLogs || []).map(({ ownerId: _o, createdAt: _c, ...rest }) => rest),
    closings: (data.closings || []).map(
      ({ ownerId: _o, createdAt: _c, unlockedAt: _ua, ...rest }) => rest,
    ),
    ...(data.branches ? { branches: data.branches.map(({ ownerId: _o, createdAt: _c, updatedAt: _u, ...rest }) => rest) } : {}),
    ...(data.branchStock ? { branchStock: data.branchStock.map(({ ownerId: _o, updatedAt: _u, ...rest }) => rest) } : {}),
    ...(data.restaurant ? { restaurant: data.restaurant } : {}),
  };
}

const BACKUP_PAGE_SIZE = 500;
const BACKUP_MAX_PER_COLLECTION = 100_000;

/**
 * Fetch EVERY backup collection from the cloud, page by page — the
 * in-memory subscription lists are capped (sales 1000, treasury 1500…)
 * so a backup built from them silently dropped older records while
 * claiming to be complete. Returns completeness metadata: a branch
 * export is labelled branch/incomplete, and any collection that hits
 * the safety ceiling or could only be read from offline cache is
 * named instead of the export claiming completeness.
 */
export async function fetchCloudBackupSnapshot(
  uid: string,
  branchScope?: { branchId: string; branchName?: string },
): Promise<ShopBackupPayload> {
  const cappedCollections: string[] = [];
  const missingCollections: string[] = [];
  let fromOfflineCache = false;
  const fetchCol = async <T,>(col: string, branchScoped: boolean): Promise<T[]> => {
    const rows: T[] = [];
    let cursor: unknown = null;
    // No composite index: the shop path already scopes the collection,
    // so page by documentId alone (branch scope keeps its single
    // equality). If the old published rules still require the ownerId
    // filter (permission-denied), retry that collection the legacy way.
    let legacyOwnerFilter = false;
    for (;;) {
      const constraints = [
        ...(legacyOwnerFilter ? [where('ownerId', '==', uid)] : []),
        ...(branchScope && branchScoped ? [where('branchId', '==', branchScope.branchId)] : []),
        orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(BACKUP_PAGE_SIZE),
      ];
      let snap;
      try {
        // Server-confirmed only: getDocs may serve cache while
        // navigator.onLine is true, marking a stale backup complete.
        snap = await getDocsFromServer(query(collection(db, 'shops', uid, col), ...constraints));
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (!legacyOwnerFilter && rows.length === 0 && code.includes('permission-denied')) {
          legacyOwnerFilter = true;
          cursor = null;
          continue;
        }
        throw err;
      }
      if (snap.metadata.fromCache) fromOfflineCache = true;
      for (const d of snap.docs) rows.push({ ...(d.data() as object), id: d.id } as T);
      if (snap.docs.length < BACKUP_PAGE_SIZE) break;
      if (rows.length >= BACKUP_MAX_PER_COLLECTION) {
        cappedCollections.push(col);
        break;
      }
      cursor = snap.docs[snap.docs.length - 1];
    }
    return rows;
  };
  const shopSnap = await getDocFromServer(doc(db, 'shops', uid));
  if (!shopSnap.exists()) throw new Error('تعذّر قراءة بيانات المحل من السحابة لإنشاء النسخة الاحتياطية.');
  if (shopSnap.metadata.fromCache) fromOfflineCache = true;
  const shop = mergeShopIdentityOverride(uid, shopSnap.data() as ShopProfile) as ShopProfile;
  const branch = Boolean(branchScope);
  // Closings/branches are owner-only in the rules; a branch device
  // cannot read them, so they are named missing, never silently empty.
  if (branch) missingCollections.push('closings', 'branches');
  const [items, parties, stocktakes, sales, purchases, treasury, cheques, staff, auditLogs,
    closings, branches, branchStock, recipes, batches, stockMovements, shifts,
    tables, orders, deliveryOrders] = await Promise.all([
    fetchCol<FishItem>('items', false),
    fetchCol<PartyAccount>('parties', false),
    fetchCol<StocktakeRecord>('stocktakes', true),
    fetchCol<SaleInvoice>('sales', true),
    fetchCol<PurchaseInvoice>('purchases', true),
    fetchCol<TreasuryTransaction>('treasury', true),
    fetchCol<ChequeRecord>('cheques', true),
    fetchCol<StaffUser>('staff', false),
    fetchCol<AuditLogEntry>('auditLogs', true),
    branch ? Promise.resolve([] as ClosingRecord[]) : fetchCol<ClosingRecord>('closings', false),
    branch ? Promise.resolve([] as Branch[]) : fetchCol<Branch>('branches', false),
    fetchCol<BranchStockEntry>('branchStock', false),
    fetchCol<DishRecipe>('recipes', false),
    fetchCol<StockBatch>('batches', true),
    fetchCol<StockMovement>('stockMovements', true),
    fetchCol<CashierShift>('shifts', true),
    fetchCol<RestaurantTable>('tables', true),
    fetchCol<RestaurantOrder>('orders', true),
    fetchCol<DeliveryPlatformOrder>('deliveryOrders', true),
  ]);
  const complete = !branch && cappedCollections.length === 0 && !fromOfflineCache;
  return createBackupSnapshot({
    shop, items, parties, stocktakes, sales, purchases, treasury, cheques, staff,
    auditLogs, closings, branches, branchStock,
    restaurant: buildRestaurantBackupSlice({
      recipes, batches, stockMovements, shifts, tables, orders, deliveryOrders,
    }),
    completeness: {
      complete,
      scope: branch ? 'branch' : 'shop',
      ...(branchScope ? { branchId: branchScope.branchId, branchName: branchScope.branchName } : {}),
      ...(cappedCollections.length ? { cappedCollections } : {}),
      ...(missingCollections.length ? { missingCollections } : {}),
      ...(fromOfflineCache ? { note: 'قُرئت من ذاكرة الجهاز دون اتصال؛ قد لا تشمل أحدث بيانات السحابة.' } : {}),
    },
  });
}

export function parseShopBackup(rawJson: string): ShopBackupPayload {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    throw new Error('ملف النسخة الاحتياطية فارغ.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('ملف النسخة الاحتياطية غير صالح أو تالف (JSON غير صحيح).');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('بنية ملف النسخة الاحتياطية غير صحيحة.');
  }
  const obj = parsed as Partial<ShopBackupPayload>;
  if (obj.version !== undefined && (typeof obj.version !== 'number' || !Number.isFinite(obj.version) || obj.version > 5)) {
    throw new Error('إصدار ملف النسخة الاحتياطية أحدث من إصدار البرنامج الحالي. حدّث البرنامج أولاً ثم أعد الاستعادة.');
  }
  if (
    !obj.shop ||
    typeof obj.shop !== 'object' ||
    Array.isArray(obj.shop) ||
    !Array.isArray(obj.items) ||
    !Array.isArray(obj.sales) ||
    !Array.isArray(obj.purchases) ||
    !Array.isArray(obj.treasury)
  ) {
    throw new Error('الملف لا يحتوي على أقسام النسخة الاحتياطية الكاملة للمحل.');
  }
  const optionalArrayKeys = ['parties', 'stocktakes', 'staff', 'auditLogs', 'closings', 'cheques'] as const;
  for (const key of optionalArrayKeys) {
    const val = obj[key];
    if (val !== undefined && !Array.isArray(val)) {
      throw new Error(`قسم النسخة الاحتياطية (${key}) تالف أو غير صالح.`);
    }
  }
  if (
    obj.restaurant !== undefined &&
    (!obj.restaurant || typeof obj.restaurant !== 'object' || Array.isArray(obj.restaurant))
  ) {
    throw new Error('قسم بيانات المطعم في ملف النسخة الاحتياطية تالف أو غير صالح.');
  }
  const restKeys = [
    'recipes',
    'batches',
    'stockMovements',
    'shifts',
    'tables',
    'orders',
    'deliveryOrders',
  ] as const;
  let restObj: RestaurantBackupSlice | undefined;
  if (obj.restaurant) {
    const rawRest = obj.restaurant as Partial<RestaurantBackupSlice>;
    for (const rk of restKeys) {
      if (rawRest[rk] !== undefined && !Array.isArray(rawRest[rk])) {
        throw new Error(`بيانات قسم المطعم (${rk}) في ملف النسخة الاحتياطية غير صالحة.`);
      }
    }
    restObj = {
      recipes: rawRest.recipes ?? [],
      batches: rawRest.batches ?? [],
      stockMovements: rawRest.stockMovements ?? [],
      shifts: rawRest.shifts ?? [],
      tables: rawRest.tables ?? [],
      orders: rawRest.orders ?? [],
      deliveryOrders: rawRest.deliveryOrders ?? [],
    };
  }
  return {
    ...obj,
    parties: obj.parties ?? [],
    stocktakes: obj.stocktakes ?? [],
    staff: obj.staff,
    auditLogs: obj.auditLogs ?? [],
    closings: obj.closings ?? [],
    cheques: obj.cheques ?? [],
    restaurant: restObj,
  } as ShopBackupPayload;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_TX_CATEGORIES: TreasuryCategory[] = [
  'مبيعات',
  'مشتريات',
  'تحصيل آجل',
  'سداد مورد',
  'مصروف تشغيل',
  'رأس مال',
  'مسحوبات',
  'استرداد',
];

function sanitizeDocId(rawId: unknown, prefix: string): string {
  if (typeof rawId === 'string' && VALID_ID_RE.test(rawId)) {
    return rawId;
  }
  return generateId(prefix);
}

function sanitizeDateStr(raw: unknown): string {
  if (typeof raw === 'string' && VALID_DATE_RE.test(raw)) {
    return raw;
  }
  return todayDateStr();
}

export async function restoreShopBackup(
  uid: string,
  backup: ShopBackupPayload,
  existing?: {
    shop: ShopProfile;
    items: FishItem[];
    parties: PartyAccount[];
    stocktakes: StocktakeRecord[];
    sales: SaleInvoice[];
    purchases: PurchaseInvoice[];
    treasury: TreasuryTransaction[];
    staff?: StaffUser[];
    auditLogs?: AuditLogEntry[];
    closings?: ClosingRecord[];
  },
  actor?: AuditActor,
  migrationApproval?: PieceMigrationApproval,
): Promise<RestoreBackupResult> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    // Capture exact pre-restore raw strings across every affected store BEFORE
    // preparing or writing anything, so any failure rolls back completely.
    const prevDbRaw = localStorage.getItem(LOCAL_DB_KEY);
    const prevCountersRaw = localStorage.getItem(LOCAL_COUNTERS_KEY);
    const prevBranchesRaw = localStorage.getItem(LOCAL_BRANCHES_KEY);
    const prevRestRaw = localStorage.getItem(LOCAL_REST_KEY);

    const restoreRawKey = (key: string, prevValue: string | null) => {
      if (prevValue === null) localStorage.removeItem(key);
      else localStorage.setItem(key, prevValue);
    };

    const shopBundle = buildLocalShopRestoreBundle(backup, actor, migrationApproval);
    const restBundle = buildLocalRestaurantRestoreState(backup.restaurant);

    const rawDb = serializeLocalDbState(shopBundle.state);
    const rawBranches = shopBundle.branchesToSave ? JSON.stringify(shopBundle.branchesToSave) : null;
    const rawRest = JSON.stringify(restBundle.state);

    let failedStage = 'قاعدة البيانات المحلية';
    try {
      failedStage = 'قاعدة البيانات المحلية';
      localStorage.setItem(LOCAL_DB_KEY, rawDb);
      journalStorage('save', LOCAL_DB_KEY, rawDb);
      if (localStorage.getItem(LOCAL_DB_KEY) !== rawDb) {
        throw new Error('لم تطابق قاعدة البيانات المحلية المحفوظة ما تم إرساله.');
      }

      if (shopBundle.shouldWriteCounters) {
        failedStage = 'عدادات الفواتير';
        writeDurableCounters(shopBundle.counters);
      }

      if (shopBundle.branchesToSave !== null && rawBranches !== null) {
        failedStage = 'دليل الفروع';
        localStorage.setItem(LOCAL_BRANCHES_KEY, rawBranches);
        if (localStorage.getItem(LOCAL_BRANCHES_KEY) !== rawBranches) {
          throw new Error('لم يطابق دليل الفروع المحفوظ ما تم إرساله.');
        }
      }

      failedStage = 'التحقق من قاعدة البيانات والفروع';
      verifyLocalShopRestoreStored(
        rawDb,
        shopBundle.state,
        rawBranches,
        shopBundle.branchesToSave,
      );

      failedStage = 'بيانات التشغيل (الورديات والطلبات والطاولات)';
      localStorage.setItem(LOCAL_REST_KEY, rawRest);
      journalStorage('save', LOCAL_REST_KEY, rawRest);
      if (localStorage.getItem(LOCAL_REST_KEY) !== rawRest) {
        throw new Error('لم تطابق بيانات التشغيل المحفوظة ما تم إرساله.');
      }

      failedStage = 'التحقق من بيانات التشغيل وارتباط الفروع';
      verifyLocalRestaurantStored(rawRest, restBundle.state);
    } catch (err) {
      let rollbackFailed = false;
      try {
        restoreRawKey(LOCAL_DB_KEY, prevDbRaw);
        restoreRawKey(LOCAL_COUNTERS_KEY, prevCountersRaw);
        restoreRawKey(LOCAL_BRANCHES_KEY, prevBranchesRaw);
        restoreRawKey(LOCAL_REST_KEY, prevRestRaw);
      } catch {
        rollbackFailed = true;
      }
      notifyLocalDbFromStorage();
      notifyLocalRestFromStorage();
      emitLocalBranches();
      const detail = err instanceof Error && err.message ? err.message : 'رفض التخزين المحلي عملية الحفظ.';
      throw new Error(
        rollbackFailed
          ? `فشلت الاستعادة عند خطوة «${failedStage}» (${detail})، وتعذّر التراجع الكامل عن بعض التغييرات. أعد فتح التطبيق وتحقق من البيانات.`
          : `فشلت الاستعادة عند خطوة «${failedStage}» (${detail})، وتم التراجع عن جميع التغييرات وإرجاع الحالة السابقة بالكامل دون ترك بيانات جزئية.`,
      );
    }

    notifyLocalDbState(shopBundle.state);
    notifyLocalRestState(restBundle.state);
    if (shopBundle.branchesToSave !== null) {
      emitLocalBranches();
    }

    const restoreWarnings: string[] = [];
    // Invoice counters never move backwards (duplicate-number guard): if
    // this device already issued numbers past the file, the counter stays
    // ahead of the file instead of returning to it. Say so plainly.
    const fileSaleSeq = Math.max(1, Math.round(Number(backup.shop?.nextSaleSeq) || 1));
    const filePurchaseSeq = Math.max(1, Math.round(Number(backup.shop?.nextPurchaseSeq) || 1));
    if (shopBundle.counters.nextSaleSeq > fileSaleSeq) {
      restoreWarnings.push(
        `ملحوظة: عداد فواتير البيع بقي عند INV-${String(shopBundle.counters.nextSaleSeq).padStart(4, '0')} ولم يرجع إلى قيمة الملف INV-${String(fileSaleSeq).padStart(4, '0')}، منعاً لتكرار أرقام فواتير صدرت على هذا الجهاز.`,
      );
    }
    if (shopBundle.counters.nextPurchaseSeq > filePurchaseSeq) {
      restoreWarnings.push(
        `ملحوظة: عداد فواتير الشراء بقي عند PUR-${String(shopBundle.counters.nextPurchaseSeq).padStart(4, '0')} ولم يرجع إلى قيمة الملف PUR-${String(filePurchaseSeq).padStart(4, '0')}، منعاً لتكرار أرقام فواتير صدرت على هذا الجهاز.`,
      );
    }
    if (shopBundle.counts.salesRestored < (backup.sales?.length ?? 0)) {
      restoreWarnings.push(
        `تنبيه: في الملف ${backup.sales.length} فاتورة مبيعات واستُعيد ${shopBundle.counts.salesRestored} فقط؛ الباقي بلا بنود أو تالف.`,
      );
    }
    if (shopBundle.counts.treasuryRestored < (backup.treasury?.length ?? 0)) {
      restoreWarnings.push(
        `تنبيه: في الملف ${backup.treasury.length} حركة خزينة واستُعيد ${shopBundle.counts.treasuryRestored} فقط؛ الباقي بمبلغ صفر أو تالف.`,
      );
    }
    if (shopBundle.migrationWarning) {
      restoreWarnings.push(shopBundle.migrationWarning);
    }
    return { ...shopBundle.counts, ...restBundle.counts, restoreWarnings };
  }

  // Validate legacy piece migration BEFORE wiping any Firestore collections.
  const migration = assertOrResolvePieceMigration(backup, migrationApproval);
  const path = `shops/${uid}`;
  const restoreWarnings: string[] = [];
  // Restore must await the real commit: the 2.5s race in
  // commitFirestoreWrite swallows late rejections, which previously let a
  // restore report success while sales/treasury batches were denied by
  // Firestore rules. On chunk failure, retry op-by-op so one invalid
  // record cannot take its whole chunk (e.g. all sales) down with it.
  const commitChunked = async (
    list: ((batch: ReturnType<typeof writeBatch>) => void)[],
  ): Promise<number[]> => {
    const failed: number[] = [];
    const CHUNK = 350;
    for (let i = 0; i < list.length; i += CHUNK) {
      const slice = list.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      for (const apply of slice) apply(batch);
      try {
        await batch.commit();
      } catch {
        for (let j = 0; j < slice.length; j++) {
          const single = writeBatch(db);
          slice[j](single);
          try {
            await single.commit();
          } catch {
            failed.push(i + j);
          }
        }
      }
    }
    return failed;
  };

  try {
    // 1. Delete ALL existing docs across core subcollections (true full replace)
    const shouldReplaceStaff = Array.isArray(backup.staff);
    const colsToWipe = [
      'cheques',
      'treasury',
      'sales',
      'purchases',
      'stocktakes',
      'items',
      'parties',
      'auditLogs',
      'closings',
      ...(shouldReplaceStaff ? ['staff'] : []),
      ...(Array.isArray(backup.branches) ? ['branches', 'branchDirectory'] : []),
      ...(Array.isArray(backup.branchStock) ? ['branchStock'] : []),
    ] as const;

    // Paginate the wipe until each collection is empty: a single
    // limit(1500) fetch silently left older records behind in big shops.
    let failedDeleteCount = 0;
    for (const col of colsToWipe) {
      for (;;) {
        const q = query(collection(db, 'shops', uid, col), where('ownerId', '==', uid), limit(1500));
        const snap = await getDocs(q).catch(() => null);
        if (!snap) {
          failedDeleteCount += 1;
          restoreWarnings.push(
            `تنبيه: تعذّرت قراءة سجلات «${col}» القديمة لحذفها أثناء الاستعادة؛ قد تبقى سجلات سابقة بجانب المستعادة.`,
          );
          break;
        }
        if (snap.docs.length === 0) break;
        const pageOps = snap.docs.map((d) => (batch: ReturnType<typeof writeBatch>) => batch.delete(d.ref));
        const failedPage = await commitChunked(pageOps);
        failedDeleteCount += failedPage.length;
        // A failed delete would be re-fetched forever; stop this collection.
        if (failedPage.length > 0 || snap.docs.length < 1500) break;
      }
    }
    if (failedDeleteCount > 0) {
      restoreWarnings.push(
        `تنبيه: تعذر حذف ${failedDeleteCount} سجل قديم أثناء الاستعادة؛ قد تظهر سجلات سابقة بجانب المستعادة.`,
      );
    }

    // 2. Rebuild exact snapshot
    const ops: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    const treasuryOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    const treasuryStrippedOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    const cancelFollowUpOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    const chequeOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    let chequesRestored = 0;

    const bShop = backup.shop || ({} as ShopBackupPayload['shop']);
    const nextCurrency =
      clampStr(String(bShop.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX) ||
      existing?.shop?.currency ||
      'ج.م';
    const shopPatch: Record<string, unknown> = {
      shopName:
        clampStr(String(bShop.shopName || ''), SCHEMA_LIMITS.SHOP_NAME_MAX) ||
        existing?.shop?.shopName ||
        'نشار',
      currency: nextCurrency,
      phone: clampStr(String(bShop.phone || ''), SCHEMA_LIMITS.PHONE_MAX),
      address: clampStr(String(bShop.address || ''), SCHEMA_LIMITS.ADDRESS_MAX),
      // Counters never roll back on restore either: keep the highest of
      // file, current cloud, and restored records, or numbers get reissued.
      nextSaleSeq: Math.min(10_000_000, nextSeqAfterRecords(
        'INV',
        (backup.sales || []) as { invoiceNumber?: string }[],
        Math.max(
          Math.round(Number(bShop.nextSaleSeq) || 1),
          Math.round(Number(existing?.shop?.nextSaleSeq) || 1),
        ),
      )),
      nextPurchaseSeq: Math.min(10_000_000, nextSeqAfterRecords(
        'PUR',
        (backup.purchases || []) as { invoiceNumber?: string }[],
        Math.max(
          Math.round(Number(bShop.nextPurchaseSeq) || 1),
          Math.round(Number(existing?.shop?.nextPurchaseSeq) || 1),
        ),
      )),
      updatedAt: serverTimestamp(),
    };
    if (bShop.idleLockMinutes !== undefined) {
      shopPatch.idleLockMinutes = Math.max(1, Math.min(120, Math.round(Number(bShop.idleLockMinutes) || 5)));
    }
    if (bShop.onboardingCompleted !== undefined) {
      shopPatch.onboardingCompleted = Boolean(bShop.onboardingCompleted);
    }
    if (bShop.market === 'EG' || bShop.market === 'SA' || bShop.market === 'OTHER') {
      shopPatch.market = bShop.market;
    }
    if (isValidBusinessType(bShop.businessType)) {
      shopPatch.businessType = bShop.businessType;
    }
    if (bShop.taxEnabled !== undefined) shopPatch.taxEnabled = Boolean(bShop.taxEnabled);
    if (bShop.taxRate !== undefined) {
      shopPatch.taxRate = roundMoney(Math.max(0, Math.min(50, Number(bShop.taxRate) || 0)));
    }
    if (bShop.taxInclusive !== undefined) shopPatch.taxInclusive = Boolean(bShop.taxInclusive);
    if (bShop.taxRegistrationNumber !== undefined) {
      shopPatch.taxRegistrationNumber = clampStr(String(bShop.taxRegistrationNumber), SCHEMA_LIMITS.TAX_REG_MAX);
    }
    if (bShop.marketTaxNumbers !== undefined) {
      shopPatch.marketTaxNumbers = sanitizeMarketTaxNumbers(bShop.marketTaxNumbers, SCHEMA_LIMITS.TAX_REG_MAX);
    }
    if (bShop.foodCostAlertPercent !== undefined) {
      shopPatch.foodCostAlertPercent = roundMoney(Math.max(1, Math.min(100, Number(bShop.foodCostAlertPercent) || 35)));
    }
    if (bShop.foodCostMethod === 'lastPurchase' || bShop.foodCostMethod === 'weightedAvg') {
      shopPatch.foodCostMethod = bShop.foodCostMethod;
    }
    if (bShop.requireOpenShift !== undefined) shopPatch.requireOpenShift = Boolean(bShop.requireOpenShift);
    if (bShop.maxDiscountWithoutPin !== undefined) {
      shopPatch.maxDiscountWithoutPin = roundMoney(Math.max(0, Math.min(100, Number(bShop.maxDiscountWithoutPin) || 0)));
    }
    if (bShop.printPaperSize === '80mm' || bShop.printPaperSize === '58mm' || bShop.printPaperSize === 'a4') {
      shopPatch.printPaperSize = bShop.printPaperSize;
    }
    if (bShop.logoUrl !== undefined) shopPatch.logoUrl = sanitizeShopLogoUrl(bShop.logoUrl);
    if (bShop.showKitchenPreview !== undefined) shopPatch.showKitchenPreview = Boolean(bShop.showKitchenPreview);
    if (bShop.showMenuQrOnInvoice !== undefined) shopPatch.showMenuQrOnInvoice = Boolean(bShop.showMenuQrOnInvoice);
    if (bShop.invoiceFooterMessage !== undefined) shopPatch.invoiceFooterMessage = sanitizeInvoiceFooterMessage(bShop.invoiceFooterMessage);
    if (bShop.supportPhone !== undefined) shopPatch.supportPhone = sanitizeSupportPhone(String(bShop.supportPhone), bShop.market);
    if (bShop.deliveryPlatforms !== undefined) shopPatch.deliveryPlatforms = sanitizeDeliveryPlatforms(bShop.deliveryPlatforms);
    if (bShop.etaEnabled !== undefined) shopPatch.etaEnabled = Boolean(bShop.etaEnabled);
    if (bShop.etaEnvironment === 'preprod' || bShop.etaEnvironment === 'prod') {
      shopPatch.etaEnvironment = bShop.etaEnvironment;
    }
    if (bShop.etaActivityCode !== undefined) shopPatch.etaActivityCode = clampStr(String(bShop.etaActivityCode), 20);
    if (bShop.etaBranchId !== undefined) shopPatch.etaBranchId = clampStr(String(bShop.etaBranchId), 20);
    if (bShop.etaDocumentTypeVersion === '0.9' || bShop.etaDocumentTypeVersion === '1.0') {
      shopPatch.etaDocumentTypeVersion = bShop.etaDocumentTypeVersion;
    }
    if (bShop.etaDefaultItemType === 'EGS' || bShop.etaDefaultItemType === 'GS1') {
      shopPatch.etaDefaultItemType = bShop.etaDefaultItemType;
    }
    if (bShop.etaDefaultItemCode !== undefined) shopPatch.etaDefaultItemCode = clampStr(String(bShop.etaDefaultItemCode), 64);
    if (bShop.etaIssuerGovernorate !== undefined) shopPatch.etaIssuerGovernorate = clampStr(String(bShop.etaIssuerGovernorate), 60);
    if (bShop.etaIssuerRegionCity !== undefined) shopPatch.etaIssuerRegionCity = clampStr(String(bShop.etaIssuerRegionCity), 60);
    if (bShop.etaIssuerStreet !== undefined) shopPatch.etaIssuerStreet = clampStr(String(bShop.etaIssuerStreet), 120);
    if (bShop.etaIssuerBuildingNumber !== undefined) shopPatch.etaIssuerBuildingNumber = clampStr(String(bShop.etaIssuerBuildingNumber), 30);

    ops.push((batch) => batch.update(doc(db, 'shops', uid), shopPatch));

    // Pre-resolve deduplicated branchStock entries so branchStock[main, itemId]
    // is the authoritative source from which item stockQty/minStock mirrors are derived.
    const rawItemUnitByOrigId = new Map<string, FishUnit>();
    const rawItemNameByOrigId = new Map<string, string>();
    for (const rawItem of backup.items || []) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const origId = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : '';
      const name = clampStr(String(rawItem.name || ''), SCHEMA_LIMITS.ITEM_NAME_MAX);
      if (!name || !origId) continue;
      rawItemUnitByOrigId.set(origId, FISH_UNITS.includes(rawItem.unit) ? rawItem.unit : 'كجم');
      rawItemNameByOrigId.set(origId, name);
    }

    const dedupedBranchStockByDocId = new Map<
      string,
      { branchId: string; itemId: string; itemName: string; unit: FishUnit; stockQty: number; minStock: number }
    >();
    const resolvedMainBranchValues = new Map<string, { stockQty: number; minStock: number }>();
    for (const e of backup.branchStock || []) {
      if (!e || !isConcreteBranchId(e.branchId) || !e.itemId) continue;
      const docId = makeBranchStockDocId(e.branchId, e.itemId);
      const resolvedUnit = rawItemUnitByOrigId.get(e.itemId) || validUnitOrDefault(e.unit);
      const rawStock = Math.max(0, Number(e.stockQty) || 0);
      const rawMin = Math.max(0, Number(e.minStock) || 0);
      const brStockKey = makeBranchMigrationKey(e.branchId, e.itemId, 'stockQty');
      const brMinKey = makeBranchMigrationKey(e.branchId, e.itemId, 'minStock');
      const resolvedStock =
        brStockKey in migration.valuesByKey ? migration.valuesByKey[brStockKey] : rawStock;
      const resolvedMin =
        brMinKey in migration.valuesByKey ? migration.valuesByKey[brMinKey] : rawMin;
      const labelName =
        clampStr(String(e.itemName || rawItemNameByOrigId.get(e.itemId) || e.itemId), 100) || e.itemId;
      assertUnitQty(resolvedStock, resolvedUnit, `رصيد الفرع للصنف «${labelName}» في النسخة الاحتياطية`, { allowZero: true });
      assertUnitQty(resolvedMin, resolvedUnit, `حد النقص في الفرع للصنف «${labelName}» في النسخة الاحتياطية`, { allowZero: true });
      const cleanStock = Math.max(0, roundQty(resolvedStock));
      const cleanMin = Math.max(0, roundQty(resolvedMin));
      dedupedBranchStockByDocId.set(docId, {
        branchId: e.branchId,
        itemId: e.itemId,
        itemName: labelName,
        unit: validUnitOrDefault(e.unit),
        stockQty: cleanStock,
        minStock: cleanMin,
      });
      if (e.branchId === MAIN_BRANCH_ID) {
        resolvedMainBranchValues.set(e.itemId, { stockQty: cleanStock, minStock: cleanMin });
      }
    }

    let itemsRestored = 0;
    const seenItemIds = new Set<string>();
    const restoredItemUnitById = new Map<string, FishUnit>();
    const restoredItemNameById = new Map<string, string>();
    for (const rawItem of backup.items || []) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const name = clampStr(String(rawItem.name || ''), SCHEMA_LIMITS.ITEM_NAME_MAX);
      if (!name) continue;
      let id = sanitizeDocId(rawItem.id, 'fish');
      if (seenItemIds.has(id)) id = generateId('fish');
      seenItemIds.add(id);
      const unit = FISH_UNITS.includes(rawItem.unit) ? rawItem.unit : 'كجم';
      const origId = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : '';
      const rawStockNum = Math.max(0, Number(rawItem.stockQty) || 0);
      const rawOpeningNum = Math.max(
        0,
        rawItem.openingStock !== undefined ? Number(rawItem.openingStock) || 0 : rawStockNum,
      );
      const rawMinNum = Math.max(0, Number(rawItem.minStock) || 0);
      const openingKey = origId ? makeItemMigrationKey(origId, 'openingStock') : '';
      const resolvedStockNum = resolveRestoredItemFieldFromMain(
        origId,
        'stockQty',
        rawStockNum,
        resolvedMainBranchValues,
        migration.valuesByKey,
      );
      const resolvedOpeningNum =
        openingKey && openingKey in migration.valuesByKey ? migration.valuesByKey[openingKey] : rawOpeningNum;
      const resolvedMinNum = resolveRestoredItemFieldFromMain(
        origId,
        'minStock',
        rawMinNum,
        resolvedMainBranchValues,
        migration.valuesByKey,
      );
      assertUnitQty(resolvedStockNum, unit, `رصيد الصنف «${name}» في النسخة الاحتياطية`, { allowZero: true });
      assertUnitQty(resolvedOpeningNum, unit, `رصيد أول المدة للصنف «${name}» في النسخة الاحتياطية`, { allowZero: true });
      assertUnitQty(resolvedMinNum, unit, `حد النقص للصنف «${name}» في النسخة الاحتياطية`, { allowZero: true });
      restoredItemUnitById.set(id, unit);
      restoredItemNameById.set(id, name);
      const stockQty = roundQty(resolvedStockNum);
      const openingStockVal = roundQty(resolvedOpeningNum);
      const minStockVal = roundQty(resolvedMinNum);
      const itemRef = doc(db, 'shops', uid, 'items', id);
      const barcode = rawItem.barcode !== undefined ? clampStr(String(rawItem.barcode), SCHEMA_LIMITS.BARCODE_MAX) : undefined;
      ops.push((batch) => {
        batch.set(itemRef, {
          ownerId: uid,
          name,
          category: sanitizeCategory(rawItem.category),
          unit,
          buyPrice: roundMoney(Math.max(0, Number(rawItem.buyPrice) || 0)),
          sellPrice: roundMoney(Math.max(0, Number(rawItem.sellPrice) || 0)),
          openingStock: openingStockVal,
          stockQty,
          minStock: minStockVal,
          imageUrl: clampStr(String(rawItem.imageUrl || ''), SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX),
          ...(barcode !== undefined ? { barcode } : {}),
          active: rawItem.active !== false,
          ...(rawItem.isDemo !== undefined ? { isDemo: Boolean(rawItem.isDemo) } : {}),
          ...(rawItem.itemKind === 'عادي' || rawItem.itemKind === 'طبق بيع' || rawItem.itemKind === 'خام ومخزون'
            ? { itemKind: rawItem.itemKind }
            : {}),
          ...(rawItem.taxExempt !== undefined ? { taxExempt: Boolean(rawItem.taxExempt) } : {}),
          ...(rawItem.showInMenu !== undefined ? { showInMenu: Boolean(rawItem.showInMenu) } : {}),
      ...(typeof rawItem.offerPrice === 'number' && Number.isFinite(rawItem.offerPrice) ? { offerPrice: Math.max(0, Math.min(1000000, rawItem.offerPrice)) } : {}),
      ...(typeof rawItem.offerStartsAt === 'string' ? { offerStartsAt: /^\d{4}-\d{2}-\d{2}$/.test(rawItem.offerStartsAt) ? rawItem.offerStartsAt : '' } : {}),
      ...(typeof rawItem.offerEndsAt === 'string' ? { offerEndsAt: /^\d{4}-\d{2}-\d{2}$/.test(rawItem.offerEndsAt) ? rawItem.offerEndsAt : '' } : {}),
          ...(isValidBusinessType(rawItem.businessType) ? { businessType: rawItem.businessType } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      itemsRestored += 1;
    }

    const restoredPartyIdMap = new Map<string, string>();
    const seenPartyIds = new Set<string>();
    let partiesRestored = 0;
    for (const rawParty of backup.parties || []) {
      if (!rawParty || typeof rawParty !== 'object') continue;
      const name = clampStr(String(rawParty.name || ''), SCHEMA_LIMITS.PARTY_NAME_MAX);
      if (!name) continue;
      const origId = String(rawParty.id || '');
      let id = sanitizeDocId(origId, 'pty');
      if (seenPartyIds.has(id)) id = generateId('pty');
      seenPartyIds.add(id);
      if (origId) restoredPartyIdMap.set(origId, id);
      const type: PartyType = PARTY_TYPES.includes(rawParty.type) ? rawParty.type : 'عميل';
      const accountType: AccountClassification = ACCOUNT_CLASSIFICATIONS.includes(rawParty.accountType)
        ? rawParty.accountType
        : 'مختلط';
      ops.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'parties', id), {
          ownerId: uid,
          name,
          phone: clampStr(String(rawParty.phone || ''), SCHEMA_LIMITS.PHONE_MAX),
          type,
          accountType,
          openingBalance: roundMoney(Math.max(0, Number(rawParty.openingBalance) || 0)),
          notes: clampStr(String(rawParty.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      partiesRestored += 1;
    }

    const seenStkIds = new Set<string>();
    let stocktakesRestored = 0;
    for (const rawStk of backup.stocktakes || []) {
      if (!rawStk || typeof rawStk !== 'object') continue;
      if (!Array.isArray(rawStk.items) || rawStk.items.length === 0) continue;
      let id = sanitizeDocId(rawStk.id, 'stk');
      if (seenStkIds.has(id)) id = generateId('stk');
      seenStkIds.add(id);
      const stType: StocktakeType = rawStk.type === 'رصيد أول المدة' ? 'رصيد أول المدة' : 'جرد دوري';
      ops.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'stocktakes', id), {
          ownerId: uid,
          ...(typeof rawStk.branchId === 'string' && isConcreteBranchId(rawStk.branchId)
            ? { branchId: rawStk.branchId }
            : {}),
          stocktakeDate: sanitizeDateStr(rawStk.stocktakeDate),
          type: stType,
          items: rawStk.items.slice(0, SCHEMA_LIMITS.MAX_STOCKTAKE_LINES),
          totalDiffValue: roundMoney(Number(rawStk.totalDiffValue) || 0),
          notes: clampStr(String(rawStk.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
        });
      });
      stocktakesRestored += 1;
    }

    const validOrderTypes: OrderType[] = ['صالة', 'سفري', 'توصيل', 'مباشر'];
    const saleCurrencyMap = new Map<string, string>();
    const restoredSaleIdMap = new Map<string, string>();
    const seenSaleIds = new Set<string>();
    let salesRestored = 0;
    for (const rawSale of backup.sales || []) {
      if (!rawSale || typeof rawSale !== 'object') continue;
      if (!Array.isArray(rawSale.items) || rawSale.items.length === 0) continue;
      const origId = String(rawSale.id || '');
      let id = sanitizeDocId(origId, 'sale');
      if (seenSaleIds.has(id)) id = generateId('sale');
      seenSaleIds.add(id);
      if (origId) restoredSaleIdMap.set(origId, id);
      const paymentMethod = PAYMENT_METHODS.includes(rawSale.paymentMethod) ? rawSale.paymentMethod : 'نقدي';
      const wasCancelled = rawSale.status === 'ملغاة';
      const saleIsReturn = rawSale.isReturn === true;
      const saleMoney = (v: unknown) => {
        const n = roundMoney(Number(v) || 0);
        return saleIsReturn ? Math.max(-10000000, Math.min(0, n)) : Math.max(0, n);
      };
      const initialStatus = rawSale.status === 'آجل' ? 'آجل' : 'مكتملة';
      const mappedCustomerId = rawSale.customerId
        ? restoredPartyIdMap.get(String(rawSale.customerId)) || String(rawSale.customerId)
        : '';
      const rawCur = clampStr(String(rawSale.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX);
      const rawMkt: MarketCode | undefined =
        rawSale.market === 'EG' || rawSale.market === 'SA' || rawSale.market === 'OTHER'
          ? rawSale.market
          : undefined;
      if (rawCur) {
        saleCurrencyMap.set(id, rawCur);
        if (origId) saleCurrencyMap.set(origId, rawCur);
      }
      const saleRef = doc(db, 'shops', uid, 'sales', id);
      ops.push((batch) => {
        batch.set(saleRef, {
          ownerId: uid,
          ...(typeof rawSale.branchId === 'string' && isConcreteBranchId(rawSale.branchId)
            ? { branchId: rawSale.branchId }
            : {}),
          invoiceNumber: clampStr(String(rawSale.invoiceNumber || id), 40) || id,
          customerId: clampStr(mappedCustomerId, 128),
          customerName: clampStr(String(rawSale.customerName || ''), SCHEMA_LIMITS.PARTY_NAME_MAX) || 'عميل نقدي',
          customerPhone: clampStr(String(rawSale.customerPhone || ''), SCHEMA_LIMITS.PHONE_MAX),
          items: rawSale.items.slice(0, SCHEMA_LIMITS.MAX_INVOICE_LINES),
          subtotal: saleMoney(rawSale.subtotal),
          serviceFee: saleMoney(rawSale.serviceFee),
          discount: saleMoney(rawSale.discount),
          total: saleMoney(rawSale.total),
          totalCost: saleMoney(rawSale.totalCost),
          paidAmount: saleMoney(rawSale.paidAmount),
          paymentMethod,
          status: initialStatus,
          notes: clampStr(String(rawSale.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
          invoiceDate: sanitizeDateStr(rawSale.invoiceDate),
          ...(rawSale.shiftId ? { shiftId: clampStr(String(rawSale.shiftId), 128) } : {}),
          ...(rawSale.noShift ? { noShift: true } : {}),
          ...(validOrderTypes.includes(rawSale.orderType as OrderType) ? { orderType: rawSale.orderType } : {}),
          ...(rawSale.tableName !== undefined ? { tableName: clampStr(String(rawSale.tableName), 60) } : {}),
          ...(rawSale.subtotalBeforeTax !== undefined
            ? { subtotalBeforeTax: saleMoney(rawSale.subtotalBeforeTax) }
            : {}),
          ...(rawSale.taxAmount !== undefined ? { taxAmount: saleMoney(rawSale.taxAmount) } : {}),
          ...(rawSale.taxRate !== undefined
            ? { taxRate: roundMoney(Math.max(0, Math.min(50, Number(rawSale.taxRate) || 0))) }
            : {}),
          ...(rawSale.taxInclusive !== undefined ? { taxInclusive: Boolean(rawSale.taxInclusive) } : {}),
          ...(rawSale.deliveryFee !== undefined
            ? { deliveryFee: saleMoney(rawSale.deliveryFee) }
            : {}),
          ...(rawSale.deliveryPlatformName !== undefined
            ? { deliveryPlatformName: clampStr(String(rawSale.deliveryPlatformName || ''), 40) }
            : {}),
          ...(rawSale.deliveryCommissionPercent !== undefined
            ? { deliveryCommissionPercent: clampCommissionPercent(Number(rawSale.deliveryCommissionPercent) || 0), deliveryCommissionType: rawSale.deliveryCommissionType === 'fixed' ? 'fixed' : 'percent', deliveryCommissionFixedAmount: clampFixedCommission(Number(rawSale.deliveryCommissionFixedAmount) || 0) }
            : {}),
          ...(rawSale.deliveryCommissionAmount !== undefined
            ? {
                deliveryCommissionAmount: roundMoney(
                  Math.max(0, Math.min(10000000, Number(rawSale.deliveryCommissionAmount) || 0)),
                ),
              }
            : {}),
          ...(rawSale.platformCommissionSettled !== undefined
            ? { platformCommissionSettled: roundMoney(Math.max(0, Math.min(10000000, Number(rawSale.platformCommissionSettled) || 0))) }
            : {}),
          ...(rawCur ? { currency: rawCur } : {}),
          ...(rawMkt ? { market: rawMkt } : {}),
          ...(rawSale.sellerName !== undefined
            ? { sellerName: clampStr(String(rawSale.sellerName), SCHEMA_LIMITS.SHOP_NAME_MAX) }
            : {}),
          ...(rawSale.sellerPhone !== undefined
            ? { sellerPhone: clampStr(String(rawSale.sellerPhone), SCHEMA_LIMITS.PHONE_MAX) }
            : {}),
          ...(rawSale.sellerAddress !== undefined
            ? { sellerAddress: clampStr(String(rawSale.sellerAddress), SCHEMA_LIMITS.ADDRESS_MAX) }
            : {}),
          ...(rawSale.sellerTaxNumber !== undefined
            ? { sellerTaxNumber: clampStr(String(rawSale.sellerTaxNumber), SCHEMA_LIMITS.TAX_REG_MAX) }
            : {}),
          ...(rawSale.createdIso ? { createdIso: clampStr(String(rawSale.createdIso), 40) } : {}),
          ...(rawSale.cashierName ? { cashierName: clampStr(String(rawSale.cashierName), SCHEMA_LIMITS.STAFF_NAME_MAX) } : {}),
          ...(rawSale.overrideReason
            ? { overrideReason: clampStr(String(rawSale.overrideReason), SCHEMA_LIMITS.OVERRIDE_REASON_MAX) }
            : {}),
          ...(rawSale.approvedByName
            ? { approvedByName: clampStr(String(rawSale.approvedByName), SCHEMA_LIMITS.STAFF_NAME_MAX) }
            : {}),
          ...(rawSale.etaStatus === 'pending' ||
          rawSale.etaStatus === 'submitted' ||
          rawSale.etaStatus === 'valid' ||
          rawSale.etaStatus === 'invalid' ||
          rawSale.etaStatus === 'rejected' ||
          rawSale.etaStatus === 'error'
            ? { etaStatus: rawSale.etaStatus }
            : {}),
          ...(rawSale.etaUuid ? { etaUuid: clampStr(String(rawSale.etaUuid), 100) } : {}),
          ...(rawSale.etaSubmissionId ? { etaSubmissionId: clampStr(String(rawSale.etaSubmissionId), 100) } : {}),
          ...(rawSale.etaLongId ? { etaLongId: clampStr(String(rawSale.etaLongId), 150) } : {}),
          ...(rawSale.etaSubmittedAt ? { etaSubmittedAt: clampStr(String(rawSale.etaSubmittedAt), 40) } : {}),
          ...(rawSale.etaResponseMessage
            ? { etaResponseMessage: clampStr(String(rawSale.etaResponseMessage), 300) }
            : {}),
          ...(saleIsReturn
            ? {
                isReturn: true,
                originalInvoiceId: clampStr(
                  restoredSaleIdMap.get(String(rawSale.originalInvoiceId || '')) ||
                    String(rawSale.originalInvoiceId || ''),
                  128,
                ),
                originalInvoiceNumber: clampStr(String(rawSale.originalInvoiceNumber || ''), 40),
              }
            : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      if (wasCancelled) {
        cancelFollowUpOps.push((batch) =>
          batch.update(saleRef, { status: 'ملغاة', updatedAt: serverTimestamp() }),
        );
      }
      salesRestored += 1;
    }

    const purchaseCurrencyMap = new Map<string, string>();
    const restoredPurchaseIdMap = new Map<string, string>();
    const seenPurIds = new Set<string>();
    let purchasesRestored = 0;
    for (const rawPur of backup.purchases || []) {
      if (!rawPur || typeof rawPur !== 'object') continue;
      if (!Array.isArray(rawPur.items) || rawPur.items.length === 0) continue;
      const origId = String(rawPur.id || '');
      let id = sanitizeDocId(origId, 'pur');
      if (seenPurIds.has(id)) id = generateId('pur');
      seenPurIds.add(id);
      if (origId) restoredPurchaseIdMap.set(origId, id);
      const paymentMethod = PAYMENT_METHODS.includes(rawPur.paymentMethod) ? rawPur.paymentMethod : 'نقدي';
      const wasCancelled = rawPur.status === 'ملغاة';
      const purIsReturn = rawPur.isReturn === true;
      const purMoney = (v: unknown) => {
        const n = roundMoney(Number(v) || 0);
        return purIsReturn ? Math.max(-10000000, Math.min(0, n)) : Math.max(0, n);
      };
      const initialStatus = rawPur.status === 'آجل' ? 'آجل' : 'مكتملة';
      const mappedSupplierId = rawPur.supplierId
        ? restoredPartyIdMap.get(String(rawPur.supplierId)) || String(rawPur.supplierId)
        : '';
      const rawCur = clampStr(String(rawPur.currency || ''), SCHEMA_LIMITS.CURRENCY_MAX);
      const rawMkt: MarketCode | undefined =
        rawPur.market === 'EG' || rawPur.market === 'SA' || rawPur.market === 'OTHER'
          ? rawPur.market
          : undefined;
      if (rawCur) {
        purchaseCurrencyMap.set(id, rawCur);
        if (origId) purchaseCurrencyMap.set(origId, rawCur);
      }
      const purRef = doc(db, 'shops', uid, 'purchases', id);
      ops.push((batch) => {
        batch.set(purRef, {
          ownerId: uid,
          ...(typeof rawPur.branchId === 'string' && isConcreteBranchId(rawPur.branchId)
            ? { branchId: rawPur.branchId }
            : {}),
          invoiceNumber: clampStr(String(rawPur.invoiceNumber || id), 40) || id,
          supplierId: clampStr(mappedSupplierId, 128),
          supplierName: clampStr(String(rawPur.supplierName || ''), SCHEMA_LIMITS.PARTY_NAME_MAX) || 'مورد',
          supplierPhone: clampStr(String(rawPur.supplierPhone || ''), SCHEMA_LIMITS.PHONE_MAX),
          items: rawPur.items.slice(0, SCHEMA_LIMITS.MAX_INVOICE_LINES),
          total: purMoney(rawPur.total),
          paidAmount: purMoney(rawPur.paidAmount),
          paymentMethod,
          status: initialStatus,
          notes: clampStr(String(rawPur.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
          invoiceDate: sanitizeDateStr(rawPur.invoiceDate),
          ...(rawPur.subtotalBeforeTax !== undefined
            ? { subtotalBeforeTax: purMoney(rawPur.subtotalBeforeTax) }
            : {}),
          ...(rawPur.taxAmount !== undefined ? { taxAmount: purMoney(rawPur.taxAmount) } : {}),
          ...(rawPur.taxRate !== undefined
            ? { taxRate: roundMoney(Math.max(0, Math.min(50, Number(rawPur.taxRate) || 0))) }
            : {}),
          ...(rawPur.taxInclusive !== undefined
            ? { taxInclusive: Boolean(rawPur.taxInclusive) }
            : {}),
          ...(rawCur ? { currency: rawCur } : {}),
          ...(rawMkt ? { market: rawMkt } : {}),
          ...(purIsReturn
            ? {
                isReturn: true,
                originalInvoiceId: clampStr(
                  restoredPurchaseIdMap.get(String(rawPur.originalInvoiceId || '')) ||
                    String(rawPur.originalInvoiceId || ''),
                  128,
                ),
                originalInvoiceNumber: clampStr(String(rawPur.originalInvoiceNumber || ''), 40),
              }
            : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      if (wasCancelled) {
        cancelFollowUpOps.push((batch) =>
          batch.update(purRef, { status: 'ملغاة', updatedAt: serverTimestamp() }),
        );
      }
      purchasesRestored += 1;
    }

    const seenTxIds = new Set<string>();
    let treasuryRestored = 0;
    // For old backups whose treasury rows have no paymentMethod of their
    // own, recover it from the linked invoice so a bank movement is not
    // silently reclassified as cash (totals must not change on restore).
    const backupSaleMethodMap = new Map<string, string>();
    for (const s of backup.sales || []) {
      if (s && typeof s === 'object' && s.id && s.paymentMethod) {
        backupSaleMethodMap.set(String(s.id), String(s.paymentMethod));
      }
    }
    const backupPurchaseMethodMap = new Map<string, string>();
    for (const p of backup.purchases || []) {
      if (p && typeof p === 'object' && p.id && p.paymentMethod) {
        backupPurchaseMethodMap.set(String(p.id), String(p.paymentMethod));
      }
    }
    for (const rawTx of backup.treasury || []) {
      if (!rawTx || typeof rawTx !== 'object') continue;
      const amount = roundMoney(Number(rawTx.amount) || 0);
      if (amount <= 0) continue;
      let id = sanitizeDocId(rawTx.id, 'tx');
      if (seenTxIds.has(id)) id = generateId('tx');
      seenTxIds.add(id);
      const type: TreasuryType = rawTx.type === 'وارد' ? 'وارد' : 'منصرف';
      const category: TreasuryCategory = VALID_TX_CATEGORIES.includes(rawTx.category)
        ? rawTx.category
        : type === 'وارد'
          ? 'رأس مال'
          : 'مصروف تشغيل';

      let referenceType: 'sale' | 'purchase' | 'party' | 'manual' = 'manual';
      let referenceId = '';
      const rawRefId = String(rawTx.referenceId || '');
      if (rawTx.referenceType === 'sale') {
        const mapped = restoredSaleIdMap.get(rawRefId);
        if (mapped) {
          referenceType = 'sale';
          referenceId = mapped;
        }
      } else if (rawTx.referenceType === 'purchase') {
        const mapped = restoredPurchaseIdMap.get(rawRefId);
        if (mapped) {
          referenceType = 'purchase';
          referenceId = mapped;
        }
      } else if (rawTx.referenceType === 'party') {
        const mapped = restoredPartyIdMap.get(rawRefId);
        if (mapped) {
          referenceType = 'party';
          referenceId = mapped;
        }
      }

      const txCurrency =
        clampStr(
          resolveTreasuryCurrency(
            { currency: rawTx.currency, referenceType: rawTx.referenceType || 'manual', referenceId: rawRefId },
            saleCurrencyMap,
            purchaseCurrencyMap,
            nextCurrency,
          ),
          SCHEMA_LIMITS.CURRENCY_MAX,
        ) || 'ج.م';

      const restoredPaymentMethod =
        clampStr(String(rawTx.paymentMethod || ''), 64) ||
        (rawTx.referenceType === 'sale'
          ? backupSaleMethodMap.get(rawRefId) || ''
          : rawTx.referenceType === 'purchase'
            ? backupPurchaseMethodMap.get(rawRefId) || ''
            : '');
      const restoredCreatedAtMs = treasuryCreatedAtMs({
        createdAtMs: Number(rawTx.createdAtMs),
      });
      const restoredAllocations = Array.isArray(rawTx.allocations)
        ? rawTx.allocations
            .filter(
              (a) =>
                a &&
                typeof a === 'object' &&
                String(a.invoiceId || '') &&
                Number.isFinite(Number(a.amount)),
            )
            .map((a) => ({
              invoiceId:
                restoredSaleIdMap.get(String(a.invoiceId)) || clampStr(String(a.invoiceId), 128),
              amount: roundMoney(Number(a.amount)),
            }))
        : undefined;

      treasuryOps.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'treasury', id), {
          ownerId: uid,
          ...(typeof rawTx.branchId === 'string' && isConcreteBranchId(rawTx.branchId)
            ? { branchId: rawTx.branchId }
            : {}),
          type,
          category,
          amount,
          description: clampStr(String(rawTx.description || ''), SCHEMA_LIMITS.TX_DESC_MAX) || 'حركة مستعادة',
          referenceType,
          referenceId,
          txDate: sanitizeDateStr(rawTx.txDate),
          ...(rawTx.isDemo !== undefined ? { isDemo: Boolean(rawTx.isDemo) } : {}),
          ...(rawTx.shiftId ? { shiftId: clampStr(String(rawTx.shiftId), 128) } : {}),
          currency: txCurrency,
          ...(restoredPaymentMethod ? { paymentMethod: restoredPaymentMethod } : {}),
          ...(rawTx.allocatedAmount !== undefined &&
          Number.isFinite(Number(rawTx.allocatedAmount))
            ? { allocatedAmount: roundMoney(Number(rawTx.allocatedAmount)) }
            : {}),
          ...(restoredAllocations && restoredAllocations.length > 0
            ? { allocations: restoredAllocations }
            : {}),
          ...(restoredCreatedAtMs > 0 ? { createdAtMs: restoredCreatedAtMs } : {}),
          // Keep the movement's original creation time so the running
          // balance order is identical before and after restore.
          createdAt:
            restoredCreatedAtMs > 0
              ? Timestamp.fromMillis(restoredCreatedAtMs)
              : serverTimestamp(),
        });
      });
      // Fallback shape accepted by older deployed rules (no paymentMethod /
      // allocations / createdAtMs, createdAt = request time). Used only if
      // the full shape is denied, with a visible warning.
      treasuryStrippedOps.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'treasury', id), {
          ownerId: uid,
          ...(typeof rawTx.branchId === 'string' && isConcreteBranchId(rawTx.branchId)
            ? { branchId: rawTx.branchId }
            : {}),
          type,
          category,
          amount,
          description: clampStr(String(rawTx.description || ''), SCHEMA_LIMITS.TX_DESC_MAX) || 'حركة مستعادة',
          referenceType,
          referenceId,
          txDate: sanitizeDateStr(rawTx.txDate),
          ...(rawTx.isDemo !== undefined ? { isDemo: Boolean(rawTx.isDemo) } : {}),
          ...(rawTx.shiftId ? { shiftId: clampStr(String(rawTx.shiftId), 128) } : {}),
          currency: txCurrency,
          createdAt: serverTimestamp(),
        });
      });
      treasuryRestored += 1;
    }

    const seenChequeIds = new Set<string>();
    for (const rawCheque of backup.cheques || []) {
      const clean = sanitizeRestoredCheque(rawCheque, uid, nextCurrency, restoredPartyIdMap);
      if (!clean) continue;
      let id = sanitizeDocId(clean.id, 'chq');
      if (seenChequeIds.has(id)) id = generateId('chq');
      seenChequeIds.add(id);
      const { id: _cid, ownerId: _co, ...chequeData } = clean;
      chequeOps.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'cheques', id), {
          ...chequeData,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      chequesRestored += 1;
    }

    const seenStaffIds = new Set<string>();
    let staffRestored = 0;
    if (shouldReplaceStaff) {
      for (const rawUser of backup.staff || []) {
        if (!rawUser || typeof rawUser !== 'object') continue;
        const name = clampStr(String(rawUser.name || ''), SCHEMA_LIMITS.STAFF_NAME_MAX);
        if (!name) continue;
        let id = sanitizeDocId(rawUser.id, 'usr');
        if (seenStaffIds.has(id)) id = generateId('usr');
        seenStaffIds.add(id);
        const role: StaffRole = STAFF_ROLES.includes(rawUser.role) ? rawUser.role : 'كاشير';
        const isOwnerAdmin = Boolean(rawUser.isOwnerAdmin);
        const pinHash = clampStr(String(rawUser.pinHash || ''), 128);
        const perms = sanitizePermissionsForStorage(rawUser.permissions, role, isOwnerAdmin);
        ops.push((batch) => {
          batch.set(doc(db, 'shops', uid, 'staff', id), {
            ownerId: uid,
            name,
            role: isOwnerAdmin ? 'مدير' : role,
            pinHash,
            hasPin: Boolean(rawUser.hasPin && pinHash),
            active: isOwnerAdmin ? true : rawUser.active !== false,
            isOwnerAdmin,
            permissions: perms,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
        staffRestored += 1;
      }
    }

    const validAuditActions: AuditActionType[] = [
      'تعديل', 'حذف', 'إلغاء', 'تسوية مخزون', 'إقفال فترة', 'فك إقفال فترة',
      'إعادة ضبط المصنع', 'محاولة دخول خاطئة', 'بيانات تجريبية', 'إضافة دفعة', 'إتلاف مخزون',
      'فتح وردية', 'إقفال وردية', 'استعادة نسخة احتياطية', 'تجاوز خصم/سعر', 'إدارة التراخيص',
    ];
    const validAuditEntities: AuditEntityType[] = [
      'فاتورة مبيعات', 'فاتورة مشتريات', 'صنف', 'عميل/مورد', 'جرد ومخزون',
      'إقفال فترة', 'النظام', 'مستخدم', 'وصفة', 'دفعة مخزون', 'وردية', 'طاولة/طلب', 'ترخيص/كود',
    ];
    const seenAuditIds = new Set<string>();
    let auditLogsRestored = 0;
    for (const rawLog of backup.auditLogs || []) {
      if (!rawLog || typeof rawLog !== 'object') continue;
      let id = sanitizeDocId(rawLog.id, 'aud');
      if (seenAuditIds.has(id)) id = generateId('aud');
      seenAuditIds.add(id);
      const action: AuditActionType = validAuditActions.includes(rawLog.action) ? rawLog.action : 'تعديل';
      const entityType: AuditEntityType = validAuditEntities.includes(rawLog.entityType) ? rawLog.entityType : 'النظام';
      ops.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'auditLogs', id), {
          ownerId: uid,
          ...(typeof rawLog.branchId === 'string' && isConcreteBranchId(rawLog.branchId)
            ? { branchId: rawLog.branchId }
            : {}),
          actorId: clampStr(String(rawLog.actorId || 'owner'), 128) || 'owner',
          actorName: clampStr(String(rawLog.actorName || 'المدير العام'), SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام',
          actorRole: clampStr(String(rawLog.actorRole || 'مدير'), 30) || 'مدير',
          action,
          entityType,
          entityId: clampStr(String(rawLog.entityId || ''), 128),
          entityLabel: clampStr(String(rawLog.entityLabel || 'سجل'), SCHEMA_LIMITS.AUDIT_LABEL_MAX) || 'سجل',
          details: clampStr(String(rawLog.details || 'عملية مستعادة'), SCHEMA_LIMITS.AUDIT_DETAILS_MAX) || 'عملية مستعادة',
          eventDate: sanitizeDateStr(rawLog.eventDate),
          createdAt: serverTimestamp(),
        });
      });
      auditLogsRestored += 1;
    }

    const seenClosingIds = new Set<string>();
    let closingsRestored = 0;
    for (const rawClosing of backup.closings || []) {
      if (!rawClosing || typeof rawClosing !== 'object') continue;
      let id = sanitizeDocId(rawClosing.id, 'cls');
      if (seenClosingIds.has(id)) id = generateId('cls');
      seenClosingIds.add(id);
      ops.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'closings', id), {
          ownerId: uid,
          branchId: typeof rawClosing.branchId === 'string' && isConcreteBranchId(rawClosing.branchId) ? rawClosing.branchId : MAIN_BRANCH_ID,
          fromDate: sanitizeDateStr(rawClosing.fromDate),
          toDate: sanitizeDateStr(rawClosing.toDate),
          salesCount: Math.max(0, Math.round(Number(rawClosing.salesCount) || 0)),
          cancelledSalesCount: Math.max(0, Math.round(Number(rawClosing.cancelledSalesCount) || 0)),
          salesRevenue: Math.max(0, roundMoney(Number(rawClosing.salesRevenue) || 0)),
          ...(rawClosing.salesRevenueExclTax !== undefined
            ? { salesRevenueExclTax: Math.max(0, roundMoney(Number(rawClosing.salesRevenueExclTax) || 0)) }
            : {}),
          ...(rawClosing.salesTaxTotal !== undefined
            ? { salesTaxTotal: Math.max(0, roundMoney(Number(rawClosing.salesTaxTotal) || 0)) }
            : {}),
          ...(rawClosing.purchasesTaxTotal !== undefined
            ? { purchasesTaxTotal: Math.max(0, roundMoney(Number(rawClosing.purchasesTaxTotal) || 0)) }
            : {}),
          ...(rawClosing.vatPayable !== undefined ? { vatPayable: roundMoney(Number(rawClosing.vatPayable) || 0) } : {}),
          salesCogs: Math.max(0, roundMoney(Number(rawClosing.salesCogs) || 0)),
          grossProfit: roundMoney(Number(rawClosing.grossProfit) || 0),
          operatingExpenses: Math.max(0, roundMoney(Number(rawClosing.operatingExpenses) || 0)),
          netProfit: roundMoney(Number(rawClosing.netProfit) || 0),
          purchasesCount: Math.max(0, Math.round(Number(rawClosing.purchasesCount) || 0)),
          purchasesTotal: Math.max(0, roundMoney(Number(rawClosing.purchasesTotal) || 0)),
          treasuryIn: Math.max(0, roundMoney(Number(rawClosing.treasuryIn) || 0)),
          treasuryOut: Math.max(0, roundMoney(Number(rawClosing.treasuryOut) || 0)),
          carriedTreasuryBalance: roundMoney(Number(rawClosing.carriedTreasuryBalance) || 0),
          openCreditSalesKept: Math.max(0, Math.round(Number(rawClosing.openCreditSalesKept) || 0)),
          openCreditPurchasesKept: Math.max(0, Math.round(Number(rawClosing.openCreditPurchasesKept) || 0)),
          purgedRecordsCount: Math.max(0, Math.round(Number(rawClosing.purgedRecordsCount) || 0)),
          freedBytes: Math.max(0, Math.round(Number(rawClosing.freedBytes) || 0)),
          purgeArchivedRecords: Boolean(rawClosing.purgeArchivedRecords),
          notes: clampStr(String(rawClosing.notes || ''), SCHEMA_LIMITS.NOTES_MAX),
          closedByName:
            clampStr(String(rawClosing.closedByName || 'المدير العام'), SCHEMA_LIMITS.STAFF_NAME_MAX) ||
            'المدير العام',
          ...(rawClosing.isUnlocked !== undefined ? { isUnlocked: Boolean(rawClosing.isUnlocked) } : {}),
          ...(rawClosing.unlockedByName
            ? { unlockedByName: clampStr(String(rawClosing.unlockedByName), SCHEMA_LIMITS.STAFF_NAME_MAX) }
            : {}),
          ...(rawClosing.isUnlocked ? { unlockedAt: serverTimestamp() } : {}),
          createdAt: serverTimestamp(),
        });
      });
      closingsRestored += 1;
    }

    const branchDocsExpected: { id: string; name: string; isMain: boolean; active: boolean }[] = [];
    const branchOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    const branchDirOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    for (const b of backup.branches || []) {
      if (!b || !isConcreteBranchId(b.id)) continue;
      const name = clampStr(String(b.name || b.id), 80) || b.id;
      const isMain = b.id === MAIN_BRANCH_ID;
      const active = b.active !== false;
      branchDocsExpected.push({ id: b.id, name, isMain, active });
      branchOps.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'branches', b.id), {
          ownerId: uid, name, code: clampStr(String(b.code || ''), 20),
          address: clampStr(String(b.address || ''), 150), phone: clampStr(String(b.phone || ''), 30),
          linkedEmail: clampStr(String(b.linkedEmail || '').trim().toLowerCase(), 120),
          isMain, active, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
      });
      branchDirOps.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'branchDirectory', b.id), {
          ownerId: uid, name, isMain, active, updatedAt: serverTimestamp(),
        });
      });
    }
    for (const [docId, entry] of dedupedBranchStockByDocId.entries()) {
      const labelName =
        clampStr(String(entry.itemName || restoredItemNameById.get(entry.itemId) || entry.itemId), 100) || entry.itemId;
      const resolvedUnit = restoredItemUnitById.get(entry.itemId) || entry.unit;
      assertUnitQty(entry.stockQty, resolvedUnit, `رصيد الفرع للصنف «${labelName}» في النسخة الاحتياطية`, { allowZero: true });
      assertUnitQty(entry.minStock, resolvedUnit, `حد النقص في الفرع للصنف «${labelName}» في النسخة الاحتياطية`, { allowZero: true });
      ops.push((batch) => {
        batch.set(doc(db, 'shops', uid, 'branchStock', docId), {
          ownerId: uid,
          branchId: entry.branchId,
          itemId: entry.itemId,
          itemName: labelName,
          unit: entry.unit,
          stockQty: entry.stockQty,
          minStock: entry.minStock,
          updatedAt: serverTimestamp(),
        });
      });
    }

    // Write and verify branches and branchDirectory explicitly before reporting success.
    if (branchDocsExpected.length > 0) {
      const failedBranches = await commitChunked(branchOps);
      const failedDir = await commitChunked(branchDirOps);
      if (failedBranches.length > 0 || failedDir.length > 0) {
        throw new Error(
          `فشلت استعادة دليل الفروع (فشل ${failedBranches.length} فرع و${failedDir.length} سجل دليل). تحقق من قواعد Firestore وأعد المحاولة.`,
        );
      }
      for (const exp of branchDocsExpected) {
        const dirSnap = await getDocFromServer(doc(db, 'shops', uid, 'branchDirectory', exp.id));
        if (!dirSnap.exists()) {
          throw new Error(`تعذّر التحقق من وجود الفرع «${exp.name}» (${exp.id}) في دليل الفروع بعد الاستعادة.`);
        }
        const dirData = dirSnap.data() as { name?: string; isMain?: boolean; active?: boolean };
        if (
          dirData.name !== exp.name ||
          Boolean(dirData.isMain) !== exp.isMain ||
          Boolean(dirData.active) !== exp.active
        ) {
          throw new Error(`عدم تطابق بيانات الفرع «${exp.name}» (${exp.id}) في دليل الفروع بعد الاستعادة.`);
        }
      }
    }

    const failedOps = await commitChunked(ops);
    if (failedOps.length > 0) {
      restoreWarnings.push(
        `تنبيه: تعذرت استعادة ${failedOps.length} سجل (منها قد تكون فواتير مبيعات/مشتريات) لأن قواعد الأمان رفضتها؛ باقي السجلات استُعيدت.`,
      );
    }
    let failedTreasury = await commitChunked(treasuryOps);
    if (failedTreasury.length > 0) {
      const strippedRetry = failedTreasury.map((idx) => treasuryStrippedOps[idx]);
      const stillFailed = await commitChunked(strippedRetry);
      const recovered = failedTreasury.length - stillFailed.length;
      if (recovered > 0) {
        restoreWarnings.push(
          `تنبيه: ${recovered} حركة خزينة استُعيدت بدون طريقة الدفع/وقتها الأصلي لأن قواعد Firestore المنشورة أقدم من البرنامج. انشر ملف firestore.rules المحدّث ثم أعد الاستعادة لاسترجاع تقسيم الكاش/البنك بدقة.`,
        );
      }
      if (stillFailed.length > 0) {
        restoreWarnings.push(
          `تنبيه: تعذرت استعادة ${stillFailed.length} حركة خزينة نهائياً؛ تحقق من قواعد Firestore المنشورة ثم أعد الاستعادة.`,
        );
      }
      failedTreasury = stillFailed;
    }
    // Restored counts were incremented when ops were queued, not accepted:
    // subtract per-record failures (ops[0] is the shop-doc update, then
    // categories in push order; branchStock after closings is uncounted)
    // so completed/returned counts are what actually landed. One accepted
    // + one rejected must report 1 completed, not 2.
    {
      const attempted = [itemsRestored, partiesRestored, stocktakesRestored, salesRestored,
        purchasesRestored, staffRestored, auditLogsRestored, closingsRestored];
      let cursor = 1;
      const landed = attempted.map((n) => {
        const start = cursor; cursor += n;
        return n - failedOps.filter((idx) => idx >= start && idx < cursor).length;
      });
      [itemsRestored, partiesRestored, stocktakesRestored, salesRestored,
        purchasesRestored, staffRestored, auditLogsRestored, closingsRestored] = landed;
      treasuryRestored -= failedTreasury.length;
    }
    const failedCheques = await commitChunked(chequeOps);
    if (failedCheques.length > 0) {
      chequesRestored -= failedCheques.length;
      restoreWarnings.push(
        `تنبيه: تعذرت استعادة ${failedCheques.length} شيك؛ تحقق من قواعد Firestore المنشورة (مجموعة cheques) ثم أعد الاستعادة.`,
      );
    }
    const failedCancelFollowUps = await commitChunked(cancelFollowUpOps);
    if (failedCancelFollowUps.length > 0) {
      restoreWarnings.push(
        `تنبيه: تعذّر تنفيذ ${failedCancelFollowUps.length} عملية متابعة لإلغاء فواتير أثناء الاستعادة.`,
      );
    }
    if (salesRestored < (backup.sales?.length ?? 0)) {
      restoreWarnings.push(
        `تنبيه: في الملف ${backup.sales.length} فاتورة مبيعات وقُبلت ${salesRestored} فقط للاستعادة؛ الباقي بلا بنود أو تالف.`,
      );
    }
    if (treasuryRestored < (backup.treasury?.length ?? 0)) {
      restoreWarnings.push(
        `تنبيه: في الملف ${backup.treasury.length} حركة خزينة وقُبلت ${treasuryRestored} فقط للاستعادة؛ الباقي بمبلغ صفر أو تالف.`,
      );
    }

    // 3. Replace restaurant collections. Even an unexpected throw here must
    // not erase the completed core restore: report partial with counts.
    let restCounts: Awaited<ReturnType<typeof replaceFirestoreRestaurantSnapshot>>;
    try {
      restCounts = await replaceFirestoreRestaurantSnapshot(uid, backup.restaurant);
    } catch (restErr) {
      restCounts = {
        recipesRestored: 0, batchesRestored: 0, stockMovementsRestored: 0,
        shiftsRestored: 0, tablesRestored: 0, ordersRestored: 0,
        deliveryOrdersRestored: 0, failedRestoreOps: 1,
      };
      restoreWarnings.push(
        `تنبيه: اكتملت استعادة البيانات الأساسية (أصناف ${itemsRestored}، مبيعات ${salesRestored}، مشتريات ${purchasesRestored}، خزينة ${treasuryRestored}) لكن فشلت دفعة بيانات التشغيل (${restErr instanceof Error ? restErr.message : 'خطأ غير معروف'})؛ أعد الاستعادة بعد إصلاح السبب.`,
      );
    }
    if ((restCounts.failedRestoreOps ?? 0) > 0) {
      restoreWarnings.push(
        `تنبيه: تعذّر تنفيذ ${restCounts.failedRestoreOps} عملية في بيانات التشغيل (الوصفات/الورديات/الطلبات) أثناء الاستعادة.`,
      );
    }
    const failedRestoreOps =
      failedDeleteCount + failedOps.length + failedTreasury.length + failedCheques.length +
      failedCancelFollowUps.length + (restCounts.failedRestoreOps ?? 0);
    if (failedRestoreOps > 0) {
      const completedOps =
        itemsRestored + partiesRestored + stocktakesRestored + salesRestored +
        purchasesRestored + treasuryRestored + chequesRestored + staffRestored + auditLogsRestored +
        closingsRestored + restCounts.recipesRestored + restCounts.batchesRestored +
        restCounts.stockMovementsRestored + restCounts.shiftsRestored +
        restCounts.tablesRestored + restCounts.ordersRestored + restCounts.deliveryOrdersRestored;
      restoreWarnings.push(
        `ملخص الاستعادة الجزئية: اكتمل ${completedOps} سجل وفشل ${failedRestoreOps} عملية. البيانات المكتملة محفوظة؛ أعد الاستعادة بعد إصلاح سبب الفشل لاستكمال الباقي.`,
      );
    }

    // 4. Record approved legacy piece-quantity migration stocktakes (separate batch
    // so core `ops` index slicing above stays untouched) + audit log entry.
    const migrationBundle = buildMigrationAdjustmentRecords({
      preview: migration.preview,
      valuesByKey: migration.valuesByKey,
      backupExportedAt: backup.exportedAt,
      userNote: migrationApproval?.note,
    });
    let migrationStocktakesCreated = 0;
    let failedMigrationOps = 0;
    if (migrationBundle) {
      if (migrationBundle.records.length > 0) {
        const migrationOps = migrationBundle.records.map((rec) => {
          const stId = generateId('st');
          return (batch: ReturnType<typeof writeBatch>) => {
            batch.set(doc(db, 'shops', uid, 'stocktakes', stId), {
              ownerId: uid,
              stocktakeDate: rec.stocktakeDate,
              type: rec.type,
              items: rec.items,
              totalDiffValue: rec.totalDiffValue,
              notes: rec.notes,
              ...(rec.branchId ? { branchId: rec.branchId } : {}),
              createdAt: serverTimestamp(),
            });
          };
        });
        const failedMig = await commitChunked(migrationOps);
        failedMigrationOps = failedMig.length;
        migrationStocktakesCreated = migrationBundle.records.length - failedMig.length;
        stocktakesRestored += migrationStocktakesCreated;
        if (failedMig.length > 0) {
          restoreWarnings.push(
            `تنبيه: تعذّر حفظ ${failedMig.length} تسوية جرد للترحيل؛ راجع سجل التدقيق وتحقق من قواعد Firestore.`,
          );
        }
      }
      restoreWarnings.push(migrationBundle.summaryWarning);
    }

    // 5. Write audit log entry recording the restore (and migration if any)
    const auditBatch = writeBatch(db);
    if (migrationBundle) {
      addAuditLogToBatch(auditBatch, uid, {
        actor,
        action: 'تسوية مخزون',
        entityType: 'جرد ومخزون',
        entityId: uid,
        entityLabel: String(shopPatch.shopName || 'المخزون'),
        details: migrationBundle.auditDetails,
      });
    }
    addAuditLogToBatch(auditBatch, uid, {
      actor,
      action: 'استعادة نسخة احتياطية',
      entityType: 'النظام',
      entityId: uid,
      entityLabel: String(shopPatch.shopName || 'النظام'),
      details: clampStr(
        `${failedRestoreOps + failedMigrationOps > 0 ? `استعادة جزئية (فشل ${failedRestoreOps + failedMigrationOps} عملية)` : 'استعادة كاملة (استبدال)'} من نسخة ${backup.exportedAt || ''} · أصناف: ${itemsRestored} · مبيعات: ${salesRestored} · مشتريات: ${purchasesRestored} · خزينة: ${treasuryRestored} · طاولات: ${restCounts.tablesRestored}`,
        SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
      ),
    });
    await auditBatch.commit().catch(() => {});

    return {
      itemsRestored,
      partiesRestored,
      stocktakesRestored,
      salesRestored,
      purchasesRestored,
      treasuryRestored,
      chequesRestored,
      staffRestored,
      auditLogsRestored,
      closingsRestored,
      ...restCounts,
      restoreWarnings,
      failedRestoreOps: failedRestoreOps + failedMigrationOps,
      ...(migrationBundle
        ? {
            migrationStocktakesCreated,
            migrationAdjustedCount: migrationBundle.adjustedCount,
          }
        : {}),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      /دليل الفروع|معاينة الترحيل|عدداً صحيحاً/.test(error.message)
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function executePeriodClosing(
  uid: string,
  params: {
    toDate: string;
    purgeArchivedRecords?: boolean;
    purgeLogsAndStocktakes?: boolean;
    notes: string;
  },
  snapshotData: {
    sales: SaleInvoice[];
    purchases: PurchaseInvoice[];
    treasury: TreasuryTransaction[];
    stocktakes: StocktakeRecord[];
    auditLogs: AuditLogEntry[];
  },
  actor?: AuditActor,
): Promise<ClosingRecord> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    return executeLocalPeriodClosing(params, actor);
  }

  const preview = computePeriodClosingPreview({
    toDate: params.toDate,
    sales: snapshotData.sales,
    purchases: snapshotData.purchases,
    treasury: snapshotData.treasury,
    stocktakes: snapshotData.stocktakes,
    auditLogs: snapshotData.auditLogs,
  });

  const closingId = generateId('cls');
  const path = `shops/${uid}/closings/${closingId}`;
  const closedByName =
    clampStr(actor?.name || 'المدير العام', SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام';
  const cleanNotes = clampStr(params.notes || '', SCHEMA_LIMITS.NOTES_MAX);

  const closingPayload = {
    ownerId: uid,
    branchId: isConcreteBranchId(getActiveWriteBranchSelection())
      ? getActiveWriteBranchSelection()
      : MAIN_BRANCH_ID,
    fromDate: preview.fromDate,
    toDate: preview.toDate,
    salesCount: preview.salesCount,
    cancelledSalesCount: preview.cancelledSalesCount,
    salesRevenue: preview.salesRevenue,
    salesRevenueExclTax: preview.salesRevenueExclTax,
    salesTaxTotal: preview.salesTaxTotal,
    purchasesTaxTotal: preview.purchasesTaxTotal,
    vatPayable: preview.vatPayable,
    salesCogs: preview.salesCogs,
    grossProfit: preview.grossProfit,
    operatingExpenses: preview.operatingExpenses,
    netProfit: preview.netProfit,
    purchasesCount: preview.purchasesCount,
    purchasesTotal: preview.purchasesTotal,
    treasuryIn: preview.treasuryIn,
    treasuryOut: preview.treasuryOut,
    carriedTreasuryBalance: preview.carriedTreasuryBalance,
    openCreditSalesKept: preview.openCreditSalesKept,
    openCreditPurchasesKept: preview.openCreditPurchasesKept,
    purgedRecordsCount: 0,
    freedBytes: 0,
    purgeArchivedRecords: false,
    notes: cleanNotes,
    closedByName,
    isUnlocked: false,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'shops', uid, 'closings', closingId), {
      ...closingPayload,
      createdAt: serverTimestamp(),
    });
    addAuditLogToBatch(batch, uid, {
      actor,
      action: 'إقفال فترة',
      entityType: 'إقفال فترة',
      entityId: closingId,
      entityLabel: `إقفال حتى ${preview.toDate}`,
      details: `قفل فترة (${preview.fromDate} ← ${preview.toDate}) دون حذف أي سجل · صافي الربح ${preview.netProfit}`,
    });
    await commitFirestoreWrite(batch.commit());
    return {
      id: closingId,
      ...closingPayload,
      createdAt: Timestamp.fromMillis(Date.now()),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function unlockPeriodClosing(
  uid: string,
  closing: ClosingRecord,
  actor?: AuditActor,
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    unlockLocalPeriodClosing(closing.id, actor);
    return;
  }
  if (closing.isUnlocked) return;
  const path = `shops/${uid}/closings/${closing.id}`;
  const unlockedByName =
    clampStr(actor?.name || 'المدير العام', SCHEMA_LIMITS.STAFF_NAME_MAX) || 'المدير العام';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'shops', uid, 'closings', closing.id), {
      isUnlocked: true,
      unlockedByName,
      unlockedAt: serverTimestamp(),
    });
    addAuditLogToBatch(batch, uid, {
      actor,
      action: 'فك إقفال فترة',
      entityType: 'إقفال فترة',
      entityId: closing.id,
      entityLabel: `إقفال حتى ${closing.toDate}`,
      details: `فك إقفال الفترة (${closing.fromDate} ← ${closing.toDate}) بواسطة ${unlockedByName}`,
    });
    await commitFirestoreWrite(batch.commit());
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function factoryResetShop(
  uid: string,
  existingIds: {
    itemIds: string[];
    partyIds: string[];
    stocktakeIds: string[];
    saleIds: string[];
    purchaseIds: string[];
    txIds: string[];
    chequeIds?: string[];
    staffIds: string[];
    auditLogIds: string[];
    closingIds?: string[];
  },
  options?: { wipeStaff?: boolean },
): Promise<void> {
  assertNotReadOnly();
  if (isLocalOfflineUid(uid)) {
    factoryResetLocalShop(options);
    return;
  }

  const path = `shops/${uid}`;
  const ops: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];

  for (const id of existingIds.itemIds) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'items', id)));
  }
  for (const id of existingIds.partyIds) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'parties', id)));
  }
  for (const id of existingIds.stocktakeIds) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'stocktakes', id)));
  }
  for (const id of existingIds.saleIds) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'sales', id)));
  }
  for (const id of existingIds.purchaseIds) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'purchases', id)));
  }
  for (const id of existingIds.txIds) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'treasury', id)));
  }
  for (const id of existingIds.chequeIds || []) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'cheques', id)));
  }
  for (const id of existingIds.auditLogIds) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'auditLogs', id)));
  }
  for (const id of existingIds.closingIds || []) {
    ops.push((b) => b.delete(doc(db, 'shops', uid, 'closings', id)));
  }
  if (options?.wipeStaff) {
    for (const id of existingIds.staffIds) {
      ops.push((b) => b.delete(doc(db, 'shops', uid, 'staff', id)));
    }
  }

  ops.push((b) => {
    b.update(doc(db, 'shops', uid), {
      // Counters never roll back: issued numbers must not be reused even
      // after a factory reset (the wipe may miss records beyond list caps).
      onboardingCompleted: false,
      updatedAt: serverTimestamp(),
    });
  });

  try {
    const CHUNK = 350;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const apply of ops.slice(i, i + CHUNK)) {
        apply(batch);
      }
      await commitFirestoreWrite(batch.commit());
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
