import { useState } from 'react';
import { AlertTriangle, KeyRound, ShieldAlert, X } from 'lucide-react';
import { isManagerStaff, verifyAnyManagerPin } from '../lib/staffAuth';
import { SCHEMA_LIMITS, type StaffUser } from '../types/shop';

interface ManagerOverrideModalProps {
  uid: string;
  staff: StaffUser[];
  reasons: string[];
  title?: string;
  onApproved: (result: { reason: string; approvedByName: string; approvedById: string }) => void;
  onCancel: () => void;
}

export function ManagerOverrideModal({
  uid,
  staff,
  reasons,
  title = 'مطلوب موافقة المدير لتجاوز السعر أو الخصم',
  onApproved,
  onCancel,
}: ManagerOverrideModalProps) {
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const hasManagerWithPin = staff.some((u) => isManagerStaff(u) && u.hasPin && u.pinHash);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const cleanReason = reason.trim();
    const cleanPin = pin.trim();
    if (!cleanReason || cleanReason.length < 3) {
      setErrorMsg('يرجى كتابة سبب واضح للتجاوز (3 أحرف على الأقل).');
      return;
    }
    if (!hasManagerWithPin) {
      setErrorMsg('لا يوجد حساب مدير مضبوط برمز PIN. يرجى تعيين رمز المدير من إدارة المستخدمين أولاً.');
      return;
    }
    if (!cleanPin) {
      setErrorMsg('يرجى إدخال رمز المدير (PIN).');
      return;
    }

    setChecking(true);
    try {
      const manager = await verifyAnyManagerPin(uid, cleanPin, staff);
      if (!manager) {
        setErrorMsg('رمز المدير غير صحيح أو لا يملك صلاحية الموافقة.');
        return;
      }
      onApproved({
        reason: cleanReason.slice(0, SCHEMA_LIMITS.OVERRIDE_REASON_MAX),
        approvedByName: manager.name,
        approvedById: manager.id,
      });
    } catch {
      setErrorMsg('تعذر التحقق من رمز المدير. حاول مرة أخرى.');
    } finally {
      setPin('');
      setChecking(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/65 flex items-center justify-center p-4 no-print"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-amber-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <h3 className="font-display font-bold text-sm text-slate-900">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form noValidate onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-1.5 text-xs text-amber-950">
            <div className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>أسباب طلب الموافقة:</span>
            </div>
            <ul className="list-disc list-inside space-y-0.5 text-[11px] leading-relaxed">
              {reasons.map((r, idx) => (
                <li key={idx}>{r}</li>
              ))}
            </ul>
          </div>

          {!hasManagerWithPin && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              لا يوجد مدير لديه رمز PIN حالياً. يجب تعيين رمز PIN للمدير الرئيسي من شاشة المستخدمين لإتمام التجاوزات.
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              سبب التجاوز <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              maxLength={SCHEMA_LIMITS.OVERRIDE_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: عرض خاص لعميل دائم / تعويض عن تأخير"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
              <KeyRound className="w-3.5 h-3.5 text-slate-500" />
              <span>رمز المدير (PIN) <span className="text-red-600">*</span></span>
            </label>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              required
              minLength={4}
              maxLength={12}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
              placeholder="أدخل رمز المدير"
              dir="ltr"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 tracking-widest text-center"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              سيتم تسجيل هذا التجاوز واسم المدير الموافق في سجل التدقيق.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={checking || !hasManagerWithPin}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {checking ? 'جارٍ التحقق...' : 'اعتماد وحفظ الفاتورة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
