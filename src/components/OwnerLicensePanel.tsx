import {
  formatAllowedModulesLabel,
  LICENSE_MODULES,
  LICENSE_MODULE_PRESETS,
  normalizeAllowedModules,
  type LicenseAllowedModules,
  type LicenseModuleKey,
} from '../lib/licenseModules';
import { openWhatsAppText } from '../lib/sharePdf';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Headset,
  History,
  KeyRound,
  Layers,
  Lock,
  MessageCircle,
  MonitorSmartphone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { MersaaLogo } from './MersaaLogo';
import { BUSINESS_TYPE_LIST } from '../lib/businessTypes';
import { formatDateTimeLabel } from '../lib/format';
import {
  formatAllowedActivitiesLabel,
  LICENSE_ACTIVITY_PRESETS,
  normalizeAllowedActivities,
  type LicenseActivityPresetKey,
  type LicenseAllowedActivities,
  type LicenseCodeType,
} from '../lib/licenseActivity';
import {
  deactivateCodeDevice,
  fetchLicenseAudit,
  generateDemoCode,
  listDemoCodes,
  revokeAllDemoCodes,
  revokeDemoCode,
  updateLicensePasswords,
  upgradeCodeActivities,
  verifyLicensePassword,
  type DemoCodeSummary,
  type LicenseAuditEntry,
  type LicenseStatusResponse,
} from '../services/licenseService';
import { logAuditEvent } from '../services/shopService';
import {
  fetchCentralSupportContact,
  normalizeSupportPhone,
  saveCentralSupportContact,
  SUPPORT_INVALID_MESSAGE,
} from '../lib/supportContact';
import { BUSINESS_TYPES, type AuditActor, type BusinessType } from '../types/shop';

interface OwnerLicensePanelProps {
  licenseStatus: LicenseStatusResponse;
  uid?: string;
  actor?: AuditActor;
  onLicenseUpdated: (next?: LicenseStatusResponse) => Promise<void> | void;
  onClose: () => void;
  onLockLicense: () => Promise<void>;
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  setup: 'إعداد أولي',
  rate_limited: 'حظر مؤقت',
  verify_full_ok: 'دخول المالك (نسخة كاملة)',
  verify_full_fail: 'كلمة مرور مالك خاطئة',
  verify_full_code_ok: 'تفعيل كود كامل',
  verify_full_code_fail: 'فشل تفعيل كود كامل',
  verify_demo_ok: 'تفعيل كود تجريبي',
  verify_demo_fail: 'فشل تفعيل كود تجريبي',
  locked: 'قفل البرنامج',
  code_generated: 'توليد كود تفعيل',
  code_revoked: 'إلغاء كود',
  codes_revoked_all: 'إلغاء جميع الأكواد',
  activity_upgraded: 'ترقية النشاط المرخص',
  device_deactivated: 'إلغاء تفعيل جهاز',
  license_expired: 'انتهاء صلاحية ترخيص',
  password_updated: 'تغيير كلمة مرور المالك',
  support_contact_updated: 'تحديث رقم الدعم المركزي',
  reset_demos: 'تصفير التجريبية',
};

function formatArabicDays(days: number | null | undefined): string {
  if (days === null || days === undefined) return 'دائم';
  if (days === 1) return 'يوم واحد';
  if (days === 2) return 'يومان';
  if (days >= 3 && days <= 10) return `${days} أيام`;
  return `${days} يوماً`;
}

type CodeDisplayStatus = 'active' | 'expired' | 'revoked';

function getCodeDisplayStatus(c: DemoCodeSummary): CodeDisplayStatus {
  if (c.status === 'revoked') return 'revoked';
  if (c.status === 'expired' || c.allDevicesExpired) return 'expired';
  return 'active';
}

const DISPLAY_STATUS_META: Record<CodeDisplayStatus, { label: string; className: string }> = {
  active: { label: 'فعال', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  expired: { label: 'منتهي', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  revoked: { label: 'ملغى', className: 'bg-red-100 text-red-800 border-red-200' },
};

export function OwnerLicensePanel({
  licenseStatus,
  uid,
  actor,
  onLicenseUpdated,
  onClose,
  onLockLicense,
}: OwnerLicensePanelProps) {
  const isOwner = Boolean(
    licenseStatus.license.valid &&
      licenseStatus.license.mode === 'full' &&
      licenseStatus.license.isOwner,
  );
  const actorName = actor?.name || 'المالك';

  // Uncontrolled password refs (never retained in React state)
  const gatePwdRef = useRef<HTMLInputElement | null>(null);
  const genPwdRef = useRef<HTMLInputElement | null>(null);
  const revokePwdRef = useRef<HTMLInputElement | null>(null);
  const upgradePwdRef = useRef<HTMLInputElement | null>(null);
  const devicePwdRef = useRef<HTMLInputElement | null>(null);
  const currPwRef = useRef<HTMLInputElement | null>(null);
  const newPwRef = useRef<HTMLInputElement | null>(null);
  const confirmPwRef = useRef<HTMLInputElement | null>(null);
  const supportPwdRef = useRef<HTMLInputElement | null>(null);
  const [pwdNonce, setPwdNonce] = useState(0);

  const [showGatePwd, setShowGatePwd] = useState(false);
  const [gateBusy, setGateBusy] = useState(false);
  const [gateErr, setGateErr] = useState<string | null>(null);

  // Data
  const [codes, setCodes] = useState<DemoCodeSummary[]>([]);
  const [auditEntries, setAuditEntries] = useState<LicenseAuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Generator form state (non-secret)
  const [codeType, setCodeType] = useState<LicenseCodeType>('demo');
  const [presetKey, setPresetKey] = useState<LicenseActivityPresetKey>('seafood');
  const [multiActivityMode, setMultiActivityMode] = useState(false);
  const [selectedMulti, setSelectedMulti] = useState<BusinessType[]>(['seafood']);
  const [selectedModules, setSelectedModules] = useState<LicenseModuleKey[]>(
    LICENSE_MODULES.map((m) => m.key),
  );
  const [durationDays, setDurationDays] = useState<number>(7);
  const [isPermanent, setIsPermanent] = useState<boolean>(false);
  const [maxUses, setMaxUses] = useState<number>(1);
  const [maxBranches, setMaxBranches] = useState<number>(1);
  const [ttlHours, setTtlHours] = useState<number>(168);
  const [label, setLabel] = useState<string>('');
  const [revokePrevUnused, setRevokePrevUnused] = useState<boolean>(false);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState<boolean>(false);
  const [showIssueSummary, setShowIssueSummary] = useState<boolean>(false);
  const [generatedCode, setGeneratedCode] = useState<{
    code: string;
    record: DemoCodeSummary;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Codes list UI state
  const [statusFilter, setStatusFilter] = useState<'all' | CodeDisplayStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedDevicesId, setExpandedDevicesId] = useState<string | null>(null);
  const [pendingDeviceTarget, setPendingDeviceTarget] = useState<{
    codeId: string;
    didHash: string;
    label: string;
  } | null>(null);
  const [pendingUpgradeCodeId, setPendingUpgradeCodeId] = useState<string | null>(null);
  const [upgradeAllChecked, setUpgradeAllChecked] = useState(false);
  const [upgradeSelection, setUpgradeSelection] = useState<BusinessType[]>([]);
  const [upgradeModules, setUpgradeModules] = useState<LicenseModuleKey[]>([]);
  const [pendingRevokeTarget, setPendingRevokeTarget] = useState<string | null>(null);

  // Password change state
  const [pwPanelOpen, setPwPanelOpen] = useState(false);
  // Central support contact (owner-only; customers cannot change it)
  const [centralSupportPhone, setCentralSupportPhone] = useState('');
  const [centralSupportLoaded, setCentralSupportLoaded] = useState(false);
  const [revokeAllOnPwChange, setRevokeAllOnPwChange] = useState(false);

  const clearAllPwdRefs = useCallback((bumpNonce = false) => {
    const refs = [
      gatePwdRef,
      genPwdRef,
      revokePwdRef,
      upgradePwdRef,
      devicePwdRef,
      currPwRef,
      newPwRef,
      confirmPwRef,
      supportPwdRef,
    ];
    for (const r of refs) {
      if (r.current) r.current.value = '';
    }
    if (bumpNonce) setPwdNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    return () => clearAllPwdRefs(false);
  }, [clearAllPwdRefs]);

  const refreshData = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const [codesRes, auditRes] = await Promise.all([
        listDemoCodes(),
        fetchLicenseAudit().catch(() => ({ entries: [], serverNowMs: Date.now() })),
      ]);
      setCodes(codesRes.codes || []);
      setAuditEntries(auditRes.entries || []);
      const support = await fetchCentralSupportContact().catch(() => null);
      setCentralSupportPhone(support?.phone || '');
      setCentralSupportLoaded(true);
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحميل بيانات التراخيص.',
      });
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    if (isOwner) {
      void refreshData();
    } else {
      clearAllPwdRefs(false);
    }
  }, [isOwner, refreshData, clearAllPwdRefs]);

  function writeAppAudit(entityId: string, entityLabel: string, details: string) {
    if (!uid) return;
    void logAuditEvent(uid, {
      actor,
      action: 'إدارة التراخيص',
      entityType: 'ترخيص/كود',
      entityId,
      entityLabel,
      details,
    }).catch(() => {});
  }

  async function handleOwnerGateSubmit(e: FormEvent) {
    e.preventDefault();
    setGateErr(null);
    const pwd = (gatePwdRef.current?.value || '').trim();
    clearAllPwdRefs(true);
    if (!pwd) {
      setGateErr('يرجى إدخال كلمة مرور النسخة الكاملة (المالك).');
      return;
    }
    setGateBusy(true);
    try {
      const next = await verifyLicensePassword(pwd, true, true);
      setShowGatePwd(false);
      await onLicenseUpdated(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'كلمة مرور المالك غير صحيحة.';
      setGateErr(msg);
      writeAppAudit('owner-gate', 'لوحة المالك', 'محاولة دخول فاشلة إلى لوحة المالك');
    } finally {
      setGateBusy(false);
    }
  }

  function resolveGeneratorAllowedActivities(): LicenseAllowedActivities {
    if (multiActivityMode) {
      if (selectedMulti.length === BUSINESS_TYPES.length) return 'all';
      return selectedMulti.length > 0 ? [...selectedMulti] : ['seafood'];
    }
    if (presetKey === 'all') return 'all';
    return [presetKey];
  }

  async function handleGenerateCode(e: FormEvent, revokeConfirmed = false, summaryConfirmed = false) {
    e.preventDefault();
    setBanner(null);
    const pwd = (genPwdRef.current?.value || '').trim();
    if (!summaryConfirmed) {
      if (!pwd) {
        setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك (النسخة الكاملة) للتأكيد.' });
        return;
      }
      if (selectedModules.length === 0) {
        setBanner({ type: 'err', text: 'يرجى اختيار وحدة واحدة على الأقل.' });
        return;
      }
      setShowIssueSummary(true);
      return;
    }
    setShowIssueSummary(false);
    if (revokePrevUnused && !revokeConfirmed) {
      if (!pwd) {
        setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك (النسخة الكاملة) للتأكيد.' });
        return;
      }
      setShowRevokeConfirm(true);
      return;
    }
    setShowRevokeConfirm(false);
    clearAllPwdRefs(true);

    if (!pwd) {
      setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك (النسخة الكاملة) للتأكيد.' });
      return;
    }
    if (selectedModules.length === 0) {
      setBanner({ type: 'err', text: 'يرجى اختيار وحدة واحدة على الأقل.' });
      return;
    }
    if (multiActivityMode && selectedMulti.length === 0) {
      setBanner({ type: 'err', text: 'يرجى اختيار نشاط واحد على الأقل.' });
      return;
    }
    const maxDays = codeType === 'demo' ? 365 : 3650;
    const effectiveDays = codeType === 'full' && isPermanent ? null : Math.round(Number(durationDays));
    if (effectiveDays !== null && (!Number.isFinite(effectiveDays) || effectiveDays < 1 || effectiveDays > maxDays)) {
      setBanner({
        type: 'err',
        text: `مدة الترخيص يجب أن تكون بين 1 و ${maxDays} يوماً.`,
      });
      return;
    }
    const effectiveMaxUses = Math.round(Number(maxUses));
    if (!Number.isFinite(effectiveMaxUses) || effectiveMaxUses < 1 || effectiveMaxUses > 50) {
      setBanner({ type: 'err', text: 'عدد الأجهزة المسموح بها يجب أن يكون بين 1 و 50.' });
      return;
    }
    const effectiveMaxBranches = Math.round(Number(maxBranches));
    if (!Number.isFinite(effectiveMaxBranches) || effectiveMaxBranches < 1 || effectiveMaxBranches > 50) {
      setBanner({ type: 'err', text: 'عدد الفروع المتاحة يجب أن يكون بين 1 و 50.' });
      return;
    }

    const allowedActivities = resolveGeneratorAllowedActivities();
    setBusy(true);
    try {
      const res = await generateDemoCode({
        adminPassword: pwd,
        label: label.trim(),
        codeType,
        allowedActivities,
        allowedModules:
          selectedModules.length === LICENSE_MODULES.length ? 'all' : [...selectedModules],
        durationDays: effectiveDays,
        maxUses: effectiveMaxUses,
        maxBranches: effectiveMaxBranches,
        ttlHours,
        revokePreviousUnused: revokePrevUnused,
        createdBy: actorName,
      });
      setLabel('');
      setRevokePrevUnused(false);
      setGeneratedCode(res);
      setCopiedCode(false);
      const scopeLabel = formatAllowedActivitiesLabel(res.record.allowedActivities);
      writeAppAudit(
        res.record.id,
        res.record.codeHint,
        `توليد كود ${res.record.codeType === 'full' ? 'كامل' : 'تجريبي'} · ${scopeLabel} · ${formatArabicDays(res.record.durationDays)} · ${res.record.maxUses} جهاز · ${res.record.maxBranches ?? 1} فرع${res.record.label ? ` · ${res.record.label}` : ''}`,
      );
      await refreshData();
      await onLicenseUpdated();
      setBanner({
        type: 'ok',
        text: 'تم توليد كود التفعيل بنجاح. انسخه الآن لأنه يُعرض مرة واحدة فقط.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر توليد كود التفعيل.',
      });
    } finally {
      clearAllPwdRefs(true);
      setBusy(false);
    }
  }

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      setBanner({ type: 'ok', text: 'حدد الكود المعروض وانسخه يدوياً.' });
    }
  }

  async function handleConfirmRevoke() {
    if (!pendingRevokeTarget) return;
    setBanner(null);
    const pwd = (revokePwdRef.current?.value || '').trim();
    clearAllPwdRefs(true);
    if (!pwd) {
      setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك لتأكيد الإلغاء.' });
      return;
    }
    setBusy(true);
    try {
      if (pendingRevokeTarget === 'ALL') {
        const res = await revokeAllDemoCodes({ adminPassword: pwd, actorName });
        setGeneratedCode(null);
        writeAppAudit('all', 'جميع الأكواد', `إلغاء جميع الأكواد (${res.revokedCount} كود)`);
        setBanner({
          type: 'ok',
          text: `تم إلغاء جميع الأكواد (${res.revokedCount} كود) وإيقاف الجلسات المرتبطة بها.`,
        });
      } else {
        const res = await revokeDemoCode({
          adminPassword: pwd,
          id: pendingRevokeTarget,
          actorName,
        });
        if (generatedCode?.record.id === pendingRevokeTarget) setGeneratedCode(null);
        writeAppAudit(
          pendingRevokeTarget,
          res.record?.codeHint || pendingRevokeTarget,
          'إلغاء كود تفعيل وإيقاف الجلسات المرتبطة به',
        );
        setBanner({ type: 'ok', text: 'تم إلغاء الكود وإيقاف أي جلسة مرتبطة به.' });
      }
      setPendingRevokeTarget(null);
      await refreshData();
      await onLicenseUpdated();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إلغاء الكود.',
      });
    } finally {
      clearAllPwdRefs(true);
      setBusy(false);
    }
  }

  async function handleConfirmUpgradeCode(code: DemoCodeSummary) {
    setBanner(null);
    const pwd = (upgradePwdRef.current?.value || '').trim();
    clearAllPwdRefs(true);
    if (!pwd) {
      setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك لتأكيد ترقية النشاط.' });
      return;
    }
    const nextAllowed: LicenseAllowedActivities =
      upgradeAllChecked || upgradeSelection.length === BUSINESS_TYPES.length
        ? 'all'
        : [...upgradeSelection];
    if (nextAllowed !== 'all' && nextAllowed.length === 0) {
      setBanner({ type: 'err', text: 'يرجى اختيار نشاط واحد على الأقل للترقية.' });
      return;
    }
    if (upgradeModules.length === 0) {
      setBanner({ type: 'err', text: 'يرجى اختيار وحدة واحدة على الأقل للترقية.' });
      return;
    }
    setBusy(true);
    try {
      const res = await upgradeCodeActivities({
        adminPassword: pwd,
        id: code.id,
        allowedActivities: nextAllowed,
        allowedModules:
          upgradeModules.length === LICENSE_MODULES.length ? 'all' : [...upgradeModules],
        actorName,
      });
      const newLabel = `${formatAllowedActivitiesLabel(res.record.allowedActivities)} · ${formatAllowedModulesLabel(normalizeAllowedModules(res.record.allowedModules))}`;
      writeAppAudit(
        code.id,
        code.codeHint,
        `ترقية النشاط المرخص للكود إلى: ${newLabel}`,
      );
      setPendingUpgradeCodeId(null);
      await refreshData();
      setBanner({
        type: 'ok',
        text: `تمت ترقية نشاط الكود إلى «${newLabel}» بنجاح. سيتفعّل فوراً لدى العميل دون فقد بيانات.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر ترقية نشاط الكود.',
      });
    } finally {
      clearAllPwdRefs(true);
      setBusy(false);
    }
  }

  async function handleConfirmDeactivateDevice() {
    if (!pendingDeviceTarget) return;
    setBanner(null);
    const pwd = (devicePwdRef.current?.value || '').trim();
    clearAllPwdRefs(true);
    if (!pwd) {
      setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك لتأكيد إلغاء تفعيل الجهاز.' });
      return;
    }
    setBusy(true);
    try {
      const res = await deactivateCodeDevice({
        adminPassword: pwd,
        id: pendingDeviceTarget.codeId,
        didHash: pendingDeviceTarget.didHash,
        actorName,
      });
      writeAppAudit(
        pendingDeviceTarget.codeId,
        res.record.codeHint,
        `إلغاء تفعيل جهاز (${pendingDeviceTarget.label}) وإتاحة مكانه`,
      );
      setPendingDeviceTarget(null);
      await refreshData();
      setBanner({
        type: 'ok',
        text: 'تم إلغاء تفعيل الجهاز بنجاح وتحرير مقعده في الكود.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إلغاء تفعيل الجهاز.',
      });
    } finally {
      clearAllPwdRefs(true);
      setBusy(false);
    }
  }

  async function handleSaveCentralSupport(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    const pwd = (supportPwdRef.current?.value || '').trim();
    clearAllPwdRefs(true);
    if (!pwd) {
      setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك (النسخة الكاملة) للتأكيد.' });
      return;
    }
    const phone = centralSupportPhone.trim();
    if (phone && !normalizeSupportPhone(phone)) {
      setBanner({ type: 'err', text: SUPPORT_INVALID_MESSAGE });
      return;
    }
    setBusy(true);
    try {
      const saved = await saveCentralSupportContact({ adminPassword: pwd, phone });
      setCentralSupportPhone(saved.phone || '');
      writeAppAudit(
        'central-support-contact',
        'رقم التواصل / الدعم المركزي',
        saved.phone ? 'تحديث رقم الدعم المركزي لكل العملاء' : 'مسح رقم الدعم المركزي',
      );
      setBanner({
        type: 'ok',
        text: saved.phone
          ? 'تم حفظ رقم التواصل / الدعم المركزي، وهيظهر لكل العملاء في «تواصل / دعم».'
          : 'تم مسح رقم التواصل / الدعم المركزي.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ رقم الدعم المركزي.',
      });
    } finally {
      clearAllPwdRefs(true);
      setBusy(false);
    }
  }

  async function handleChangeOwnerPassword(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    const curr = (currPwRef.current?.value || '').trim();
    const next = (newPwRef.current?.value || '').trim();
    const confirmNext = (confirmPwRef.current?.value || '').trim();
    clearAllPwdRefs(true);
    if (!curr) {
      setBanner({ type: 'err', text: 'يرجى إدخال كلمة مرور المالك الحالية.' });
      return;
    }
    if (next.length < 10 || next.length > 100) {
      setBanner({ type: 'err', text: 'كلمة المرور الجديدة يجب أن تكون بين 10 و100 حرف.' });
      return;
    }
    if (next !== confirmNext) {
      setBanner({ type: 'err', text: 'تأكيد كلمة المرور الجديدة غير مطابق.' });
      return;
    }
    if (next === curr) {
      setBanner({ type: 'err', text: 'كلمة المرور الجديدة نفس الحالية، اختر كلمة مختلفة.' });
      return;
    }
    setBusy(true);
    try {
      await updateLicensePasswords({
        currentFullPassword: curr,
        newFullPassword: next,
        revokeAllDemoCodes: revokeAllOnPwChange,
        actorName,
      });
      setRevokeAllOnPwChange(false);
      setPwPanelOpen(false);
      writeAppAudit(
        'owner-password',
        'كلمة مرور المالك',
        revokeAllOnPwChange
          ? 'تغيير كلمة مرور المالك مع إلغاء جميع الأكواد'
          : 'تغيير كلمة مرور المالك',
      );
      await refreshData();
      setBanner({ type: 'ok', text: 'تم تحديث كلمة مرور المالك بنجاح.' });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث كلمة المرور.',
      });
    } finally {
      clearAllPwdRefs(true);
      setBusy(false);
    }
  }

  const stats = useMemo(() => {
    let activeCount = 0;
    let endedCount = 0;
    let liveDevices = 0;
    for (const c of codes) {
      const ds = getCodeDisplayStatus(c);
      if (ds === 'active') activeCount++;
      else endedCount++;
      if (c.status !== 'revoked') liveDevices += c.liveDevicesCount || 0;
    }
    return { total: codes.length, activeCount, endedCount, liveDevices };
  }, [codes]);

  const filteredCodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return codes.filter((c) => {
      if (statusFilter !== 'all' && getCodeDisplayStatus(c) !== statusFilter) return false;
      if (!q) return true;
      return (
        c.codeHint.toLowerCase().includes(q) ||
        (c.label || '').toLowerCase().includes(q) ||
        formatAllowedActivitiesLabel(c.allowedActivities).toLowerCase().includes(q)
      );
    });
  }, [codes, statusFilter, searchQuery]);

  // Owner password gate when not currently authenticated as owner
  if (!isOwner) {
    return (
      <div
        className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-4 lg:p-10"
        dir="rtl"
      >
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <MersaaLogo size={42} />
              <div>
                <h1 className="font-display text-base font-bold text-slate-900">لوحة المالك</h1>
                <p className="text-xs text-slate-500">صفحة مخصصة لإدارة وتوليد التراخيص فقط</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>رجوع</span>
            </button>
          </div>

          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2 leading-relaxed">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              الدخول إلى لوحة المالك يتطلب كلمة مرور النسخة الكاملة الرئيسية للمالك. لا يمكن فتحها
              باستخدام أكواد العملاء التجريبية أو الكاملة.
            </span>
          </div>

          {gateErr && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{gateErr}</span>
            </div>
          )}

          <form noValidate onSubmit={handleOwnerGateSubmit} autoComplete="off" className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                كلمة مرور النسخة الكاملة (المالك) *
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  key={`owner-gate-${pwdNonce}`}
                  ref={gatePwdRef}
                  type={showGatePwd ? 'text' : 'password'}
                  autoFocus
                  autoComplete="new-password"
                  defaultValue=""
                  dir="ltr"
                  placeholder="أدخل كلمة مرور المالك..."
                  className="w-full pr-10 pl-10 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
                <button
                  type="button"
                  onClick={() => setShowGatePwd((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="إظهار أو إخفاء كلمة المرور"
                >
                  {showGatePwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={gateBusy}
              className="w-full py-3 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {gateBusy ? 'جارٍ التحقق...' : 'فتح لوحة المالك'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--app-canvas)] text-slate-900" dir="rtl">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <MersaaLogo size={36} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display font-bold text-base sm:text-lg text-slate-900 truncate">
                  لوحة المالك — إدارة التراخيص
                </h1>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-100 text-sky-900 text-[10px] font-bold">
                  <ShieldCheck className="w-3 h-3" />
                  <span>للمالك فقط</span>
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                توليد الأكواد حسب النشاط والمدة، إدارة الأجهزة، والترقية الفورية
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void refreshData()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">تحديث</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>العودة للبرنامج</span>
            </button>
            <button
              type="button"
              onClick={() => void onLockLicense()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer"
              title="قفل جلسة المالك"
            >
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden md:inline">قفل</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {banner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
              banner.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="p-1 rounded hover:bg-black/5 cursor-pointer"
              aria-label="إغلاق الرسالة"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Stats row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[11px] font-semibold text-slate-500">إجمالي الأكواد</div>
            <div className="font-mono text-2xl font-bold text-slate-900 mt-1">{stats.total}</div>
          </div>
          <div className="bg-white border border-emerald-200 rounded-xl p-4">
            <div className="text-[11px] font-semibold text-emerald-700">أكواد فعالة</div>
            <div className="font-mono text-2xl font-bold text-emerald-900 mt-1">
              {stats.activeCount}
            </div>
          </div>
          <div className="bg-white border border-sky-200 rounded-xl p-4">
            <div className="text-[11px] font-semibold text-sky-700">أجهزة مفعلة نشطة</div>
            <div className="font-mono text-2xl font-bold text-sky-900 mt-1">
              {stats.liveDevices}
            </div>
          </div>
          <div className="bg-white border border-amber-200 rounded-xl p-4">
            <div className="text-[11px] font-semibold text-amber-700">منتهية / ملغاة</div>
            <div className="font-mono text-2xl font-bold text-amber-900 mt-1">
              {stats.endedCount}
            </div>
          </div>
        </div>

        {/* One-time generated code banner */}
        {generatedCode && (
          <section className="p-5 rounded-2xl bg-emerald-50 border-2 border-emerald-300 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-950">
                <Sparkles className="w-4 h-4 text-emerald-700" />
                <span>كود التفعيل الجديد (يُعرض مرة واحدة فقط)</span>
              </div>
              <button
                type="button"
                onClick={() => setGeneratedCode(null)}
                className="p-1 rounded-lg text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                aria-label="إخفاء الكود"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              dir="ltr"
              className="font-mono text-xl sm:text-2xl font-bold tracking-widest text-center py-3.5 px-4 rounded-xl bg-white border border-emerald-200 text-slate-900 select-all"
            >
              {generatedCode.code}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-emerald-950 tabular-nums">
              <span>
                النوع: <strong>{generatedCode.record.codeType === 'full' ? 'كامل' : 'تجريبي'}</strong>
              </span>
              <span>
                النشاط:{' '}
                <strong>{formatAllowedActivitiesLabel(generatedCode.record.allowedActivities)}</strong>
              </span>
              <span>
                الوحدات:{' '}
                <strong>
                  {formatAllowedModulesLabel(normalizeAllowedModules(generatedCode.record.allowedModules))}
                </strong>
              </span>
              <span>
                المدة: <strong>{formatArabicDays(generatedCode.record.durationDays)}</strong>
              </span>
              <span>
                الأجهزة المسموحة: <strong>{generatedCode.record.maxUses}</strong>
              </span>
              <span>
                الفروع المتاحة: <strong>{generatedCode.record.maxBranches ?? 1}</strong>
              </span>
              {generatedCode.record.label && (
                <span>
                  العميل: <strong>{generatedCode.record.label}</strong>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyCode(generatedCode.code)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'تم النسخ' : 'نسخ الكود'}</span>
              </button>
              <button
                type="button"
                onClick={() => openWhatsAppText(
                  `كود تفعيل برنامج Nashar Group (${generatedCode.record.codeType === 'full' ? 'كامل' : 'تجريبي'}):\n${generatedCode.code}\nالنشاط المرخص: ${formatAllowedActivitiesLabel(generatedCode.record.allowedActivities)}\nالوحدات: ${formatAllowedModulesLabel(normalizeAllowedModules(generatedCode.record.allowedModules))}\nالمدة: ${formatArabicDays(generatedCode.record.durationDays)}\nعدد الأجهزة: ${generatedCode.record.maxUses}\nعدد الفروع: ${generatedCode.record.maxBranches ?? 1}`,
                )}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>إرسال عبر واتساب</span>
              </button>
            </div>
          </section>
        )}

        {/* Code Generator */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-sky-700" />
              <span>توليد كود تفعيل جديد</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              عند إدخال الكود على جهاز العميل، يُضبط نشاط المحل تلقائياً على النشاط المرخص ويُقفل
              التبديل للأنشطة غير المرخصة دون حذف أي بيانات.
            </p>
          </div>

          <form noValidate onSubmit={handleGenerateCode} autoComplete="off" className="space-y-5">
            {/* Step 1: Code type */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800">1. نوع الترخيص</label>
              <div className="grid grid-cols-2 gap-2.5 max-w-md">
                <button
                  type="button"
                  onClick={() => {
                    setCodeType('demo');
                    setIsPermanent(false);
                    if (durationDays > 30) setDurationDays(7);
                  }}
                  className={`px-4 py-2.5 rounded-xl border text-xs font-bold text-right flex items-center justify-between cursor-pointer transition-colors ${
                    codeType === 'demo'
                      ? 'bg-amber-50 border-amber-500 text-amber-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-700" />
                    <span>ترخيص تجريبي</span>
                  </span>
                  {codeType === 'demo' && <Check className="w-3.5 h-3.5 text-amber-700" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCodeType('full');
                    if (durationDays < 30) setDurationDays(365);
                  }}
                  className={`px-4 py-2.5 rounded-xl border text-xs font-bold text-right flex items-center justify-between cursor-pointer transition-colors ${
                    codeType === 'full'
                      ? 'bg-sky-50 border-sky-600 text-sky-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-sky-700" />
                    <span>ترخيص كامل</span>
                  </span>
                  {codeType === 'full' && <Check className="w-3.5 h-3.5 text-sky-700" />}
                </button>
              </div>
            </div>

            {/* Step 2: Allowed Activity */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-bold text-slate-800">2. النشاط</label>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={multiActivityMode}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setMultiActivityMode(next);
                      if (next) {
                        setSelectedMulti(
                          presetKey === 'all' ? [...BUSINESS_TYPES] : [presetKey],
                        );
                      }
                    }}
                    className="w-4 h-4 rounded border-slate-300 text-sky-700"
                  />
                  <span>تحديد عدة أنشطة معاً (للترقيات)</span>
                </label>
              </div>

              {!multiActivityMode ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                  {LICENSE_ACTIVITY_PRESETS.map((preset) => {
                    const active = presetKey === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => setPresetKey(preset.key)}
                        className={`px-3 py-2.5 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                          active
                            ? preset.key === 'all'
                              ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
                              : 'bg-sky-50 border-sky-600 text-sky-950'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {BUSINESS_TYPE_LIST.map((cfg) => {
                    const checked = selectedMulti.includes(cfg.id);
                    return (
                      <label
                        key={cfg.id}
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                          checked
                            ? 'bg-white border-sky-500 text-sky-950'
                            : 'bg-white/70 border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedMulti((prev) =>
                                prev.includes(cfg.id) ? prev : [...prev, cfg.id],
                              );
                            } else {
                              setSelectedMulti((prev) => prev.filter((x) => x !== cfg.id));
                            }
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-sky-700"
                        />
                        <span>{cfg.shortLabel}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>


            {/* Modules */}
            <div className="space-y-2.5">
              <label className="block text-xs font-bold text-slate-800">
                3. باقة الوظائف (الأقسام اللي العميل اشتراها)
              </label>
              <div className="flex flex-wrap gap-2">
                {LICENSE_MODULE_PRESETS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() =>
                      setSelectedModules(
                        preset.value === 'all'
                          ? LICENSE_MODULES.map((m) => m.key)
                          : [...preset.value],
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[11px] font-bold text-sky-900 cursor-pointer"
                  >
                    باقة {preset.label}
                  </button>
                ))}
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {LICENSE_MODULES.map((mod) => {
                  const checked = selectedModules.includes(mod.key);
                  return (
                    <label
                      key={mod.key}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                        checked
                          ? 'bg-white border-sky-500 text-sky-950'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-label={`${mod.label}: ${checked ? 'مختار' : 'مش مختار'}`}
                        onChange={(e) =>
                          setSelectedModules((prev) =>
                            e.target.checked
                              ? prev.includes(mod.key)
                                ? prev
                                : [...prev, mod.key]
                              : prev.filter((x) => x !== mod.key),
                          )
                        }
                        className="w-4 h-4 rounded border-slate-300 text-sky-700"
                      />
                      <span className="flex-1">{mod.label}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${checked ? 'bg-sky-100 text-sky-900' : 'bg-slate-100 text-slate-700'}`}>
                        {checked ? '✓ مختار' : 'مش مختار'}
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">
                النسخ الاحتياطي متاح دائمًا حتى لا تضيع بيانات العميل.
              </p>
            </div>

            {/* Step 3: Duration & Devices & Meta */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800">4. المدة بالأيام</label>
                  {codeType === 'full' && (
                    <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isPermanent}
                        onChange={(e) => setIsPermanent(e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-sky-700"
                      />
                      <span>دائم</span>
                    </label>
                  )}
                </div>
                <input
                  type="number"
                  min={1}
                  max={codeType === 'demo' ? 365 : 3650}
                  disabled={codeType === 'full' && isPermanent}
                  dir="ltr"
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg disabled:bg-slate-100 disabled:text-slate-400"
                />
                {!(codeType === 'full' && isPermanent) && (
                  <div className="flex flex-wrap gap-1">
                    {(codeType === 'demo' ? [1, 3, 7, 14, 30] : [30, 90, 180, 365]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDurationDays(d)}
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                          durationDays === d
                            ? 'bg-sky-700 border-sky-700 text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {d}ي
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  5. عدد الأجهزة المسموح بها
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  dir="ltr"
                  value={maxUses}
                  onChange={(e) => setMaxUses(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                />
                <div className="flex flex-wrap gap-1">
                  {[1, 2, 3, 5, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxUses(n)}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                        maxUses === n
                          ? 'bg-sky-700 border-sky-700 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  6. عدد الفروع المتاحة
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  dir="ltr"
                  value={maxBranches}
                  onChange={(e) => setMaxBranches(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                />
                <div className="flex flex-wrap gap-1">
                  {[1, 2, 3, 5, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxBranches(n)}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                        maxBranches === n
                          ? 'bg-sky-700 border-sky-700 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  صلاحية الكود قبل أول تفعيل
                </label>
                <select
                  value={ttlHours}
                  onChange={(e) => setTtlHours(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                >
                  <option value={24}>24 ساعة</option>
                  <option value={72}>3 أيام</option>
                  <option value={168}>7 أيام</option>
                  <option value={720}>30 يوماً</option>
                  <option value={2160}>90 يوماً</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  اسم العميل / المحل (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="مثال: هايبر النور"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={revokePrevUnused}
                onChange={(e) => setRevokePrevUnused(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-sky-700"
              />
              <span>إلغاء الأكواد السابقة غير المستخدمة تلقائياً عند التوليد</span>
            </label>

            {showIssueSummary && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2 text-xs text-amber-950" role="alertdialog" aria-label="ملخص قبل الإصدار">
                <div className="font-bold">ملخص قبل الإصدار — راجع قبل التأكيد</div>
                <div>نوع الترخيص: <strong>{codeType === 'full' ? 'ترخيص كامل' : 'ترخيص تجريبي'}</strong></div>
                <div>النشاط: <strong>{formatAllowedActivitiesLabel(resolveGeneratorAllowedActivities())}</strong></div>
                <div>باقة الوظائف: <strong>{selectedModules.length} من {LICENSE_MODULES.length} أقسام</strong> — {LICENSE_MODULES.filter((m) => selectedModules.includes(m.key)).map((m) => m.label).join('، ')}</div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={() => setShowIssueSummary(false)} className="px-4 py-2 rounded-lg border border-slate-300 bg-white font-bold cursor-pointer">رجوع للتعديل</button>
                  <button type="button" disabled={busy} onClick={(e) => void handleGenerateCode(e as unknown as FormEvent, false, true)} className="px-4 py-2 rounded-lg bg-sky-700 text-white font-bold cursor-pointer disabled:opacity-50">
                    {selectedModules.length === LICENSE_MODULES.length ? 'تأكيد إصدار بكل الوظائف' : 'تأكيد الإصدار'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 pt-3 border-t border-slate-100">
              <div className="flex-1 max-w-md">
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  تأكيد بكلمة مرور المالك (النسخة الكاملة) *
                </label>
                <input
                  key={`gen-pwd-${pwdNonce}`}
                  ref={genPwdRef}
                  type="password"
                  autoComplete="new-password"
                  defaultValue=""
                  dir="ltr"
                  placeholder="أدخل كلمة مرور المالك..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>{busy ? 'جارٍ التوليد...' : 'توليد كود التفعيل'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Codes History */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display font-bold text-base text-slate-900 flex items-center gap-2 tabular-nums">
              <Layers className="w-4 h-4 text-sky-700" />
              <span>سجل الأكواد ({codes.length})</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث بالعميل أو النشاط..."
                className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg w-44"
              />
              <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-[11px]">
                {(
                  [
                    { key: 'all', label: 'الكل' },
                    { key: 'active', label: 'فعال' },
                    { key: 'expired', label: 'منتهي' },
                    { key: 'revoked', label: 'ملغى' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setStatusFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      statusFilter === tab.key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {codes.some((c) => c.status !== 'revoked') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    clearAllPwdRefs(false);
                    setPendingRevokeTarget('ALL');
                    setBanner(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-bold cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>إلغاء الكل</span>
                </button>
              )}
            </div>
          </div>

          {pendingRevokeTarget === 'ALL' && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-2">
              <div className="text-xs font-bold text-red-900">
                تأكيد إلغاء جميع الأكواد وإيقاف الجلسات المرتبطة بها:
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  key={`rev-all-${pwdNonce}`}
                  ref={revokePwdRef}
                  type="password"
                  autoComplete="new-password"
                  defaultValue=""
                  dir="ltr"
                  placeholder="كلمة مرور المالك..."
                  className="flex-1 max-w-sm px-3 py-1.5 text-xs bg-white border border-red-200 rounded-lg"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingRevokeTarget(null)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirmRevoke()}
                    className="px-3.5 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    تأكيد إلغاء الكل
                  </button>
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="text-xs text-slate-500 py-6 text-center">جارٍ تحميل سجل الأكواد...</div>
          ) : filteredCodes.length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-200 rounded-xl">
              لا توجد أكواد مطابقة للعرض حالياً.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCodes.map((c) => {
                const ds = getCodeDisplayStatus(c);
                const meta = DISPLAY_STATUS_META[ds];
                const available = Math.max(0, c.maxUses - c.usedCount);
                const isDevicesOpen = expandedDevicesId === c.id;
                const isUpgradeOpen = pendingUpgradeCodeId === c.id;
                const isRevokeOpen = pendingRevokeTarget === c.id;

                return (
                  <div
                    key={c.id}
                    className="border border-slate-200 rounded-xl p-4 bg-slate-50/40 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-sm text-slate-900" dir="ltr">
                            {c.codeHint}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                              c.codeType === 'full'
                                ? 'bg-sky-50 text-sky-900 border-sky-200'
                                : 'bg-amber-50 text-amber-900 border-amber-200'
                            }`}
                          >
                            {c.codeType === 'full' ? 'كامل' : 'تجريبي'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-bold text-slate-800">
                            {formatAllowedActivitiesLabel(c.allowedActivities)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-bold text-slate-800">
                            {formatAllowedModulesLabel(normalizeAllowedModules(c.allowedModules))}
                          </span>
                          {c.label && (
                            <span className="text-xs font-semibold text-slate-700">{c.label}</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                          <span>المدة: {formatArabicDays(c.durationDays)}</span>
                          <span>
                            الأجهزة: <strong>{c.usedCount}/{c.maxUses}</strong> (متاح: {available}
                            {c.liveDevicesCount > 0 ? ` · نشط: ${c.liveDevicesCount}` : ''})
                          </span>
                          <span>
                            الفروع: <strong>{c.maxBranches ?? 1}</strong>
                          </span>
                          <span>
                            أُنشئ: {new Date(c.createdAtMs).toLocaleDateString('ar-EG')} بواسطة{' '}
                            {c.createdBy}
                          </span>
                          <span>
                            صالح للتفعيل حتى:{' '}
                            {new Date(c.codeExpiresAtMs).toLocaleDateString('ar-EG')}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDevicesId((prev) => (prev === c.id ? null : c.id))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                        >
                          <MonitorSmartphone className="w-3.5 h-3.5 text-sky-700" />
                          <span className="tabular-nums">الأجهزة ({c.devices.length})</span>
                          {isDevicesOpen ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>

                        {c.status !== 'revoked' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                clearAllPwdRefs(false);
                                if (isUpgradeOpen) {
                                  setPendingUpgradeCodeId(null);
                                  return;
                                }
                                const norm = normalizeAllowedActivities(c.allowedActivities);
                                setUpgradeAllChecked(norm === 'all');
                                setUpgradeSelection(norm === 'all' ? [...BUSINESS_TYPES] : [...norm]);
                                const mods = normalizeAllowedModules(c.allowedModules);
                                setUpgradeModules(
                                  mods === 'all' ? LICENSE_MODULES.map((m) => m.key) : [...mods],
                                );
                                setPendingUpgradeCodeId(c.id);
                                setPendingRevokeTarget(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[11px] font-bold text-sky-900 cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>ترقية النشاط والوحدات</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                clearAllPwdRefs(false);
                                setPendingRevokeTarget(isRevokeOpen ? null : c.id);
                                setPendingUpgradeCodeId(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-[11px] font-bold text-red-700 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>إلغاء</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Inline Upgrade Panel */}
                    {isUpgradeOpen && (
                      <div className="p-3.5 rounded-xl bg-white border border-sky-200 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-sky-950">
                            تعديل / ترقية الأنشطة المسموحة لهذا الكود:
                          </span>
                          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={upgradeAllChecked}
                              onChange={(e) => {
                                setUpgradeAllChecked(e.target.checked);
                                if (e.target.checked) setUpgradeSelection([...BUSINESS_TYPES]);
                              }}
                              className="w-4 h-4 rounded border-slate-300 text-emerald-700"
                            />
                            <span>كل الأنشطة</span>
                          </label>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {BUSINESS_TYPE_LIST.map((cfg) => {
                            const checked = upgradeAllChecked || upgradeSelection.includes(cfg.id);
                            return (
                              <label
                                key={cfg.id}
                                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setUpgradeAllChecked(false);
                                    if (e.target.checked) {
                                      setUpgradeSelection((prev) =>
                                        prev.includes(cfg.id) ? prev : [...prev, cfg.id],
                                      );
                                    } else {
                                      setUpgradeSelection((prev) =>
                                        prev.filter((x) => x !== cfg.id),
                                      );
                                    }
                                  }}
                                  className="w-3.5 h-3.5 rounded border-slate-300 text-sky-700"
                                />
                                <span>{cfg.shortLabel}</span>
                              </label>
                            );
                          })}
                        </div>

                        <div className="text-xs font-bold text-sky-950 pt-1">
                          الوحدات المسموحة:
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {LICENSE_MODULE_PRESETS.map((preset) => (
                            <button
                              key={preset.key}
                              type="button"
                              onClick={() =>
                                setUpgradeModules(
                                  preset.value === 'all'
                                    ? LICENSE_MODULES.map((m) => m.key)
                                    : [...preset.value],
                                )
                              }
                              className="px-2.5 py-1 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[11px] font-bold text-sky-900 cursor-pointer"
                            >
                              باقة {preset.label}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {LICENSE_MODULES.map((mod) => (
                            <label
                              key={mod.key}
                              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={upgradeModules.includes(mod.key)}
                                onChange={(e) =>
                                  setUpgradeModules((prev) =>
                                    e.target.checked
                                      ? prev.includes(mod.key)
                                        ? prev
                                        : [...prev, mod.key]
                                      : prev.filter((x) => x !== mod.key),
                                  )
                                }
                                className="w-3.5 h-3.5 rounded border-slate-300 text-sky-700"
                              />
                              <span>{mod.label}</span>
                            </label>
                          ))}
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            key={`upg-${c.id}-${pwdNonce}`}
                            ref={upgradePwdRef}
                            type="password"
                            autoComplete="new-password"
                            defaultValue=""
                            dir="ltr"
                            placeholder="كلمة مرور المالك للتأكيد..."
                            className="flex-1 max-w-sm px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPendingUpgradeCodeId(null)}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                            >
                              إلغاء
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmUpgradeCode(c)}
                              className="px-3.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              حفظ الترقية
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Inline Revoke Panel */}
                    {isRevokeOpen && (
                      <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <input
                          key={`rev-${c.id}-${pwdNonce}`}
                          ref={revokePwdRef}
                          type="password"
                          autoComplete="new-password"
                          defaultValue=""
                          dir="ltr"
                          placeholder="أدخل كلمة مرور المالك لإلغاء الكود..."
                          className="flex-1 max-w-sm px-3 py-1.5 text-xs bg-white border border-red-200 rounded-lg"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPendingRevokeTarget(null)}
                            className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            تراجع
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleConfirmRevoke()}
                            className="px-3.5 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            تأكيد الإلغاء
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Expandable Devices List */}
                    {isDevicesOpen && (
                      <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                        <div className="text-[11px] font-bold text-slate-700">
                          الأجهزة المسجلة على هذا الكود:
                        </div>
                        {c.devices.length === 0 ? (
                          <div className="text-[11px] text-slate-500">
                            لم يتم تفعيل هذا الكود على أي جهاز بعد.
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-100">
                            {c.devices.map((d) => {
                              const isPendingDeact =
                                pendingDeviceTarget?.codeId === c.id &&
                                pendingDeviceTarget?.didHash === d.didHash;
                              return (
                                <div key={d.didHash} className="py-2 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <div className="space-y-0.5">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-bold text-slate-900">{d.label}</span>
                                        <span className="font-mono text-slate-500" dir="ltr">
                                          #{d.fingerprint}
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                            d.expired
                                              ? 'bg-amber-100 text-amber-800'
                                              : 'bg-emerald-100 text-emerald-800'
                                          }`}
                                        >
                                          {d.expired ? 'منتهي' : 'نشط'}
                                        </span>
                                      </div>
                                      <div className="text-[10px] text-slate-500 tabular-nums">
                                        فُعّل: {formatDateTimeLabel(d.activatedAtMs)} ·{' '}
                                        {d.expiresAtMs
                                          ? `ينتهي: ${new Date(d.expiresAtMs).toLocaleDateString('ar-EG')}`
                                          : 'دائم بلا انتهاء'}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        clearAllPwdRefs(false);
                                        setPendingDeviceTarget(
                                          isPendingDeact
                                            ? null
                                            : { codeId: c.id, didHash: d.didHash, label: d.label },
                                        );
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>إلغاء تفعيل الجهاز</span>
                                    </button>
                                  </div>
                                  {isPendingDeact && (
                                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 flex flex-col sm:flex-row gap-2">
                                      <input
                                        key={`dev-${d.didHash}-${pwdNonce}`}
                                        ref={devicePwdRef}
                                        type="password"
                                        autoComplete="new-password"
                                        defaultValue=""
                                        dir="ltr"
                                        placeholder="كلمة مرور المالك للتأكيد..."
                                        className="flex-1 max-w-xs px-2.5 py-1.5 text-xs bg-white border border-red-200 rounded-lg"
                                      />
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setPendingDeviceTarget(null)}
                                          className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                                        >
                                          تراجع
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void handleConfirmDeactivateDevice()}
                                          className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                        >
                                          تأكيد
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Central support contact (owner only) */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Headset className="w-4 h-4 text-teal-700" />
            <span>رقم التواصل / الدعم المركزي</span>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            الرقم ده بيظهر لكل العملاء في «تواصل / دعم» (واتساب واتصال)، وبتغيّره من هنا بس — العميل ما يقدرش يغيّره. اكتبه بكود الدولة، وسيبه فاضي وامسحه لو عايز تلغيه.
          </p>
          <form
            noValidate
            onSubmit={handleSaveCentralSupport}
            autoComplete="off"
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                رقم التواصل / الدعم المركزي
              </label>
              <input
                type="tel"
                inputMode="tel"
                dir="ltr"
                value={centralSupportPhone}
                onChange={(e) => setCentralSupportPhone(e.target.value)}
                placeholder={centralSupportLoaded ? '+20xxxxxxxxxx' : 'جارٍ التحميل…'}
                aria-label="رقم التواصل / الدعم المركزي"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                تأكيد بكلمة مرور المالك (النسخة الكاملة) *
              </label>
              <input
                key={`support-pw-${pwdNonce}`}
                ref={supportPwdRef}
                type="password"
                autoComplete="new-password"
                defaultValue=""
                dir="ltr"
                placeholder="أدخل كلمة مرور المالك..."
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'جارٍ الحفظ...' : 'حفظ رقم الدعم المركزي'}
              </button>
            </div>
          </form>
        </section>

        {/* Owner Password Change */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-sky-700" />
                <span>كلمة مرور المالك الأساسية (قبل PIN)</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearAllPwdRefs(true);
                  setPwPanelOpen((v) => !v);
                }}
                className="px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-semibold cursor-pointer"
              >
                {pwPanelOpen ? 'إخفاء' : 'تغيير كلمة المرور'}
              </button>
            </div>
            {pwPanelOpen && (
              <form
                noValidate
                onSubmit={handleChangeOwnerPassword}
                autoComplete="off"
                className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    كلمة المرور الحالية *
                  </label>
                  <input
                    key={`curr-pw-${pwdNonce}`}
                    ref={currPwRef}
                    type="password"
                    autoComplete="new-password"
                    defaultValue=""
                    dir="ltr"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    كلمة المرور الجديدة * (10 أحرف على الأقل)
                  </label>
                  <input
                    key={`new-pw-${pwdNonce}`}
                    ref={newPwRef}
                    type="password"
                    autoComplete="new-password"
                    defaultValue=""
                    dir="ltr"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">تأكيد كلمة المرور الجديدة *</label>
                  <input key={`confirm-pw-${pwdNonce}`} ref={confirmPwRef} type="password" autoComplete="new-password" defaultValue="" dir="ltr"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
                </div>
                <p className="sm:col-span-2 text-[11px] text-slate-500">بعد التغيير، أي جلسة مالك مفتوحة على جهاز تاني هتتقفل ولازم تدخل بالكلمة الجديدة. الكلمة الجديدة بتتحفظ وتتقدّم على كلمة Secrets.</p>
                <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={revokeAllOnPwChange}
                    onChange={(e) => setRevokeAllOnPwChange(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-sky-700"
                  />
                  <span>إلغاء جميع أكواد العملاء الحالية أيضاً</span>
                </label>
                <div className="sm:col-span-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPwPanelOpen(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    حفظ كلمة المرور
                  </button>
                </div>
              </form>
            )}
</section>

        {/* License Audit Log */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-bold text-base text-slate-900 flex items-center gap-2 tabular-nums">
              <History className="w-4 h-4 text-sky-700" />
              <span>سجل التدقيق للتراخيص ({auditEntries.length})</span>
            </h2>
          </div>
          {auditEntries.length === 0 ? (
            <div className="text-xs text-slate-500 py-4 text-center">
              لا توجد عمليات مسجلة بعد.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl max-h-96 overflow-y-auto">
              {auditEntries.slice(0, 100).map((entry) => (
                <div key={entry.id} className="px-4 py-2.5 text-xs space-y-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          entry.outcome === 'ok'
                            ? 'bg-emerald-100 text-emerald-800'
                            : entry.outcome === 'blocked'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {entry.outcome === 'ok'
                          ? 'نجاح'
                          : entry.outcome === 'blocked'
                            ? 'محظور'
                            : 'فشل'}
                      </span>
                      <span className="font-bold text-slate-900">
                        {AUDIT_ACTION_LABELS[entry.action] || entry.action}
                      </span>
                      {entry.codeHint && (
                        <span className="font-mono text-slate-700" dir="ltr">
                          {entry.codeHint}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {formatDateTimeLabel(entry.timestampMs)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                    {entry.details && <span>{entry.details}</span>}
                    {entry.actorName && <span>· بواسطة: {entry.actorName}</span>}
                    {entry.deviceFingerprint && (
                      <span className="font-mono text-slate-400" dir="ltr">
                        #{entry.deviceFingerprint}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      {showRevokeConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setShowRevokeConfirm(false);
            setRevokePrevUnused(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-bold text-slate-900">
              لو كملت، هتتلغي كل أكواد التفعيل السابقة غير المستخدمة، حتى لو اتبعتت للعملاء. هل
              تريد المتابعة؟
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={(e) => void handleGenerateCode(e as unknown as FormEvent, true, true)}
                className="flex-1 px-4 py-2 text-xs font-bold bg-red-600 text-white rounded-lg disabled:opacity-50"
              >
                تأكيد الإلغاء والتوليد
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowRevokeConfirm(false);
                  setRevokePrevUnused(false);
                }}
                className="flex-1 px-4 py-2 text-xs font-bold bg-slate-100 text-slate-800 rounded-lg"
              >
                رجوع
              </button>
            </div>
          </div>
        </div>
      )}
      </main>
    </div>
  );
}
