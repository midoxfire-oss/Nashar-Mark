import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import {
  clearPinLockState,
  getPinLockState,
  hashStaffPin,
  isValidPinFormat,
  loadPinCandidateIds,
  MAX_PIN_ATTEMPTS,
  recordPinFailure,
  verifyLoginPin,
  type PinLockState,
} from '../lib/staffAuth';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, googleProvider, signInWithGoogle } from '../lib/firebase';
import type { StaffUser } from '../types/shop';
import { OwnerPinResetForm } from './OwnerPinResetForm';

interface StaffSwitchModalProps {
  uid: string;
  staff: StaffUser[];
  activeStaffId: string | null;
  canDismiss: boolean;
  isIdleLock?: boolean;
  initialSelectedUserId?: string | null;
  onUserSelectionChange?: (staffId: string | null) => void;
  onSwitch: (staffId: string) => void;
  /** Workspace ids a restored PIN hash may be bound to (shop ownerId,
   *  branch ids, audit actor ids); tried after the current uid. */
  pinCandidateIds?: string[];
  /** Persists a PIN hash for a user: initial setup, and re-binding a
   *  cross-workspace hash to the current workspace after a login match. */
  onSetInitialPin?: (user: StaffUser, pinHash: string) => Promise<void>;
  onPinFailed?: (user: StaffUser, attempts: number) => void;
  /** Only on a confirmed-uninitialized workspace after owner license verification. */
  onFreshSetup?: () => void;
  onRestoreBackup?: () => void;
  /** Owner-password-verified manager PIN reset (definitive recovery). */
  onOwnerPinReset?: (manager: StaffUser, pinHash: string) => Promise<void>;
  /** Cloud workspace: PIN save needs the verified Google shop owner, so the
   *  modal must show which Google account is signed in and offer sign-in /
   *  account switching instead of trapping the user on a permission error. */
  isCloudWorkspace?: boolean;
  diagnostic?: string;
  onClose: () => void;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function StaffSwitchModal({
  uid,
  staff,
  activeStaffId,
  canDismiss,
  isIdleLock = false,
  initialSelectedUserId = null,
  onUserSelectionChange,
  onSwitch,
  pinCandidateIds,
  onSetInitialPin,
  onPinFailed,
  onFreshSetup,
  onRestoreBackup,
  onOwnerPinReset,
  isCloudWorkspace = false,
  diagnostic,
  onClose,
}: StaffSwitchModalProps) {
  const activeUsers = staff.filter((u) => u.active !== false);
  const [selectedUser, setSelectedUser] = useState<StaffUser | null>(() => {
    if (!initialSelectedUserId) return null;
    return activeUsers.find((u) => u.id === initialSelectedUserId) || null;
  });
  const [pinInput, setPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockState, setLockState] = useState<PinLockState>(() => getPinLockState(uid));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [googleEmail, setGoogleEmail] = useState<string | null>(
    () => auth.currentUser?.email || null,
  );
  const [googleSigningIn, setGoogleSigningIn] = useState(false);
  const [googleNote, setGoogleNote] = useState<string | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.dataset.pinPromptActive = '1';
    return () => {
      delete document.body.dataset.pinPromptActive;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mersaa:pin-screen-closed'));
      }
    };
  }, []);

  useEffect(() => {
    if (!isCloudWorkspace) return;
    return onAuthStateChanged(auth, (u) => setGoogleEmail(u?.email || null));
  }, [isCloudWorkspace]);

  async function handleGoogleSignIn() {
    setGoogleSigningIn(true);
    setGoogleNote(null);
    try {
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithGoogle();
      if (!cred) return; // wrapper redirect: page is navigating to Google
      setGoogleEmail(cred.user.email || null);
      setErrorMsg(null);
      setGoogleNote(
        `تم تسجيل الدخول بحساب Google${cred.user.email ? ` (${cred.user.email})` : ''}. الآن اضغط «حفظ الرمز والدخول» مرة أخرى.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setGoogleNote('تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية. حاول مرة أخرى واختر حساب Google صاحب المحل.');
      } else if (msg.includes('popup-blocked') || msg.includes('operation-not-supported')) {
        setGoogleNote('نافذة تسجيل الدخول محجوبة في هذا المتصفح. افتح الرابط عبر Chrome ثم حاول مرة أخرى.');
      } else {
        setGoogleNote('تعذر تسجيل الدخول بحساب Google. تأكد من الإنترنت وحاول مرة أخرى.');
      }
    } finally {
      setGoogleSigningIn(false);
    }
  }

  useEffect(() => {
    if (!initialSelectedUserId) return;
    const found = activeUsers.find((u) => u.id === initialSelectedUserId) || null;
    if (found) {
      setSelectedUser((prev) => (prev?.id === found.id ? prev : found));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedUserId, activeUsers]);

  useEffect(() => {
    if (lockState.lockedUntilMs <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= lockState.lockedUntilMs) {
        setLockState(getPinLockState(uid));
        setErrorMsg(null);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockState.lockedUntilMs, uid]);

  const remainingLockMs = Math.max(0, lockState.lockedUntilMs - nowMs);
  const isLockedOut = remainingLockMs > 0;
  const liveSelectedUser = selectedUser
    ? activeUsers.find((u) => u.id === selectedUser.id) || selectedUser
    : null;
  const needsInitialPin = Boolean(
    liveSelectedUser && (!liveSelectedUser.hasPin || !liveSelectedUser.pinHash),
  );

  function handlePickUser(user: StaffUser) {
    setErrorMsg(null);
    setPinInput('');
    setConfirmPinInput('');
    setSelectedUser(user);
    onUserSelectionChange?.(user.id);
    setLockState(getPinLockState(uid));
  }

  async function handleVerifyPin(e: React.FormEvent) {
    e.preventDefault();
    if (!liveSelectedUser) return;

    const currentLock = getPinLockState(uid);
    if (currentLock.lockedUntilMs > Date.now()) {
      setLockState(currentLock);
      setNowMs(Date.now());
      return;
    }

    const cleanPin = pinInput.trim();
    if (!cleanPin) {
      setErrorMsg('يرجى إدخال رمز الدخول (PIN).');
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    try {
      // Same candidate ids/records as restore verification: a hash bound
      // to the pre-restore workspace must still log in here. One failure
      // is recorded per submit, after every candidate has been tried.
      const match = await verifyLoginPin(uid, cleanPin, liveSelectedUser, staff, [
        ...loadPinCandidateIds(uid),
        ...(pinCandidateIds ?? []),
      ]);
      if (!match) {
        const nextLock = recordPinFailure(uid);
        setLockState(nextLock);
        setNowMs(Date.now());
        setPinInput('');
        onPinFailed?.(liveSelectedUser, nextLock.attempts);
        if (nextLock.lockedUntilMs > Date.now()) {
          setErrorMsg(
            `تم قفل المحاولات لمدة 5 دقائق بعد ${MAX_PIN_ATTEMPTS} محاولات غير صحيحة.`,
          );
        } else {
          const left = Math.max(0, MAX_PIN_ATTEMPTS - nextLock.attempts);
          setErrorMsg(`رمز الدخول غير صحيح. متبقي ${left} ${left === 1 ? 'محاولة' : 'محاولات'}.`);
        }
        return;
      }
      if (match.matchedCandidateId !== uid && onSetInitialPin) {
        // Hash was bound to another workspace: rebind + persist it under
        // the current uid so the next login is a plain current-uid match.
        // A failed save must not lock out a proven PIN; the next login
        // retries the candidates and the rebind.
        try {
          const reboundHash = await hashStaffPin(uid, cleanPin);
          if (reboundHash) await onSetInitialPin(match.user, reboundHash);
        } catch {
          // Login proceeds; rebind is retried on the next login.
        }
      }
      clearPinLockState(uid);
      setLockState({ attempts: 0, lockedUntilMs: 0 });
      onSwitch(match.user.id);
      onClose();
    } finally {
      setVerifying(false);
    }
  }

  async function handleSetupInitialPin(e: React.FormEvent) {
    e.preventDefault();
    if (!liveSelectedUser) return;
    const clean = pinInput.trim();
    if (!isValidPinFormat(clean)) {
      setErrorMsg('رمز الدخول يجب أن يتكون من 4 إلى 12 رقماً فقط.');
      return;
    }
    if (clean !== confirmPinInput.trim()) {
      setErrorMsg('رمز الدخول وتأكيده غير متطابقين.');
      return;
    }
    if (!onSetInitialPin) {
      setErrorMsg('تعذر حفظ رمز الدخول في هذه الشاشة. يرجى تعيينه من إدارة المستخدمين.');
      return;
    }
    setVerifying(true);
    setErrorMsg(null);
    try {
      const pinHash = await hashStaffPin(uid, clean);
      await onSetInitialPin(liveSelectedUser, pinHash);
      clearPinLockState(uid);
      onSwitch(liveSelectedUser.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ رمز الدخول.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            {isIdleLock ? (
              <Lock className="w-4 h-4 text-amber-700" />
            ) : (
              <UserCheck className="w-4 h-4 text-sky-700" />
            )}
            <h3 className="font-display font-bold text-base text-slate-900">
              {liveSelectedUser
                ? needsInitialPin
                  ? 'تعيين رمز دخول PIN إلزامي'
                  : isIdleLock
                    ? 'إعادة فتح الشاشة'
                    : 'التحقق من رمز الدخول'
                : 'اختر المستخدم للدخول'}
            </h3>
          </div>
          {canDismiss && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-5 space-y-4">
          {isIdleLock && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2 leading-relaxed">
              <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                تم قفل الشاشة تلقائياً بعد فترة خمول — بياناتك غير المحفوظة محفوظة بأمان. أدخل رمز
                الدخول للمتابعة.
              </span>
            </div>
          )}

          {isLockedOut && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>تم إيقاف محاولات الدخول مؤقتاً بسبب تجاوز العدد المسموح.</span>
              </div>
              <span
                dir="ltr"
                className="font-mono font-bold text-sm text-red-900 bg-white border border-red-200 px-2 py-1 rounded tabular-nums shrink-0"
              >
                {formatCountdown(remainingLockMs)}
              </span>
            </div>
          )}

          {liveSelectedUser ? (
            needsInitialPin ? (
              <form noValidate onSubmit={handleSetupInitialPin} className="space-y-4">
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 text-xs">
                    <div className="font-bold text-slate-900 truncate">{liveSelectedUser.name}</div>
                    <div className="text-amber-900 mt-0.5 leading-relaxed">
                      هذا الحساب لا يحتوي على رمز دخول بعد. يلزم تعيين رمز PIN (4 أرقام على الأقل)
                      قبل الدخول.
                    </div>
                  </div>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 whitespace-pre-line break-words">
                    {errorMsg}
                  </div>
                )}

                {isCloudWorkspace && (
                  <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 space-y-2.5">
                    <div className="text-xs text-sky-900 leading-relaxed">
                      {googleEmail ? (
                        <>
                          حساب Google المسجل حالياً:{' '}
                          <span dir="ltr" className="font-bold break-all">{googleEmail}</span>
                          <br />
                          حفظ الرمز يتطلب أن يكون هذا هو حساب صاحب المحل نفسه. إن لم يكن كذلك،
                          بدّل الحساب أولاً.
                        </>
                      ) : (
                        'حفظ الرمز في المساحة السحابية يتطلب تسجيل الدخول أولاً بحساب Google صاحب المحل.'
                      )}
                    </div>
                    {googleNote && (
                      <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 leading-relaxed">
                        {googleNote}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleGoogleSignIn()}
                      disabled={googleSigningIn}
                      className="w-full px-4 py-2.5 rounded-lg bg-white border border-sky-300 text-sky-900 text-xs font-bold hover:bg-sky-100 cursor-pointer disabled:opacity-60"
                    >
                      {googleSigningIn
                        ? 'جارٍ تسجيل الدخول...'
                        : googleEmail
                          ? 'تسجيل الدخول / تبديل حساب Google'
                          : 'تسجيل الدخول بحساب Google'}
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    رمز الدخول الجديد (PIN) *
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoFocus
                    minLength={4}
                    maxLength={12}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    className="w-full px-3 py-2.5 text-center text-base font-mono tracking-widest border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                    placeholder="••••"
                    dir="ltr"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    تأكيد رمز الدخول *
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    minLength={4}
                    maxLength={12}
                    value={confirmPinInput}
                    onChange={(e) =>
                      setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 12))
                    }
                    className="w-full px-3 py-2.5 text-center text-base font-mono tracking-widest border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                    placeholder="••••"
                    dir="ltr"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUser(null);
                      onUserSelectionChange?.(null);
                      setErrorMsg(null);
                    }}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    رجوع للقائمة
                  </button>
                  <button
                    type="submit"
                    disabled={verifying}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{verifying ? 'جارٍ الحفظ...' : 'حفظ الرمز والدخول'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <form noValidate onSubmit={handleVerifyPin} className="space-y-4">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-slate-900 truncate">
                      {liveSelectedUser.name}
                    </div>
                    <div className="text-xs text-slate-500">{liveSelectedUser.role}</div>
                  </div>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 whitespace-pre-line break-words">
                    {errorMsg}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    أدخل رمز الدخول (PIN)
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoFocus
                    disabled={isLockedOut}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    className="w-full px-3 py-2.5 text-center text-base font-mono tracking-widest border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-100"
                    placeholder="••••"
                    dir="ltr"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUser(null);
                      onUserSelectionChange?.(null);
                      setErrorMsg(null);
                    }}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    تغيير المستخدم
                  </button>
                  <button
                    type="submit"
                    disabled={verifying || isLockedOut}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{verifying ? 'جارٍ التحقق...' : 'دخول'}</span>
                  </button>
                </div>
              </form>
            )
          ) : (
            <div className="space-y-2.5">
              {activeUsers.length === 0 ? (
                <div className="text-xs text-slate-500 text-center py-6">
                  لا يوجد مستخدمون نشطون حالياً.
                </div>
              ) : (
                activeUsers.map((u) => {
                  const isCurrent = u.id === activeStaffId;
                  const hasPin = Boolean(u.hasPin && u.pinHash);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => handlePickUser(u)}
                      className={`w-full text-right p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                        isCurrent
                          ? 'border-sky-500 bg-sky-50'
                          : 'border-slate-200 hover:border-sky-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-slate-900 truncate">
                            {u.name}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold whitespace-nowrap">
                            {u.role}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5">
                          <Lock className={`w-3 h-3 ${hasPin ? 'text-sky-700' : 'text-amber-600'}`} />
                          <span>
                            {hasPin ? 'يتطلب رمز دخول PIN' : 'يتطلب تعيين رمز PIN عند الدخول'}
                          </span>
                        </div>
                      </div>
                      {isCurrent && <CheckCircle2 className="w-5 h-5 text-sky-700 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          )}
          {(onFreshSetup || onRestoreBackup || onOwnerPinReset) && (
            <div className="pt-1 border-t border-slate-200 space-y-2">
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {onFreshSetup
                  ? 'مساحة عمل جديدة غير مهيّأة بعد. يمكنك إعداد المدير لأول مرة أو استعادة نسخة احتياطية (سيُطلب رمز مدير النسخة للتحقق).'
                  : onRestoreBackup
                    ? 'لو اترفض رمزك بعد نقل نسخة احتياطية لمساحة جديدة، أعد استيراد نفس النسخة من هنا (سيُطلب رمز مدير النسخة للتحقق) ثم ادخل رمزك مرة واحدة.'
                    : 'لو نسيت رمز المدير، أعد تعيينه بكلمة مرور المالك من الزر التالي من غير ما تحرق محاولات الدخول.'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {onFreshSetup && (
                  <button type="button" onClick={onFreshSetup} className="px-4 py-2.5 rounded-lg border border-sky-300 bg-sky-50 text-sky-900 text-xs font-bold hover:bg-sky-100 cursor-pointer">
                    إعداد المدير لأول مرة
                  </button>
                )}
                {onRestoreBackup && (
                  <button type="button" onClick={onRestoreBackup} className="px-4 py-2.5 rounded-lg border border-sky-300 bg-white text-sky-900 text-xs font-bold hover:bg-sky-50 cursor-pointer">
                    استعادة نسخة احتياطية
                  </button>
                )}
              </div>
              {onOwnerPinReset && (
                <OwnerPinResetForm uid={uid} staff={staff} onReset={onOwnerPinReset}
                  onDone={() => { setLockState({ attempts: 0, lockedUntilMs: 0 }); setErrorMsg(null); }} />
              )}
            </div>
          )}
          {diagnostic && (
            <div className="pt-2 border-t border-slate-100 text-[10px] text-slate-400 text-center leading-relaxed break-words">
              {diagnostic}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
