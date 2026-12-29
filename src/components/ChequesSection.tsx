import { useMemo, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, Landmark, Plus, X } from 'lucide-react';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from './BranchTargetBanner';
import { BRANCH_CHANGED_ERROR_MESSAGE, MAIN_BRANCH_ID } from '../lib/branches';
import { chequeDueState, voucherLabel } from '../lib/cheques';
import { formatMoney, roundMoney, todayDateStr } from '../lib/format';
import { compressChequePhotoFile } from '../lib/itemImages';
import { createCheque, setChequeStatus } from '../services/shopService';
import type {
  ChequeDirection,
  ChequeRecord,
  PartyAccount,
  ShopProfile,
} from '../types/shop';

function arabicErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && /[؀-ۿ]/.test(err.message) ? err.message : fallback;
}

type ChequeFilter = 'all' | 'pending' | 'overdue' | 'upcoming' | 'cleared' | 'bounced' | 'cancelled';

const FILTERS: { key: ChequeFilter; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'pending', label: 'قيد التحصيل' },
  { key: 'overdue', label: 'متأخرة' },
  { key: 'upcoming', label: 'قريبة الاستحقاق' },
  { key: 'cleared', label: 'تم تحصيلها' },
  { key: 'bounced', label: 'مرتدة' },
  { key: 'cancelled', label: 'ملغاة' },
];

const inputClass =
  'w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600';
const labelClass = 'block text-xs font-semibold text-slate-700 mb-1.5';

export function ChequesSection({
  uid,
  shop,
  cheques,
  parties,
  canEdit,
  branchContext,
}: {
  uid: string;
  shop: ShopProfile;
  cheques: ChequeRecord[];
  parties: PartyAccount[];
  canEdit: boolean;
  branchContext?: BranchWriteContext;
}) {
  const today = todayDateStr();
  const [filter, setFilter] = useState<ChequeFilter>('pending');
  const [directionFilter, setDirectionFilter] = useState<'all' | ChequeDirection>('all');
  const [direction, setDirection] = useState<ChequeDirection>('وارد');
  const [amount, setAmount] = useState('');
  const [bankName, setBankName] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [partyId, setPartyId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [issueDate, setIssueDate] = useState(today);
  const [dueDate, setDueDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [confirmAction, setConfirmAction] = useState<{ id: string; action: 'clear' | 'bounce' | 'cancel' } | null>(null);
  const [viewPhoto, setViewPhoto] = useState<ChequeRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [branchId, setBranchId] = useState(branchContext?.selectedBranchId || MAIN_BRANCH_ID);
  const [branchConfirmed, setBranchConfirmed] = useState(false);

  const partyOptions = useMemo(
    () =>
      parties.filter((p) =>
        direction === 'وارد'
          ? p.type === 'عميل' || p.type === 'عميل ومورد'
          : p.type === 'مورد' || p.type === 'عميل ومورد',
      ),
    [parties, direction],
  );

  const pending = useMemo(() => cheques.filter((c) => c.status === 'قيد التحصيل'), [cheques]);
  const overdue = pending.filter((c) => chequeDueState(c, today).state === 'overdue');
  const dueSoon = pending.filter((c) => {
    const s = chequeDueState(c, today).state;
    return s === 'due-today' || s === 'upcoming';
  });
  const pendingTotals = useMemo(() => {
    const totals = new Map<string, { incoming: number; outgoing: number }>();
    for (const c of pending) {
      const key = c.currency || shop.currency;
      const entry = totals.get(key) || { incoming: 0, outgoing: 0 };
      if (c.direction === 'وارد') entry.incoming = roundMoney(entry.incoming + c.amount);
      else entry.outgoing = roundMoney(entry.outgoing + c.amount);
      totals.set(key, entry);
    }
    return [...totals.entries()];
  }, [pending, shop.currency]);

  const visible = useMemo(() => {
    return cheques
      .filter((c) => directionFilter === 'all' || c.direction === directionFilter)
      .filter((c) => {
        const due = chequeDueState(c, today).state;
        switch (filter) {
          case 'pending': return c.status === 'قيد التحصيل';
          case 'overdue': return due === 'overdue';
          case 'upcoming': return due === 'due-today' || due === 'upcoming';
          case 'cleared': return c.status === 'تم التحصيل';
          case 'bounced': return c.status === 'مرتد';
          case 'cancelled': return c.status === 'ملغي';
          default: return true;
        }
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.voucherNumber.localeCompare(a.voucherNumber));
  }, [cheques, filter, directionFilter, today]);

  async function handlePhoto(file: File | undefined) {
    if (!file) return;
    setErrorMsg(null);
    try {
      setPhotoUrl(await compressChequePhotoFile(file));
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر قراءة صورة الشيك.'));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) {
      setErrorMsg('ليس لديك صلاحية تسجيل الشيكات.');
      return;
    }
    const branchState = evaluateLockedBranch(branchContext, branchId);
    if (!branchState.valid) {
      setErrorMsg(branchState.errorMessage);
      return;
    }
    if (branchState.changed && !branchConfirmed) {
      setErrorMsg(BRANCH_CHANGED_ERROR_MESSAGE);
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const selectedParty = parties.find((p) => p.id === partyId);
      const created = await createCheque(uid, {
        direction,
        amount: Number(amount),
        currency: shop.currency,
        bankName,
        chequeNumber,
        partyId: selectedParty?.id,
        partyName: selectedParty?.name || partyName,
        issueDate,
        dueDate,
        notes,
        photoUrl,
        branchId,
      });
      setSuccessMsg(
        `تم تسجيل الشيك ${direction} بـ${voucherLabel(direction)} ${created.voucherNumber} (قيد التحصيل، يستحق ${created.dueDate}). لن يدخل البنك إلا عند تأكيد التحصيل.`,
      );
      setAmount('');
      setChequeNumber('');
      setNotes('');
      setPhotoUrl('');
      setFilter('pending');
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر تسجيل الشيك. يرجى المحاولة مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAction(cheque: ChequeRecord, action: 'clear' | 'bounce' | 'cancel') {
    if (!canEdit) return;
    if (confirmAction?.id !== cheque.id || confirmAction.action !== action) {
      setConfirmAction({ id: cheque.id, action });
      return;
    }
    setConfirmAction(null);
    setBusyId(cheque.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await setChequeStatus(uid, cheque.id, action);
      setSuccessMsg(
        action === 'clear'
          ? `تم تحصيل الشيك ${updated.voucherNumber} في البنك وتسجيل حركة بنكية واحدة.`
          : action === 'bounce'
            ? cheque.status === 'تم التحصيل'
              ? `تم تسجيل ارتجاع الشيك ${updated.voucherNumber} بعد ${cheque.direction === 'وارد' ? 'التحصيل' : 'الصرف'} وعكس حركة البنك.`
              : `تم تسجيل الشيك ${updated.voucherNumber} مرتداً.`
            : `تم إلغاء الشيك ${updated.voucherNumber}.`,
      );
    } catch (err) {
      setErrorMsg(arabicErrorMessage(err, 'تعذر تنفيذ العملية على الشيك.'));
    } finally {
      setBusyId('');
    }
  }

  const statusBadge = (c: ChequeRecord) => {
    const due = chequeDueState(c, today);
    if (c.status === 'قيد التحصيل' && due.state === 'overdue')
      return <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[11px] font-bold">متأخر {Math.abs(due.daysUntilDue)} يوم</span>;
    if (c.status === 'قيد التحصيل' && due.state === 'due-today')
      return <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">يستحق اليوم</span>;
    if (c.status === 'قيد التحصيل' && due.state === 'upcoming')
      return <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 text-[11px] font-bold">يستحق بعد {due.daysUntilDue} يوم</span>;
    const styles: Record<ChequeRecord['status'], string> = {
      'قيد التحصيل': 'bg-sky-100 text-sky-800',
      'تم التحصيل': 'bg-emerald-100 text-emerald-800',
      مرتد: 'bg-red-100 text-red-800',
      ملغي: 'bg-slate-200 text-slate-600',
    };
    return <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${styles[c.status]}`}>{c.status}</span>;
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
        <Landmark className="w-4 h-4 text-sky-700" />
        <h3 className="font-display font-bold text-slate-900 text-sm">
          الشيكات وسندات القبض والدفع
        </h3>
      </div>

      {(overdue.length > 0 || dueSoon.length > 0) && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {overdue.length > 0 && <>يوجد {overdue.length} شيك متأخر عن الاستحقاق. </>}
            {dueSoon.length > 0 && <>ويوجد {dueSoon.length} شيك يستحق اليوم أو خلال 7 أيام.</>}
          </span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{errorMsg}</div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{successMsg}</div>
      )}

      <div className="text-xs text-slate-600 space-y-1">
        <div>
          الشيك قيد التحصيل لا يدخل الخزينة ولا البنك ولا يغيّر رصيد العميل/المورد؛ عند تأكيد
          التحصيل تُسجَّل حركة بنكية واحدة فقط.
        </div>
        {pendingTotals.map(([currency, t]) => (
          <div key={currency} className="font-semibold text-slate-800">
            قيد التحصيل ({currency}): وارد {formatMoney(t.incoming, currency)} · صادر{' '}
            {formatMoney(t.outgoing, currency)}
          </div>
        ))}
      </div>

      {canEdit && (
        <form noValidate onSubmit={handleSubmit} className="space-y-3 border border-slate-100 rounded-xl p-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => { setDirection('وارد'); setPartyId(''); }}
              className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${direction === 'وارد' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}`}
            >
              شيك وارد من عميل (سند قبض)
            </button>
            <button
              type="button"
              onClick={() => { setDirection('صادر'); setPartyId(''); }}
              className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${direction === 'صادر' ? 'bg-white text-red-700 shadow-sm' : 'text-slate-600'}`}
            >
              شيك صادر لمورد (سند دفع)
            </button>
          </div>

          <BranchTargetBanner
            branchContext={branchContext}
            lockedBranchId={branchId}
            compact
            onKeepOriginalBranch={() => { setBranchConfirmed(true); setErrorMsg(null); }}
            onConfirmSwitchBranch={(nextId) => { setBranchId(nextId); setBranchConfirmed(false); setErrorMsg(null); }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>{direction === 'وارد' ? 'العميل' : 'المورد'} (من الحسابات)</label>
              <select value={partyId} onChange={(e) => setPartyId(e.target.value)} className={inputClass}>
                <option value="">— اسم حر بدون حساب —</option>
                {partyOptions.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            {!partyId && (
              <div>
                <label className={labelClass}>اسم {direction === 'وارد' ? 'العميل' : 'المورد'}</label>
                <input value={partyName} onChange={(e) => setPartyName(e.target.value)} className={inputClass} />
              </div>
            )}
            <div>
              <label className={labelClass}>المبلغ ({shop.currency})</label>
              <input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>البنك / الحساب البنكي</label>
              <input value={bankName} onChange={(e) => setBankName(e.target.value)} className={inputClass} placeholder="مثال: البنك الأهلي — حساب المحل" />
            </div>
            <div>
              <label className={labelClass}>رقم الشيك</label>
              <input value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>تاريخ الإصدار</label>
              <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>تاريخ الاستحقاق (للشيك المؤجل)</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>ملاحظات</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>صورة الشيك (اختياري)</label>
              <label className="flex items-center gap-2 px-3 py-2 text-sm border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
                <Camera className="w-4 h-4 text-sky-700" />
                {photoUrl ? 'تم إرفاق الصورة — اضغط للتغيير' : 'تصوير / اختيار صورة الشيك'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => void handlePhoto(e.target.files?.[0])}
                />
              </label>
              {photoUrl && (
                <div className="mt-2 flex items-center gap-2">
                  <img src={photoUrl} alt="صورة الشيك" className="h-14 rounded-lg border border-slate-200 object-cover" />
                  <button type="button" onClick={() => setPhotoUrl('')} className="text-xs text-red-700 font-semibold cursor-pointer">
                    إزالة الصورة
                  </button>
                </div>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold disabled:opacity-60 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {submitting ? 'جارٍ التسجيل…' : `تسجيل الشيك وإصدار ${voucherLabel(direction)}`}
          </button>
        </form>
      )}

      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${filter === f.key ? 'bg-sky-700 text-white' : 'bg-slate-100 text-slate-700'}`}
          >
            {f.label}
          </button>
        ))}
        <select
          value={directionFilter}
          onChange={(e) => setDirectionFilter(e.target.value as 'all' | ChequeDirection)}
          className="px-2 py-1.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700"
          aria-label="تصفية وارد/صادر"
        >
          <option value="all">وارد وصادر</option>
          <option value="وارد">وارد فقط</option>
          <option value="صادر">صادر فقط</option>
        </select>
      </div>

      {visible.length === 0 ? (
        <div className="text-sm text-slate-500 text-center py-6">لا توجد شيكات في هذا التصنيف.</div>
      ) : (
        <div className="space-y-2">
          {visible.map((c) => (
            <div key={c.id} className="border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-3">
              {c.photoUrl && (
                <button type="button" onClick={() => setViewPhoto(c)} className="shrink-0 cursor-pointer" aria-label="عرض صورة الشيك">
                  <img src={c.photoUrl} alt="صورة الشيك" className="h-14 w-20 rounded-lg border border-slate-200 object-cover" />
                </button>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">
                    {voucherLabel(c.direction)} {c.voucherNumber}
                  </span>
                  <span className={`text-xs font-bold ${c.direction === 'وارد' ? 'text-emerald-700' : 'text-red-700'}`}>
                    شيك {c.direction} · {formatMoney(c.amount, c.currency || shop.currency)}
                  </span>
                  {statusBadge(c)}
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  {c.direction === 'وارد' ? 'من' : 'إلى'} {c.partyName} · شيك رقم {c.chequeNumber} · {c.bankName}
                </div>
                <div className="text-xs text-slate-500">
                  إصدار {c.issueDate} · استحقاق {c.dueDate}
                  {c.clearedDate ? ` · تم التحصيل ${c.clearedDate}` : ''}
                  {c.notes ? ` · ${c.notes}` : ''}
                </div>
              </div>
              {canEdit && c.status !== 'مرتد' && c.status !== 'ملغي' && (
                <div className="flex flex-wrap gap-1.5 shrink-0">
                  {c.status === 'قيد التحصيل' && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void handleAction(c, 'clear')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                      >
                        {confirmAction?.id === c.id && confirmAction.action === 'clear'
                          ? 'تأكيد التحصيل في البنك؟'
                          : 'تم التحصيل'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void handleAction(c, 'cancel')}
                        className="px-3 py-1.5 rounded-lg bg-slate-200 text-slate-700 text-xs font-bold disabled:opacity-60 cursor-pointer"
                      >
                        {confirmAction?.id === c.id && confirmAction.action === 'cancel' ? 'تأكيد الإلغاء؟' : 'إلغاء'}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void handleAction(c, 'bounce')}
                    className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                  >
                    {confirmAction?.id === c.id && confirmAction.action === 'bounce'
                      ? c.status === 'تم التحصيل'
                        ? c.direction === 'وارد'
                          ? 'تأكيد الارتجاع بعد التحصيل وعكس البنك؟'
                          : 'تأكيد الارتجاع بعد الصرف وعكس البنك؟'
                        : 'تأكيد الارتداد؟'
                      : c.status === 'تم التحصيل'
                        ? c.direction === 'وارد'
                          ? 'ارتجاع بعد التحصيل'
                          : 'ارتجاع بعد الصرف'
                        : 'مرتد'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {viewPhoto?.photoUrl && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-label="صورة الشيك">
          <div className="bg-white rounded-xl p-4 max-w-2xl w-full space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-bold text-sm">
                صورة الشيك — {voucherLabel(viewPhoto.direction)} {viewPhoto.voucherNumber} · {viewPhoto.partyName}
              </div>
              <button type="button" onClick={() => setViewPhoto(null)} className="p-1 cursor-pointer" aria-label="إغلاق">
                <X className="w-5 h-5" />
              </button>
            </div>
            <img src={viewPhoto.photoUrl} alt="صورة الشيك" className="w-full rounded-lg border border-slate-200" />
            <div className="text-xs text-slate-600 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              {formatMoney(viewPhoto.amount, viewPhoto.currency || shop.currency)} · استحقاق {viewPhoto.dueDate} · {viewPhoto.status}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
