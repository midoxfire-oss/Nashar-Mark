import { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { hashStaffPin, isValidPinFormat, verifyStaffPin } from '../lib/staffAuth';
import { saveStaffUser } from '../services/shopService';
import type { StaffUser } from '../types/shop';

// Self-service PIN change for the signed-in staff member (manager or
// cashier): current PIN required, new PIN confirmed twice. Manager
// reset for other staff stays in StaffManagementModal.
export function ChangePinModal({
  uid,
  staff,
  onChanged,
  onClose,
}: {
  uid: string;
  staff: StaffUser;
  onChanged?: () => void;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isValidPinFormat(next)) return setError('رمز PIN الجديد يجب أن يتكون من 4 إلى 12 رقماً.');
    if (next !== confirm) return setError('تأكيد رمز PIN الجديد غير مطابق.');
    if (next === current) return setError('رمز PIN الجديد نفس الحالي، اختر رمزاً مختلفاً.');
    setBusy(true);
    try {
      const ok = await verifyStaffPin(uid, current, staff.pinHash);
      if (!ok) return setError('رمز PIN الحالي غير صحيح.');
      const pinHash = await hashStaffPin(uid, next);
      await saveStaffUser(uid, {
        id: staff.id, name: staff.name, role: staff.role, pinHash, hasPin: true,
        active: staff.active, isOwnerAdmin: staff.isOwnerAdmin, permissions: staff.permissions,
      });
      setDone(true);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير رمز PIN.');
    } finally {
      setCurrent(''); setNext(''); setConfirm(''); setBusy(false);
    }
  }

  const field = (label: string, value: string, set: (v: string) => void) => (
    <div>
      <label className="block text-xs font-semibold text-slate-700 mb-1">{label}</label>
      <input type="password" inputMode="numeric" autoComplete="new-password" dir="ltr"
        value={value} onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, 12))}
        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 no-print" dir="rtl">
      <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-sm flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-700" /> تغيير رمز PIN بتاعي ({staff.name})
          </h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="p-1 cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        {done ? (
          <>
            <p className="text-xs text-emerald-700 font-semibold">تم تغيير رمز PIN بنجاح. استخدم الرمز الجديد في الدخول الجاي.</p>
            <button type="button" onClick={onClose} className="w-full py-2 rounded-lg bg-sky-700 text-white text-xs font-bold cursor-pointer">تمام</button>
          </>
        ) : (
          <form onSubmit={submit} autoComplete="off" className="space-y-3">
            {field('رمز PIN الحالي *', current, setCurrent)}
            {field('رمز PIN الجديد * (4 أرقام على الأقل)', next, setNext)}
            {field('تأكيد رمز PIN الجديد *', confirm, setConfirm)}
            {error && <p className="text-xs text-rose-700 font-semibold">{error}</p>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold cursor-pointer">إلغاء</button>
              <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50">حفظ الرمز الجديد</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
