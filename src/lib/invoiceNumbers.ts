// Invoice/purchase numbering: uniqueness helpers + report-only migration
// proposal. Pure functions (no writes anywhere): the proposal NEVER applies
// itself; renumbering/branch assignment of existing records needs explicit
// approval and a separate, reviewed apply step.

export type InvoiceKind = 'sale' | 'purchase';

export const DEVICE_TAG_KEY = 'mersaa_device_tag_v1';

const PLAIN_SEQ_RE = /^(INV|PUR)-(\d{1,7})$/i;

/** Comparison key: duplicates differing only by case/spacing still collide. */
export function normalizeInvoiceNumberKey(invoiceNumber?: string | null): string {
  return String(invoiceNumber || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/** Seq of a plain INV-#### / PUR-#### number, else 0 (custom/tagged numbers). */
export function parsePlainSeq(prefix: 'INV' | 'PUR', invoiceNumber?: string | null): number {
  const m = PLAIN_SEQ_RE.exec(String(invoiceNumber || '').trim());
  if (!m || m[1].toUpperCase() !== prefix) return 0;
  const n = Number(m[2]);
  return Number.isSafeInteger(n) && n > 0 && n <= 10_000_000 ? n : 0;
}

export function nextSeqAfterRecords(
  prefix: 'INV' | 'PUR',
  records: ReadonlyArray<{ invoiceNumber?: string }>,
  floor = 1,
): number {
  let next = Math.max(1, Math.floor(floor) || 1);
  for (const r of records) next = Math.max(next, parsePlainSeq(prefix, r.invoiceNumber) + 1);
  return next;
}

/**
 * Stable per-device tag (6 chars) so numbers issued offline on different
 * devices/branches can never collide. Stored once; never derived from PII.
 */
export function getOrCreateDeviceTag(
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null,
): string {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  try {
    const existing = store?.getItem(DEVICE_TAG_KEY) || '';
    if (/^[A-Z0-9]{6}$/.test(existing)) return existing;
  } catch { /* fall through to minting */ }
  let tag = '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const buf = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  for (const b of buf) tag += alphabet[b % alphabet.length];
  try { store?.setItem(DEVICE_TAG_KEY, tag); } catch { /* tag still unique-ish this session */ }
  return tag;
}

export function branchNumberTag(branchId?: string | null): string {
  const clean = String(branchId || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!clean || clean === 'MAIN') return 'MAIN';
  return clean.slice(0, 8);
}

/**
 * Offline/branch fallback number: INV-<BRANCH>-<DEVICE>-<seq>. The seq is the
 * device's durable monotonic counter, so (branch, device, seq) is unique
 * across devices and branches without any server round-trip.
 */
export function makeOfflineInvoiceNumber(
  prefix: 'INV' | 'PUR',
  branchId: string,
  deviceTag: string,
  seq: number,
): string {
  const dev = String(deviceTag || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'DEV';
  return `${prefix}-${branchNumberTag(branchId)}-${dev}-${String(Math.max(1, Math.floor(seq) || 1)).padStart(4, '0')}`;
}

/** Firestore-safe reservation doc id for a (kind, number) pair. */
export function invoiceReservationDocId(kind: InvoiceKind, invoiceNumber: string): string {
  const key = normalizeInvoiceNumberKey(invoiceNumber);
  // Hex of UTF-8 bytes: custom numbers may contain Arabic/slashes, doc ids may not.
  const bytes = new TextEncoder().encode(key);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return `${kind}_${hex}`.slice(0, 128);
}

export interface NumberedRecord {
  id: string;
  invoiceNumber?: string;
  branchId?: string;
  invoiceDate?: string;
  createdIso?: string;
}

export interface DuplicateNumberGroup {
  kind: InvoiceKind;
  invoiceNumber: string;
  recordIds: string[];
}

export function findDuplicateNumbers(
  kind: InvoiceKind,
  records: ReadonlyArray<NumberedRecord>,
): DuplicateNumberGroup[] {
  const byKey = new Map<string, { label: string; ids: string[] }>();
  for (const r of records) {
    const key = normalizeInvoiceNumberKey(r.invoiceNumber);
    if (!key || !r.id) continue;
    const group = byKey.get(key) || { label: String(r.invoiceNumber).trim(), ids: [] };
    if (!group.ids.includes(r.id)) group.ids.push(r.id);
    byKey.set(key, group);
  }
  return [...byKey.values()]
    .filter((g) => g.ids.length > 1)
    .map((g) => ({ kind, invoiceNumber: g.label, recordIds: g.ids }))
    .sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber));
}

/** Incoming records whose number already exists under a different id. */
export function findNumberConflicts(
  existing: ReadonlyArray<NumberedRecord>,
  incoming: ReadonlyArray<NumberedRecord>,
): { id: string; invoiceNumber: string; conflictingId: string }[] {
  const byKey = new Map<string, string>();
  for (const r of existing) {
    const key = normalizeInvoiceNumberKey(r.invoiceNumber);
    if (key && r.id && !byKey.has(key)) byKey.set(key, r.id);
  }
  const conflicts: { id: string; invoiceNumber: string; conflictingId: string }[] = [];
  for (const r of incoming) {
    const key = normalizeInvoiceNumberKey(r.invoiceNumber);
    if (!key || !r.id) continue;
    const holder = byKey.get(key);
    if (holder && holder !== r.id) {
      conflicts.push({ id: r.id, invoiceNumber: String(r.invoiceNumber).trim(), conflictingId: holder });
    } else if (!holder) {
      byKey.set(key, r.id);
    }
  }
  return conflicts;
}

// ---------- Report-only migration proposal (never auto-applied) ----------

export interface RenumberProposal {
  kind: InvoiceKind;
  recordId: string;
  /** Number on the printed receipt today; kept as originalInvoiceNumber. */
  currentNumber: string;
  proposedNumber: string;
  keepOriginalReference: true;
}

export interface BranchAssignmentProposal {
  collection: string;
  recordId: string;
  /** 'main' when unambiguous; null = owner must choose (multiple branches). */
  proposedBranchId: string | null;
  needsOwnerChoice: boolean;
}

export interface NumberingMigrationProposal {
  duplicates: DuplicateNumberGroup[];
  renumber: RenumberProposal[];
  branchless: BranchAssignmentProposal[];
  branchlessCounts: Record<string, number>;
  requiresApproval: true;
  applied: false;
}

const isBranchless = (r: { branchId?: string }) => !String(r.branchId || '').trim();

function recordOrder(a: NumberedRecord, b: NumberedRecord): number {
  return (
    String(a.createdIso || a.invoiceDate || '').localeCompare(String(b.createdIso || b.invoiceDate || '')) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Detect duplicate numbers + branchless records and PROPOSE fixes.
 * - Duplicates: earliest record keeps the number; later ones get the next
 *   free plain seq above every existing number, original kept as reference.
 * - Branchless: proposed 'main' only when the shop has a single branch
 *   (the app already treats branchless as main); with several branches the
 *   owner must choose per collection/record — nothing is guessed.
 * This function performs no writes of any kind.
 */
export function buildNumberingMigrationProposal(input: {
  sales: ReadonlyArray<NumberedRecord>;
  purchases: ReadonlyArray<NumberedRecord>;
  branchScoped?: Record<string, ReadonlyArray<{ id: string; branchId?: string }>>;
  branchCount?: number;
  nextSaleSeq?: number;
  nextPurchaseSeq?: number;
}): NumberingMigrationProposal {
  const duplicates = [
    ...findDuplicateNumbers('sale', input.sales),
    ...findDuplicateNumbers('purchase', input.purchases),
  ];
  const renumber: RenumberProposal[] = [];
  const plan = (
    kind: InvoiceKind,
    prefix: 'INV' | 'PUR',
    records: ReadonlyArray<NumberedRecord>,
    floor?: number,
  ) => {
    let next = nextSeqAfterRecords(prefix, records, floor || 1);
    const used = new Set(records.map((r) => normalizeInvoiceNumberKey(r.invoiceNumber)));
    for (const group of duplicates.filter((d) => d.kind === kind)) {
      const members = records
        .filter((r) => group.recordIds.includes(r.id))
        .sort(recordOrder);
      // members[0] keeps the number; the rest are proposed new numbers.
      for (const rec of members.slice(1)) {
        let proposed = `${prefix}-${String(next).padStart(4, '0')}`;
        while (used.has(normalizeInvoiceNumberKey(proposed))) {
          next++;
          proposed = `${prefix}-${String(next).padStart(4, '0')}`;
        }
        used.add(normalizeInvoiceNumberKey(proposed));
        next++;
        renumber.push({
          kind,
          recordId: rec.id,
          currentNumber: String(rec.invoiceNumber || '').trim(),
          proposedNumber: proposed,
          keepOriginalReference: true,
        });
      }
    }
  };
  plan('sale', 'INV', input.sales, input.nextSaleSeq);
  plan('purchase', 'PUR', input.purchases, input.nextPurchaseSeq);

  const singleBranch = (input.branchCount ?? 1) <= 1;
  const branchless: BranchAssignmentProposal[] = [];
  const branchlessCounts: Record<string, number> = {};
  const scoped: Record<string, ReadonlyArray<{ id: string; branchId?: string }>> = {
    sales: input.sales,
    purchases: input.purchases,
    ...(input.branchScoped || {}),
  };
  for (const [collection, records] of Object.entries(scoped)) {
    const missing = records.filter(isBranchless);
    if (missing.length) branchlessCounts[collection] = missing.length;
    for (const rec of missing) {
      branchless.push({
        collection,
        recordId: rec.id,
        proposedBranchId: singleBranch ? 'main' : null,
        needsOwnerChoice: !singleBranch,
      });
    }
  }
  return { duplicates, renumber, branchless, branchlessCounts, requiresApproval: true, applied: false };
}

const COLLECTION_LABELS_AR: Record<string, string> = {
  sales: 'مبيعات', purchases: 'مشتريات', treasury: 'خزينة', stockMovements: 'حركات مخزون',
  batches: 'دفعات مخزون', shifts: 'ورديات', orders: 'طلبات', tables: 'طاولات',
  deliveryOrders: 'طلبات توصيل', stocktakes: 'جرد', closings: 'إقفالات', auditLogs: 'سجل تدقيق',
};

/** Arabic plain-text report of the proposal. Reading it changes nothing. */
export function formatNumberingMigrationReport(
  proposal: NumberingMigrationProposal,
  opts?: { scopeNote?: string },
): string {
  const lines: string[] = [
    'تقرير فحص تكرار أرقام الفواتير والسجلات بدون فرع',
    'هذا تقرير واقتراح فقط — لم يتم تعديل أي سجل، ولن يتم أي تعديل إلا بعد موافقة صريحة.',
  ];
  if (opts?.scopeNote) lines.push(opts.scopeNote);
  lines.push('');
  if (!proposal.duplicates.length) {
    lines.push('أرقام مكررة: لا يوجد في البيانات المفحوصة.');
  } else {
    lines.push(`أرقام مكررة (${proposal.duplicates.length} رقم):`);
    for (const d of proposal.duplicates) {
      lines.push(`- ${d.kind === 'sale' ? 'مبيعات' : 'مشتريات'} ${d.invoiceNumber}: ${d.recordIds.length} سجل (${d.recordIds.join('، ')})`);
    }
    lines.push('اقتراح إعادة الترقيم (الأقدم يحتفظ برقمه، والرقم الأصلي يبقى محفوظاً كمرجع):');
    for (const r of proposal.renumber) {
      lines.push(`- ${r.kind === 'sale' ? 'مبيعات' : 'مشتريات'} سجل ${r.recordId}: ${r.currentNumber} ← ${r.proposedNumber} (يبقى ${r.currentNumber} كمرجع أصلي)`);
    }
  }
  lines.push('');
  const counts = Object.entries(proposal.branchlessCounts);
  if (!counts.length) {
    lines.push('سجلات بدون فرع: لا يوجد في البيانات المفحوصة.');
  } else {
    lines.push('سجلات بدون فرع:');
    for (const [col, n] of counts) lines.push(`- ${COLLECTION_LABELS_AR[col] || col}: ${n}`);
    lines.push(
      proposal.branchless.some((b) => b.needsOwnerChoice)
        ? 'اقتراح الفرع: يوجد أكثر من فرع، فيلزم اختيار صاحب المحل للفرع قبل أي إسناد — لم يُخمَّن أي فرع.'
        : 'اقتراح الفرع: إسنادها للفرع الرئيسي (main) لأن المحل بفرع واحد، وهو ما يعاملها به البرنامج حالياً.',
    );
  }
  lines.push('', 'الخطوة التالية: مراجعة هذا التقرير والموافقة الصريحة قبل تنفيذ أي إعادة ترقيم أو إسناد فرع.');
  return lines.join('\n');
}
