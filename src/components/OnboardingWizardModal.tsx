import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Database,
  DatabaseBackup,
  KeyRound,
  Lock,
  Package,
  Store,
  Users,
} from 'lucide-react';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_OWNER_ADMIN_ID,
  hashStaffPin,
  isValidPinFormat,
} from '../lib/staffAuth';
import {
  BUSINESS_TYPE_LIST,
  CUSTOM_CATEGORY_SENTINEL,
  formatItemKindLabel,
  formatUnitLabel,
  getBusinessTypeConfig,
  isValidBusinessType,
  sanitizeCategory,
} from '../lib/businessTypes';
import {
  formatAllowedActivitiesLabel,
  getActivityUpgradeMessage,
  getPrimaryAllowedActivity,
  isActivityAllowedByLicense,
  isLicenseActivityRestricted,
  type LicenseAllowedActivities,
} from '../lib/licenseActivity';
import { isValidSaudiVatNumber, MARKET_PRESETS } from '../lib/taxUtils';
import { clearSetupDraft, loadSetupDraft, saveSetupDraft } from '../lib/setupDraft';
import {
  saveFishItem,
  savePartyAccount,
  saveStaffUser,
  updateShopProfile,
} from '../services/shopService';
import {
  CURRENCIES,
  FISH_UNITS,
  ITEM_KINDS,
  SCHEMA_LIMITS,
  type BusinessType,
  type FishCategory,
  type FishUnit,
  type ItemKind,
  type MarketCode,
  type ShopProfile,
  type StaffUser,
} from '../types/shop';

interface OnboardingWizardModalProps {
  uid: string;
  shop: ShopProfile;
  ownerAdmin: StaffUser | null;
  allowedActivities?: LicenseAllowedActivities;
  isWorkspaceEmpty?: boolean;
  onSeedSampleData?: (targetType: BusinessType) => Promise<void>;
  /** Fresh-device only: open backup restore instead of dummy manager setup. */
  onRestoreBackup?: () => void;
  onComplete: () => Promise<void>;
}

const STEPS = [
  { id: 1, title: 'بيانات المحل والسوق', icon: Store },
  { id: 2, title: 'حساب المدير ورمز PIN', icon: KeyRound },
  { id: 3, title: 'إضافة أول صنف', icon: Package },
  { id: 4, title: 'إضافة أول مورد', icon: Users },
] as const;

export function OnboardingWizardModal({
  uid,
  shop,
  ownerAdmin,
  allowedActivities = 'all',
  isWorkspaceEmpty = false,
  onSeedSampleData,
  onRestoreBackup,
  onComplete,
}: OnboardingWizardModalProps) {
  // Restore an incomplete setup draft (tab closed before finishing).
  const [draft] = useState(loadSetupDraft);
  const managerAlreadyHasPin = Boolean(ownerAdmin?.hasPin && ownerAdmin.pinHash);
  const [step, setStep] = useState(() => {
    const wanted = draft?.step ?? 1;
    // Never resume past the mandatory PIN step without a saved PIN.
    return wanted > 2 && !managerAlreadyHasPin ? 2 : wanted;
  });
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Step 1: Shop & Market
  const initialMarket: MarketCode =
    draft?.market === 'SA' || draft?.market === 'EG' || draft?.market === 'OTHER'
      ? draft.market
      : shop.market || (shop.currency === 'ر.س' ? 'SA' : 'EG');
  const shopCandidate: BusinessType = isValidBusinessType(draft?.businessType)
    ? draft.businessType
    : isValidBusinessType(shop.businessType)
      ? shop.businessType
      : 'general';
  const initialBusinessType: BusinessType = isActivityAllowedByLicense(
    shopCandidate,
    allowedActivities,
  )
    ? shopCandidate
    : getPrimaryAllowedActivity(allowedActivities, 'general');
  const [businessType, setBusinessType] = useState<BusinessType>(initialBusinessType);
  const businessCfg = getBusinessTypeConfig(businessType);
  const licenseRestricted = isLicenseActivityRestricted(allowedActivities);
  const [shopName, setShopName] = useState(draft?.shopName ?? shop.shopName ?? 'نشار');
  const [market, setMarket] = useState<MarketCode>(initialMarket);
  const [currency, setCurrency] = useState(
    draft?.currency ??
      (shop.onboardingCompleted && shop.currency ? shop.currency : MARKET_PRESETS[initialMarket].currency),
  );
  const [taxEnabled, setTaxEnabled] = useState<boolean>(
    draft?.taxEnabled ??
      (shop.onboardingCompleted
        ? Boolean(shop.taxEnabled)
        : MARKET_PRESETS[initialMarket].defaultTaxEnabled),
  );
  const [taxRate, setTaxRate] = useState<number>(
    draft?.taxRate ??
      (shop.onboardingCompleted && typeof shop.taxRate === 'number'
        ? shop.taxRate
        : MARKET_PRESETS[initialMarket].defaultTaxRate),
  );
  const [taxInclusive, setTaxInclusive] = useState<boolean>(
    draft?.taxInclusive ??
      (shop.onboardingCompleted && shop.taxInclusive !== undefined
        ? Boolean(shop.taxInclusive)
        : MARKET_PRESETS[initialMarket].defaultTaxInclusive),
  );
  const [taxRegistrationNumber, setTaxRegistrationNumber] = useState(
    draft?.taxRegistrationNumber ?? shop.taxRegistrationNumber ?? '',
  );
  const [phone, setPhone] = useState(draft?.phone ?? shop.phone ?? '');
  const [address, setAddress] = useState(draft?.address ?? shop.address ?? '');

  // Step 2: Owner Admin & PIN
  const [adminName, setAdminName] = useState(draft?.adminName ?? ownerAdmin?.name ?? 'المدير العام');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  // Step 3: First Item
  const [itemName, setItemName] = useState('');
  const [itemCategory, setItemCategory] = useState<FishCategory>(
    getBusinessTypeConfig(initialBusinessType).defaultCategory,
  );
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [itemUnit, setItemUnit] = useState<FishUnit>(
    getBusinessTypeConfig(initialBusinessType).defaultUnit,
  );
  const [itemKind, setItemKind] = useState<ItemKind>('عادي');
  const [buyPrice, setBuyPrice] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [stockQty, setStockQty] = useState('');

  // Step 4: First Supplier
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');

  // Draft every change (PIN deliberately excluded) so closing the tab
  // mid-setup resumes here instead of losing the entered shop data.
  useEffect(() => {
    saveSetupDraft({
      step, shopName, market, currency, businessType, taxEnabled, taxRate,
      taxInclusive, taxRegistrationNumber, phone, address, adminName,
    });
  }, [step, shopName, market, currency, businessType, taxEnabled, taxRate,
      taxInclusive, taxRegistrationNumber, phone, address, adminName]);

  function handleSelectBusinessType(next: BusinessType) {
    if (!isActivityAllowedByLicense(next, allowedActivities)) {
      setErrorMsg(getActivityUpgradeMessage(allowedActivities, businessType));
      return;
    }
    setErrorMsg(null);
    setBusinessType(next);
    const nextCfg = getBusinessTypeConfig(next);
    setItemCategory(nextCfg.defaultCategory);
    setItemUnit(nextCfg.defaultUnit);
    setIsCustomCategory(false);
    setCustomCategory('');
  }

  function handleSelectMarket(next: MarketCode) {
    setMarket(next);
    const preset = MARKET_PRESETS[next];
    if (next !== 'OTHER') {
      setCurrency(preset.currency);
      setTaxEnabled(preset.defaultTaxEnabled);
      setTaxRate(preset.defaultTaxRate);
      setTaxInclusive(preset.defaultTaxInclusive);
    } else {
      setTaxEnabled(false);
      setTaxRate(0);
    }
  }

  async function handleSaveStep1() {
    if (!shopName.trim()) {
      setErrorMsg('يرجى إدخال اسم المحل أو المتجر.');
      return;
    }
    if (!isActivityAllowedByLicense(businessType, allowedActivities)) {
      setErrorMsg(getActivityUpgradeMessage(allowedActivities, businessType));
      return;
    }
    if (market === 'SA' && taxRegistrationNumber.trim() && !isValidSaudiVatNumber(taxRegistrationNumber)) {
      setErrorMsg('الرقم الضريبي السعودي يجب أن يكون 15 رقماً يبدأ وينتهي برقم 3.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      await updateShopProfile(
        uid,
        {
          shopName: shopName.trim(),
          currency,
          phone: phone.trim(),
          address: address.trim(),
          market,
          businessType,
          taxEnabled,
          taxRate: Math.max(0, Math.min(50, Number(taxRate) || 0)),
          taxInclusive,
          taxRegistrationNumber: taxRegistrationNumber.trim().slice(0, SCHEMA_LIMITS.TAX_REG_MAX),
        },
        undefined,
        { skipAudit: true },
      );
      setStep(2);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ بيانات المحل.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStep2() {
    if (!adminName.trim()) {
      setErrorMsg('يرجى إدخال اسم المدير.');
      return;
    }
    const cleanPin = pin.trim();
    const alreadyHasPin = Boolean(ownerAdmin?.hasPin && ownerAdmin.pinHash);
    if (!alreadyHasPin && !cleanPin) {
      setErrorMsg('يرجى تعيين رمز دخول (PIN) من 4 أرقام على الأقل لحماية الحساب.');
      return;
    }
    if (cleanPin && !isValidPinFormat(cleanPin)) {
      setErrorMsg('رمز الدخول يجب أن يتكون من 4 إلى 12 رقماً فقط.');
      return;
    }
    if (cleanPin && cleanPin !== confirmPin.trim()) {
      setErrorMsg('رمز الدخول وتأكيده غير متطابقين.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const pinHash = cleanPin ? await hashStaffPin(uid, cleanPin) : undefined;
      await saveStaffUser(uid, {
        id: ownerAdmin?.id || DEFAULT_OWNER_ADMIN_ID,
        name: adminName.trim(),
        role: 'مدير',
        pinHash,
        hasPin: true,
        active: true,
        isOwnerAdmin: true,
        permissions: { ...DEFAULT_ADMIN_PERMISSIONS },
      });
      setStep(3);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ بيانات المدير.');
    } finally {
      setPin('');
      setConfirmPin('');
      setSaving(false);
    }
  }

  async function handleSaveStep3() {
    if (!itemName.trim()) {
      setErrorMsg('أدخل اسم الصنف أو اضغط تخطي لإضافته لاحقاً.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const finalCategory = sanitizeCategory(
        isCustomCategory ? customCategory : itemCategory,
        businessCfg.defaultCategory,
      );
      await saveFishItem(uid, {
        name: itemName.trim(),
        category: finalCategory,
        unit: itemUnit,
        itemKind,
        buyPrice: Math.max(0, Number(buyPrice) || 0),
        sellPrice: Math.max(0, Number(sellPrice) || 0),
        stockQty: Math.max(0, Number(stockQty) || 0),
        openingStock: Math.max(0, Number(stockQty) || 0),
        minStock: 2,
        active: true,
        businessType,
      });
      setStep(4);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إضافة الصنف.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStep4() {
    setSaving(true);
    setErrorMsg(null);
    try {
      if (supplierName.trim()) {
        await savePartyAccount(uid, {
          name: supplierName.trim(),
          phone: supplierPhone.trim(),
          type: 'مورد',
          accountType: 'آجل',
          openingBalance: 0,
          notes: '',
        });
      }
      await onComplete();
      clearSetupDraft();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إنهاء الإعداد.');
    } finally {
      setSaving(false);
    }
  }

  const managerHasPin = Boolean(ownerAdmin?.hasPin && ownerAdmin.pinHash);
  const canSkipCurrentStep = step !== 2 || managerHasPin;

  async function handleSkip() {
    setErrorMsg(null);
    if (!canSkipCurrentStep) {
      setErrorMsg('تعيين رمز دخول (PIN) للمدير العام خطوة إلزامية ولا يمكن تخطيها.');
      return;
    }
    if (step < 4) {
      setStep((s) => s + 1);
    } else {
      setSaving(true);
      try {
        await onComplete();
        clearSetupDraft();
      } finally {
        setSaving(false);
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden my-auto shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-200 space-y-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              معالج الإعداد الأولي — Nashar Group
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              جهّز متجرك وأصنافك في 4 خطوات سريعة (تعيين رمز دخول المدير في الخطوة الثانية إلزامي
              لحماية الحساب، ويمكنك تخطي بقية الخطوات وتعديلها لاحقاً).
            </p>
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-2 leading-relaxed">
              بيانات الإعداد تُحفظ تلقائياً على هذا الجهاز أثناء الكتابة، فإذا أغلقت التبويب قبل
              الانتهاء ستجدها كما هي عند العودة — أكمل تعيين رمز PIN في الخطوة الثانية لحماية الحساب.
            </p>
            {onRestoreBackup && step === 1 && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="p-3 rounded-lg border border-sky-500 bg-sky-50 text-xs">
                  <div className="font-bold text-sky-950">إعداد المدير لأول مرة</div>
                  <p className="text-sky-800 mt-1">ابدأ من الصفر وعيّن رمز المدير أول مرة في الخطوة الثانية.</p>
                </div>
                <button
                  type="button"
                  onClick={onRestoreBackup}
                  className="p-3 rounded-lg border border-sky-300 bg-white text-right text-xs hover:bg-sky-50 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 font-bold text-sky-900">
                    <DatabaseBackup className="w-4 h-4" />
                    استعادة نسخة احتياطية
                  </span>
                  <span className="block text-sky-700 mt-1">
                    عندي بيانات على جهاز آخر — بدون إعداد مدير مؤقت، وسيُطلب رمز مدير النسخة للتحقق.
                  </span>
                </button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {STEPS.map((s) => {
              const Icon = s.icon;
              const isDone = step > s.id;
              const isCurrent = step === s.id;
              return (
                <div
                  key={s.id}
                  className={`p-2 rounded-lg border text-[11px] flex items-center gap-1.5 transition-colors ${
                    isCurrent
                      ? 'bg-sky-50 border-sky-500 text-sky-900 font-bold'
                      : isDone
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  {isDone ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">{s.title}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    اختر نوع النشاط (يضبط التصنيفات والمسميات المقترحة تلقائياً)
                  </label>
                  {licenseRestricted && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">
                      <Lock className="w-3 h-3" />
                      <span>المرخص: {formatAllowedActivitiesLabel(allowedActivities)}</span>
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {BUSINESS_TYPE_LIST.map((cfg) => {
                    const Icon = cfg.icon;
                    const active = businessType === cfg.id;
                    const allowed = isActivityAllowedByLicense(cfg.id, allowedActivities);
                    return (
                      <button
                        key={cfg.id}
                        type="button"
                        aria-disabled={!allowed}
                        onClick={() => handleSelectBusinessType(cfg.id)}
                        className={`p-2.5 rounded-lg border text-right text-xs cursor-pointer transition-colors flex flex-col gap-1.5 ${
                          active
                            ? 'bg-sky-50 border-sky-500 text-sky-950 font-bold'
                            : allowed
                              ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                              : 'bg-slate-50 border-slate-200 text-slate-400 hover:bg-amber-50/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <Icon
                            className={`w-4 h-4 ${
                              active ? 'text-sky-700' : allowed ? 'text-slate-500' : 'text-slate-400'
                            }`}
                          />
                          {!allowed && <Lock className="w-3 h-3 text-amber-600" />}
                        </div>
                        <span className="leading-snug">{cfg.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">{businessCfg.description}</p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  اختر السوق (يضبط العملة والضريبة الافتراضية تلقائياً)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(['EG', 'SA', 'OTHER'] as MarketCode[]).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => handleSelectMarket(code)}
                      className={`p-3 rounded-lg border text-right text-xs cursor-pointer transition-colors ${
                        market === code
                          ? 'bg-sky-50 border-sky-500 text-sky-950 font-bold'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {MARKET_PRESETS[code].label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    اسم المحل / المتجر *
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.SHOP_NAME_MAX}
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                    placeholder={businessCfg.shopPlaceholder}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">العملة</label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    رقم الهاتف (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.PHONE_MAX}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    placeholder="01000000000"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    العنوان (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.ADDRESS_MAX}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    placeholder="المدينة - الشارع"
                  />
                </div>
                <div className="sm:col-span-2 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={taxEnabled}
                        onChange={(e) => setTaxEnabled(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-sky-700"
                      />
                      <span>
                        تفعيل ضريبة القيمة المضافة ({taxRate}%)
                      </span>
                    </label>
                    <span className="text-[11px] text-slate-500">يمكنك إيقافها أو تعديلها يدوياً</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {taxEnabled && (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          نسبة الضريبة (%)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step="0.5"
                          dir="ltr"
                          value={taxRate}
                          onChange={(e) => setTaxRate(Number(e.target.value))}
                          className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-200 rounded-lg"
                        />
                      </div>
                    )}
                    <div className={taxEnabled ? '' : 'sm:col-span-2'}>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        الرقم الضريبي للمنشأة (اختياري)
                      </label>
                      <input
                        type="text"
                        maxLength={SCHEMA_LIMITS.TAX_REG_MAX}
                        value={taxRegistrationNumber}
                        onChange={(e) => setTaxRegistrationNumber(e.target.value)}
                        dir="ltr"
                        placeholder={market === 'EG' ? '123-456-789' : '300000000000003'}
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 leading-relaxed">
                <strong>خطوة إلزامية:</strong> عيّن اسم المدير العام ورمز الدخول (PIN) المكوّن من 4
                أرقام على الأقل لحماية الفواتير والخزينة والإعدادات والموافقة على تجاوزات الخصم
                والسعر. يُحفظ الرمز مشفّراً بشكل آمن ولا يمكن تخطي هذه الخطوة دون رمز.
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  اسم المدير العام *
                </label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.STAFF_NAME_MAX}
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {ownerAdmin?.hasPin && ownerAdmin.pinHash
                      ? 'رمز PIN جديد (اتركه فارغاً للإبقاء)'
                      : 'رمز الدخول PIN * (4 أرقام على الأقل)'}
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={12}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    dir="ltr"
                    placeholder="••••"
                    className="w-full px-3 py-2 text-sm text-center font-mono tracking-widest border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    تأكيد رمز PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={12}
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    dir="ltr"
                    placeholder="••••"
                    className="w-full px-3 py-2 text-sm text-center font-mono tracking-widest border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    اسم الصنف
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.ITEM_NAME_MAX}
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    placeholder={businessCfg.itemPlaceholder}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">التصنيف</label>
                  <select
                    value={isCustomCategory ? CUSTOM_CATEGORY_SENTINEL : itemCategory}
                    onChange={(e) => {
                      if (e.target.value === CUSTOM_CATEGORY_SENTINEL) {
                        setIsCustomCategory(true);
                      } else {
                        setIsCustomCategory(false);
                        setCustomCategory('');
                        setItemCategory(e.target.value);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {businessCfg.categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value={CUSTOM_CATEGORY_SENTINEL}>+ تصنيف مخصص...</option>
                  </select>
                  {isCustomCategory && (
                    <input
                      type="text"
                      maxLength={SCHEMA_LIMITS.CATEGORY_MAX}
                      value={customCategory}
                      onChange={(e) => setCustomCategory(e.target.value)}
                      placeholder="اكتب اسم التصنيف (مثال: إكسسوارات، بقالة...)"
                      className="mt-2 w-full px-3 py-2 text-sm border border-sky-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    نوع الصنف
                  </label>
                  <select
                    value={itemKind}
                    onChange={(e) => setItemKind(e.target.value as ItemKind)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {ITEM_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {formatItemKindLabel(k)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الوحدة</label>
                  <select
                    value={itemUnit}
                    onChange={(e) => setItemUnit(e.target.value as FishUnit)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {FISH_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {formatUnitLabel(u)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    الرصيد الافتتاحي
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    dir="ltr"
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    سعر الشراء / التكلفة ({currency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    dir="ltr"
                    value={buyPrice}
                    onChange={(e) => setBuyPrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    سعر البيع ({currency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    dir="ltr"
                    value={sellPrice}
                    onChange={(e) => setSellPrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              {isWorkspaceEmpty && onSeedSampleData && (
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600">
                    أو ابدأ سريعاً بقائمة تجريبية جاهزة (8 أصناف بصور وأسعار قابلة للتعديل):
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      setErrorMsg(null);
                      try {
                        await onSeedSampleData(businessType);
                        setStep(4);
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل أصناف البداية.');
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>تحميل أصناف ({businessCfg.shortLabel})</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3.5">
              <p className="text-xs text-slate-600">
                {businessCfg.supplierWizardHint} لتتمكن من تسجيل فواتير المشتريات وسداد المستحقات، أو
                اضغط تخطي للانتقال مباشرة إلى البرنامج.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    اسم المورد
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.PARTY_NAME_MAX}
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    placeholder={businessCfg.supplierPlaceholder}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    رقم الهاتف
                  </label>
                  <input
                    type="text"
                    maxLength={SCHEMA_LIMITS.PHONE_MAX}
                    value={supplierPhone}
                    onChange={(e) => setSupplierPhone(e.target.value)}
                    placeholder="01000000000"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setErrorMsg(null);
                  setStep((s) => s - 1);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>السابق</span>
              </button>
            )}
            {canSkipCurrentStep && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSkip()}
                className="px-3 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
              >
                تخطي
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => {
              if (step === 1) void handleSaveStep1();
              else if (step === 2) void handleSaveStep2();
              else if (step === 3) void handleSaveStep3();
              else void handleSaveStep4();
            }}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            <span>
              {saving ? 'جارٍ الحفظ...' : step === 4 ? 'إنهاء وبدء العمل' : 'حفظ والمتابعة'}
            </span>
            {step === 4 ? <Check className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
