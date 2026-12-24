import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Edit3,
  FileText,
  MessageCircle,
  Plus,
  Printer,
  Search,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { exportCsv, formatMoney, todayDateStr } from '../../lib/format';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import { getBusinessTypeConfig } from '../../lib/businessTypes';
import { downloadPrintableHtml, printReportElement } from '../../lib/printReport';
import { openWhatsAppText, sharePrintablePdf } from '../../lib/sharePdf';
import {
  computePartyLedger,
  isCustomerRole,
  isSupplierRole,
  type PartyLedgerSummary,
} from '../../lib/partyBalance';
import {
  deletePartyAccount,
  recordPartySettlement,
  savePartyAccount,
} from '../../services/shopService';
import {
  ACCOUNT_CLASSIFICATIONS,
  PARTY_TYPES,
  PAYMENT_METHODS,
  SCHEMA_LIMITS,
  type AccountClassification,
  type AuditActor,
  type PartyAccount,
  type PartyType,
  type PaymentMethod,
  type PurchaseInvoice,
  type SaleInvoice,
  type ShopProfile,
  type TreasuryTransaction,
} from '../../types/shop';

const MAX_OPENING_BALANCE = 100_000_000;

// Accept Arabic-Indic digits (٠١٢٣), Eastern digits, Arabic decimal/thousands
// separators and comma decimals so typed amounts are never read as empty/zero.
function normalizeNumericInput(raw: string): string {
  let out = String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/٬/g, '')
    .replace(/[\s_]/g, '');
  if (out.includes(',') && !out.includes('.')) out = out.replace(',', '.');
  else out = out.replace(/,/g, '');
  return out;
}

function parseNumberInput(raw: string): number {
  const normalized = normalizeNumericInput(raw);
  return normalized === '' ? NaN : Number(normalized);
}

function normalizeNameKey(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

// Never surface a raw English service/Firestore message to the user.
function arabicErrorMessage(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if (/[\u0600-\u06FF]/.test(msg)) return msg;
  const lower = msg.toLowerCase();
  if (lower.includes('negative')) return 'لا يمكن أن تكون القيمة سالبة. راجع المبلغ المدخل.';
  if (lower.includes('permission') || lower.includes('unauthorized'))
    return 'ليس لديك صلاحية تنفيذ هذه العملية.';
  if (lower.includes('network') || lower.includes('offline') || lower.includes('unavailable'))
    return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
  if (lower.includes('not found')) return 'السجل المطلوب غير موجود أو تم حذفه.';
  return fallback;
}

interface PartiesViewProps {
  uid: string;
  shop: ShopProfile;
  parties: PartyAccount[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  permissions: EffectiveStaffPermissions;
  actor: AuditActor;
}

export function PartiesView({
  uid,
  shop,
  parties,
  sales,
  purchases,
  treasury,
  permissions,
  actor,
}: PartiesViewProps) {
  const canViewCustomers = permissions.canViewCustomers;
  const canEditCustomers = permissions.canEditCustomers;
  const canExportCustomers = permissions.canExportCustomers;
  const canViewSuppliers = permissions.canViewSuppliers;
  const canEditSuppliers = permissions.canEditSuppliers;
  const canExportSuppliers = permissions.canExportSuppliers;
  const canSettle = permissions.canEditTreasury;
  const canEditAnyParty = canEditCustomers || canEditSuppliers;
  const canExportAnyParty = canExportCustomers || canExportSuppliers;

  function canEditPartyType(t: PartyType): boolean {
    if (t === 'عميل') return canEditCustomers;
    if (t === 'مورد') return canEditSuppliers;
    return canEditCustomers && canEditSuppliers;
  }

  function canExportPartyType(t: PartyType): boolean {
    if (t === 'عميل') return canExportCustomers;
    if (t === 'مورد') return canExportSuppliers;
    return canExportCustomers || canExportSuppliers;
  }

  const editablePartyTypes = PARTY_TYPES.filter((t) => canEditPartyType(t));
  const defaultFilter: 'all' | PartyType =
    canViewCustomers && canViewSuppliers ? 'all' : canViewCustomers ? 'عميل' : 'مورد';

  const [typeFilter, setTypeFilter] = useState<'all' | PartyType>(defaultFilter);
  const [classFilter, setClassFilter] = useState<'all' | AccountClassification>('all');
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  // Add/Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingParty, setEditingParty] = useState<PartyAccount | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [partyType, setPartyType] = useState<PartyType>('عميل');
  const [accountType, setAccountType] = useState<AccountClassification>('آجل');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Settle Modal
  const [settleLedgerSnapshot, setSettleLedger] = useState<PartyLedgerSummary | null>(null);
  const [settleDirection, setSettleDirection] = useState<'collect' | 'pay'>('collect');
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDate, setSettleDate] = useState(todayDateStr());
  const [settleNotes, setSettleNotes] = useState('');
  const [settlePaymentMethod, setSettlePaymentMethod] = useState<PaymentMethod>('نقدي');
  const [settleError, setSettleError] = useState<string | null>(null);
  const [settleOverConfirmedKey, setSettleOverConfirmedKey] = useState('');
  const [duplicateNameConfirmedFor, setDuplicateNameConfirmedFor] = useState('');

  // Statement Modal
  const [statementLedgerSnapshot, setStatementLedger] = useState<PartyLedgerSummary | null>(null);
  const [copiedStatement, setCopiedStatement] = useState(false);
  const statementPrintRef = useRef<HTMLDivElement | null>(null);
  const [stmtPrintHint, setStmtPrintHint] = useState<string | null>(null);

  const visibleParties = useMemo(
    () =>
      parties.filter((p) => {
        if (p.type === 'عميل') return canViewCustomers;
        if (p.type === 'مورد') return canViewSuppliers;
        return canViewCustomers || canViewSuppliers;
      }),
    [parties, canViewCustomers, canViewSuppliers],
  );

  const ledgers = useMemo(
    () => visibleParties.map((p) => computePartyLedger(p, sales, purchases, treasury, { currency: shop.currency, shopCurrency: shop.currency, parties })),
    [visibleParties, sales, purchases, treasury, shop.currency, parties],
  );

  // Always render settle/statement from the latest party/sales/treasury data,
  // not the snapshot captured when the dialog was opened.
  const settleLedger = settleLedgerSnapshot
    ? ledgers.find((l) => l.party.id === settleLedgerSnapshot.party.id) ||
      settleLedgerSnapshot
    : null;
  const statementLedger = statementLedgerSnapshot
    ? ledgers.find((l) => l.party.id === statementLedgerSnapshot.party.id) ||
      statementLedgerSnapshot
    : null;

  const duplicateNameParty = useMemo(() => {
    const key = normalizeNameKey(name);
    if (!key) return null;
    return (
      parties.find(
        (party) => party.id !== editingParty?.id && normalizeNameKey(party.name) === key,
      ) || null
    );
  }, [parties, name, editingParty]);

  function settleCapFor(
    ledger: PartyLedgerSummary,
    direction: 'collect' | 'pay',
  ): number {
    if (ledger.party.type === 'عميل ومورد') {
      return direction === 'collect' ? ledger.receivableBalance : ledger.payableBalance;
    }
    if (direction === 'collect') {
      return ledger.balanceDirection === 'receivable' ? ledger.remainingBalance : 0;
    }
    return ledger.balanceDirection === 'payable' ? ledger.remainingBalance : 0;
  }

  const kpis = useMemo(() => {
    let customerReceivables = 0;
    let supplierPayables = 0;
    let openingTotals = 0;
    let creditAccountsCount = 0;

    for (const l of ledgers) {
      openingTotals += l.party.openingBalance;
      if (l.party.accountType === 'آجل' || l.party.accountType === 'مختلط') {
        creditAccountsCount += 1;
      }
      if (l.netBalance > 0) {
        customerReceivables += l.netBalance;
      } else if (l.netBalance < 0) {
        supplierPayables += Math.abs(l.netBalance);
      }
    }
    return {
      customerReceivables,
      supplierPayables,
      openingTotals,
      creditAccountsCount,
    };
  }, [ledgers]);

  const filteredLedgers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledgers.filter((l) => {
      if (typeFilter === 'عميل' && !isCustomerRole(l.party.type)) return false;
      if (typeFilter === 'مورد' && !isSupplierRole(l.party.type)) return false;
      if (typeFilter === 'عميل ومورد' && l.party.type !== 'عميل ومورد') return false;
      if (classFilter !== 'all' && l.party.accountType !== classFilter) return false;
      if (
        q &&
        !l.party.name.toLowerCase().includes(q) &&
        !l.party.phone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [ledgers, typeFilter, classFilter, search]);

  function openNewModal(requestedType?: PartyType) {
    setActionError(null);
    if (!canEditAnyParty) {
      setActionError('ليس لديك صلاحية إضافة عملاء أو موردين.');
      return;
    }
    const chosen: PartyType =
      requestedType && canEditPartyType(requestedType)
        ? requestedType
        : editablePartyTypes[0] || 'عميل';
    setEditingParty(null);
    setName('');
    setPhone('');
    setPartyType(chosen);
    setAccountType('آجل');
    setOpeningBalance('0');
    setNotes('');
    setFormError(null);
    setDuplicateNameConfirmedFor('');
    setFormOpen(true);
  }

  function openEditModal(party: PartyAccount) {
    setActionError(null);
    if (!canEditPartyType(party.type)) {
      setActionError('ليس لديك صلاحية تعديل هذا الحساب.');
      return;
    }
    setEditingParty(party);
    setName(party.name);
    setPhone(party.phone);
    setPartyType(party.type);
    setAccountType(party.accountType);
    setOpeningBalance(String(party.openingBalance));
    setNotes(party.notes);
    setFormError(null);
    setDuplicateNameConfirmedFor('');
    setFormOpen(true);
  }

  async function handleSaveParty(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditPartyType(partyType) || (editingParty && !canEditPartyType(editingParty.type))) {
      setFormError('ليس لديك صلاحية حفظ هذا النوع من الحسابات.');
      return;
    }
    setFormError(null);
    if (!name.trim()) {
      setFormError('يرجى إدخال الاسم.');
      return;
    }
    const parsedOpening = openingBalance.trim() === '' ? 0 : parseNumberInput(openingBalance);
    if (!Number.isFinite(parsedOpening)) {
      setFormError('رصيد أول المدة يجب أن يكون رقماً صحيحاً صفراً أو أكبر.');
      return;
    }
    if (parsedOpening < 0) {
      setFormError('رصيد أول المدة لا يمكن أن يكون سالباً؛ اكتب رقماً صفراً أو أكبر.');
      return;
    }
    if (parsedOpening > MAX_OPENING_BALANCE) {
      setFormError(
        `رصيد أول المدة كبير جداً (${formatMoney(parsedOpening, shop.currency)})؛ راجع الرقم قبل الحفظ.`,
      );
      return;
    }
    if (duplicateNameParty && duplicateNameConfirmedFor !== normalizeNameKey(name)) {
      setDuplicateNameConfirmedFor(normalizeNameKey(name));
      setFormError(
        `تنبيه: يوجد حساب مسجل بالفعل باسم "${duplicateNameParty.name}" (${duplicateNameParty.type}). إذا كنت تقصد حساباً مختلفاً فعلاً فاضغط «حفظ الحساب» مرة أخرى للتأكيد، أو عدّل الاسم لتجنب تكرار الحساب وتشتت الرصيد.`,
      );
      return;
    }

    setSaving(true);
    try {
      await savePartyAccount(
        uid,
        {
          id: editingParty?.id,
          name,
          phone,
          type: partyType,
          accountType,
          openingBalance: parsedOpening,
          notes,
        },
        actor,
      );
      setFormOpen(false);
    } catch (err) {
      setFormError(arabicErrorMessage(err, 'تعذر حفظ الحساب. حاول مرة أخرى.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(party: PartyAccount) {
    if (!permissions.canDelete || !canEditPartyType(party.type)) {
      setActionError('ليس لديك صلاحية حذف هذا الحساب.');
      setConfirmDeleteId(null);
      return;
    }
    await deletePartyAccount(uid, party.id, actor);
    setConfirmDeleteId(null);
  }

  function handleExportCsv() {
    setActionError(null);
    const exportable = filteredLedgers.filter((l) => canExportPartyType(l.party.type));
    if (exportable.length === 0) {
      setActionError('ليس لديك صلاحية تصدير الحسابات المعروضة أو لا توجد بيانات.');
      return;
    }
    const headers = [
      'الاسم',
      'الهاتف',
      'النوع',
      'التصنيف',
      'رصيد أول المدة',
      'النقدي',
      'الآجل',
      'مستحق له (على المتجر)',
      'مستحق عليه (للمتجر)',
      'صافي الرصيد',
      'الاتجاه',
      'العملة',
    ];
    const rows = exportable.map((l) => [
      l.party.name,
      l.party.phone,
      l.party.type,
      l.party.accountType,
      Number(l.party.openingBalance.toFixed(2)),
      Number(l.cashVolume.toFixed(2)),
      Number(l.creditVolume.toFixed(2)),
      Number(l.payableBalance.toFixed(2)),
      Number(l.receivableBalance.toFixed(2)),
      Number(l.remainingBalance.toFixed(2)),
      l.balanceDirection === 'receivable'
        ? 'مستحق لنا'
        : l.balanceDirection === 'payable'
          ? 'مستحق له'
          : 'متزن',
      shop.currency,
    ]);
    exportCsv(`العملاء-والموردون-${todayDateStr()}.csv`, headers, rows);
  }

  function openSettleModal(ledger: PartyLedgerSummary) {
    setActionError(null);
    if (!canSettle) {
      setActionError('ليس لديك صلاحية تسجيل تحصيلات أو مدفوعات بالخزينة.');
      return;
    }
    setSettleLedger(ledger);
    const defaultDir: 'collect' | 'pay' =
      ledger.party.type === 'مورد'
        ? 'pay'
        : ledger.party.type === 'عميل'
          ? 'collect'
          : ledger.netBalance < 0
            ? 'pay'
            : 'collect';
    setSettleDirection(defaultDir);
    setSettleAmount(ledger.remainingBalance > 0 ? String(ledger.remainingBalance) : '');
    setSettleDate(todayDateStr());
    setSettleNotes('');
    setSettlePaymentMethod('نقدي');
    setSettleError(null);
    setSettleOverConfirmedKey('');
  }

  async function handleSettleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!settleLedger || !canSettle) {
      setSettleError('ليس لديك صلاحية تسجيل دفعات في الخزينة.');
      return;
    }
    setSettleError(null);
    const val = parseNumberInput(settleAmount);
    if (!Number.isFinite(val) || val <= 0) {
      setSettleError('أدخل مبلغاً صحيحاً أكبر من صفر، ولا يمكن أن يكون سالباً.');
      return;
    }
    if (!settleDate || Number.isNaN(Date.parse(settleDate))) {
      setSettleError('يرجى اختيار تاريخ صحيح للدفعة.');
      return;
    }
    if (settleDate > todayDateStr()) {
      setSettleError('لا يمكن تسجيل دفعة بتاريخ مستقبلي. اختر تاريخ اليوم أو تاريخاً سابقاً.');
      return;
    }
    const cap = settleCapFor(settleLedger, settleDirection);
    const overKey = `${settleLedger.party.id}:${settleDirection}:${val}`;
    if (val > cap + 0.001 && settleOverConfirmedKey !== overKey) {
      setSettleOverConfirmedKey(overKey);
      setSettleError(
        settleDirection === 'collect'
          ? `تنبيه: مبلغ التحصيل (${formatMoney(val, shop.currency)}) يتجاوز المستحق على هذا الحساب (${formatMoney(cap, shop.currency)}) بمقدار ${formatMoney(val - cap, shop.currency)} وسيصبح رصيداً دائناً للعميل. عدّل المبلغ، أو اضغط «تأكيد التسجيل بالخزينة» مرة أخرى لتسجيله كدفعة مقدمة.`
          : `تنبيه: مبلغ السداد (${formatMoney(val, shop.currency)}) يتجاوز المستحق لهذا الحساب (${formatMoney(cap, shop.currency)}) بمقدار ${formatMoney(val - cap, shop.currency)} وسيصبح رصيداً لنا عنده. عدّل المبلغ، أو اضغط «تأكيد التسجيل بالخزينة» مرة أخرى لتسجيله كدفعة مقدمة.`,
      );
      return;
    }
    setSaving(true);
    try {
      await recordPartySettlement(
        uid,
        settleLedger.party,
        val,
        settleDate,
        settleNotes,
        settleDirection,
        shop.currency,
        settlePaymentMethod,
      );
      setSettleLedger(null);
    } catch (err) {
      setSettleError(arabicErrorMessage(err, 'تعذر تسجيل الدفعة. حاول مرة أخرى.'));
    } finally {
      setSaving(false);
    }
  }

  const combinedStatementRows = useMemo(() => {
    if (!statementLedger) return [];
    const rows: {
      id: string;
      date: string;
      ref: string;
      itemsText: string;
      kind: string;
      method: string;
      total: number | null;
      paid: number;
      currency: string;
      rowClass: string;
    }[] = [];

    for (const s of statementLedger.matchingSales) {
      const itemsText = (s.items || [])
        .map((it) => `${it.sizeName ? `${it.itemName} (${it.sizeName})` : it.itemName} × ${it.qty} ${it.unit}`)
        .join(' · ');
      rows.push({
        id: `sale-${s.id}`,
        date: s.invoiceDate,
        ref: `مبيعات ${s.invoiceNumber}`,
        itemsText,
        kind: 'فاتورة بيع',
        method: s.paymentMethod,
        total: s.total,
        paid: s.paidAmount,
        currency: s.currency || shop.currency,
        rowClass: '',
      });
    }

    for (const p of statementLedger.matchingPurchases) {
      const itemsText = (p.items || [])
        .map((it) => `${it.itemName} × ${it.qty} ${it.unit}`)
        .join(' · ');
      rows.push({
        id: `pur-${p.id}`,
        date: p.invoiceDate,
        ref: `مشتريات ${p.invoiceNumber}`,
        itemsText,
        kind: 'فاتورة شراء',
        method: p.paymentMethod,
        total: p.total,
        paid: p.paidAmount,
        currency: p.currency || shop.currency,
        rowClass: 'bg-amber-50/30',
      });
    }

    for (const tx of statementLedger.matchingSettlements) {
      rows.push({
        id: `tx-${tx.id}`,
        date: tx.txDate,
        ref: tx.description,
        itemsText: '',
        kind: tx.type === 'وارد' ? 'تحصيل مباشر' : 'سداد مباشر',
        method: tx.type,
        total: null,
        paid: tx.amount,
        currency: shop.currency,
        rowClass: 'bg-emerald-50/40',
      });
    }

    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }, [statementLedger, shop.currency]);

  const statementText = useMemo(() => {
    if (!statementLedger) return '';
    const { party } = statementLedger;
    const dirLabel =
      statementLedger.balanceDirection === 'receivable'
        ? 'مستحق لنا عنده'
        : statementLedger.balanceDirection === 'payable'
          ? 'مستحق له عندنا'
          : 'الحساب متزن';

    const lines = [
      `كشف حساب ${party.type}: ${party.name}`,
      `المحل: ${shop.shopName}`,
      `تصنيف الحساب: ${party.accountType}`,
      '--------------------',
      `رصيد أول المدة: ${formatMoney(party.openingBalance, shop.currency)}`,
    ];

    if (statementLedger.salesVolume > 0) {
      lines.push(`إجمالي المبيعات: ${formatMoney(statementLedger.salesVolume, shop.currency)}`);
    }
    if (statementLedger.purchasesVolume > 0) {
      lines.push(
        `إجمالي المشتريات: ${formatMoney(statementLedger.purchasesVolume, shop.currency)}`,
      );
    }

    lines.push(
      `التعاملات النقدية: ${formatMoney(statementLedger.cashVolume, shop.currency)}`,
      `التعاملات الآجلة: ${formatMoney(statementLedger.creditVolume, shop.currency)}`,
    );
    if (party.type === 'عميل ومورد') {
      lines.push(
        `مستحق له (على المتجر): ${formatMoney(statementLedger.payableBalance, shop.currency)}`,
        `مستحق عليه (للمتجر): ${formatMoney(statementLedger.receivableBalance, shop.currency)}`,
      );
    }
    lines.push(
      `صافي الرصيد (${dirLabel}): ${formatMoney(statementLedger.remainingBalance, shop.currency)}`,
    );
    // Other currencies/branches are separate balances, never folded above.
    for (const g of statementLedger.balancesByCurrencyBranch) {
      if (g.currency === shop.currency) continue;
      lines.push(
        `رصيد منفصل (${g.currency} · فرع ${g.branchId}): مستحق لنا ${formatMoney(g.receivableBalance, g.currency)} · مستحق له ${formatMoney(g.payableBalance, g.currency)}`,
      );
    }
    if (statementLedger.ambiguousNameInvoices > 0) {
      lines.push(
        `تنبيه: ${statementLedger.ambiguousNameInvoices} فاتورة بالاسم فقط لم تُنسب لهذا الحساب لوجود حساب آخر بنفس الاسم.`,
      );
    }

    return lines.join('\n');
  }, [statementLedger, shop.shopName, shop.currency]);

  async function handleCopyStatement() {
    if (!statementText) return;
    try {
      await navigator.clipboard.writeText(statementText);
      setCopiedStatement(true);
      setTimeout(() => setCopiedStatement(false), 2500);
    } catch {
      // Clipboard blocked
    }
  }

  if (!canViewCustomers && !canViewSuppliers) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-center text-sm text-amber-950">
        ليس لديك صلاحية عرض حسابات العملاء أو الموردين.
      </div>
    );
  }

  const visibleTabs = [
    ...(canViewCustomers && canViewSuppliers ? [{ key: 'all' as const, label: 'الكل' }] : []),
    ...(canViewCustomers ? [{ key: 'عميل' as const, label: 'العملاء' }] : []),
    ...(canViewSuppliers ? [{ key: 'مورد' as const, label: 'الموردون' }] : []),
    ...(canViewCustomers || canViewSuppliers ? [{ key: 'عميل ومورد' as const, label: 'عميل ومورد' }] : []),
  ];

  return (
    <div className="space-y-6">
      {actionError && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {actionError}
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">
            {canViewCustomers && canViewSuppliers
              ? 'إجمالي العملاء والموردين'
              : canViewCustomers
                ? 'إجمالي العملاء'
                : 'إجمالي الموردين'}
          </div>
          <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
            {visibleParties.length} حساب
          </div>
          <div className="text-xs text-slate-500 mt-1">
            حسابات آجل / مختلط: {kpis.creditAccountsCount}
          </div>
        </div>

        {canViewCustomers && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">المتبقي لنا عند العملاء</div>
            <div className="font-mono text-xl font-bold text-emerald-700 tabular-nums mt-1">
              {formatMoney(kpis.customerReceivables, shop.currency)}
            </div>
            <div className="text-xs text-slate-500 mt-1">بعد المقاصة وأرصدة أول المدة</div>
          </div>
        )}

        {canViewSuppliers && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">المتبقي علينا للموردين</div>
            <div className="font-mono text-xl font-bold text-amber-700 tabular-nums mt-1">
              {formatMoney(kpis.supplierPayables, shop.currency)}
            </div>
            <div className="text-xs text-slate-500 mt-1">بعد المقاصة وأرصدة أول المدة</div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي أرصدة أول المدة</div>
          <div className="font-mono text-xl font-bold text-sky-700 tabular-nums mt-1">
            {formatMoney(kpis.openingTotals, shop.currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">الأرصدة الافتتاحية المسجلة</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم العميل أو المورد أو رقم الهاتف..."
              className="w-full pr-9 pl-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {visibleTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTypeFilter(tab.key)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    typeFilter === tab.key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {canExportAnyParty && (
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredLedgers.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-sky-700" />
                <span>تصدير CSV</span>
              </button>
            )}

            {canEditAnyParty && (
              <button
                type="button"
                onClick={() => openNewModal(typeFilter === 'all' ? undefined : typeFilter)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-4 h-4" />
                <span>
                  {canEditCustomers && canEditSuppliers
                    ? 'إضافة عميل / مورد'
                    : canEditCustomers
                      ? 'إضافة عميل'
                      : 'إضافة مورد'}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setClassFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap shrink-0 ${
              classFilter === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            جميع التصنيفات
          </button>
          {ACCOUNT_CLASSIFICATIONS.map((cls) => (
            <button
              key={cls}
              type="button"
              onClick={() => setClassFilter(cls)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap shrink-0 ${
                classFilter === cls
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              حساب {cls}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredLedgers.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Users className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-900">
              لا توجد حسابات عملاء أو موردين مسجلة
            </div>
            <p className="text-xs text-slate-500">
              سجّل أسماء العملاء والموردين (أو من يعمل عميلاً ومورداً معاً) وحدد تصنيف الحساب ورصيد أول المدة.
            </p>
            {canEditAnyParty && (
              <button
                type="button"
                onClick={() => openNewModal()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة حساب جديد</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 text-right font-semibold">الاسم والهاتف</th>
                  <th className="py-3 px-4 text-right font-semibold">النوع والتصنيف</th>
                  <th className="py-3 px-4 text-left font-semibold">رصيد أول المدة</th>
                  <th className="py-3 px-4 text-left font-semibold">النقدي</th>
                  <th className="py-3 px-4 text-left font-semibold">الآجل</th>
                  <th className="py-3 px-4 text-left font-semibold">المدفوع / المحصّل</th>
                  <th className="py-3 px-4 text-left font-semibold">صافي المتبقي</th>
                  <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLedgers.map((ledger) => {
                  const { party } = ledger;
                  const isDual = party.type === 'عميل ومورد';
                  const isReceivable = ledger.balanceDirection === 'receivable';
                  const isPayable = ledger.balanceDirection === 'payable';
                  return (
                    <tr key={party.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{party.name}</div>
                        <div className="text-slate-500 font-mono mt-0.5">
                          {party.phone || 'بدون هاتف'} · {ledger.invoicesCount} فاتورة
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            isDual ? 'text-sky-700' : 'text-slate-800'
                          }`}
                        >
                          {party.type}
                        </div>
                        <div
                          className={`text-[11px] font-medium mt-0.5 ${
                            party.accountType === 'آجل'
                              ? 'text-amber-700'
                              : party.accountType === 'نقدي'
                                ? 'text-emerald-700'
                                : 'text-sky-700'
                          }`}
                        >
                          تصنيف: {party.accountType}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(party.openingBalance, shop.currency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatMoney(ledger.cashVolume, shop.currency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-amber-700 whitespace-nowrap">
                        {formatMoney(ledger.creditVolume, shop.currency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(
                          ledger.paidOnInvoices + ledger.directSettlements,
                          shop.currency,
                        )}
                      </td>
                      <td className="py-3 px-4 text-left font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={`font-bold ${
                            isReceivable
                              ? 'text-emerald-700'
                              : isPayable
                                ? 'text-amber-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {party.type === 'عميل ومورد' ? 'صافي: ' : ''}
                          {formatMoney(ledger.remainingBalance, shop.currency)}
                        </div>
                        <div
                          className={`text-[10px] font-sans font-medium ${
                            isReceivable
                              ? 'text-emerald-700'
                              : isPayable
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {isReceivable ? 'مستحق عليه (للمتجر)' : isPayable ? 'مستحق له (على المتجر)' : 'متزن (صفر)'}
                        </div>
                        {party.type === 'عميل ومورد' && (
                          <div className="mt-1 pt-1 border-t border-slate-100 space-y-0.5 text-[10px] font-sans">
                            <div className="text-amber-800">
                              مستحق له (على المتجر):{' '}
                              <span className="font-mono font-semibold">
                                {formatMoney(ledger.payableBalance, shop.currency)}
                              </span>
                            </div>
                            <div className="text-emerald-800">
                              مستحق عليه (للمتجر):{' '}
                              <span className="font-mono font-semibold">
                                {formatMoney(ledger.receivableBalance, shop.currency)}
                              </span>
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            title="كشف حساب تفصيلي"
                            onClick={() => setStatementLedger(ledger)}
                            className="p-1.5 rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                          {canSettle && (
                            <button
                              type="button"
                              title={
                                party.type === 'عميل'
                                  ? 'تحصيل دفعة من العميل'
                                  : party.type === 'مورد'
                                    ? 'سداد دفعة للمورد'
                                    : 'تسجيل تحصيل أو سداد'
                              }
                              onClick={() => openSettleModal(ledger)}
                              className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            >
                              <Wallet className="w-4 h-4" />
                            </button>
                          )}
                          {canEditPartyType(party.type) && (
                            <button
                              type="button"
                              title="تعديل البيانات ورصيد أول المدة"
                              onClick={() => openEditModal(party)}
                              className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {permissions.canDelete &&
                            canEditPartyType(party.type) &&
                            (confirmDeleteId === party.id ? (
                              <button
                                type="button"
                                onClick={() => handleDelete(party)}
                                className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                تأكيد الحذف
                              </button>
                            ) : (
                              <button
                                type="button"
                                title="حذف الحساب"
                                onClick={() => setConfirmDeleteId(party.id)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {formOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-slate-900">
                {editingParty ? 'تعديل حساب عميل / مورد' : 'إضافة عميل أو مورد جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form noValidate onSubmit={handleSaveParty} className="p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    النوع
                  </label>
                  <select
                    value={partyType}
                    onChange={(e) => setPartyType(e.target.value as PartyType)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {editablePartyTypes.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    تصنيف الحساب
                  </label>
                  <select
                    value={accountType}
                    onChange={(e) => setAccountType(e.target.value as AccountClassification)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {ACCOUNT_CLASSIFICATIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {partyType === 'عميل ومورد' && (
                <div className="px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-[11px] text-sky-900">
                  سيظهر هذا الاسم في قائمة العملاء بالمبيعات وقائمة الموردين بالمشتريات مع عمل مقاصة تلقائية بين ما له وما عليه.
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  الاسم الكامل
                </label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.PARTY_NAME_MAX}
                  value={name}
                  aria-invalid={Boolean(duplicateNameParty)}
                  onChange={(e) => {
                    setName(e.target.value);
                    setDuplicateNameConfirmedFor('');
                  }}
                  placeholder={
                    partyType === 'عميل'
                      ? getBusinessTypeConfig(shop.businessType).clientPlaceholder
                      : partyType === 'مورد'
                        ? getBusinessTypeConfig(shop.businessType).supplierPlaceholder
                        : getBusinessTypeConfig(shop.businessType).bothPartyPlaceholder
                  }
                  className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                    duplicateNameParty
                      ? 'border-amber-500 bg-amber-50 focus:ring-amber-500'
                      : 'border-slate-200 focus:ring-sky-600'
                  }`}
                />
                {duplicateNameParty && (
                  <p role="alert" className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                    تنبيه: يوجد حساب مسجل بالفعل باسم «{duplicateNameParty.name}» ({duplicateNameParty.type}). عدّل الاسم لتجنب تكرار الحساب وتشتت الرصيد، أو أكّد الحفظ مرة أخرى إذا كان حساباً مختلفاً فعلاً.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    رقم الهاتف
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.PHONE_MAX}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01xxxxxxxxx"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {partyType === 'مورد'
                      ? `رصيد أول المدة للمورد (${shop.currency})`
                      : `رصيد أول المدة لنا (${shop.currency})`}
                  </label>
                  <input
                    type="text" inputMode="decimal"
                    step="0.01"
                    min="0"
                    required
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="العنوان أو مواعيد السداد المتفق عليها..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ الحساب'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {settleLedger && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-bold text-slate-900 text-sm">
                {settleDirection === 'collect' ? 'تحصيل دفعة (وارد)' : 'سداد دفعة (منصرف)'}
              </h3>
              <button
                type="button"
                onClick={() => setSettleLedger(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form noValidate onSubmit={handleSettleSubmit} className="p-5 space-y-4">
              {settleError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {settleError}
                </div>
              )}
              <div className="text-xs text-slate-600 space-y-1.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div>
                  الحساب: <strong className="text-slate-900">{settleLedger.party.name}</strong> (
                  {settleLedger.party.type})
                </div>
                {settleLedger.party.type === 'عميل ومورد' && (
                  <div className="grid grid-cols-1 gap-1 pt-1 border-t border-slate-200/80 text-[11px]">
                    <div className="flex items-center justify-between text-amber-800">
                      <span>مستحق له (على المتجر):</span>
                      <span className="font-mono font-bold tabular-nums">
                        {formatMoney(settleLedger.payableBalance, shop.currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-emerald-800">
                      <span>مستحق عليه (للمتجر):</span>
                      <span className="font-mono font-bold tabular-nums">
                        {formatMoney(settleLedger.receivableBalance, shop.currency)}
                      </span>
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between pt-1 border-t border-slate-200/80">
                  <span>
                    {settleLedger.balanceDirection === 'payable'
                      ? 'صافي مستحق له (على المتجر):'
                      : settleLedger.balanceDirection === 'receivable'
                        ? 'صافي مستحق عليه (للمتجر):'
                        : 'صافي الرصيد (متزن):'}
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      settleLedger.balanceDirection === 'payable'
                        ? 'text-amber-700'
                        : settleLedger.balanceDirection === 'receivable'
                          ? 'text-emerald-700'
                          : 'text-slate-700'
                    }`}
                  >
                    {formatMoney(settleLedger.remainingBalance, shop.currency)}
                  </span>
                </div>
              </div>

              {settleLedger.party.type === 'عميل ومورد' && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => { setSettleDirection('collect'); setSettleOverConfirmedKey(''); }}
                    className={`py-2 px-2.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                      settleDirection === 'collect'
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    تحصيل منه (وارد)
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSettleDirection('pay'); setSettleOverConfirmedKey(''); }}
                    className={`py-2 px-2.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                      settleDirection === 'pay'
                        ? 'bg-amber-700 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    سداد له (منصرف)
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  المبلغ ({shop.currency})
                </label>
                <input
                  type="text" inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  required
                  value={settleAmount}
                  aria-invalid={Boolean(settleError)}
                  onChange={(e) => {
                    setSettleAmount(e.target.value);
                    setSettleOverConfirmedKey('');
                    if (settleError) setSettleError(null);
                  }}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                />
                {(() => {
                  const entered = parseNumberInput(settleAmount);
                  const cap = settleCapFor(settleLedger, settleDirection);
                  if (!Number.isFinite(entered) || entered <= cap + 0.001) return null;
                  return (
                    <p role="alert" className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                      تنبيه: المبلغ المدخل ({formatMoney(entered, shop.currency)}) يتجاوز المستحق على هذا الحساب ({formatMoney(cap, shop.currency)}) بمقدار {formatMoney(entered - cap, shop.currency)}؛ سيُطلب تأكيدك قبل تسجيله كدفعة مقدمة.
                    </p>
                  );
                })()}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  طريقة الدفع
                </label>
                <select
                  value={settlePaymentMethod}
                  onChange={(e) => setSettlePaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {PAYMENT_METHODS.filter((m) => m !== 'آجل').map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  التاريخ
                </label>
                <input
                  type="date"
                  required
                  max={todayDateStr()}
                  value={settleDate}
                  onChange={(e) => setSettleDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={settleNotes}
                  onChange={(e) => setSettleNotes(e.target.value)}
                  placeholder="دفعة تسوية من رصيد الحساب..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSettleLedger(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'جارٍ التسجيل...' : 'تأكيد التسجيل بالخزينة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {statementLedger && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto print-modal-overlay"
          dir="rtl"
        >
          <div ref={statementPrintRef} className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden my-auto print-only">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 no-print">
              <h3 className="font-display font-bold text-slate-900 text-sm">
                كشف حساب تفصيلي — {statementLedger.party.name} ({statementLedger.party.type})
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const outcome = await sharePrintablePdf(statementPrintRef.current, {
                      title: `كشف حساب ${statementLedger.party.name}`,
                      subtitle: `${statementLedger.party.type}${statementLedger.party.phone ? ` · ${statementLedger.party.phone}` : ''}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      shopAddress: shop.address,
                      paperMode: 'a4',
                      fileName: `كشف-حساب-${statementLedger.party.name}-${todayDateStr()}`,
                      text: statementText,
                    });
                    if (outcome === 'downloaded') {
                      setStmtPrintHint('تم تنزيل كشف الحساب PDF بنفس شكل الطباعة. أرفقه في واتساب من التنزيلات.');
                    } else if (outcome === 'failed') {
                      openWhatsAppText(statementText, statementLedger.party.phone);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                  title="إرسال كشف الحساب ملف PDF بنفس شكل الطباعة عبر واتساب"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>واتساب PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyStatement}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
                >
                  {copiedStatement ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-600" />
                  )}
                  <span>{copiedStatement ? 'تم النسخ' : 'نسخ'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStmtPrintHint(null);
                    printReportElement(statementPrintRef.current, {
                      title: `كشف حساب ${statementLedger.party.name}`,
                      subtitle: `${statementLedger.party.type}${statementLedger.party.phone ? ` · ${statementLedger.party.phone}` : ''}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      shopAddress: shop.address,
                      paperMode: 'a4',
                      fileName: `كشف-حساب-${statementLedger.party.name}-${todayDateStr()}`,
                      onPrintFallbackNeeded: () => {
                        setStmtPrintHint(
                          'تعذّرت الطباعة المباشرة داخل نافذة المعاينة. اضغط زر «PDF / ملف» لتحميل الكشف جاهزًا للطباعة.',
                        );
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ok = downloadPrintableHtml(statementPrintRef.current, {
                      title: `كشف حساب ${statementLedger.party.name}`,
                      subtitle: `${statementLedger.party.type}${statementLedger.party.phone ? ` · ${statementLedger.party.phone}` : ''}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      shopAddress: shop.address,
                      paperMode: 'a4',
                      fileName: `كشف-حساب-${statementLedger.party.name}-${todayDateStr()}`,
                    });
                    if (ok) {
                      setStmtPrintHint('تم تحميل ملف كشف الحساب الجاهز للطباعة من التنزيلات.');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold cursor-pointer"
                  title="تحميل كشف الحساب كملف جاهز للطباعة أو الحفظ كـ PDF"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF / ملف</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStmtPrintHint(null);
                    setStatementLedger(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {stmtPrintHint && (
              <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 no-print">
                {stmtPrintHint}
              </div>
            )}

            <div className="p-5 space-y-4 text-xs">
              <div className="hidden print:block border-b-2 border-slate-800 pb-3">
                <h2 className="font-display font-bold text-base text-slate-900">
                  {shop.shopName} — كشف حساب {statementLedger.party.type}: {statementLedger.party.name}
                </h2>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {statementLedger.party.phone ? `الهاتف: ${statementLedger.party.phone} · ` : ''}
                  {statementLedger.party.accountType}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <div>
                  <div className="text-slate-500">رصيد أول المدة</div>
                  <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                    {formatMoney(statementLedger.party.openingBalance, shop.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">تعاملات نقدية</div>
                  <div className="font-mono font-bold text-emerald-700 mt-0.5 tabular-nums">
                    {formatMoney(statementLedger.cashVolume, shop.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">تعاملات آجلة</div>
                  <div className="font-mono font-bold text-amber-700 mt-0.5 tabular-nums">
                    {formatMoney(statementLedger.creditVolume, shop.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">
                    {statementLedger.balanceDirection === 'payable'
                      ? 'صافي مستحق له'
                      : statementLedger.balanceDirection === 'receivable'
                        ? 'صافي مستحق لنا'
                        : 'صافي الرصيد'}
                  </div>
                  <div
                    className={`font-mono font-bold mt-0.5 tabular-nums ${
                      statementLedger.balanceDirection === 'payable'
                        ? 'text-amber-700'
                        : statementLedger.balanceDirection === 'receivable'
                          ? 'text-emerald-700'
                          : 'text-sky-700'
                    }`}
                  >
                    {formatMoney(statementLedger.remainingBalance, shop.currency)}
                  </div>
                </div>
              </div>

              {statementLedger.party.type === 'عميل ومورد' && (
                <div className="space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-between gap-2">
                      <span className="font-semibold text-amber-900">مستحق له (على المتجر)</span>
                      <strong className="font-mono text-sm tabular-nums text-amber-900">
                        {formatMoney(statementLedger.payableBalance, shop.currency)}
                      </strong>
                    </div>
                    <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-900">مستحق عليه (للمتجر)</span>
                      <strong className="font-mono text-sm tabular-nums text-emerald-900">
                        {formatMoney(statementLedger.receivableBalance, shop.currency)}
                      </strong>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
                      <span className="text-slate-600">إجمالي المبيعات له</span>
                      <strong className="font-mono tabular-nums text-slate-900">
                        {formatMoney(statementLedger.salesVolume, shop.currency)}
                      </strong>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
                      <span className="text-slate-600">إجمالي المشتريات منه</span>
                      <strong className="font-mono tabular-nums text-slate-900">
                        {formatMoney(statementLedger.purchasesVolume, shop.currency)}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="font-bold text-slate-900">
                  سجل الفواتير والدفعات ({statementLedger.invoicesCount} فاتورة ·{' '}
                  {statementLedger.matchingSettlements.length} دفعة مباشرة)
                </div>

                <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg print:max-h-none print:overflow-visible">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-3 text-right font-semibold">التاريخ</th>
                        <th className="py-2 px-3 text-right font-semibold">المرجع / الأصناف</th>
                        <th className="py-2 px-3 text-right font-semibold">النوع</th>
                        <th className="py-2 px-3 text-left font-semibold">الإجمالي</th>
                        <th className="py-2 px-3 text-left font-semibold">المدفوع / المحصّل</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {statementLedger.party.openingBalance > 0 && (
                        <tr>
                          <td className="py-2 px-3 tabular-nums text-slate-500">—</td>
                          <td className="py-2 px-3 font-semibold text-slate-900">
                            رصيد أول المدة
                          </td>
                          <td className="py-2 px-3 text-slate-600">افتتاحي</td>
                          <td className="py-2 px-3 text-left font-mono tabular-nums font-bold">
                            {formatMoney(statementLedger.party.openingBalance, shop.currency)}
                          </td>
                          <td className="py-2 px-3 text-left font-mono tabular-nums text-slate-400">
                            —
                          </td>
                        </tr>
                      )}

                      {combinedStatementRows.map((row) => (
                        <tr key={row.id} className={row.rowClass}>
                          <td className="py-2 px-3 tabular-nums text-slate-600 align-top whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="py-2 px-3 align-top space-y-0.5">
                            <div className="font-semibold text-slate-900">{row.ref}</div>
                            {row.itemsText && (
                              <div className="text-[11px] text-slate-600">{row.itemsText}</div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-slate-600 align-top whitespace-nowrap">
                            {row.kind} · {row.method}
                          </td>
                          <td className="py-2 px-3 text-left font-mono tabular-nums font-bold align-top whitespace-nowrap">
                            {row.total !== null ? formatMoney(row.total, row.currency) : '—'}
                          </td>
                          <td className="py-2 px-3 text-left font-mono tabular-nums text-emerald-700 font-semibold align-top whitespace-nowrap">
                            {formatMoney(row.paid, row.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
