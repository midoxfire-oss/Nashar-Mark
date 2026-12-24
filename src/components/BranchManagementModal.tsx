import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit3,
  Mail,
  Plus,
  Power,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import {
  canCreateAnotherBranch,
  formatBranchLimitLabel,
  MAIN_BRANCH_DEFAULT_NAME,
} from '../lib/branches';
import { saveBranch, toggleBranchActive, unlinkBranchEmail } from '../services/branchService';
import type { Branch } from '../types/shop';

interface BranchManagementModalProps {
  ownerId: string;
  ownerEmail?: string | null;
  branches: Branch[];
  maxBranches: number | null;
  readOnly?: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

interface BranchFormState {
  id?: string;
  name: string;
  code: string;
  phone: string;
  address: string;
  linkedEmail: string;
  isMain?: boolean;
  active: boolean;
}

const EMPTY_FORM: BranchFormState = {
  name: '',
  code: '',
  phone: '',
  address: '',
  linkedEmail: '',
  active: true,
};

export function BranchManagementModal({
  ownerId,
  ownerEmail,
  branches,
  maxBranches,
  readOnly = false,
  onClose,
  onNotify,
}: BranchManagementModalProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<BranchFormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const canAdd = canCreateAnotherBranch(branches.length, maxBranches);
  const usageLabel =
    maxBranches === null ? `${branches.length} / غير محدود` : `${branches.length} / ${maxBranches}`;

  function openNewForm() {
    setError(null);
    setSuccess(null);
    if (!canAdd) {
      setError(
        `وصلت للحد الأقصى للفروع المتاحة في ترخيصك (${formatBranchLimitLabel(maxBranches)}). يرجى ترقية الترخيص لإضافة فرع جديد.`,
      );
      return;
    }
    setForm(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEditForm(branch: Branch) {
    setError(null);
    setSuccess(null);
    setForm({
      id: branch.id,
      name: branch.name,
      code: branch.code || '',
      phone: branch.phone || '',
      address: branch.address || '',
      linkedEmail: branch.linkedEmail || '',
      isMain: branch.isMain,
      active: branch.active !== false,
    });
    setFormOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      await saveBranch({
        ownerId,
        ownerEmail,
        existingBranches: branches,
        maxBranches,
        input: {
          id: form.id,
          name: form.name,
          code: form.code,
          phone: form.phone,
          address: form.address,
          linkedEmail: form.linkedEmail,
          active: form.active,
          isMain: form.isMain,
        },
      });
      const msg = form.id ? 'تم تحديث بيانات الفرع بنجاح.' : 'تمت إضافة الفرع بنجاح.';
      setSuccess(msg);
      onNotify?.(msg);
      setFormOpen(false);
      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الفرع.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(branch: Branch) {
    if (readOnly || branch.isMain) return;
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const nextActive = !branch.active;
      await toggleBranchActive({ ownerId, branch, active: nextActive });
      const msg = nextActive
        ? `تم تفعيل فرع «${branch.name}».`
        : `تم تعطيل فرع «${branch.name}» وإيقاف وصول البريد المرتبط به فوراً.`;
      setSuccess(msg);
      onNotify?.(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير حالة الفرع.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlink(branch: Branch) {
    if (readOnly || !branch.linkedEmail) return;
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      await unlinkBranchEmail({ ownerId, branch });
      const msg = `تم فك ربط البريد عن فرع «${branch.name}» وإيقاف صلاحية دخوله فوراً.`;
      setSuccess(msg);
      onNotify?.(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فك ربط البريد الإلكتروني.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="إدارة الفروع"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-700 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-base text-slate-900 truncate">
                إدارة الفروع وحسابات Google المرتبطة
              </h2>
              <p className="text-xs text-slate-600 truncate">
                الكتالوج والأسعار موحّدة لكل الفروع، والمخزون والمبيعات والخزينة منفصلة لكل فرع.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Limit summary bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-sky-50 border border-sky-200">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-900">
                <ShieldCheck className="w-4 h-4 text-sky-700" />
                <span>الحد المسموح به في الترخيص: {formatBranchLimitLabel(maxBranches)}</span>
              </div>
              <p className="text-[11px] text-sky-800">
                الفروع الحالية: <strong className="tabular-nums">{usageLabel}</strong>
                {ownerEmail ? ` · حساب المدير الرئيسي: ${ownerEmail}` : ''}
              </p>
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={openNewForm}
                disabled={busy}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                  canAdd
                    ? 'bg-sky-700 hover:bg-sky-800 text-white'
                    : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                }`}
              >
                <Plus className="w-4 h-4" />
                <span>إضافة فرع جديد</span>
              </button>
            )}
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          {/* Create / Edit form */}
          {formOpen && !readOnly && (
            <form
              onSubmit={handleSubmit}
              className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {form.id ? 'تعديل بيانات الفرع' : 'إضافة فرع جديد'}
                </h3>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">اسم الفرع *</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="مثال: فرع مدينة نصر"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">رمز مختصر (اختياري)</label>
                  <input
                    type="text"
                    maxLength={20}
                    dir="ltr"
                    value={form.code}
                    onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                    placeholder="NC1"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">هاتف الفرع (اختياري)</label>
                  <input
                    type="text"
                    maxLength={30}
                    dir="ltr"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="01000000000"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">عنوان الفرع (اختياري)</label>
                  <input
                    type="text"
                    maxLength={150}
                    value={form.address}
                    onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                    placeholder="العنوان المختصر"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  بريد Google المرتبط بجهاز الفرع (اختياري)
                </label>
                <input
                  type="email"
                  maxLength={120}
                  dir="ltr"
                  value={form.linkedEmail}
                  onChange={(e) => setForm((f) => ({ ...f, linkedEmail: e.target.value }))}
                  placeholder="branch1@gmail.com"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-slate-500">
                  عند تسجيل دخول جهاز الفرع بهذا البريد، يرى مبيعات ومخزون وخزينة فرعه فقط (ويستطيع عرض كميات المخزون في باقي الفروع دون الأسعار أو المبيعات).
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
                >
                  {busy ? 'جاري الحفظ...' : form.id ? 'حفظ التعديلات' : 'إضافة الفرع'}
                </button>
              </div>
            </form>
          )}

          {/* Branches list */}
          <div className="space-y-2.5">
            {branches.map((branch) => (
              <div
                key={branch.id}
                className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                  branch.active ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-75'
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900">
                      {branch.name || MAIN_BRANCH_DEFAULT_NAME}
                    </span>
                    {branch.isMain && (
                      <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                        رئيسي
                      </span>
                    )}
                    {branch.code && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-mono" dir="ltr">
                        {branch.code}
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        branch.active
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {branch.active ? 'نشط' : 'معطّل'}
                    </span>
                  </div>

                  {/* Linked Google email shown clearly next to branch */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {branch.linkedEmail ? (
                        <span className="font-mono text-slate-800" dir="ltr">
                          {branch.linkedEmail}
                        </span>
                      ) : (
                        <span className="text-slate-400">
                          {branch.isMain
                            ? ownerEmail
                              ? `حساب المدير (${ownerEmail})`
                              : 'حساب المدير الأساسي'
                            : 'غير مربوط ببريد Google بعد'}
                        </span>
                      )}
                    </span>
                    {branch.phone && (
                      <span className="text-[11px] text-slate-500 font-mono" dir="ltr">
                        {branch.phone}
                      </span>
                    )}
                  </div>
                </div>

                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEditForm(branch)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-sky-700" />
                      <span>تعديل</span>
                    </button>
                    {branch.linkedEmail && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUnlink(branch)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-800 cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        <span>فك الربط</span>
                      </button>
                    )}
                    {!branch.isMain && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggle(branch)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                          branch.active
                            ? 'border-red-200 bg-red-50 hover:bg-red-100 text-red-700'
                            : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{branch.active ? 'تعطيل' : 'تفعيل'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
            <strong>ملاحظة للمدير:</strong> يمكنك التبديل بين كل الفروع من الشريط العلوي باستخدام
            حسابك الأساسي فقط دون الحاجة لتسجيل الخروج أو الدخول بإيميل كل فرع. إيميلات الفروع
            تُستخدم فقط لعزل أجهزة الكاشير بحيث يرى كل فرع عملياته الخاصة فقط.
          </div>
        </div>
      </div>
    </div>
  );
}
