import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  canCreateAnotherBranch,
  isValidBranchDocId,
  isValidBranchEmail,
  MAIN_BRANCH_DEFAULT_NAME,
  MAIN_BRANCH_ID,
  makeBranchStockDocId,
  normalizeBranchEmail,
  normalizeBranchId,
  sanitizeBranchCode,
} from '../lib/branches';
import {
  isLocalOfflineUid,
  setLocalBranchStockEntry,
  subscribeLocalBranchStockEntries,
  syncLocalMainBranchStock,
} from './localOfflineStore';
import { assertNotReadOnly } from '../lib/readOnlyGuard';
import { subscribeCappedCollection } from '../lib/cloudSubscription';
import type {
  Branch,
  BranchAccessContext,
  BranchDirectoryEntry,
  BranchLink,
  BranchStockEntry,
  FishItem,
} from '../types/shop';

export const LOCAL_BRANCHES_KEY = 'mersaa_local_branches_v1';

type LocalListener = () => void;
const localBranchListeners = new Set<LocalListener>();

export function emitLocalBranches(): void {
  localBranchListeners.forEach((fn) => fn());
}

export function readLocalBranches(ownerId: string): Branch[] {
  try {
    const raw = localStorage.getItem(LOCAL_BRANCHES_KEY);
    if (!raw) return [buildDefaultMainBranch(ownerId)];
    const parsed = JSON.parse(raw) as Branch[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [buildDefaultMainBranch(ownerId)];
    }
    const hasMain = parsed.some((b) => b.id === MAIN_BRANCH_ID);
    const list = hasMain ? parsed : [buildDefaultMainBranch(ownerId), ...parsed];
    return list.sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name, 'ar'));
  } catch {
    return [buildDefaultMainBranch(ownerId)];
  }
}

function writeLocalBranches(branches: Branch[]): void {
  try {
    const serialized = JSON.stringify(branches);
    localStorage.setItem(LOCAL_BRANCHES_KEY, serialized);
    if (localStorage.getItem(LOCAL_BRANCHES_KEY) !== serialized) {
      throw new Error('لم يطابق دليل الفروع المحفوظ البيانات المكتوبة.');
    }
  } catch (err) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(`تعذّر حفظ بيانات الفروع محلياً. يرجى التحقق من مساحة التخزين وإعادة المحاولة.${detail}`);
  }
  emitLocalBranches();
}

function buildDefaultMainBranch(ownerId: string): Branch {
  return {
    id: MAIN_BRANCH_ID,
    ownerId,
    name: MAIN_BRANCH_DEFAULT_NAME,
    code: 'MAIN',
    address: '',
    phone: '',
    linkedEmail: '',
    isMain: true,
    active: true,
  };
}

/**
 * Checks whether the signed-in Google email is linked to an active branch of another shop.
 * Returns null if no link exists, or if the link is disabled.
 */
export async function resolveBranchLinkByEmail(
  userEmail?: string | null,
): Promise<BranchAccessContext | null> {
  const email = normalizeBranchEmail(userEmail);
  if (!isValidBranchEmail(email)) return null;
  try {
    const snap = await getDoc(doc(db, 'branchLinks', email));
    if (!snap.exists()) return null;
    const data = snap.data() as BranchLink;
    if (!data.active || !data.shopId || !data.branchId) return null;
    return {
      role: 'branch',
      shopId: data.shopId,
      branchId: data.branchId,
      branchName: data.branchName || data.branchId,
      linkedEmail: email,
    };
  } catch {
    // If permission-denied or offline, treat as not linked (caller handles owner flow)
    return null;
  }
}

/**
 * Ensures the main branch document and its PII-isolated directory mirror exist for an owner shop.
 */
export async function ensureMainBranch(ownerId: string): Promise<void> {
  if (isLocalOfflineUid(ownerId)) {
    const existing = readLocalBranches(ownerId);
    if (!existing.some((b) => b.id === MAIN_BRANCH_ID)) {
      writeLocalBranches([buildDefaultMainBranch(ownerId), ...existing]);
    }
    return;
  }

  const branchRef = doc(db, 'shops', ownerId, 'branches', MAIN_BRANCH_ID);
  const dirRef = doc(db, 'shops', ownerId, 'branchDirectory', MAIN_BRANCH_ID);
  try {
    const snap = await getDoc(branchRef);
    if (!snap.exists()) {
      const batch = writeBatch(db);
      batch.set(branchRef, {
        ownerId,
        name: MAIN_BRANCH_DEFAULT_NAME,
        code: 'MAIN',
        address: '',
        phone: '',
        linkedEmail: '',
        isMain: true,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(dirRef, {
        ownerId,
        name: MAIN_BRANCH_DEFAULT_NAME,
        isMain: true,
        active: true,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return;
    }
    const dirSnap = await getDoc(dirRef);
    if (!dirSnap.exists()) {
      const b = snap.data() as Branch;
      await setDoc(dirRef, {
        ownerId,
        name: b.name || MAIN_BRANCH_DEFAULT_NAME,
        isMain: true,
        active: b.active !== false,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shops/${ownerId}/branches/${MAIN_BRANCH_ID}`);
  }
}

/**
 * Owner subscription to full branch records (including linkedEmail, phone, address).
 */
export function subscribeBranches(
  ownerId: string,
  onData: (branches: Branch[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  if (isLocalOfflineUid(ownerId)) {
    const push = () => onData(readLocalBranches(ownerId));
    push();
    localBranchListeners.add(push);
    return () => {
      localBranchListeners.delete(push);
    };
  }

  return subscribeCappedCollection({
    uid: ownerId, col: 'branches', cap: 100, labelAr: 'الفروع',
    orderField: 'name', orderDir: 'asc', pendingKey: 'branch:branches',
    onError,
    onRows: (rows) => {
      const list = rows.map((r) => ({ id: r.id, ...(r.data as Omit<Branch, 'id'>) }));
      list.sort(
        (a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name, 'ar'),
      );
      onData(list);
    },
  });
}

/**
 * PII-isolated branch directory subscription (readable by owner AND linked branch devices).
 */
export function subscribeBranchDirectory(
  shopId: string,
  onData: (entries: BranchDirectoryEntry[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  if (isLocalOfflineUid(shopId)) {
    const push = () =>
      onData(
        readLocalBranches(shopId).map((b) => ({
          id: b.id,
          ownerId: b.ownerId,
          name: b.name,
          isMain: b.isMain,
          active: b.active,
        })),
      );
    push();
    localBranchListeners.add(push);
    return () => {
      localBranchListeners.delete(push);
    };
  }

  return subscribeCappedCollection({
    uid: shopId, col: 'branchDirectory', cap: 100, labelAr: 'دليل الفروع',
    orderField: 'name', orderDir: 'asc', pendingKey: 'branch:directory',
    onError,
    onRows: (rows) => {
      const list = rows.map((r) => ({ id: r.id, ...(r.data as Omit<BranchDirectoryEntry, 'id'>) }));
      list.sort(
        (a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name, 'ar'),
      );
      onData(list);
    },
  });
}

/**
 * Cross-branch stock quantity subscription (no prices, costs, sales, or PII).
 */
export function subscribeBranchStock(
  shopId: string,
  onData: (entries: BranchStockEntry[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  if (isLocalOfflineUid(shopId)) {
    return subscribeLocalBranchStockEntries((entries) => {
      onData(entries.filter((e) => e.ownerId === shopId));
    });
  }

  return subscribeCappedCollection({
    uid: shopId, col: 'branchStock', cap: 1000, labelAr: 'مخزون الفروع',
    orderField: 'itemName', orderDir: 'asc', pendingKey: 'branch:stock',
    onError,
    onRows: (rows) => {
      onData(rows.map((r) => ({ id: r.id, ...(r.data as Omit<BranchStockEntry, 'id'>) })));
    },
  });
}

export interface SaveBranchInput {
  id?: string;
  name: string;
  code?: string;
  address?: string;
  phone?: string;
  linkedEmail?: string;
  active?: boolean;
  isMain?: boolean;
}

export async function saveBranch(params: {
  ownerId: string;
  ownerEmail?: string | null;
  input: SaveBranchInput;
  existingBranches: Branch[];
  maxBranches: number | null;
}): Promise<string> {
  assertNotReadOnly();
  const { ownerId, ownerEmail, input, existingBranches, maxBranches } = params;
  const cleanName = input.name.trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('يرجى إدخال اسم الفرع.');
  }

  const cleanCode = sanitizeBranchCode(input.code || '');
  const cleanAddress = (input.address || '').trim().slice(0, 150);
  const cleanPhone = (input.phone || '').trim().slice(0, 30);
  const cleanEmail = normalizeBranchEmail(input.linkedEmail);
  const ownerNormEmail = normalizeBranchEmail(ownerEmail);

  if (cleanEmail) {
    if (!isValidBranchEmail(cleanEmail)) {
      throw new Error('صيغة بريد Google غير صالحة.');
    }
    if (ownerNormEmail && cleanEmail === ownerNormEmail) {
      throw new Error('لا يمكن ربط فرع بنفس بريد المالك الأساسي. استخدم حساب Google مختلف للفرع.');
    }
    const dup = existingBranches.find(
      (b) => b.id !== input.id && normalizeBranchEmail(b.linkedEmail) === cleanEmail,
    );
    if (dup) {
      throw new Error(`هذا البريد مرتبط بالفعل بفرع «${dup.name}».`);
    }
  }

  const existing = input.id ? existingBranches.find((b) => b.id === input.id) : undefined;
  const isNew = !existing;
  if (isNew && !canCreateAnotherBranch(existingBranches.length, maxBranches)) {
    throw new Error(
      `وصلت للحد الأقصى للفروع المتاحة في ترخيصك (${maxBranches} فرع). يرجى ترقية الترخيص لإضافة فرع جديد.`,
    );
  }

  const branchId = existing
    ? existing.id
    : input.id && isValidBranchDocId(input.id)
      ? input.id
      : `br_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const isMain = existing ? Boolean(existing.isMain) : branchId === MAIN_BRANCH_ID;
  const active = isMain ? true : input.active !== false;

  if (isLocalOfflineUid(ownerId)) {
    const record: Branch = {
      id: branchId,
      ownerId,
      name: cleanName,
      code: cleanCode,
      address: cleanAddress,
      phone: cleanPhone,
      linkedEmail: cleanEmail,
      isMain,
      active,
    };
    const next = existing
      ? existingBranches.map((b) => (b.id === branchId ? record : b))
      : [...existingBranches, record];
    writeLocalBranches(next);
    return branchId;
  }

  const prevEmail = normalizeBranchEmail(existing?.linkedEmail);
  const batch = writeBatch(db);
  const branchRef = doc(db, 'shops', ownerId, 'branches', branchId);
  const dirRef = doc(db, 'shops', ownerId, 'branchDirectory', branchId);

  if (isNew) {
    batch.set(branchRef, {
      ownerId,
      name: cleanName,
      code: cleanCode,
      address: cleanAddress,
      phone: cleanPhone,
      linkedEmail: cleanEmail,
      isMain,
      active,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(branchRef, {
      name: cleanName,
      code: cleanCode,
      address: cleanAddress,
      phone: cleanPhone,
      linkedEmail: cleanEmail,
      active,
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(
    dirRef,
    {
      ownerId,
      name: cleanName,
      isMain,
      active,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // Clean up previous branchLink if email changed or was cleared
  if (prevEmail && prevEmail !== cleanEmail) {
    batch.delete(doc(db, 'branchLinks', prevEmail));
  }

  // Create or refresh new branchLink so Firestore rules immediately grant/revoke access
  if (cleanEmail) {
    const linkRef = doc(db, 'branchLinks', cleanEmail);
    const prevSame = prevEmail === cleanEmail;
    batch.set(linkRef, {
      ownerId,
      shopId: ownerId,
      branchId,
      email: cleanEmail,
      branchName: cleanName,
      active,
      ...(prevSame ? {} : { createdAt: serverTimestamp() }),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shops/${ownerId}/branches/${branchId}`);
  }
  return branchId;
}

export async function toggleBranchActive(params: {
  ownerId: string;
  branch: Branch;
  active: boolean;
}): Promise<void> {
  assertNotReadOnly();
  const { ownerId, branch, active } = params;
  if (branch.isMain && !active) {
    throw new Error('لا يمكن تعطيل الفرع الرئيسي.');
  }

  if (isLocalOfflineUid(ownerId)) {
    const list = readLocalBranches(ownerId).map((b) =>
      b.id === branch.id ? { ...b, active } : b,
    );
    writeLocalBranches(list);
    return;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'shops', ownerId, 'branches', branch.id), {
    active,
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(db, 'shops', ownerId, 'branchDirectory', branch.id),
    {
      ownerId,
      name: branch.name,
      isMain: branch.isMain,
      active,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  const email = normalizeBranchEmail(branch.linkedEmail);
  if (email && isValidBranchEmail(email)) {
    batch.update(doc(db, 'branchLinks', email), {
      active,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shops/${ownerId}/branches/${branch.id}`);
  }
}

export async function unlinkBranchEmail(params: {
  ownerId: string;
  branch: Branch;
}): Promise<void> {
  assertNotReadOnly();
  const { ownerId, branch } = params;
  const email = normalizeBranchEmail(branch.linkedEmail);
  if (!email) return;

  if (isLocalOfflineUid(ownerId)) {
    const list = readLocalBranches(ownerId).map((b) =>
      b.id === branch.id ? { ...b, linkedEmail: '' } : b,
    );
    writeLocalBranches(list);
    return;
  }

  try {
    await updateDoc(doc(db, 'shops', ownerId, 'branches', branch.id), {
      linkedEmail: '',
      updatedAt: serverTimestamp(),
    });
    await deleteDoc(doc(db, 'branchLinks', email));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `branchLinks/${email}`);
  }
}

export async function setBranchStockQty(params: {
  shopId: string;
  branchId: string;
  item: Pick<FishItem, 'id' | 'name' | 'unit' | 'minStock'>;
  stockQty: number;
}): Promise<void> {
  assertNotReadOnly();
  const { shopId, branchId, item } = params;
  const safeBranchId = normalizeBranchId(branchId);
  const safeQty = Math.max(0, Math.min(1_000_000, Math.round(Number(params.stockQty) * 1000) / 1000));
  const docId = makeBranchStockDocId(safeBranchId, item.id);

  if (isLocalOfflineUid(shopId)) {
    setLocalBranchStockEntry({
      branchId: safeBranchId,
      item,
      stockQty: safeQty,
    });
    return;
  }

  try {
    await setDoc(
      doc(db, 'shops', shopId, 'branchStock', docId),
      {
        ownerId: shopId,
        branchId: safeBranchId,
        itemId: item.id,
        itemName: item.name.slice(0, 100),
        unit: item.unit,
        stockQty: safeQty,
        minStock: Math.max(0, Math.min(100_000, Number(item.minStock) || 0)),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shops/${shopId}/branchStock/${docId}`);
  }
}

export async function syncMainBranchStockFromItems(
  shopId: string,
  items: FishItem[],
): Promise<void> {
  if (items.length === 0) return;
  if (isLocalOfflineUid(shopId)) {
    syncLocalMainBranchStock(items);
    return;
  }

  const batch = writeBatch(db);
  for (const item of items.slice(0, 400)) {
    const id = makeBranchStockDocId(MAIN_BRANCH_ID, item.id);
    batch.set(
      doc(db, 'shops', shopId, 'branchStock', id),
      {
        ownerId: shopId,
        branchId: MAIN_BRANCH_ID,
        itemId: item.id,
        itemName: item.name.slice(0, 100),
        unit: item.unit,
        stockQty: Math.max(0, Math.min(1_000_000, Number(item.stockQty) || 0)),
        minStock: Math.max(0, Math.min(100_000, Number(item.minStock) || 0)),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shops/${shopId}/branchStock`);
  }
}
