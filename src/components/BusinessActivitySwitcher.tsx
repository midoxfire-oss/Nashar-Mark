import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Database, KeyRound, Lock, RefreshCw } from 'lucide-react';
import {
  ACTIVITY_SWITCH_NOTICE,
  BUSINESS_TYPE_LIST,
  getBusinessTypeConfig,
  resolveBusinessType,
} from '../lib/businessTypes';
import {
  formatAllowedActivitiesLabel,
  getActivityUpgradeMessage,
  isActivityAllowedByLicense,
  isLicenseActivityRestricted,
  type LicenseAllowedActivities,
} from '../lib/licenseActivity';
import type { BusinessType } from '../types/shop';

interface BusinessActivitySwitcherProps {
  businessType?: BusinessType;
  canChangeBusinessType: boolean;
  allowedActivities?: LicenseAllowedActivities;
  isReadOnly?: boolean;
  isWorkspaceEmpty: boolean;
  isDemoOnlyWorkspace: boolean;
  onSelectBusinessType: (next: BusinessType) => Promise<void>;
  onSeedSampleData: (targetType: BusinessType) => Promise<void>;
  onReplaceDemoData: (targetType: BusinessType) => Promise<void>;
  onOpenUpgradeModal?: () => void;
}

export function BusinessActivitySwitcher({
  businessType,
  canChangeBusinessType,
  allowedActivities = 'all',
  isReadOnly = false,
  isWorkspaceEmpty,
  isDemoOnlyWorkspace,
  onSelectBusinessType,
  onSeedSampleData,
  onReplaceDemoData,
  onOpenUpgradeModal,
}: BusinessActivitySwitcherProps) {
  const activeId = resolveBusinessType(businessType);
  const activeCfg = getBusinessTypeConfig(activeId);
  const ActiveIcon = activeCfg.icon;
  const restricted = isLicenseActivityRestricted(allowedActivities);

  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  async function handleChoose(next: BusinessType) {
    if (!canChangeBusinessType || busyId) return;
    if (next === activeId) {
      setOpen(false);
      return;
    }
    if (!isActivityAllowedByLicense(next, allowedActivities)) {
      setErrorMsg(null);
      setUpgradePrompt(getActivityUpgradeMessage(allowedActivities, activeId));
      return;
    }
    setBusyId(next);
    setErrorMsg(null);
    setUpgradePrompt(null);
    try {
      await onSelectBusinessType(next);
      if (!isWorkspaceEmpty && !isDemoOnlyWorkspace) {
        setOpen(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تغيير نوع النشاط.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCatalogAction(mode: 'seed' | 'replace') {
    if (!canChangeBusinessType || busyId || isReadOnly) return;
    setBusyId(mode);
    setErrorMsg(null);
    try {
      if (mode === 'seed') {
        await onSeedSampleData(activeId);
      } else {
        await onReplaceDemoData(activeId);
      }
      setOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل أصناف النشاط.');
    } finally {
      setBusyId(null);
    }
  }

  if (!canChangeBusinessType) {
    return (
      <div
        className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 whitespace-nowrap"
        title={
          isReadOnly
            ? `نوع النشاط: ${activeCfg.label} (وضع القراءة فقط)`
            : `نوع النشاط: ${activeCfg.label} (التغيير للمدير فقط)`
        }
      >
        <ActiveIcon className="w-3.5 h-3.5 text-sky-700 shrink-0" />
        <span>{activeCfg.shortLabel}</span>
        {restricted && <Lock className="w-3 h-3 text-amber-600 shrink-0" />}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setErrorMsg(null);
          setUpgradePrompt(null);
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-haspopup="menu"
        title={
          restricted
            ? `النشاط المرخص: ${formatAllowedActivitiesLabel(allowedActivities)}`
            : 'تبديل نوع نشاط المحل أو المتجر'
        }
        className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
      >
        <ActiveIcon className="w-3.5 h-3.5 text-sky-700 shrink-0" />
        <span className="hidden md:inline">{activeCfg.shortLabel}</span>
        {restricted && <Lock className="w-3 h-3 text-amber-600 shrink-0" />}
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          dir="rtl"
          className="absolute left-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-white border border-slate-200 shadow-xl z-50 overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/70 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900">نوع نشاط المحل / المتجر</div>
              {restricted && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold whitespace-nowrap">
                  <Lock className="w-2.5 h-2.5" />
                  <span>{formatAllowedActivitiesLabel(allowedActivities)}</span>
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-600 leading-snug">
              {ACTIVITY_SWITCH_NOTICE}
            </div>
          </div>

          {upgradePrompt && (
            <div className="mx-3 mt-2.5 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 space-y-2">
              <div className="flex items-start gap-1.5 font-semibold leading-snug">
                <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                <span>{upgradePrompt}</span>
              </div>
              {onOpenUpgradeModal && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenUpgradeModal();
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" />
                  <span>ترقية الترخيص / إدخال كود جديد</span>
                </button>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="mx-3 mt-2.5 p-2 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700">
              {errorMsg}
            </div>
          )}

          <div className="p-2 space-y-1 max-h-72 overflow-y-auto">
            {BUSINESS_TYPE_LIST.map((cfg) => {
              const Icon = cfg.icon;
              const selected = cfg.id === activeId;
              const isSaving = busyId === cfg.id;
              const allowed = isActivityAllowedByLicense(cfg.id, allowedActivities);
              return (
                <button
                  key={cfg.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  aria-disabled={!allowed}
                  disabled={Boolean(busyId)}
                  onClick={() => void handleChoose(cfg.id)}
                  className={`w-full flex items-start gap-2.5 p-2.5 rounded-lg text-right transition-colors cursor-pointer disabled:opacity-60 ${
                    selected
                      ? 'bg-sky-50 border border-sky-200 text-sky-950'
                      : allowed
                        ? 'border border-transparent hover:bg-slate-50 text-slate-800'
                        : 'border border-transparent bg-slate-50/60 hover:bg-amber-50/50 text-slate-500'
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      selected
                        ? 'bg-sky-700 text-white'
                        : allowed
                          ? 'bg-slate-100 text-slate-600'
                          : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate">{cfg.label}</span>
                      {selected && !isSaving && (
                        <Check className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                      )}
                      {isSaving && (
                        <RefreshCw className="w-3.5 h-3.5 text-sky-700 shrink-0 animate-spin" />
                      )}
                      {!allowed && !selected && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 shrink-0">
                          <Lock className="w-3 h-3" />
                          <span>غير مرخص</span>
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-snug line-clamp-2">
                      {cfg.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {!isReadOnly && (isWorkspaceEmpty || isDemoOnlyWorkspace) && (
            <div className="px-3 py-2.5 border-t border-slate-100 bg-amber-50/70">
              {isWorkspaceEmpty ? (
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => void handleCatalogAction('seed')}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Database className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {busyId === 'seed'
                      ? 'جارٍ التحميل...'
                      : `تحميل 8 أصناف بداية (${activeCfg.shortLabel})`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => void handleCatalogAction('replace')}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${busyId === 'replace' ? 'animate-spin' : ''}`} />
                  <span>
                    {busyId === 'replace'
                      ? 'جارٍ التحديث...'
                      : `تبديل الأصناف التجريبية إلى (${activeCfg.shortLabel})`}
                  </span>
                </button>
              )}
            </div>
          )}

          {restricted && onOpenUpgradeModal && (
            <div className="px-3 py-2 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-600">لإضافة أنشطة أخرى:</span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenUpgradeModal();
                }}
                className="inline-flex items-center gap-1 font-bold text-sky-700 hover:text-sky-900 cursor-pointer"
              >
                <KeyRound className="w-3 h-3" />
                <span>ترقية الترخيص</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
