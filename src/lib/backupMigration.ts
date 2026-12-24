import { isConcreteBranchId, MAIN_BRANCH_ID, makeBranchStockDocId } from './branches';
import { formatQty, roundMoney, roundQty, todayDateStr } from './format';
import { isWholeNumber, isWholeNumberUnit } from './qtyRules';
import {
  FISH_UNITS,
  SCHEMA_LIMITS,
  type FishUnit,
  type StocktakeLineItem,
  type StocktakeRecord,
} from '../types/shop';
import type { ShopBackupPayload } from '../services/shopService';

export type PieceFieldKey = 'stockQty' | 'openingStock' | 'minStock';
export type PieceMigrationScope = 'item' | 'branchStock';
export type PieceMigrationRoundingMode = 'nearest' | 'floor' | 'ceil';

export interface PieceMigrationAdjustment {
  key: string;
  scope: PieceMigrationScope;
  itemId: string;
  itemName: string;
  branchId?: string;
  branchName?: string;
  field: PieceFieldKey;
  fieldLabel: string;
  originalValue: number;
  unitCost: number;
  suggestedValue: number;
  /** True when this main-branch entry is authoritative and the item doc mirrors it. */
  mirrorsItemDoc?: boolean;
}

export interface PieceConsistencyIssue {
  key: string;
  itemId: string;
  itemName: string;
  branchId: string;
  branchName: string;
  field: 'stockQty' | 'minStock';
  itemMirrorValue: number;
  branchValue: number;
  reason: 'mirror_mismatch' | 'duplicate_branch_entry';
  message: string;
}

export interface HistoricalInvoicePieceLine {
  source: 'sale' | 'purchase';
  invoiceNumber: string;
  invoiceDate: string;
  itemName: string;
  qty: number;
}

export interface PieceMigrationPreview {
  adjustments: PieceMigrationAdjustment[];
  consistencyIssues: PieceConsistencyIssue[];
  /** Item IDs whose item-level stockQty/minStock MUST be derived from branchStock[main]. */
  mainBranchAuthoritativeItemIds: string[];
  affectedItemCount: number;
  stockAdjustCount: number;
  metadataAdjustCount: number;
  historicalInvoiceLines: HistoricalInvoicePieceLine[];
}

export interface PieceMigrationApproval {
  approved: true;
  valuesByKey: Record<string, number>;
  /** Must be true when consistencyIssues is non-empty. */
  acknowledgeInconsistencies?: boolean;
  note?: string;
}

export interface BuiltMigrationRecord {
  branchId?: string;
  stocktakeDate: string;
  type: StocktakeRecord['type'];
  items: StocktakeLineItem[];
  totalDiffValue: number;
  notes: string;
}

export interface BuiltMigrationBundle {
  records: BuiltMigrationRecord[];
  auditDetails: string;
  summaryWarning: string;
  adjustedCount: number;
  stockAdjustedCount: number;
  metadataAdjustedCount: number;
}

const MAX_STOCKTAKE_LINES_PER_DOC = 200;
const MAX_DIFF_VALUE_ABS = 10_000_000;
const MAX_STOCKTAKE_NOTES_LEN = 300;
const QTY_EPS = 0.0001;

export function makeItemMigrationKey(itemId: string, field: PieceFieldKey): string {
  return `item:${itemId}:${field}`;
}

export function makeBranchMigrationKey(
  branchId: string,
  itemId: string,
  field: 'stockQty' | 'minStock',
): string {
  return `branch:${branchId}:${itemId}:${field}`;
}

export function suggestRoundedWholeQty(
  value: number,
  mode: PieceMigrationRoundingMode = 'nearest',
): number {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (mode === 'floor') return Math.max(0, Math.floor(safe));
  if (mode === 'ceil') return Math.max(0, Math.ceil(safe));
  return Math.max(0, Math.round(safe));
}

function clampStr(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

function safeBackupUnit(unit: unknown): FishUnit {
  return FISH_UNITS.includes(unit as FishUnit) ? (unit as FishUnit) : 'كجم';
}

function parseNonNegNumber(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Resolves the authoritative stockQty / minStock value for an item document during
 * restore, deriving it from the main branch entry whenever one exists.
 */
export function resolveRestoredItemFieldFromMain(
  itemId: string,
  field: 'stockQty' | 'minStock',
  fallbackItemRaw: number,
  resolvedMainBranchValues: ReadonlyMap<string, { stockQty: number; minStock: number }>,
  valuesByKey: Record<string, number>,
): number {
  const mainResolved = itemId ? resolvedMainBranchValues.get(itemId) : undefined;
  if (mainResolved) {
    return mainResolved[field];
  }
  const itemKey = itemId ? makeItemMigrationKey(itemId, field) : '';
  if (itemKey && itemKey in valuesByKey) {
    return valuesByKey[itemKey];
  }
  return fallbackItemRaw;
}

/**
 * Scans a parsed backup payload for legacy fractional quantities on 'قطعة' items
 * and checks mirror consistency between item.stockQty/minStock and branchStock[main].
 *
 * Authoritative model (matches localOfflineStore.setLocalBranchStockQty):
 *  - When branchStock[main, itemId] exists, it IS the main branch's real stock;
 *    item.stockQty is strictly a derived mirror and MUST NOT be adjusted twice.
 *  - When branchStock[main, itemId] does not exist, item.stockQty is the main stock.
 *  - Secondary branches (branchId !== 'main') are independent stock locations.
 *
 * Never mutates the input backup object.
 */
export function inspectLegacyPieceFractions(backup: ShopBackupPayload): PieceMigrationPreview {
  const adjustments: PieceMigrationAdjustment[] = [];
  const consistencyIssues: PieceConsistencyIssue[] = [];
  const affectedItems = new Set<string>();
  const branchNames = new Map<string, string>();
  const itemUnitById = new Map<string, FishUnit>();
  const itemNameById = new Map<string, string>();
  const itemCostById = new Map<string, number>();
  const itemRawById = new Map<string, { stockQty: number; openingStock: number; minStock: number }>();

  for (const b of backup.branches || []) {
    if (b && isConcreteBranchId(b.id)) {
      branchNames.set(b.id, clampStr(String(b.name || b.id), 80));
    }
  }
  if (!branchNames.has(MAIN_BRANCH_ID)) {
    branchNames.set(MAIN_BRANCH_ID, 'الفرع الرئيسي');
  }

  for (const rawItem of backup.items || []) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const id = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : '';
    const name = clampStr(String(rawItem.name || ''), SCHEMA_LIMITS.ITEM_NAME_MAX);
    if (!name) continue;
    const unit = safeBackupUnit(rawItem.unit);
    const unitCost = roundMoney(parseNonNegNumber(rawItem.buyPrice));
    const rawStockNum = parseNonNegNumber(rawItem.stockQty);
    const rawOpeningNum =
      rawItem.openingStock !== undefined ? parseNonNegNumber(rawItem.openingStock) : rawStockNum;
    const rawMinNum = parseNonNegNumber(rawItem.minStock);
    if (id) {
      itemUnitById.set(id, unit);
      itemNameById.set(id, name);
      itemCostById.set(id, unitCost);
      itemRawById.set(id, {
        stockQty: rawStockNum,
        openingStock: rawOpeningNum,
        minStock: rawMinNum,
      });
    }
  }

  // Deduplicate branchStock entries by canonical (branchId, itemId) and detect duplicates.
  type NormalizedBranchEntry = {
    branchId: string;
    itemId: string;
    itemName: string;
    unit: FishUnit;
    stockQty: number;
    minStock: number;
  };
  const branchEntriesByDocId = new Map<string, NormalizedBranchEntry>();
  const mainEntryByItemId = new Map<string, NormalizedBranchEntry>();

  for (const e of backup.branchStock || []) {
    if (!e || !isConcreteBranchId(e.branchId) || typeof e.itemId !== 'string' || !e.itemId) {
      continue;
    }
    const unit = itemUnitById.get(e.itemId) || safeBackupUnit(e.unit);
    const itemName =
      clampStr(String(e.itemName || itemNameById.get(e.itemId) || e.itemId), 120) || e.itemId;
    const branchName = branchNames.get(e.branchId) || e.branchId;
    const rawStock = parseNonNegNumber(e.stockQty);
    const rawMin = parseNonNegNumber(e.minStock);
    const docId = makeBranchStockDocId(e.branchId, e.itemId);

    const prev = branchEntriesByDocId.get(docId);
    if (prev && isWholeNumberUnit(unit)) {
      if (Math.abs(roundQty(prev.stockQty) - roundQty(rawStock)) > QTY_EPS) {
        consistencyIssues.push({
          key: `dup:${docId}:stockQty`,
          itemId: e.itemId,
          itemName,
          branchId: e.branchId,
          branchName,
          field: 'stockQty',
          itemMirrorValue: roundQty(prev.stockQty),
          branchValue: roundQty(rawStock),
          reason: 'duplicate_branch_entry',
          message: `يوجد سجلان مكرران متعارضان للصنف «${itemName}» في ${branchName} (${formatQty(prev.stockQty)} مقابل ${formatQty(rawStock)}).`,
        });
      }
      if (Math.abs(roundQty(prev.minStock) - roundQty(rawMin)) > QTY_EPS) {
        consistencyIssues.push({
          key: `dup:${docId}:minStock`,
          itemId: e.itemId,
          itemName,
          branchId: e.branchId,
          branchName,
          field: 'minStock',
          itemMirrorValue: roundQty(prev.minStock),
          branchValue: roundQty(rawMin),
          reason: 'duplicate_branch_entry',
          message: `يوجد حد نقص مكرر متعارض للصنف «${itemName}» في ${branchName} (${formatQty(prev.minStock)} مقابل ${formatQty(rawMin)}).`,
        });
      }
    }

    const entry: NormalizedBranchEntry = {
      branchId: e.branchId,
      itemId: e.itemId,
      itemName,
      unit,
      stockQty: rawStock,
      minStock: rawMin,
    };
    branchEntriesByDocId.set(docId, entry);
    if (e.branchId === MAIN_BRANCH_ID) {
      mainEntryByItemId.set(e.itemId, entry);
    }
  }

  const mainBranchAuthoritativeItemIds: string[] = [];

  // 1. Inspect items (only emit item-level stockQty/minStock when NO main branchStock exists).
  for (const [id, raw] of itemRawById.entries()) {
    const unit = itemUnitById.get(id);
    if (!isWholeNumberUnit(unit)) continue;
    const name = itemNameById.get(id) || id;
    const unitCost = itemCostById.get(id) ?? 0;
    const mainEntry = mainEntryByItemId.get(id);

    // openingStock is item metadata only (never creates a stocktake line).
    if (!isWholeNumber(raw.openingStock)) {
      affectedItems.add(id);
      adjustments.push({
        key: makeItemMigrationKey(id, 'openingStock'),
        scope: 'item',
        itemId: id,
        itemName: name,
        field: 'openingStock',
        fieldLabel: 'رصيد أول المدة',
        originalValue: roundQty(raw.openingStock),
        unitCost,
        suggestedValue: suggestRoundedWholeQty(raw.openingStock, 'nearest'),
      });
    }

    if (mainEntry) {
      mainBranchAuthoritativeItemIds.push(id);
      const branchName = branchNames.get(MAIN_BRANCH_ID) || 'الفرع الرئيسي';
      // Check consistency between item mirror and authoritative main branch stock.
      if (Math.abs(roundQty(raw.stockQty) - roundQty(mainEntry.stockQty)) > QTY_EPS) {
        consistencyIssues.push({
          key: `mismatch:${id}:stockQty`,
          itemId: id,
          itemName: name,
          branchId: MAIN_BRANCH_ID,
          branchName,
          field: 'stockQty',
          itemMirrorValue: roundQty(raw.stockQty),
          branchValue: roundQty(mainEntry.stockQty),
          reason: 'mirror_mismatch',
          message: `تعارض في رصيد «${name}»: مرآة الصنف (${formatQty(raw.stockQty)}) لا تطابق رصيد ${branchName} (${formatQty(mainEntry.stockQty)}). سيتم اعتماد رصيد ${branchName} واشتقاق المرآة منه.`,
        });
      }
      if (Math.abs(roundQty(raw.minStock) - roundQty(mainEntry.minStock)) > QTY_EPS) {
        consistencyIssues.push({
          key: `mismatch:${id}:minStock`,
          itemId: id,
          itemName: name,
          branchId: MAIN_BRANCH_ID,
          branchName,
          field: 'minStock',
          itemMirrorValue: roundQty(raw.minStock),
          branchValue: roundQty(mainEntry.minStock),
          reason: 'mirror_mismatch',
          message: `تعارض في حد النقص لـ«${name}»: قيمة الصنف (${formatQty(raw.minStock)}) لا تطابق ${branchName} (${formatQty(mainEntry.minStock)}). سيتم اشتقاقها من ${branchName}.`,
        });
      }
      // Do NOT emit duplicate item-level stockQty/minStock adjustments — handled once in step 2.
      continue;
    }

    // No main branchStock exists: item doc IS the authoritative main-branch stock.
    if (!isWholeNumber(raw.stockQty)) {
      affectedItems.add(id);
      adjustments.push({
        key: makeItemMigrationKey(id, 'stockQty'),
        scope: 'item',
        itemId: id,
        itemName: name,
        field: 'stockQty',
        fieldLabel: 'الرصيد الحالي',
        originalValue: roundQty(raw.stockQty),
        unitCost,
        suggestedValue: suggestRoundedWholeQty(raw.stockQty, 'nearest'),
      });
    }
    if (!isWholeNumber(raw.minStock)) {
      affectedItems.add(id);
      adjustments.push({
        key: makeItemMigrationKey(id, 'minStock'),
        scope: 'item',
        itemId: id,
        itemName: name,
        field: 'minStock',
        fieldLabel: 'حد النقص',
        originalValue: roundQty(raw.minStock),
        unitCost,
        suggestedValue: suggestRoundedWholeQty(raw.minStock, 'nearest'),
      });
    }
  }

  // 2. Inspect deduplicated branchStock entries (authoritative source for each branch).
  for (const e of branchEntriesByDocId.values()) {
    if (!isWholeNumberUnit(e.unit)) continue;
    const branchName = branchNames.get(e.branchId) || e.branchId;
    const unitCost = itemCostById.get(e.itemId) ?? 0;
    const isMainMirror = e.branchId === MAIN_BRANCH_ID && itemRawById.has(e.itemId);

    if (!isWholeNumber(e.stockQty)) {
      affectedItems.add(e.itemId);
      adjustments.push({
        key: makeBranchMigrationKey(e.branchId, e.itemId, 'stockQty'),
        scope: 'branchStock',
        itemId: e.itemId,
        itemName: e.itemName,
        branchId: e.branchId,
        branchName,
        field: 'stockQty',
        fieldLabel: isMainMirror ? 'رصيد الفرع الرئيسي (ومرآة الصنف)' : 'رصيد الفرع',
        originalValue: roundQty(e.stockQty),
        unitCost,
        suggestedValue: suggestRoundedWholeQty(e.stockQty, 'nearest'),
        ...(isMainMirror ? { mirrorsItemDoc: true } : {}),
      });
    }
    if (!isWholeNumber(e.minStock)) {
      affectedItems.add(e.itemId);
      adjustments.push({
        key: makeBranchMigrationKey(e.branchId, e.itemId, 'minStock'),
        scope: 'branchStock',
        itemId: e.itemId,
        itemName: e.itemName,
        branchId: e.branchId,
        branchName,
        field: 'minStock',
        fieldLabel: isMainMirror ? 'حد النقص بالفرع الرئيسي (ومرآة الصنف)' : 'حد النقص بالفرع',
        originalValue: roundQty(e.minStock),
        unitCost,
        suggestedValue: suggestRoundedWholeQty(e.minStock, 'nearest'),
        ...(isMainMirror ? { mirrorsItemDoc: true } : {}),
      });
    }
  }

  // 3. Scan historical invoices (read-only informational list; never mutated).
  const historicalInvoiceLines: HistoricalInvoicePieceLine[] = [];
  for (const s of backup.sales || []) {
    if (!s || !Array.isArray(s.items)) continue;
    for (const ln of s.items) {
      if (!ln) continue;
      const lineUnit = ln.unit || (ln.itemId ? itemUnitById.get(ln.itemId) : undefined);
      const qty = Number(ln.qty);
      if (isWholeNumberUnit(lineUnit) && Number.isFinite(qty) && qty > 0 && !isWholeNumber(qty)) {
        historicalInvoiceLines.push({
          source: 'sale',
          invoiceNumber: String(s.invoiceNumber || s.id || ''),
          invoiceDate: String(s.invoiceDate || ''),
          itemName: String(ln.itemName || itemNameById.get(ln.itemId) || ln.itemId || ''),
          qty: roundQty(qty),
        });
      }
    }
  }
  for (const p of backup.purchases || []) {
    if (!p || !Array.isArray(p.items)) continue;
    for (const ln of p.items) {
      if (!ln) continue;
      const lineUnit = ln.unit || (ln.itemId ? itemUnitById.get(ln.itemId) : undefined);
      const qty = Number(ln.qty);
      if (isWholeNumberUnit(lineUnit) && Number.isFinite(qty) && qty > 0 && !isWholeNumber(qty)) {
        historicalInvoiceLines.push({
          source: 'purchase',
          invoiceNumber: String(p.invoiceNumber || p.id || ''),
          invoiceDate: String(p.invoiceDate || ''),
          itemName: String(ln.itemName || itemNameById.get(ln.itemId) || ln.itemId || ''),
          qty: roundQty(qty),
        });
      }
    }
  }

  const stockAdjustCount = adjustments.filter((a) => a.field === 'stockQty').length;
  const metadataAdjustCount = adjustments.length - stockAdjustCount;

  return {
    adjustments,
    consistencyIssues,
    mainBranchAuthoritativeItemIds,
    affectedItemCount: affectedItems.size,
    stockAdjustCount,
    metadataAdjustCount,
    historicalInvoiceLines,
  };
}

export function buildDefaultMigrationValues(
  preview: PieceMigrationPreview,
  mode: PieceMigrationRoundingMode = 'nearest',
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const adj of preview.adjustments) {
    out[adj.key] = suggestRoundedWholeQty(adj.originalValue, mode);
  }
  return out;
}

export function validatePieceMigrationApproval(
  preview: PieceMigrationPreview,
  approval?: PieceMigrationApproval,
): { ok: true; valuesByKey: Record<string, number> } | { ok: false; error: string } {
  const hasAdjustments = preview.adjustments.length > 0;
  const hasConsistencyIssues = preview.consistencyIssues.length > 0;

  if (!hasAdjustments && !hasConsistencyIssues) {
    return { ok: true, valuesByKey: {} };
  }

  if (!approval?.approved) {
    if (hasAdjustments) {
      const first = preview.adjustments[0];
      return {
        ok: false,
        error: `تحتوي النسخة الاحتياطية القديمة على ${preview.adjustments.length} كمية كسرية لأصناف بوحدة «قطعة» (مثل «${first.itemName}» ${formatQty(first.originalValue)}). راجع معاينة الترحيل في نافذة الاستعادة واعتمد التسوية قبل الاستكمال، حتى لا تُرفض النسخة بالكامل أو يُقرَّب أي رقم بصمت.`,
      };
    }
    const firstIssue = preview.consistencyIssues[0];
    return {
      ok: false,
      error: `تم اكتشاف ${preview.consistencyIssues.length} تعارض في اتساق أرصدة الصنف والفرع (${firstIssue.message}). راجع معاينة الترحيل واعتمد توحيد المرآة من رصيد الفرع الرئيسي قبل الاستعادة.`,
    };
  }

  if (hasConsistencyIssues && !approval.acknowledgeInconsistencies) {
    const firstIssue = preview.consistencyIssues[0];
    return {
      ok: false,
      error: `لا يمكن اعتماد الترحيل قبل الإقرار بمعالجة تعارض أرصدة الصنف والفرع (${preview.consistencyIssues.length} تعارض، منها: ${firstIssue.message}).`,
    };
  }

  // Reject contradictory values if caller explicitly passed both item mirror key and main branch key.
  for (const itemId of preview.mainBranchAuthoritativeItemIds) {
    for (const field of ['stockQty', 'minStock'] as const) {
      const itemKey = makeItemMigrationKey(itemId, field);
      const branchKey = makeBranchMigrationKey(MAIN_BRANCH_ID, itemId, field);
      if (
        approval.valuesByKey &&
        itemKey in approval.valuesByKey &&
        branchKey in approval.valuesByKey &&
        approval.valuesByKey[itemKey] !== approval.valuesByKey[branchKey]
      ) {
        return {
          ok: false,
          error: `تعارض في القيم المعتمدة للصنف (${itemId}): مرآة الصنف (${approval.valuesByKey[itemKey]}) لا تطابق رصيد الفرع الرئيسي (${approval.valuesByKey[branchKey]}).`,
        };
      }
    }
  }

  const valuesByKey: Record<string, number> = {};
  for (const adj of preview.adjustments) {
    const v = approval.valuesByKey?.[adj.key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || !isWholeNumber(v)) {
      return {
        ok: false,
        error: `القيمة المعتمدة لـ«${adj.itemName}» (${adj.fieldLabel}) يجب أن تكون عدداً صحيحاً صفراً أو أكبر.`,
      };
    }
    valuesByKey[adj.key] = Math.round(v);
  }
  return { ok: true, valuesByKey };
}

export function assertOrResolvePieceMigration(
  backup: ShopBackupPayload,
  approval?: PieceMigrationApproval,
): { preview: PieceMigrationPreview; valuesByKey: Record<string, number> } {
  const preview = inspectLegacyPieceFractions(backup);
  const check = validatePieceMigrationApproval(preview, approval);
  if (!check.ok) {
    throw new Error(check.error);
  }
  return { preview, valuesByKey: check.valuesByKey };
}

/**
 * Builds approved StocktakeRecord entries (for authoritative stockQty corrections,
 * grouped by branch and chunked to <= 200 lines to comply with Firestore rules)
 * plus audit summary text. Item mirror stockQty is never double-counted.
 */
export function buildMigrationAdjustmentRecords(params: {
  preview: PieceMigrationPreview;
  valuesByKey: Record<string, number>;
  backupExportedAt?: string;
  userNote?: string;
  stocktakeDate?: string;
}): BuiltMigrationBundle | null {
  const { preview, valuesByKey, backupExportedAt, userNote } = params;
  if (preview.adjustments.length === 0 && preview.consistencyIssues.length === 0) return null;

  const stocktakeDate =
    params.stocktakeDate && /^\d{4}-\d{2}-\d{2}$/.test(params.stocktakeDate)
      ? params.stocktakeDate
      : todayDateStr();

  const noteSuffix = userNote?.trim() ? ` — ملاحظة: ${userNote.trim()}` : '';
  const backupTag = backupExportedAt ? ` (${backupExportedAt.slice(0, 10)})` : '';

  const stockGroups = new Map<string, { branchId?: string; branchName?: string; lines: StocktakeLineItem[] }>();
  const summaryParts: string[] = [];

  for (const adj of preview.adjustments) {
    const actualQty = valuesByKey[adj.key];
    const diffQty = roundQty(actualQty - adj.originalValue);
    const branchLabel = adj.branchName ? ` [${adj.branchName}]` : '';
    summaryParts.push(
      `${adj.itemName}${branchLabel} (${adj.fieldLabel}: ${formatQty(adj.originalValue)} ← ${actualQty})`,
    );

    if (adj.field !== 'stockQty') continue;
    const isMainOrUnset = !adj.branchId || adj.branchId === MAIN_BRANCH_ID;
    const groupKey = isMainOrUnset ? MAIN_BRANCH_ID : adj.branchId!;
    const existing = stockGroups.get(groupKey) || {
      ...(isMainOrUnset ? {} : { branchId: adj.branchId, branchName: adj.branchName }),
      lines: [],
    };
    const unitCost = roundMoney(Math.max(0, adj.unitCost));
    existing.lines.push({
      itemId: adj.itemId,
      itemName: adj.itemName,
      unit: 'قطعة',
      bookQty: adj.originalValue,
      actualQty,
      diffQty,
      unitCost,
      diffValue: roundMoney(diffQty * unitCost),
    });
    stockGroups.set(groupKey, existing);
  }

  const records: BuiltMigrationRecord[] = [];
  for (const group of stockGroups.values()) {
    for (let i = 0; i < group.lines.length; i += MAX_STOCKTAKE_LINES_PER_DOC) {
      const slice = group.lines.slice(i, i + MAX_STOCKTAKE_LINES_PER_DOC);
      const rawTotalDiff = roundMoney(slice.reduce((acc, ln) => acc + ln.diffValue, 0));
      const totalDiffValue = Math.max(
        -MAX_DIFF_VALUE_ABS,
        Math.min(MAX_DIFF_VALUE_ABS, rawTotalDiff),
      );
      const baseNote = group.branchName
        ? `تسوية ترحيل نسخة قديمة${backupTag} — فرع ${group.branchName}: تصحيح كميات قطعة كسرية مع الحفاظ على الفواتير الأصلية${noteSuffix}`
        : `تسوية ترحيل نسخة قديمة${backupTag}: تصحيح كميات قطعة كسرية (المرآة مشتقة من الفرع الرئيسي بدون تكرار) مع الحفاظ على الفواتير الأصلية${noteSuffix}`;
      records.push({
        ...(group.branchId ? { branchId: group.branchId } : {}),
        stocktakeDate,
        type: 'جرد دوري',
        items: slice,
        totalDiffValue,
        notes: clampStr(baseNote, MAX_STOCKTAKE_NOTES_LEN),
      });
    }
  }

  const stockAdjustedCount = preview.stockAdjustCount;
  const metadataAdjustedCount = preview.metadataAdjustCount;
  const issueNote =
    preview.consistencyIssues.length > 0
      ? ` توحيد ${preview.consistencyIssues.length} تعارض مرآة/فرع من رصيد الفرع الرئيسي.`
      : '';
  const auditDetails = clampStr(
    `ترحيل كميات قطعة كسرية من نسخة قديمة${backupTag}: ${preview.adjustments.length} تعديل معتمد (${stockAdjustedCount} رصيد مخزون فريد مسجل في ${records.length} تسوية جرد معتمدة، ${metadataAdjustedCount} حقل أول مدة/حد نقص).${issueNote} الفواتير الأصلية محفوظة كما هي بدون تعديل.${noteSuffix}${summaryParts.length > 0 ? ` · التفاصيل: ${summaryParts.join('، ')}` : ''}`,
    SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
  );

  const summaryWarning =
    records.length > 0
      ? `تم ترحيل ${preview.affectedItemCount} صنف بقطعة كسرية (${preview.adjustments.length} حقل) بموافقتك، وسُجّلت ${records.length} تسوية مخزون معتمدة مرة واحدة لكل فرع (المرآة مشتقة من الفرع الرئيسي) مع الحفاظ على الفواتير الأصلية كما هي.`
      : preview.consistencyIssues.length > 0
        ? `تم توحيد ${preview.consistencyIssues.length} تعارض بين مرآة الصنف ورصيد الفرع الرئيسي واعتماد رصيد الفرع وتوثيقه في سجل التدقيق.`
        : `تم ترحيل ${preview.adjustments.length} حقل أول مدة/حد نقص بقطعة كسرية بموافقتك وتوثيقها في سجل التدقيق، مع الحفاظ على الفواتير الأصلية كما هي.`;

  return {
    records,
    auditDetails,
    summaryWarning,
    adjustedCount: preview.adjustments.length,
    stockAdjustedCount,
    metadataAdjustedCount,
  };
}
