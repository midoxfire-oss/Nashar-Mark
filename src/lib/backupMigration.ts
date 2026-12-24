import { isConcreteBranchId } from './branches';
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
  affectedItemCount: number;
  stockAdjustCount: number;
  metadataAdjustCount: number;
  historicalInvoiceLines: HistoricalInvoicePieceLine[];
}

export interface PieceMigrationApproval {
  approved: true;
  valuesByKey: Record<string, number>;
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
 * Scans a parsed backup payload for legacy fractional quantities on 'قطعة' items
 * (items, branchStock, and read-only historical invoice lines).
 * Never mutates the input backup object.
 */
export function inspectLegacyPieceFractions(backup: ShopBackupPayload): PieceMigrationPreview {
  const adjustments: PieceMigrationAdjustment[] = [];
  const affectedItems = new Set<string>();
  const branchNames = new Map<string, string>();
  const itemUnitById = new Map<string, FishUnit>();
  const itemNameById = new Map<string, string>();
  const itemCostById = new Map<string, number>();

  for (const b of backup.branches || []) {
    if (b && isConcreteBranchId(b.id)) {
      branchNames.set(b.id, clampStr(String(b.name || b.id), 80));
    }
  }

  for (const rawItem of backup.items || []) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const id = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : '';
    const name = clampStr(String(rawItem.name || ''), SCHEMA_LIMITS.ITEM_NAME_MAX);
    if (!name) continue;
    const unit = safeBackupUnit(rawItem.unit);
    const unitCost = roundMoney(parseNonNegNumber(rawItem.buyPrice));
    if (id) {
      itemUnitById.set(id, unit);
      itemNameById.set(id, name);
      itemCostById.set(id, unitCost);
    }

    if (!isWholeNumberUnit(unit) || !id) continue;

    const rawStockNum = parseNonNegNumber(rawItem.stockQty);
    const rawOpeningNum =
      rawItem.openingStock !== undefined ? parseNonNegNumber(rawItem.openingStock) : rawStockNum;
    const rawMinNum = parseNonNegNumber(rawItem.minStock);

    const checks: Array<[PieceFieldKey, string, number]> = [
      ['stockQty', 'الرصيد الحالي', rawStockNum],
      ['openingStock', 'رصيد أول المدة', rawOpeningNum],
      ['minStock', 'حد النقص', rawMinNum],
    ];

    for (const [field, fieldLabel, originalValue] of checks) {
      if (!isWholeNumber(originalValue)) {
        affectedItems.add(id);
        adjustments.push({
          key: makeItemMigrationKey(id, field),
          scope: 'item',
          itemId: id,
          itemName: name,
          field,
          fieldLabel,
          originalValue: roundQty(originalValue),
          unitCost,
          suggestedValue: suggestRoundedWholeQty(originalValue, 'nearest'),
        });
      }
    }
  }

  for (const e of backup.branchStock || []) {
    if (!e || !isConcreteBranchId(e.branchId) || typeof e.itemId !== 'string' || !e.itemId) {
      continue;
    }
    const unit = itemUnitById.get(e.itemId) || safeBackupUnit(e.unit);
    if (!isWholeNumberUnit(unit)) continue;

    const itemName =
      clampStr(String(e.itemName || itemNameById.get(e.itemId) || e.itemId), 120) || e.itemId;
    const branchName = branchNames.get(e.branchId) || e.branchId;
    const unitCost = itemCostById.get(e.itemId) ?? 0;
    const rawStock = parseNonNegNumber(e.stockQty);
    const rawMin = parseNonNegNumber(e.minStock);

    if (!isWholeNumber(rawStock)) {
      affectedItems.add(e.itemId);
      adjustments.push({
        key: makeBranchMigrationKey(e.branchId, e.itemId, 'stockQty'),
        scope: 'branchStock',
        itemId: e.itemId,
        itemName,
        branchId: e.branchId,
        branchName,
        field: 'stockQty',
        fieldLabel: 'رصيد الفرع',
        originalValue: roundQty(rawStock),
        unitCost,
        suggestedValue: suggestRoundedWholeQty(rawStock, 'nearest'),
      });
    }
    if (!isWholeNumber(rawMin)) {
      affectedItems.add(e.itemId);
      adjustments.push({
        key: makeBranchMigrationKey(e.branchId, e.itemId, 'minStock'),
        scope: 'branchStock',
        itemId: e.itemId,
        itemName,
        branchId: e.branchId,
        branchName,
        field: 'minStock',
        fieldLabel: 'حد النقص بالفرع',
        originalValue: roundQty(rawMin),
        unitCost,
        suggestedValue: suggestRoundedWholeQty(rawMin, 'nearest'),
      });
    }
  }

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
  if (preview.adjustments.length === 0) {
    return { ok: true, valuesByKey: {} };
  }
  if (!approval?.approved) {
    const first = preview.adjustments[0];
    return {
      ok: false,
      error: `تحتوي النسخة الاحتياطية القديمة على ${preview.adjustments.length} كمية كسرية لأصناف بوحدة «قطعة» (مثل «${first.itemName}» ${formatQty(first.originalValue)}). راجع معاينة الترحيل في نافذة الاستعادة واعتمد التسوية قبل الاستكمال، حتى لا تُرفض النسخة بالكامل أو يُقرَّب أي رقم بصمت.`,
    };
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
 * Builds approved StocktakeRecord entries (for stockQty corrections, grouped by branch
 * and chunked to <= 200 lines to comply with Firestore rules) plus audit summary text.
 */
export function buildMigrationAdjustmentRecords(params: {
  preview: PieceMigrationPreview;
  valuesByKey: Record<string, number>;
  backupExportedAt?: string;
  userNote?: string;
  stocktakeDate?: string;
}): BuiltMigrationBundle | null {
  const { preview, valuesByKey, backupExportedAt, userNote } = params;
  if (preview.adjustments.length === 0) return null;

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
    const groupKey = adj.branchId || '__main__';
    const existing = stockGroups.get(groupKey) || {
      ...(adj.branchId ? { branchId: adj.branchId, branchName: adj.branchName } : {}),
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
        : `تسوية ترحيل نسخة قديمة${backupTag}: تصحيح كميات قطعة كسرية مع الحفاظ على الفواتير الأصلية${noteSuffix}`;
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
  const auditDetails = clampStr(
    `ترحيل كميات قطعة كسرية من نسخة قديمة${backupTag}: ${preview.adjustments.length} تعديل معتمد (${stockAdjustedCount} رصيد مخزون مسجل في ${records.length} تسوية جرد معتمدة، ${metadataAdjustedCount} حقل أول مدة/حد نقص). الفواتير الأصلية محفوظة كما هي بدون تعديل.${noteSuffix} · التفاصيل: ${summaryParts.join('، ')}`,
    SCHEMA_LIMITS.AUDIT_DETAILS_MAX,
  );

  const summaryWarning =
    records.length > 0
      ? `تم ترحيل ${preview.affectedItemCount} صنف بقطعة كسرية (${preview.adjustments.length} حقل) بموافقتك، وسُجّلت ${records.length} تسوية مخزون معتمدة توثّق القيم الأصلية والمعدّلة مع الحفاظ على الفواتير الأصلية كما هي.`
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
