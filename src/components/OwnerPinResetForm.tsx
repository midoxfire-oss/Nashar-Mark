import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { clearPinLockState, hashStaffPin } from '../lib/staffAuth';
import {
  isOwnerLicenseProof,
  pickResetManager,
  validateNewManagerPin,
} from '../lib/ownerPinReset';
import { verifyLicensePassword } from '../services/licenseService';
import type { StaffUser } from '../types/shop';

interface Props {
  uid: string;
  staff: StaffUser[];
  /** Persist the reset hash (rebound to current workspace) + audit. */
  onReset: (manager: StaffUser, pinHash: string) => Promise<void>;
  onDone?: (manager: StaffUser) => void;
}

/**
 * Definitive recovery when a restored manager PIN no longer verifies:
 * the owner proves identity with the full-version owner password
 * (verified server-side, rate-limited there; customer codes rejected),
 * then sets a new manager PIN bound to the current workspace.
 */
export function OwnerPinResetForm({ uid, staff, onReset, onDone }: Props) {
  const [open, setOpen] = useState(false);
  const [ownerPassword, setOwnerPassword] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const manager = pickResetManager(staff);

  if (!manager) return null;
  if (done) {
    return (
      <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
        تم تعيين رمز مدير جديد بنجاح. ادخل الآن برمز المدير الجديد مرة واحدة.
      </div>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full px-4 py-2.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold hover:bg-amber-100 cursor-pointer"
      >
        نسيت رمز المدير؟ إعادة تعيينه بكلمة مرور المالك
      </button>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manager) return;
    const pinError = validateNewManagerPin(newPin, confirmPin);
    if (pinError) { setError(pinError); return; }
    if (!ownerPassword.trim()) { setError('يرجى إدخال كلمة مرور المالك (النسخة الكاملة).'); return; }
    setBusy(true);
    setError(null);
    try {
      const status = await verifyLicensePassword(ownerPassword, true, true);
      if (!isOwnerLicenseProof(status.license)) {
        setError('كلمة مرور المالك غير صحيحة. لم يتغير رمز المدير.');
        return;
      }
      const pinHash = await hashStaffPin(uid, newPin);
      if (!pinHash) throw new Error('تعذر إنشاء رمز المدير الجديد.');
      await onReset(manager, pinHash);
      clearPinLockState(uid);
      setOwnerPassword(''); setNewPin(''); setConfirmPin('');
      setDone(true);
      onDone?.(manager);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إعادة تعيين رمز المدير.');
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    'w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600 text-sm';
  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200">
      <p className="text-xs text-amber-900 leading-relaxed">
        إعادة تعيين رمز «{manager.name}» بكلمة مرور المالك (النسخة الكاملة) فقط — أكواد العملاء
        لا تصلح هنا. البيانات لا تتأثر، وسيُسجَّل الإجراء في سجل التدقيق.
      </p>
      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">كلمة مرور المالك *</label>
        <input type="password" autoComplete="current-password" value={ownerPassword}
          onChange={(e) => setOwnerPassword(e.target.value)} className={inputCls}
          placeholder="كلمة مرور النسخة الكاملة..." dir="ltr" />
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">رمز المدير الجديد (PIN) *</label>
        <input type="password" inputMode="numeric" maxLength={12} value={newPin}
          onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
          className={`${inputCls} text-center font-mono tracking-widest`} placeholder="••••" dir="ltr" />
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">تأكيد رمز المدير الجديد *</label>
        <input type="password" inputMode="numeric" maxLength={12} value={confirmPin}
          onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
          className={`${inputCls} text-center font-mono tracking-widest`} placeholder="••••" dir="ltr" />
      </div>
      <button type="submit" disabled={busy}
        className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold cursor-pointer disabled:opacity-60">
        <ShieldCheck className="w-4 h-4" />
        <span>{busy ? 'جارٍ التحقق والتعيين...' : 'تحقق وتعيين رمز المدير الجديد'}</span>
      </button>
    </form>
  );
}
