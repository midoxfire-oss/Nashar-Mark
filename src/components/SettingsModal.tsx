import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Database,
  Download,
  FileCheck2,
  KeyRound,
  Lock,
  Moon,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Percent,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Type,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAppearance } from '../hooks/useAppearance';
import { verifyStaffPin, type EffectiveStaffPermissions } from '../lib/staffAuth';
import {
  APP_FONTS,
  ICON_STYLES,
  THEME_PALETTES,
  type AppFont,
  type ThemePalette,
} from '../lib/theme';
import {
  ACTIVITY_SWITCH_NOTICE,
  BUSINESS_TYPE_LIST,
  getBusinessTypeConfig,
  resolveBusinessType,
} from '../lib/businessTypes';
import { extractTaxDigits } from '../lib/etaUtils';
import {
  formatAllowedActivitiesLabel,
  getActivityUpgradeMessage,
  isActivityAllowedByLicense,
  isLicenseActivityRestricted,
  normalizeAllowedActivities,
  type LicenseAllowedActivities,
} from '../lib/licenseActivity';
import { isValidSaudiVatNumber, MARKET_PRESETS, sanitizeMarketTaxNumbers } from '../lib/taxUtils';
import { fetchEtaServerStatus } from '../services/etaService';
import { normalizeSupportPhone, sanitizeSupportPhone, SUPPORT_INVALID_MESSAGE } from '../lib/supportContact';
import { compressShopLogoFile } from '../lib/itemImages';
import type { LicenseStatusResponse } from '../services/licenseService';
import {
  CURRENCIES,
  SCHEMA_LIMITS,
  type BusinessType,
  type FoodCostMethod,
  type MarketCode,
  type PrintPaperSize,
  type ShopProfile,
  type StaffUser,
} from '../types/shop';

export interface ShopSettingsUpdates {
  shopName: string;
  currency: string;
  phone: string;
  address: string;
  idleLockMinutes?: number;
  market?: MarketCode;
  businessType?: BusinessType;
  taxEnabled?: boolean;
  taxRate?: number;
  taxInclusive?: boolean;
  taxRegistrationNumber?: string;
  marketTaxNumbers?: Partial<Record<MarketCode, string>>;
  foodCostAlertPercent?: number;
  foodCostMethod?: FoodCostMethod;
  requireOpenShift?: boolean;
  maxDiscountWithoutPin?: number;
  printPaperSize?: PrintPaperSize;
  logoUrl?: string;
  showKitchenPreview?: boolean;
  showMenuQrOnInvoice?: boolean;
  invoiceFooterMessage?: string;
  supportPhone?: string;
  etaEnabled?: boolean;
  etaEnvironment?: 'preprod' | 'prod';
  etaActivityCode?: string;
  etaBranchId?: string;
  etaDocumentTypeVersion?: '0.9' | '1.0';
  etaDefaultItemType?: 'EGS' | 'GS1';
  etaDefaultItemCode?: string;
  etaIssuerGovernorate?: string;
  etaIssuerRegionCity?: string;
  etaIssuerStreet?: string;
  etaIssuerBuildingNumber?: string;
}

interface SettingsModalProps {
  uid: string;
  shop: ShopProfile;
  hasItems?: boolean;
  isWorkspaceEmpty: boolean;
  isDemoOnlyWorkspace?: boolean;
  demoCount: number;
  activeStaff?: StaffUser | null;
  permissions?: EffectiveStaffPermissions;
  licenseStatus?: LicenseStatusResponse | null;
  allowedActivities?: LicenseAllowedActivities;
  isReadOnly?: boolean;
  onLockLicense?: () => Promise<void>;
  onOpenUpgradeModal?: () => void;
  onOpenOwnerPanel?: () => void;
  onSave: (updates: Partial<ShopSettingsUpdates>) => Promise<void>;
  onSeedSampleData: (targetType?: BusinessType) => Promise<void>;
  onReplaceDemoData?: (targetType: BusinessType) => Promise<void>;
  onClearDemoData: () => Promise<void>;
  onDownloadBackup: () => void;
  onFactoryReset: (options: { wipeStaff: boolean }) => Promise<void>;
  onClose: () => void;
}

const IDLE_LOCK_OPTIONS = [1, 2, 3, 5, 10, 15, 30, 60];

const PALETTE_SWATCH_CLASSES: Record<
  ThemePalette,
  { sidebar: string; canvas: string; accent: string; bar: string }
> = {
  harbor: {
    sidebar: 'bg-[#0a2d36]',
    canvas: 'bg-[#0a2d36]',
    accent: 'bg-[#0f5666]',
    bar: 'bg-[#d4a650]',
  },
  mediterranean: {
    sidebar: 'bg-[#ffffff] border-l border-[#dbe4ef]',
    canvas: 'bg-[#1d5fa7]',
    accent: 'bg-[#1d5fa7]',
    bar: 'bg-[#1d5fa7]',
  },
  ledger: {
    sidebar: 'bg-[#0d2b26]',
    canvas: 'bg-[#0d2b26]',
    accent: 'bg-[#0f6b58]',
    bar: 'bg-[#73c7b2]',
  },
};

const FONT_PREVIEW_CLASSES: Record<AppFont, string> = {
  alexandria: "font-['Alexandria','IBM_Plex_Sans_Arabic',sans-serif]",
  cairo: "font-['Cairo','IBM_Plex_Sans_Arabic',sans-serif]",
  tajawal: "font-['Tajawal','IBM_Plex_Sans_Arabic',sans-serif]",
  classic: "font-['Readex_Pro','IBM_Plex_Sans_Arabic',sans-serif]",
};

export function SettingsModal({
  uid,
  shop,
  isWorkspaceEmpty,
  isDemoOnlyWorkspace = false,
  demoCount,
  activeStaff,
  permissions,
  licenseStatus,
  allowedActivities,
  isReadOnly = false,
  onLockLicense,
  onOpenUpgradeModal,
  onOpenOwnerPanel,
  onSave,
  onSeedSampleData,
  onReplaceDemoData,
  onClearDemoData,
  onDownloadBackup,
  onFactoryReset,
  onClose,
}: SettingsModalProps) {
  const { appearance, updateAppearance, resetAppearance } = useAppearance();
  const [shopName, setShopName] = useState(shop.shopName);
  const [currency, setCurrency] = useState(shop.currency);
  const [phone, setPhone] = useState(shop.phone || '');
  const [supportPhone, setSupportPhone] = useState(shop.supportPhone || '');
  const [supportPhoneError, setSupportPhoneError] = useState<string | null>(null);
  const [address, setAddress] = useState(shop.address || '');
  const [idleLockMinutes, setIdleLockMinutes] = useState<number>(shop.idleLockMinutes ?? 5);

  const initialMarket: MarketCode = shop.market || (shop.currency === 'ر.س' ? 'SA' : 'EG');
  const [market, setMarket] = useState<MarketCode>(initialMarket);
  const [businessType, setBusinessType] = useState<BusinessType>(() =>
    resolveBusinessType(shop.businessType),
  );
  const [activityUpgradeMsg, setActivityUpgradeMsg] = useState<string | null>(null);
  const effectiveAllowed =
    allowedActivities ??
    (licenseStatus?.license.isOwner
      ? 'all'
      : normalizeAllowedActivities(licenseStatus?.license.allowedActivities));
  const licenseRestricted = isLicenseActivityRestricted(effectiveAllowed);
  const isOwnerLicense = Boolean(
    licenseStatus?.license.valid &&
      licenseStatus.license.mode === 'full' &&
      licenseStatus.license.isOwner,
  );
  const businessCfg = getBusinessTypeConfig(businessType);
  const ActivityIcon = businessCfg.icon;

  useEffect(() => {
    setBusinessType(resolveBusinessType(shop.businessType));
    setActivityUpgradeMsg(null);
  }, [shop.businessType, effectiveAllowed]);
  const [taxEnabled, setTaxEnabled] = useState<boolean>(Boolean(shop.taxEnabled));
  const [taxRate, setTaxRate] = useState<number>(
    shop.taxRate ?? MARKET_PRESETS[shop.market || 'EG'].defaultTaxRate,
  );
  const [taxInclusive, setTaxInclusive] = useState<boolean>(shop.taxInclusive !== false);
  const [taxRegistrationNumber, setTaxRegistrationNumber] = useState<string>(
    shop.taxRegistrationNumber || '',
  );
  const [marketTaxDraft, setMarketTaxDraft] = useState<Partial<Record<MarketCode, string>>>(() => ({
    ...sanitizeMarketTaxNumbers(shop.marketTaxNumbers, SCHEMA_LIMITS.TAX_REG_MAX),
    ...(shop.taxRegistrationNumber?.trim()
      ? { [initialMarket]: shop.taxRegistrationNumber.trim().slice(0, SCHEMA_LIMITS.TAX_REG_MAX) }
      : {}),
  }));

  const [foodCostAlertPercent, setFoodCostAlertPercent] = useState<number>(
    shop.foodCostAlertPercent ?? 35,
  );
  const [foodCostMethod, setFoodCostMethod] = useState<FoodCostMethod>(
    shop.foodCostMethod || 'lastPurchase',
  );
  const [requireOpenShift, setRequireOpenShift] = useState<boolean>(Boolean(shop.requireOpenShift));
  const [maxDiscountWithoutPin, setMaxDiscountWithoutPin] = useState<number>(
    typeof shop.maxDiscountWithoutPin === 'number' ? shop.maxDiscountWithoutPin : 10,
  );
  const [logoUrl, setLogoUrl] = useState(shop.logoUrl || '');
  const [logoBusy, setLogoBusy] = useState(false);
  const [printPaperSize, setPrintPaperSize] = useState<PrintPaperSize>(
    shop.printPaperSize || '80mm',
  );
  const [showKitchenPreview, setShowKitchenPreview] = useState<boolean>(
    Boolean(shop.showKitchenPreview),
  );
  const [showMenuQrOnInvoice, setShowMenuQrOnInvoice] = useState<boolean>(
    shop.showMenuQrOnInvoice !== false,
  );
  const [invoiceFooterMessage, setInvoiceFooterMessage] = useState(shop.invoiceFooterMessage || '');

  // Optional Egyptian ETA e-invoicing config (non-secret fields only)
  const [etaEnabled, setEtaEnabled] = useState<boolean>(Boolean(shop.etaEnabled));
  const [etaEnvironment, setEtaEnvironment] = useState<'preprod' | 'prod'>(
    shop.etaEnvironment === 'prod' ? 'prod' : 'preprod',
  );
  const [etaActivityCode, setEtaActivityCode] = useState<string>(shop.etaActivityCode || '5610');
  const [etaBranchId, setEtaBranchId] = useState<string>(shop.etaBranchId || '0');
  const [etaDocumentTypeVersion, setEtaDocumentTypeVersion] = useState<'0.9' | '1.0'>(
    shop.etaDocumentTypeVersion === '1.0' ? '1.0' : '0.9',
  );
  const [etaDefaultItemType, setEtaDefaultItemType] = useState<'EGS' | 'GS1'>(
    shop.etaDefaultItemType === 'GS1' ? 'GS1' : 'EGS',
  );
  const [etaDefaultItemCode, setEtaDefaultItemCode] = useState<string>(
    shop.etaDefaultItemCode || '',
  );
  const [etaIssuerGovernorate, setEtaIssuerGovernorate] = useState<string>(
    shop.etaIssuerGovernorate || '',
  );
  const [etaIssuerRegionCity, setEtaIssuerRegionCity] = useState<string>(
    shop.etaIssuerRegionCity || '',
  );
  const [etaIssuerStreet, setEtaIssuerStreet] = useState<string>(shop.etaIssuerStreet || '');
  const [etaIssuerBuildingNumber, setEtaIssuerBuildingNumber] = useState<string>(
    shop.etaIssuerBuildingNumber || '',
  );
  const [etaServerConfigured, setEtaServerConfigured] = useState<boolean | null>(null);

  const [saving, setSaving] = useState(false);
  const [savingActivityOnly, setSavingActivityOnly] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Demo mode isolation
  const [demoStep, setDemoStep] = useState<'idle' | 'confirm'>('idle');
  const [demoAck, setDemoAck] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);

  // Granular settings & license permissions
  const isManagerAccount = !activeStaff || activeStaff.isOwnerAdmin || activeStaff.role === 'مدير';
  const canEditGeneralSettings = permissions ? permissions.canManageSettings : true;
  const canChangeBusinessType = permissions ? permissions.canChangeBusinessType : isManagerAccount;
  const canManageLicenses = permissions ? permissions.canManageLicenses : isManagerAccount;
  const [licenseBusy, setLicenseBusy] = useState(false);

  const adminPinRef = useRef<HTMLInputElement | null>(null);

  // Factory reset
  const [resetPanelOpen, setResetPanelOpen] = useState(false);
  const [resetBackupDownloaded, setResetBackupDownloaded] = useState(false);
  const [wipeStaff, setWipeStaff] = useState(false);
  const [confirmWord, setConfirmWord] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const clearAllLicenseSecrets = useCallback(() => {
    setAdminPin('');
    if (adminPinRef.current) adminPinRef.current.value = '';
  }, []);

  const handleCloseModal = useCallback(() => {
    clearAllLicenseSecrets();
    onClose();
  }, [clearAllLicenseSecrets, onClose]);

  useEffect(() => {
    return () => {
      clearAllLicenseSecrets();
    };
  }, [clearAllLicenseSecrets]);

  function handleMarketChange(next: MarketCode) {
    const updatedDraft: Partial<Record<MarketCode, string>> = {
      ...marketTaxDraft,
      [market]: taxRegistrationNumber.trim().slice(0, SCHEMA_LIMITS.TAX_REG_MAX),
    };
    setMarketTaxDraft(updatedDraft);
    setMarket(next);
    if (updatedDraft[next]) {
      setTaxRegistrationNumber(updatedDraft[next]!);
    }
    const preset = MARKET_PRESETS[next];
    if (next !== 'OTHER') {
      setCurrency(preset.currency);
      setTaxRate(preset.defaultTaxRate);
      setTaxEnabled(preset.defaultTaxEnabled);
      setTaxInclusive(preset.defaultTaxInclusive);
    }
  }

  useEffect(() => {
    if (market !== 'EG' || !canEditGeneralSettings) return;
    let cancelled = false;
    void fetchEtaServerStatus().then((st) => {
      if (!cancelled) setEtaServerConfigured(st.configured);
    });
    return () => {
      cancelled = true;
    };
  }, [market, canEditGeneralSettings]);

  const egTaxDigits = extractTaxDigits(
    market === 'EG' ? taxRegistrationNumber : marketTaxDraft.EG || '',
  );
  const hasValidEgTaxNumber = egTaxDigits.length === 9;

  async function handleSaveBusinessTypeOnly() {
    if (!canChangeBusinessType) {
      setMessage({ type: 'err', text: 'تحديد أو تغيير نوع النشاط مقتصر على المدير فقط.' });
      return;
    }
    if (!isActivityAllowedByLicense(businessType, effectiveAllowed)) {
      const msg = getActivityUpgradeMessage(effectiveAllowed, resolveBusinessType(shop.businessType));
      setActivityUpgradeMsg(msg);
      setMessage({ type: 'err', text: msg });
      return;
    }
    setSavingActivityOnly(true);
    setMessage(null);
    try {
      await onSave({ businessType });
      setMessage({
        type: 'ok',
        text: `تم حفظ نوع النشاط «${businessCfg.label}» بنجاح.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ نوع النشاط.',
      });
    } finally {
      setSavingActivityOnly(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditGeneralSettings) {
      setMessage({ type: 'err', text: 'ليس لديك صلاحية تعديل إعدادات المحل.' });
      return;
    }
    if (!shopName.trim()) {
      setMessage({ type: 'err', text: 'يرجى إدخال اسم المحل أو المتجر.' });
      return;
    }
    if (supportPhone.trim() && !normalizeSupportPhone(supportPhone, market)) {
      setSupportPhoneError(SUPPORT_INVALID_MESSAGE);
      setMessage({ type: 'err', text: SUPPORT_INVALID_MESSAGE });
      return;
    }
    setSupportPhoneError(null);
    if (market === 'SA' && taxRegistrationNumber.trim() && !isValidSaudiVatNumber(taxRegistrationNumber)) {
      setMessage({
        type: 'err',
        text: 'الرقم الضريبي السعودي يجب أن يكون 15 رقماً يبدأ وينتهي برقم 3، وإلا لن يظهر رمز QR صحيح على الفواتير.',
      });
      return;
    }
    if (market === 'EG' && etaEnabled && !hasValidEgTaxNumber) {
      setMessage({
        type: 'err',
        text: 'يجب إدخال رقم تسجيل ضريبي مصري صحيح من 9 أرقام لتفعيل الفاتورة الإلكترونية (ETA).',
      });
      return;
    }
    if (
      canChangeBusinessType &&
      businessType !== resolveBusinessType(shop.businessType) &&
      !isActivityAllowedByLicense(businessType, effectiveAllowed)
    ) {
      const msg = getActivityUpgradeMessage(effectiveAllowed, resolveBusinessType(shop.businessType));
      setActivityUpgradeMsg(msg);
      setMessage({ type: 'err', text: msg });
      return;
    }
    setSaving(true);
    setMessage(null);
    const trimmedTaxReg = taxRegistrationNumber.trim().slice(0, SCHEMA_LIMITS.TAX_REG_MAX);
    const nextMarketTaxNumbers: Partial<Record<MarketCode, string>> = {
      ...marketTaxDraft,
      [market]: trimmedTaxReg,
    };
    const nextEtaEnabled = market === 'EG' ? etaEnabled && hasValidEgTaxNumber : false;
    try {
      await onSave({
        shopName,
        currency,
        phone,
        address,
        idleLockMinutes,
        market,
        ...(canChangeBusinessType ? { businessType } : {}),
        taxEnabled,
        taxRate: Math.max(0, Math.min(50, Number(taxRate) || 0)),
        taxInclusive,
        taxRegistrationNumber: trimmedTaxReg,
        marketTaxNumbers: nextMarketTaxNumbers,
        foodCostAlertPercent: Math.max(5, Math.min(95, Number(foodCostAlertPercent) || 35)),
        foodCostMethod,
        requireOpenShift,
        maxDiscountWithoutPin: Math.max(0, Math.min(100, Number(maxDiscountWithoutPin) || 0)),
        printPaperSize,
        logoUrl,
        showKitchenPreview,
        showMenuQrOnInvoice,
        invoiceFooterMessage: invoiceFooterMessage.trim().slice(0, SCHEMA_LIMITS.INVOICE_FOOTER_MESSAGE_MAX),
        supportPhone: sanitizeSupportPhone(supportPhone, market),
        etaEnabled: nextEtaEnabled,
        etaEnvironment,
        etaActivityCode: etaActivityCode.trim().slice(0, 20),
        etaBranchId: etaBranchId.trim().slice(0, 20),
        etaDocumentTypeVersion,
        etaDefaultItemType,
        etaDefaultItemCode: etaDefaultItemCode.trim().slice(0, 64),
        etaIssuerGovernorate: etaIssuerGovernorate.trim().slice(0, 60),
        etaIssuerRegionCity: etaIssuerRegionCity.trim().slice(0, 60),
        etaIssuerStreet: etaIssuerStreet.trim().slice(0, 120),
        etaIssuerBuildingNumber: etaIssuerBuildingNumber.trim().slice(0, 30),
      });
      handleCloseModal();
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmSeedDemo() {
    if (!demoAck) return;
    setDemoBusy(true);
    setMessage(null);
    try {
      await onSeedSampleData(businessType);
      setDemoStep('idle');
      setDemoAck(false);
      setMessage({
        type: 'ok',
        text: `تم تفعيل وضع التجربة وتحميل أصناف نشاط «${businessCfg.shortLabel}» بنجاح. يمكنك حذفها في أي وقت من هنا.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحميل البيانات التجريبية.',
      });
    } finally {
      setDemoBusy(false);
    }
  }

  async function handleConfirmReplaceDemo() {
    if (!onReplaceDemoData) return;
    setDemoBusy(true);
    setMessage(null);
    try {
      await onReplaceDemoData(businessType);
      setMessage({
        type: 'ok',
        text: `تم استبدال الأصناف التجريبية بأصناف نشاط «${businessCfg.shortLabel}» بنجاح.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر استبدال الأصناف التجريبية.',
      });
    } finally {
      setDemoBusy(false);
    }
  }

  async function handleConfirmClearDemo() {
    setDemoBusy(true);
    setMessage(null);
    try {
      await onClearDemoData();
      setConfirmClearDemo(false);
      setMessage({ type: 'ok', text: 'تم حذف جميع البيانات التجريبية بنجاح.' });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف البيانات التجريبية.',
      });
    } finally {
      setDemoBusy(false);
    }
  }

  async function handleConfirmFactoryReset() {
    setResetError(null);
    if (!resetBackupDownloaded) {
      setResetError('يلزم تنزيل نسخة احتياطية (JSON) أولاً قبل تنفيذ إعادة ضبط المصنع.');
      return;
    }
    if (confirmWord.trim() !== 'تصفير') {
      setResetError('يرجى كتابة كلمة "تصفير" بالضبط لتأكيد العملية.');
      return;
    }

    if (activeStaff?.hasPin && activeStaff.pinHash) {
      const pin = adminPin.trim();
      setAdminPin('');
      if (adminPinRef.current) adminPinRef.current.value = '';
      if (!pin) {
        setResetError('يرجى إدخال رمز الدخول (PIN) الخاص بك للمتابعة.');
        return;
      }
      const valid = await verifyStaffPin(uid, pin, activeStaff.pinHash);
      if (!valid) {
        setResetError('رمز الدخول غير صحيح.');
        return;
      }
    }

    setResetting(true);
    try {
      await onFactoryReset({ wipeStaff });
      handleCloseModal();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'تعذر تنفيذ إعادة ضبط المصنع.');
    } finally {
      setAdminPin('');
      if (adminPinRef.current) adminPinRef.current.value = '';
      setResetting(false);
    }
  }



  async function handleLockNow() {
    if (!onLockLicense) return;
    setLicenseBusy(true);
    try {
      handleCloseModal();
      await onLockLicense();
    } finally {
      setLicenseBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <h3 className="font-display text-base font-bold text-slate-900">
            إعدادات المحل والمظهر
          </h3>
          <button
            type="button"
            onClick={handleCloseModal}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-6 overflow-y-auto">
          {message && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                message.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {message.text}
            </div>
          )}

          {(canChangeBusinessType || canEditGeneralSettings) && (
            <section className="rounded-xl border border-sky-200 bg-sky-50/40 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <ActivityIcon className="w-4 h-4 text-sky-700 mt-0.5 shrink-0" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        نوع النشاط (المحل / المتجر)
                      </h4>
                      {licenseRestricted && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">
                          <Lock className="w-3 h-3" />
                          <span>المرخص: {formatAllowedActivitiesLabel(effectiveAllowed)}</span>
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {ACTIVITY_SWITCH_NOTICE}
                    </p>
                  </div>
                </div>
                {canChangeBusinessType && !canEditGeneralSettings && (
                  <button
                    type="button"
                    disabled={savingActivityOnly || businessType === resolveBusinessType(shop.businessType)}
                    onClick={() => void handleSaveBusinessTypeOnly()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingActivityOnly ? 'جارٍ الحفظ...' : 'حفظ نوع النشاط'}</span>
                  </button>
                )}
              </div>

              {activityUpgradeMsg && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                  <div className="flex items-center gap-2 font-semibold">
                    <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>{activityUpgradeMsg}</span>
                  </div>
                  {onOpenUpgradeModal && (
                    <button
                      type="button"
                      onClick={() => {
                        handleCloseModal();
                        onOpenUpgradeModal();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>ترقية / تغيير بكلمة مرور المالك</span>
                    </button>
                  )}
                </div>
              )}

              {canChangeBusinessType ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {BUSINESS_TYPE_LIST.map((cfg) => {
                    const Icon = cfg.icon;
                    const selected = businessType === cfg.id;
                    const allowed = isActivityAllowedByLicense(cfg.id, effectiveAllowed);
                    return (
                      <button
                        key={cfg.id}
                        type="button"
                        onClick={() => {
                          if (!allowed) {
                            setActivityUpgradeMsg(
                              getActivityUpgradeMessage(
                                effectiveAllowed,
                                resolveBusinessType(shop.businessType),
                              ),
                            );
                            return;
                          }
                          setActivityUpgradeMsg(null);
                          setBusinessType(cfg.id);
                        }}
                        aria-pressed={selected}
                        aria-disabled={!allowed}
                        className={`p-2.5 rounded-xl border text-right text-xs transition-all cursor-pointer flex flex-col gap-1.5 ${
                          selected
                            ? 'bg-white border-sky-700 ring-2 ring-sky-600/20 text-sky-950 font-bold'
                            : allowed
                              ? 'bg-white/80 border-slate-200 text-slate-700 hover:border-slate-300'
                              : 'bg-slate-100/70 border-slate-200 text-slate-400 hover:border-amber-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <Icon
                            className={`w-4 h-4 ${
                              selected ? 'text-sky-700' : allowed ? 'text-slate-500' : 'text-slate-400'
                            }`}
                          />
                          {!allowed && !selected && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700">
                              <Lock className="w-3 h-3" />
                              <span>غير مرخص</span>
                            </span>
                          )}
                        </div>
                        <span className="leading-snug">{cfg.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    النشاط الحالي: <strong className="text-slate-900">{businessCfg.label}</strong> —
                    تحديد أو تغيير نوع النشاط مقتصر على المدير فقط.
                  </span>
                </div>
              )}
              <div className="text-[11px] text-slate-600 bg-white/80 border border-slate-200/80 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-slate-800">{businessCfg.label}:</strong>{' '}
                  {businessCfg.description}
                </span>
                <span className="text-slate-500">
                  الخدمة الافتراضية: <strong className="text-slate-700">{businessCfg.serviceFeeLabel}</strong>
                </span>
              </div>
              {licenseRestricted && onOpenUpgradeModal && !activityUpgradeMsg && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1">
                  <span>تغيير النشاط مقفل حسب الترخيص دون حذف أي بيانات حالية.</span>
                  <button
                    type="button"
                    onClick={() => {
                      handleCloseModal();
                      onOpenUpgradeModal();
                    }}
                    className="inline-flex items-center gap-1 font-bold text-sky-700 hover:text-sky-900 cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>ترقية / تغيير بكلمة مرور المالك</span>
                  </button>
                </div>
              )}
            </section>
          )}

          <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <Palette className="w-4 h-4 text-sky-700 mt-0.5 shrink-0" />
                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    مظهر البرنامج والألوان
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    تُحفظ إعدادات المظهر على هذا الجهاز فقط دون التأثير على أي فواتير أو حسابات أو بيانات.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetAppearance}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>استعادة الافتراضي</span>
              </button>
            </div>

            {/* 4 Theme Presets */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {THEME_PALETTES.map((p) => {
                const selected = appearance.mode === 'light' && appearance.palette === p.id;
                const sw = PALETTE_SWATCH_CLASSES[p.id];
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => updateAppearance({ palette: p.id, mode: 'light' })}
                    aria-pressed={selected}
                    className={`text-right rounded-xl border p-2 bg-white transition-all cursor-pointer ${
                      selected
                        ? 'border-sky-700 ring-2 ring-sky-600/25'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="h-10 rounded-lg overflow-hidden border border-black/10 flex">
                      <div className={`w-5 shrink-0 ${sw.sidebar} flex flex-col gap-1 p-1`}>
                        <span className={`h-1.5 w-full rounded-xs ${sw.bar}`} />
                        <span className="h-1 w-2.5 rounded-xs bg-slate-400/40" />
                        <span className="h-1 w-2 rounded-xs bg-slate-400/30" />
                      </div>
                      <div className={`flex-1 ${sw.canvas} p-1.5 flex flex-col justify-between`}>
                        <div className="flex items-center justify-between gap-1">
                          <span className="h-1.5 w-7 rounded-xs bg-slate-400/45" />
                          <span className={`h-2 w-4 rounded-xs ${sw.accent}`} />
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          <span className="h-3 rounded-xs bg-white/20 border border-white/25" />
                          <span className="h-3 rounded-xs bg-white/20 border border-white/25" />
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-slate-900 truncate">{p.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-sky-700 shrink-0" />}
                    </div>
                  </button>
                );
              })}

              {/* Dark Cash-register Preset */}
              <button
                type="button"
                onClick={() => updateAppearance({ mode: 'dark' })}
                aria-pressed={appearance.mode === 'dark'}
                className={`text-right rounded-xl border p-2 bg-white transition-all cursor-pointer ${
                  appearance.mode === 'dark'
                    ? 'border-sky-700 ring-2 ring-sky-600/25'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="h-10 rounded-lg overflow-hidden border border-slate-700 flex">
                  <div className="w-5 shrink-0 bg-[#09101c] flex flex-col gap-1 p-1">
                    <span className="h-1.5 w-full rounded-xs bg-[#d4a650]" />
                    <span className="h-1 w-2.5 rounded-xs bg-slate-500/60" />
                    <span className="h-1 w-2 rounded-xs bg-slate-600/60" />
                  </div>
                  <div className="flex-1 bg-[#0b1220] p-1.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1">
                      <span className="h-1.5 w-7 rounded-xs bg-slate-500/60" />
                      <span className="h-2 w-4 rounded-xs bg-[#146c80]" />
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <span className="h-3 rounded-xs bg-[#111b2c] border border-slate-700/80" />
                      <span className="h-3 rounded-xs bg-[#111b2c] border border-slate-700/80" />
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-slate-900 truncate">كاشير ليلي</span>
                  {appearance.mode === 'dark' && <Check className="w-3.5 h-3.5 text-sky-700 shrink-0" />}
                </div>
              </button>
            </div>

            {/* Light/Dark & Sidebar Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-600 mb-1.5">وضع الإضاءة</div>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-200/70">
                  <button
                    type="button"
                    onClick={() => updateAppearance({ mode: 'light' })}
                    aria-pressed={appearance.mode === 'light'}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      appearance.mode === 'light'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>نهاري</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAppearance({ mode: 'dark' })}
                    aria-pressed={appearance.mode === 'dark'}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      appearance.mode === 'dark'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>ليلي</span>
                  </button>
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
                  القائمة الجانبية (سطح المكتب)
                </div>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-200/70">
                  <button
                    type="button"
                    onClick={() => updateAppearance({ sidebarCollapsed: false })}
                    aria-pressed={!appearance.sidebarCollapsed}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      !appearance.sidebarCollapsed
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <PanelRightOpen className="w-3.5 h-3.5" />
                    <span>مفتوحة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAppearance({ sidebarCollapsed: true })}
                    aria-pressed={appearance.sidebarCollapsed}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      appearance.sidebarCollapsed
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <PanelRightClose className="w-3.5 h-3.5" />
                    <span>مطوية</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Icon Styles */}
            <div>
              <div className="text-[11px] font-semibold text-slate-600 mb-1.5">نمط الأيقونات</div>
              <div className="grid grid-cols-3 gap-2">
                {ICON_STYLES.map((st) => {
                  const selected = appearance.iconStyle === st.id;
                  const sw = st.id === 'bold' ? 2.4 : st.id === 'duotone' ? 1.85 : 1.65;
                  const fillProp = st.id === 'duotone' ? 'currentColor' : 'none';
                  const fillOp = st.id === 'duotone' ? 0.16 : 0;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => updateAppearance({ iconStyle: st.id })}
                      aria-pressed={selected}
                      className={`flex flex-col items-center gap-1.5 px-2.5 py-2.5 rounded-xl border bg-white text-center transition-all cursor-pointer ${
                        selected
                          ? 'border-sky-700 ring-2 ring-sky-600/20 text-sky-700'
                          : 'border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <ActivityIcon
                          className="w-4 h-4"
                          strokeWidth={sw}
                          fill={fillProp}
                          fillOpacity={fillOp}
                          data-icon-plain="1"
                        />
                        <ReceiptText
                          className="w-4 h-4"
                          strokeWidth={sw}
                          fill={fillProp}
                          fillOpacity={fillOp}
                          data-icon-plain="1"
                        />
                      </div>
                      <span className="text-[11px] font-bold text-slate-900 whitespace-nowrap">
                        {st.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Arabic Fonts */}
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 mb-1.5">
                <Type className="w-3.5 h-3.5" />
                <span>الخط العربي (تبقى الأرقام بخط جدولي واضح)</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {APP_FONTS.map((f) => {
                  const selected = appearance.font === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updateAppearance({ font: f.id })}
                      aria-pressed={selected}
                      className={`text-right px-3 py-2 rounded-xl border bg-white transition-all cursor-pointer ${
                        selected
                          ? 'border-sky-700 ring-2 ring-sky-600/20'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-[11px] font-bold text-slate-900">{f.label}</div>
                      <div className={`text-[11px] text-slate-500 truncate mt-0.5 ${FONT_PREVIEW_CLASSES[f.id]}`}>
                        نشار — فاتورة
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {canEditGeneralSettings && (
          <form noValidate onSubmit={handleSubmit} className="space-y-5">

            {/* Basic info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  اسم المحل / المتجر
                </label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.SHOP_NAME_MAX}
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  placeholder={businessCfg.shopPlaceholder}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">العملة</label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  رقم الهاتف (يظهر على الفواتير)
                </label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.PHONE_MAX}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  placeholder="01000000000"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  رقم التواصل / الدعم (واتساب واتصال)
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  maxLength={SCHEMA_LIMITS.PHONE_MAX}
                  value={supportPhone}
                  onChange={(e) => { setSupportPhone(e.target.value); setSupportPhoneError(null); }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 text-left"
                  placeholder="+20xxxxxxxxxx"
                  aria-label="رقم التواصل / الدعم"
                />
                <div className="text-[11px] text-slate-500 mt-1">
                  الرقم الذي يصل إليه العميل عند الضغط على «تواصل / دعم» (واتساب أو اتصال). اكتبه بكود الدولة، ويمكنك تغييره في أي وقت. اتركه فارغًا إذا لم يُضبط بعد.
                </div>
                {supportPhoneError && (
                  <div className="text-[11px] text-rose-700 font-semibold mt-1">{supportPhoneError}</div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">العنوان</label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.ADDRESS_MAX}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  placeholder="مثال: شارع البحر الرئيسي"
                />
              </div>
            </div>

            {/* Shop logo (invoice header) */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-3">
              {logoUrl ? (
                <img src={logoUrl} alt={shopName} className="h-14 max-w-[160px] object-contain bg-white border border-slate-200 rounded-lg p-1" />
              ) : (
                <div className="h-14 w-24 flex items-center justify-center bg-white border border-dashed border-slate-300 rounded-lg text-[11px] text-slate-400">بدون شعار</div>
              )}
              <div className="flex-1 min-w-[180px]">
                <div className="text-xs font-bold text-slate-900">شعار المحل / المتجر</div>
                <div className="text-[11px] text-slate-500 mt-0.5">يظهر مع اسم المحل في رأس الفاتورة بدل أي شعار آخر. صورة JPG أو PNG، وتُضغط تلقائيًا.</div>
                <div className="flex gap-2 mt-2">
                  <label className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-[11px] font-semibold cursor-pointer">
                    {logoBusy ? 'جارٍ تجهيز الصورة...' : logoUrl ? 'تغيير الشعار' : 'إضافة شعار'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={logoBusy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setLogoBusy(true);
                        try {
                          setLogoUrl(await compressShopLogoFile(file));
                          setMessage({ type: 'ok', text: 'تم تجهيز الشعار، اضغط حفظ الإعدادات لتثبيته.' });
                        } catch (err) {
                          setMessage({ type: 'err', text: err instanceof Error ? err.message : 'تعذر قراءة الصورة.' });
                        } finally {
                          setLogoBusy(false);
                        }
                      }}
                    />
                  </label>
                  {logoUrl && (
                    <button type="button" onClick={() => setLogoUrl('')} className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 text-[11px] font-semibold cursor-pointer">
                      إزالة الشعار
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Invoice footer thank-you message */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <label className="block text-xs font-bold text-slate-900 mb-1">رسالة الشكر في آخر الفاتورة</label>
              <div className="text-[11px] text-slate-500 mb-2">اكتب رسالتك الخاصة، أو اتركها فارغة لاستخدام الافتراضية: شكراً لتعاملكم معنا</div>
              <textarea
                rows={2}
                maxLength={SCHEMA_LIMITS.INVOICE_FOOTER_MESSAGE_MAX}
                value={invoiceFooterMessage}
                onChange={(e) => setInvoiceFooterMessage(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                placeholder="شكراً لتعاملكم معنا"
              />
              <div className="text-[10px] text-slate-400 mt-1">{invoiceFooterMessage.length}/{SCHEMA_LIMITS.INVOICE_FOOTER_MESSAGE_MAX}</div>
            </div>

            {/* Idle auto-lock */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    قفل الشاشة التلقائي بعد الخمول
                  </div>
                  <div className="text-[11px] text-slate-500">
                    يعيد طلب رمز PIN دون فقدان البيانات المفتوحة
                  </div>
                </div>
              </div>
              <select
                value={idleLockMinutes}
                onChange={(e) => setIdleLockMinutes(Number(e.target.value))}
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              >
                {IDLE_LOCK_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m === 1 ? 'دقيقة واحدة' : m <= 10 ? `${m} دقائق` : `${m} دقيقة`}
                  </option>
                ))}
              </select>
            </div>

            {/* Market & Tax */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Percent className="w-4 h-4 text-sky-700" />
                <span>إعدادات السوق والضريبة (مصر / السعودية)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(['EG', 'SA', 'OTHER'] as MarketCode[]).map((code) => {
                  const preset = MARKET_PRESETS[code];
                  const selected = market === code;
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => handleMarketChange(code)}
                      className={`p-2.5 rounded-lg border text-right text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-sky-50 border-sky-500 text-sky-950 font-bold'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">{MARKET_PRESETS[market].authorityNote}</p>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={taxEnabled}
                  onChange={(e) => setTaxEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-700"
                />
                <span>تفعيل ضريبة القيمة المضافة على الفواتير</span>
              </label>

              {taxEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      نسبة الضريبة (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step="0.5"
                      value={taxRate}
                      onChange={(e) => setTaxRate(Number(e.target.value))}
                      dir="ltr"
                      className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      طريقة الاحتساب
                    </label>
                    <select
                      value={taxInclusive ? 'inc' : 'exc'}
                      onChange={(e) => setTaxInclusive(e.target.value === 'inc')}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      <option value="inc">الأسعار شاملة الضريبة</option>
                      <option value="exc">تُضاف الضريبة على السعر</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="pt-1">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  الرقم الضريبي للمنشأة
                </label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.TAX_REG_MAX}
                  value={taxRegistrationNumber}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTaxRegistrationNumber(val);
                    setMarketTaxDraft((prev) => ({ ...prev, [market]: val }));
                  }}
                  dir="ltr"
                  placeholder={market === 'EG' ? '123-456-789' : '300000000000003'}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  يظهر في بيانات الفاتورة ويُضمَّن تلقائياً داخل رمز التحقق الضريبي (QR).
                </p>
              </div>

              {market === 'EG' && (
                <div className="pt-3 mt-2 border-t border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      className={`inline-flex items-center gap-2 text-xs font-bold ${
                        hasValidEgTaxNumber ? 'text-slate-900 cursor-pointer' : 'text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!hasValidEgTaxNumber}
                        checked={etaEnabled && hasValidEgTaxNumber}
                        onChange={(e) => setEtaEnabled(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-indigo-700 disabled:opacity-50"
                      />
                      <FileCheck2 className="w-4 h-4 text-indigo-700" />
                      <span>تفعيل الفاتورة الإلكترونية المصرية (ETA) — اختياري</span>
                    </label>
                    {!hasValidEgTaxNumber && (
                      <span className="text-[10px] text-amber-800 font-medium">
                        أدخل رقم تسجيل ضريبي من 9 أرقام أولاً
                      </span>
                    )}
                  </div>
                  {etaEnabled && hasValidEgTaxNumber && (
                    <div className="space-y-2.5 p-3 rounded-lg bg-white border border-indigo-200 text-xs">
                      <div className="text-[11px] text-slate-600 leading-relaxed">
                        يتيح تصدير الفواتير المصرية بصيغة JSON مطابقة لمنظومة ETA أو إرسالها مباشرة عبر الخادم.
                        {etaServerConfigured === false && (
                          <span className="block mt-1 text-amber-800 font-medium">
                            ملاحظة: بيانات الربط (ETA_CLIENT_ID و ETA_CLIENT_SECRET) غير مضبوطة بعد على الخادم؛
                            أضفها في إعدادات Secrets لتفعيل الإرسال المباشر (تصدير JSON متاح دائماً).
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            البيئة
                          </label>
                          <select
                            value={etaEnvironment}
                            onChange={(e) => setEtaEnvironment(e.target.value as 'preprod' | 'prod')}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            <option value="preprod">تجريبية (Preprod)</option>
                            <option value="prod">إنتاجية (Prod)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            إصدار المستند
                          </label>
                          <select
                            value={etaDocumentTypeVersion}
                            onChange={(e) => setEtaDocumentTypeVersion(e.target.value as '0.9' | '1.0')}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            <option value="0.9">0.9 (اختباري بدون توقيع)</option>
                            <option value="1.0">1.0 (إنتاجي بالتوقيع)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            كود النشاط الضريبي
                          </label>
                          <input
                            type="text"
                            maxLength={20}
                            dir="ltr"
                            value={etaActivityCode}
                            onChange={(e) => setEtaActivityCode(e.target.value)}
                            placeholder="5610"
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            كود الفرع (Branch ID)
                          </label>
                          <input
                            type="text"
                            maxLength={20}
                            dir="ltr"
                            value={etaBranchId}
                            onChange={(e) => setEtaBranchId(e.target.value)}
                            placeholder="0"
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            نوع كود الصنف
                          </label>
                          <select
                            value={etaDefaultItemType}
                            onChange={(e) => setEtaDefaultItemType(e.target.value as 'EGS' | 'GS1')}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            <option value="EGS">EGS (مصري)</option>
                            <option value="GS1">GS1 (دولي)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            كود الصنف الافتراضي
                          </label>
                          <input
                            type="text"
                            maxLength={64}
                            dir="ltr"
                            value={etaDefaultItemCode}
                            onChange={(e) => setEtaDefaultItemCode(e.target.value)}
                            placeholder={`EG-${egTaxDigits}-1`}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            المحافظة
                          </label>
                          <input
                            type="text"
                            maxLength={60}
                            value={etaIssuerGovernorate}
                            onChange={(e) => setEtaIssuerGovernorate(e.target.value)}
                            placeholder="Cairo"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            المدينة / المنطقة
                          </label>
                          <input
                            type="text"
                            maxLength={60}
                            value={etaIssuerRegionCity}
                            onChange={(e) => setEtaIssuerRegionCity(e.target.value)}
                            placeholder="Nasr City"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            رقم المبنى
                          </label>
                          <input
                            type="text"
                            maxLength={30}
                            dir="ltr"
                            value={etaIssuerBuildingNumber}
                            onChange={(e) => setEtaIssuerBuildingNumber(e.target.value)}
                            placeholder="1"
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          الشارع
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={etaIssuerStreet}
                          onChange={(e) => setEtaIssuerStreet(e.target.value)}
                          placeholder="اسم الشارع المسجل بالبطاقة الضريبية"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Shifts */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Clock className="w-4 h-4 text-sky-700" />
                <span>إعدادات الورديات والكاشير</span>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireOpenShift}
                  onChange={(e) => setRequireOpenShift(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-700"
                />
                <span>منع إصدار فواتير البيع بدون وردية مفتوحة</span>
              </label>
            </div>

            {/* Discounts & Printing */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Printer className="w-4 h-4 text-sky-700" />
                <span>ضوابط الخصم والطباعة</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    الحد الأقصى للخصم بدون رمز مدير (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="1"
                    dir="ltr"
                    value={maxDiscountWithoutPin}
                    onChange={(e) => setMaxDiscountWithoutPin(Number(e.target.value))}
                    className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg font-mono"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    الافتراضي 10%. أي خصم أعلى (أو سعر صفر/أقل من التكلفة) يتطلب رمز مدير وسبباً.
                  </p>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    مقاس ورق الطباعة الافتراضي
                  </label>
                  <select
                    value={printPaperSize}
                    onChange={(e) => setPrintPaperSize(e.target.value as PrintPaperSize)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="80mm">حراري 80 مم (افتراضي)</option>
                    <option value="58mm">حراري 58 مم</option>
                    <option value="a4">ورق A4</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleCloseModal}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'جارٍ الحفظ...' : 'حفظ التغييرات'}</span>
              </button>
            </div>
          </form>
          )}

          {/* Isolated Demo Mode */}
          {canEditGeneralSettings && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Database className="w-4 h-4 text-amber-700" />
                <span>وضع التجربة (البيانات التجريبية)</span>
              </div>
              {demoCount > 0 && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-900 tabular-nums whitespace-nowrap">
                  {demoCount} سجل تجريبي
                </span>
              )}
            </div>

            {demoCount > 0 ? (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5 text-xs">
                <p className="text-amber-900 leading-relaxed">
                  توجد بيانات تجريبية مميزة بعلامة «تجريبي». يمكنك حذفها دفعة واحدة قبل بدء العمل
                  الفعلي.
                </p>
                {!confirmClearDemo ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {isDemoOnlyWorkspace && onReplaceDemoData && (
                      <button
                        type="button"
                        disabled={demoBusy}
                        onClick={() => void handleConfirmReplaceDemo()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${demoBusy ? 'animate-spin' : ''}`} />
                        <span>تبديل الأصناف التجريبية إلى ({businessCfg.shortLabel})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={demoBusy}
                      onClick={() => setConfirmClearDemo(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف جميع البيانات التجريبية دفعة واحدة ({demoCount})</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={demoBusy}
                      onClick={() => void handleConfirmClearDemo()}
                      className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {demoBusy ? 'جارٍ الحذف...' : 'تأكيد حذف البيانات التجريبية'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearDemo(false)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 cursor-pointer"
                    >
                      تراجع
                    </button>
                  </div>
                )}
              </div>
            ) : !isWorkspaceEmpty ? (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                تحميل البيانات التجريبية متاح فقط في مساحة عمل فارغة لمنع اختلاطها ببياناتك الفعلية.
              </div>
            ) : demoStep === 'idle' ? (
              <button
                type="button"
                onClick={() => {
                  setDemoStep('confirm');
                  setDemoAck(false);
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-amber-200 bg-amber-50/70 hover:bg-amber-100/70 text-amber-900 text-xs font-semibold cursor-pointer"
              >
                <Database className="w-4 h-4" />
                <span>
                  تفعيل وضع التجربة (تحميل أصناف افتراضية — {businessCfg.shortLabel})
                </span>
              </button>
            ) : (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-3 text-xs">
                <p className="text-amber-900 font-semibold">
                  تأكيد مزدوج: سيتم إضافة 8 أصناف افتراضية مناسبة لنشاط ({businessCfg.shortLabel})
                  مميزة بعلامة «تجريبي» لتجربة الفواتير.
                  {businessType !== resolveBusinessType(shop.businessType) && (
                    <span className="block font-normal text-amber-800 mt-1">
                      سيتم حفظ اختيار نشاط «{businessCfg.shortLabel}» تلقائياً مع تحميل الأصناف.
                    </span>
                  )}
                </p>
                <label className="flex items-center gap-2 text-amber-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={demoAck}
                    onChange={(e) => setDemoAck(e.target.checked)}
                    className="w-4 h-4 rounded border-amber-400 text-amber-700"
                  />
                  <span>أفهم أنها بيانات تجريبية منفصلة يمكن حذفها لاحقاً</span>
                </label>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDemoStep('idle');
                      setDemoAck(false);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={!demoAck || demoBusy}
                    onClick={() => void handleConfirmSeedDemo()}
                    className="px-4 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {demoBusy ? 'جارٍ التحميل...' : 'تأكيد تحميل البيانات التجريبية'}
                  </button>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Program License Summary & Owner Panel Link */}
          {licenseStatus && (canManageLicenses || canEditGeneralSettings) && (
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0" />
                  <span>الترخيص وحالة الاشتراك</span>
                </div>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded border whitespace-nowrap ${
                    isReadOnly
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : isOwnerLicense
                        ? 'bg-sky-50 border-sky-200 text-sky-900'
                        : licenseStatus.license.mode === 'full'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  {isReadOnly
                    ? 'منتهي (قراءة فقط)'
                    : isOwnerLicense
                      ? 'حساب المالك — دائم'
                      : licenseStatus.license.mode === 'full'
                        ? 'نسخة كاملة مفعلة'
                        : `تجريبي (${licenseStatus.license.remainingDays ?? 0} أيام)`}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-600">النشاط المرخص:</span>
                  <span className="font-bold text-slate-900">
                    {formatAllowedActivitiesLabel(effectiveAllowed)}
                  </span>
                </div>
                {licenseStatus.license.expiresAtMs && !isOwnerLicense && (
                  <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                    <span className="text-slate-600">تاريخ الانتهاء:</span>
                    <span className="font-semibold text-slate-800">
                      {new Date(licenseStatus.license.expiresAtMs).toLocaleDateString('ar-EG')} (
                      متبقي {licenseStatus.license.remainingDays ?? 0}{' '}
                      {(licenseStatus.license.remainingDays ?? 0) === 1 ? 'يوم' : 'أيام'})
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                {isOwnerLicense && canManageLicenses && onOpenOwnerPanel && !isReadOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      handleCloseModal();
                      onOpenOwnerPanel();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                    <span>فتح لوحة المالك (الأكواد والأجهزة والتدقيق)</span>
                  </button>
                )}

                {!isOwnerLicense && onOpenUpgradeModal && (
                  <button
                    type="button"
                    onClick={() => {
                      handleCloseModal();
                      onOpenUpgradeModal();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>ترقية / إدخال كود جديد</span>
                  </button>
                )}

                {onLockLicense && (
                  <button
                    type="button"
                    disabled={licenseBusy}
                    onClick={() => void handleLockNow()}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <Lock className="w-4 h-4 text-slate-600" />
                    <span>قفل البرنامج الآن</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Factory Reset Danger Zone */}
          {canEditGeneralSettings && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <button
              type="button"
              onClick={() => {
                setAdminPin('');
                if (adminPinRef.current) adminPinRef.current.value = '';
                setResetPanelOpen((v) => !v);
                setResetError(null);
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100/70 text-red-700 text-xs font-bold transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة ضبط المصنع (تصفير البرنامج بالكامل)</span>
            </button>

            {resetPanelOpen && (
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-3 text-xs">
                <div className="flex items-start gap-2 text-red-900">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-1 leading-relaxed">
                    <div className="font-bold">تحذير: هذا الإجراء لا يمكن التراجع عنه!</div>
                    <p className="text-red-800">
                      سيتم حذف جميع الفواتير والأصناف والمخزون والدفعات والورديات
                      وحسابات العملاء والموردين وحركات الخزينة وسجل التعديلات، وإرجاع تسلسل
                      الفواتير إلى الصفر.
                    </p>
                  </div>
                </div>

                {resetError && (
                  <div className="p-2.5 rounded-lg bg-white border border-red-300 text-red-700 font-semibold">
                    {resetError}
                  </div>
                )}

                <div className="p-3 rounded-lg bg-white border border-red-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-slate-800">
                    {resetBackupDownloaded ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    ) : (
                      <Download className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                    <span className="font-semibold">
                      {resetBackupDownloaded
                        ? 'تم تنزيل النسخة الاحتياطية الإلزامية'
                        : 'الخطوة 1: نزّل نسخة احتياطية إلزامية (JSON)'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onDownloadBackup();
                      setResetBackupDownloaded(true);
                      setResetError(null);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    تنزيل نسخة احتياطية
                  </button>
                </div>

                <label className="flex items-center gap-2 text-red-900 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wipeStaff}
                    onChange={(e) => setWipeStaff(e.target.checked)}
                    className="w-4 h-4 rounded border-red-300 text-red-600 focus:ring-red-600"
                  />
                  <span>مسح حسابات المستخدمين وإعادة المدير العام الافتراضي</span>
                </label>

                <div>
                  <label className="block font-semibold text-red-900 mb-1">
                    الخطوة 2: اكتب كلمة <span className="font-bold underline">تصفير</span> للتأكيد:
                  </label>
                  <input
                    type="text"
                    value={confirmWord}
                    onChange={(e) => setConfirmWord(e.target.value)}
                    placeholder="تصفير"
                    className="w-full px-3 py-2 text-sm bg-white border border-red-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                {activeStaff?.hasPin && activeStaff.pinHash && (
                  <div>
                    <label className="block font-semibold text-red-900 mb-1">
                      رمز الدخول الخاص بك ({activeStaff.name}):
                    </label>
                    <input
                      ref={adminPinRef}
                      type="password"
                      name="factory-reset-admin-pin"
                      autoComplete="new-password"
                      inputMode="numeric"
                      value={adminPin}
                      onChange={(e) => setAdminPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder="••••"
                      dir="ltr"
                      className="w-full px-3 py-2 text-sm bg-white border border-red-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setResetPanelOpen(false);
                      setConfirmWord('');
                      setAdminPin('');
                      if (adminPinRef.current) adminPinRef.current.value = '';
                      setResetBackupDownloaded(false);
                      setResetError(null);
                    }}
                    className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="button"
                    disabled={
                      resetting || !resetBackupDownloaded || confirmWord.trim() !== 'تصفير'
                    }
                    onClick={handleConfirmFactoryReset}
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {resetting ? 'جارٍ التصفير...' : 'تأكيد إعادة ضبط المصنع نهائياً'}
                  </button>
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
