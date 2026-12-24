import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { downloadPrintableHtml, printReportElement } from '../../lib/printReport';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  Bike,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Printer,
  QrCode,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { formatDateTimeLabel, formatMoney, roundMoney, todayDateStr } from '../../lib/format';
import { isLocalOfflineUid } from '../../services/localOfflineStore';
import { updateShopProfile } from '../../services/shopService';
import { commissionLabel, filterDeliveryOrdersByPeriod, isDeliveryOrderSettled, sanitizeDeliveryPlatforms, summarizeDeliveryPlatforms, type CommissionType, type DeliveryPlatform } from '../../lib/deliveryPlatforms';
import {
  BranchTargetBanner,
  evaluateLockedBranch,
  type BranchWriteContext,
} from '../BranchTargetBanner';
import { MAIN_BRANCH_ID } from '../../lib/branches';
import {
  deleteDeliveryPlatformOrder,
  fetchPublicMenu,
  publishPublicMenu,
  unpublishPublicMenu,
  saveDeliveryPlatformOrder,
  setDeliveryPlatformOrderSettlement,
} from '../../services/restaurantService';
import type { EffectiveStaffPermissions } from '../../lib/staffAuth';
import type {
  DeliveryPlatformOrder,
  DishRecipe,
  FishItem,
  PublicMenuDoc,
  RestaurantTable,
  ShopProfile,
} from '../../types/shop';

interface DeliveryAndMenuViewProps {
  uid: string;
  shop: ShopProfile;
  items: FishItem[];
  recipes: DishRecipe[];
  tables: RestaurantTable[];
  deliveryOrders: DeliveryPlatformOrder[];
  permissions?: EffectiveStaffPermissions;
  branchContext?: BranchWriteContext;
}

const PLATFORMS = ['طلبات', 'هنقرستيشن', 'جاهز', 'مرسول', 'تو يو', 'المنيوز', 'أخرى'];

/** Shows service errors only when they are already Arabic; otherwise an Arabic fallback. */
function arabicErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && /[\u0600-\u06FF]/.test(err.message) ? err.message : fallback;
}

function normalizeOrderNumber(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function DeliveryAndMenuView({
  uid,
  shop,
  items,
  recipes,
  tables,
  deliveryOrders,
  permissions,
  branchContext,
}: DeliveryAndMenuViewProps) {
  const canPublishMenu = permissions ? permissions.canPublishMenu : true;
  const [tab, setTab] = useState<'delivery' | 'menu'>('delivery');
  const qrPrintRef = useRef<HTMLDivElement | null>(null);
  const [platformName, setPlatformName] = useState('طلبات');
  const [externalOrderNumber, setExternalOrderNumber] = useState('');
  const [subtotal, setSubtotal] = useState('');
  const [commissionPercent, setCommissionPercent] = useState('18');
  const [commissionType, setCommissionType] = useState<CommissionType>('percent');
  const [commissionFixed, setCommissionFixed] = useState('');
  const [orderDate, setOrderDate] = useState(todayDateStr());
  const [notes, setNotes] = useState('');
  const [newPlatformName, setNewPlatformName] = useState('');
  const [newPlatformPct, setNewPlatformPct] = useState('');
  const [newPlatformType, setNewPlatformType] = useState<CommissionType>('percent');
  const savedPlatforms = sanitizeDeliveryPlatforms(shop.deliveryPlatforms);
  const platformOptions: DeliveryPlatform[] = savedPlatforms.length > 0 ? savedPlatforms : PLATFORMS.map((name) => ({ name, commissionPercent: 18 }));
  const [saving, setSaving] = useState(false);
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [settlementDate, setSettlementDate] = useState(todayDateStr());
  const filteredDeliveryOrders = useMemo(() => filterDeliveryOrdersByPeriod(deliveryOrders, periodFrom, periodTo), [deliveryOrders, periodFrom, periodTo]);

  const [publishing, setPublishing] = useState(false);
  const [publishedMenu, setPublishedMenu] = useState<PublicMenuDoc | null>(null);
  const [menuStatusLoaded, setMenuStatusLoaded] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const menuShopParam = isLocalOfflineUid(uid) ? 'local' : uid;

  const refreshPublishedMenu = useCallback(async () => {
    try {
      const doc = await fetchPublicMenu(menuShopParam);
      setPublishedMenu(doc);
    } catch {
      setPublishedMenu(null);
    } finally {
      setMenuStatusLoaded(true);
    }
  }, [menuShopParam]);

  useEffect(() => {
    void refreshPublishedMenu();
  }, [refreshPublishedMenu]);

  const activeItemsSignature = useMemo(() => {
    return items
      .filter((i) => i.active && i.showInMenu !== false && i.itemKind !== 'خام ومخزون' && i.sellPrice > 0)
      .map((i) => `${i.id}:${i.name}:${i.category}:${i.sellPrice}:${i.unit}`)
      .sort()
      .join('|');
  }, [items]);

  const hasUnpublishedChanges = useMemo(() => {
    if (!publishedMenu) return false;
    const pubSig = (publishedMenu.items || [])
      .map((i) => `${i.id}:${i.name}:${i.category}:${i.sellPrice}:${i.unit}`)
      .sort()
      .join('|');
    if (publishedMenu.shopName !== shop.shopName || publishedMenu.currency !== shop.currency) {
      return true;
    }
    return pubSig !== activeItemsSignature;
  }, [publishedMenu, activeItemsSignature, shop.shopName, shop.currency]);
  const baseMenuUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}/?menu=${encodeURIComponent(menuShopParam)}`;
  }, [menuShopParam]);

  const summary = useMemo(() => {
    const active = filteredDeliveryOrders.filter((d) => d.status !== 'ملغي');
    const gross = roundMoney(active.reduce((a, d) => a + d.subtotal, 0));
    const commission = roundMoney(active.reduce((a, d) => a + d.commissionAmount, 0));
    const net = roundMoney(active.reduce((a, d) => a + d.netAmount, 0));
    return { count: active.length, gross, commission, net };
  }, [filteredDeliveryOrders]);

  const byPlatform = useMemo(() => summarizeDeliveryPlatforms(filteredDeliveryOrders), [filteredDeliveryOrders]);

  const duplicateOrder = useMemo(() => {
    const key = normalizeOrderNumber(externalOrderNumber);
    if (!key) return undefined;
    return deliveryOrders.find(
      (d) =>
        d.status !== 'ملغي' &&
        d.platformName === platformName &&
        normalizeOrderNumber(d.externalOrderNumber || '') === key,
    );
  }, [deliveryOrders, externalOrderNumber, platformName]);

  function selectPlatform(name: string) {
    setPlatformName(name);
    const found = platformOptions.find((p) => p.name === name);
    if (found) { setCommissionPercent(String(found.commissionPercent)); setCommissionType(found.commissionType === 'fixed' ? 'fixed' : 'percent'); setCommissionFixed(String(found.commissionFixedAmount ?? '')); }
  }

  async function savePlatforms(next: DeliveryPlatform[]) {
    try {
      await updateShopProfile(uid, { deliveryPlatforms: next });
      setFeedback({ type: 'ok', text: 'تم حفظ منصات التوصيل.' });
    } catch (err) {
      setFeedback({ type: 'err', text: arabicErrorMessage(err, 'تعذر حفظ المنصة. تأكد من نشر قواعد Firestore المحدثة ثم حاول مرة أخرى.') });
    }
  }

  async function handleAddPlatform() {
    const name = newPlatformName.trim();
    const val = Number(newPlatformPct);
    const bad = !name || !Number.isFinite(val) || val < 0 || (newPlatformType === 'percent' && val > 100);
    if (bad) {
      setFeedback({ type: 'err', text: newPlatformType === 'fixed' ? 'أدخل اسم التطبيق ومبلغ عمولة ثابت صحيح.' : 'أدخل اسم التطبيق ونسبة عمولة بين 0 و100%.' });
      return;
    }
    const base = savedPlatforms.length > 0 ? savedPlatforms : platformOptions;
    const entry: DeliveryPlatform = newPlatformType === 'fixed'
      ? { name, commissionPercent: 0, commissionType: 'fixed', commissionFixedAmount: val }
      : { name, commissionPercent: val };
    await savePlatforms([...base.filter((p) => p.name !== name), entry]);
    setNewPlatformName('');
    setNewPlatformPct('');
    setPlatformName(name);
    setCommissionType(newPlatformType);
    if (newPlatformType === 'fixed') setCommissionFixed(String(val)); else setCommissionPercent(String(val));
  }

  async function handleSaveOrder(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const numSub = Number(subtotal);
    if (!Number.isFinite(numSub) || numSub <= 0) {
      setFeedback({ type: 'err', text: 'أدخل قيمة الطلب بشكل صحيح (أكبر من صفر).' });
      return;
    }
    const commissionRaw = (commissionType === 'fixed' ? commissionFixed : commissionPercent).trim();
    const commissionValue = commissionRaw === '' ? NaN : Number(commissionRaw);
    if (!Number.isFinite(commissionValue) || commissionValue < 0 || (commissionType === 'percent' && commissionValue > 100)) {
      setFeedback({
        type: 'err',
        text: commissionType === 'fixed' ? 'مبلغ العمولة الثابت يجب أن يكون رقماً صحيحاً قبل الحفظ.' : 'نسبة العمولة يجب أن تكون رقماً بين 0 و100%. يرجى تصحيحها قبل الحفظ.',
      });
      return;
    }
    if (!orderDate.trim()) {
      setFeedback({ type: 'err', text: 'يرجى اختيار تاريخ الطلب.' });
      return;
    }
    if (duplicateOrder) {
      setFeedback({
        type: 'err',
        text: `رقم الطلب «${externalOrderNumber.trim()}» مسجل بالفعل على منصة ${platformName} بتاريخ ${duplicateOrder.orderDate}. لم يتم الحفظ حتى لا يتكرر الطلب — تحقق من الرقم أو احذف الطلب السابق أولاً.`,
      });
      return;
    }
    const branchState = evaluateLockedBranch(
      branchContext,
      branchContext?.selectedBranchId || MAIN_BRANCH_ID,
    );
    if (!branchState.valid) {
      setFeedback({ type: 'err', text: branchState.errorMessage });
      return;
    }
    setSaving(true);
    try {
      await saveDeliveryPlatformOrder(uid, {
        branchId: branchState.targetBranchId,
        platformName,
        externalOrderNumber: externalOrderNumber.trim(),
        subtotal: numSub,
        commissionPercent: commissionType === 'percent' ? commissionValue : 0,
        commissionType,
        commissionFixedAmount: commissionType === 'fixed' ? commissionValue : 0,
        orderDate,
        notes,
      });
      setExternalOrderNumber('');
      setSubtotal('');
      setNotes('');
      setFeedback({ type: 'ok', text: `تم تسجيل طلب تطبيق التوصيل في فرع «${branchState.targetBranchName}».` });
    } catch (err) {
      setFeedback({ type: 'err', text: arabicErrorMessage(err, 'تعذر حفظ طلب التوصيل. يرجى المحاولة مرة أخرى.') });
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishMenu() {
    if (!canPublishMenu) {
      setFeedback({ type: 'err', text: 'ليس لديك صلاحية نشر أو تحديث المنيو الرقمي.' });
      return;
    }
    setPublishing(true);
    setFeedback(null);
    try {
      const count = await publishPublicMenu(uid, shop, items, recipes);
      await refreshPublishedMenu();
      setFeedback({
        type: 'ok',
        text: `تم تحديث ونشر المنيو الرقمي (${count} صنف نشط — أسماء وأسعار فقط بدون أي بيانات خاصة).`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: arabicErrorMessage(err, 'تعذر نشر المنيو. يرجى المحاولة مرة أخرى.') });
    } finally {
      setPublishing(false);
    }
  }

  const [unpublishing, setUnpublishing] = useState(false);
  const isLocalOnly = isLocalOfflineUid(uid);

  async function handleUnpublishMenu() {
    if (!canPublishMenu) {
      setFeedback({ type: 'err', text: 'ليس لديك صلاحية إلغاء نشر المنيو الرقمي.' });
      return;
    }
    setUnpublishing(true);
    setFeedback(null);
    try {
      await unpublishPublicMenu(uid);
      await refreshPublishedMenu();
      setFeedback({
        type: 'ok',
        text: 'تم إلغاء نشر المنيو. الرابط نفسه سيعرض الآن «المنيو غير منشور» بدون أي أصناف.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: arabicErrorMessage(err, 'تعذر إلغاء نشر المنيو. يرجى المحاولة مرة أخرى.'),
      });
    } finally {
      setUnpublishing(false);
    }
  }

  async function handleCopy() {
    if (!publishedMenu) {
      setFeedback({ type: 'err', text: 'انشر المنيو أولًا قبل نسخ الرابط أو مشاركته مع العملاء.' });
      return;
    }
    try {
      await navigator.clipboard.writeText(baseMenuUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            تطبيقات التوصيل والمنيو الرقمي (QR)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            تسجيل طلبات منصات التوصيل وحساب صافي بعد العمولة، ونشر منيو عام للعملاء عبر QR.
          </p>
        </div>
        <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200 text-xs">
          <button
            type="button"
            onClick={() => setTab('delivery')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
              tab === 'delivery' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Bike className="w-3.5 h-3.5" />
            <span>تطبيقات التوصيل</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('menu')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
              tab === 'menu' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>المنيو الرقمي QR</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {tab === 'delivery' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">عدد الطلبات</div>
              <div className="font-mono text-xl font-bold text-slate-900 mt-1">{summary.count}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">إجمالي الطلبات</div>
              <div className="font-mono text-xl font-bold text-slate-900 mt-1">
                {formatMoney(summary.gross, shop.currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">إجمالي العمولات</div>
              <div className="font-mono text-xl font-bold text-red-700 mt-1">
                {formatMoney(summary.commission, shop.currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-slate-500">صافي بعد العمولة</div>
              <div className="font-mono text-xl font-bold text-emerald-700 mt-1">
                {formatMoney(summary.net, shop.currency)}
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            ملاحظة: «صافي بعد العمولة» ليس صافي ربح فعلي قبل خصم تكلفة البضاعة ومصروفات التشغيل.
          </p>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
            <div className="font-bold text-slate-900">منصات التوصيل (اسم التطبيق والعمولة: نسبة أو مبلغ ثابت)</div>
            <div className="flex flex-wrap gap-2">
              {platformOptions.map((p) => (
                <span key={p.name} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="font-semibold">{p.name}</span>
                  <span className="text-red-700">{commissionLabel(p, shop.currency)}</span>
                  {savedPlatforms.length > 0 && (
                    <button type="button" title="حذف المنصة" onClick={() => void savePlatforms(savedPlatforms.filter((x) => x.name !== p.name))} className="text-red-600 hover:bg-red-50 rounded p-0.5 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">اسم التطبيق</label>
                <input type="text" value={newPlatformName} onChange={(e) => setNewPlatformName(e.target.value)} placeholder="مثال: هنقرستيشن" className="px-2.5 py-2 border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">نوع العمولة</label>
                <select value={newPlatformType} onChange={(e) => setNewPlatformType(e.target.value as CommissionType)} className="px-2.5 py-2 bg-white border border-slate-200 rounded-lg">
                  <option value="percent">نسبة %</option>
                  <option value="fixed">مبلغ ثابت ({shop.currency})</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{newPlatformType === 'fixed' ? `العمولة الثابتة (${shop.currency})` : 'العمولة (%)'}</label>
                <input type="number" min={0} max={newPlatformType === 'percent' ? 100 : undefined} step="any" dir="ltr" value={newPlatformPct} onChange={(e) => setNewPlatformPct(e.target.value)} placeholder={newPlatformType === 'fixed' ? '20' : '18'} className="w-24 px-2.5 py-2 font-mono border border-slate-200 rounded-lg" />
              </div>
              <button type="button" onClick={() => void handleAddPlatform()} className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer">
                إضافة / تحديث منصة
              </button>
            </div>
            <p className="text-[11px] text-slate-500">اختيار المنصة عند تسجيل الطلب يملأ العمولة تلقائيًا، ويمكن تعديلها في الطلب نفسه. الطلبات القديمة لا تتغير.</p>
          </div>

          <form
            noValidate
            onSubmit={handleSaveOrder}
            className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs items-end"
          >
            <div className="sm:col-span-6">
              <BranchTargetBanner
                branchContext={branchContext}
                lockedBranchId={branchContext?.selectedBranchId || MAIN_BRANCH_ID}
                compact
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">المنصة</label>
              <select
                value={platformName}
                onChange={(e) => selectPlatform(e.target.value)}
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg"
              >
                {platformOptions.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} ({commissionLabel(p, shop.currency)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">رقم الطلب</label>
              <input
                type="text"
                value={externalOrderNumber}
                onChange={(e) => setExternalOrderNumber(e.target.value)}
                placeholder="مثال: 88421"
                aria-invalid={Boolean(duplicateOrder)}
                className={`w-full px-2.5 py-2 border rounded-lg ${
                  duplicateOrder ? 'border-red-400 bg-red-50/40' : 'border-slate-200'
                }`}
              />
              {duplicateOrder && (
                <p role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                  هذا الرقم مسجل بالفعل على {platformName} بتاريخ {duplicateOrder.orderDate} — لن
                  يُحفظ طلب مكرر.
                </p>
              )}
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                القيمة ({shop.currency}) *
              </label>
              <input
                type="number"
                required
                min={0.01}
                step="any"
                dir="ltr"
                value={subtotal}
                onChange={(e) => setSubtotal(e.target.value)}
                className="w-full px-2.5 py-2 font-mono border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">{commissionType === 'fixed' ? `العمولة الثابتة (${shop.currency})` : 'العمولة (%)'}</label>
              <div className="flex gap-1">
                <select value={commissionType} onChange={(e) => setCommissionType(e.target.value as CommissionType)} className="px-1.5 py-2 bg-white border border-slate-200 rounded-lg">
                  <option value="percent">%</option>
                  <option value="fixed">ثابت</option>
                </select>
                <input
                  type="number"
                  min={0}
                  max={commissionType === 'percent' ? 100 : undefined}
                  step="any"
                  dir="ltr"
                  value={commissionType === 'fixed' ? commissionFixed : commissionPercent}
                  onChange={(e) => (commissionType === 'fixed' ? setCommissionFixed(e.target.value) : setCommissionPercent(e.target.value))}
                  className="w-full px-2.5 py-2 font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">التاريخ</label>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'حفظ...' : 'إضافة الطلب'}
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
            <div><label className="block font-semibold text-slate-700 mb-1">من تاريخ</label><input type="date" value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} className="w-full px-2.5 py-2 border border-slate-200 rounded-lg" /></div>
            <div><label className="block font-semibold text-slate-700 mb-1">إلى تاريخ</label><input type="date" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} className="w-full px-2.5 py-2 border border-slate-200 rounded-lg" /></div>
            <div><label className="block font-semibold text-slate-700 mb-1">تاريخ التحويل عند التسوية</label><input type="date" value={settlementDate} onChange={(e) => setSettlementDate(e.target.value)} className="w-full px-2.5 py-2 border border-slate-200 rounded-lg" /></div>
            <button type="button" onClick={() => { setPeriodFrom(''); setPeriodTo(''); }} className="px-4 py-2 rounded-lg border border-slate-200 font-semibold cursor-pointer">كل الفترات</button>
          </div>

          {byPlatform.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="font-bold text-slate-900">ملخص حسب المنصة</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 tabular-nums">
                {byPlatform.map(([name, st]) => (
                  <div key={name} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="font-bold text-slate-900">
                      {name} ({st.count})
                    </div>
                    <div className="text-slate-600 mt-1">
                      إجمالي: {formatMoney(st.gross, shop.currency)}
                    </div>
                    <div className="text-red-700">
                      عمولة: {formatMoney(st.commission, shop.currency)}
                    </div>
                    <div className="text-emerald-700 font-bold">
                      صافي بعد العمولة: {formatMoney(st.net, shop.currency)}
                    </div>
                    <div className="text-amber-700 font-bold mt-1">
                      المستحق لسه ما اتحوّلش: {formatMoney(st.outstandingNet, shop.currency)} ({st.outstandingCount} طلب)
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredDeliveryOrders.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                لا توجد طلبات تطبيقات توصيل مسجلة بعد.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-2.5 px-4 text-right font-semibold">المنصة</th>
                      <th className="py-2.5 px-4 text-right font-semibold">رقم الطلب</th>
                      <th className="py-2.5 px-4 text-right font-semibold">الإجمالي</th>
                      <th className="py-2.5 px-4 text-right font-semibold">العمولة</th>
                      <th className="py-2.5 px-4 text-right font-semibold">صافي بعد العمولة</th>
                      <th className="py-2.5 px-4 text-right font-semibold">التسوية</th>
                      <th className="py-2.5 px-4 text-left font-semibold">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {filteredDeliveryOrders.map((d) => (
                      <tr key={d.id}>
                        <td className="py-2 px-4 text-slate-500 whitespace-nowrap">{d.orderDate}</td>
                        <td className="py-2 px-4 font-semibold text-slate-900">{d.platformName}</td>
                        <td className="py-2 px-4 font-mono">{d.externalOrderNumber}</td>
                        <td className="py-2 px-4 font-mono">
                          {formatMoney(d.subtotal, shop.currency)}
                        </td>
                        <td className="py-2 px-4 font-mono text-red-700">
                          {formatMoney(d.commissionAmount, shop.currency)} ({commissionLabel(d, shop.currency)})
                        </td>
                        <td className="py-2 px-4 font-mono font-bold text-emerald-700">
                          {formatMoney(d.netAmount, shop.currency)}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          {d.status === 'ملغي' ? <span className="text-slate-400">ملغي</span> : isDeliveryOrderSettled(d) ? (
                            <span className="text-emerald-700 font-semibold">مسوّى{d.settledAt ? ` ${d.settledAt}` : ''}</span>
                          ) : <span className="text-amber-700 font-semibold">غير مسوّى</span>}
                          {d.status !== 'ملغي' && (
                            <button type="button" className="mr-2 px-2 py-1 rounded border border-slate-200 font-semibold cursor-pointer" onClick={() => { void (async () => { try { await setDeliveryPlatformOrderSettlement(uid, d.id, !isDeliveryOrderSettled(d), settlementDate); setFeedback({ type: 'ok', text: isDeliveryOrderSettled(d) ? 'تم إلغاء تسوية الطلب.' : 'تمت تسوية الطلب.' }); } catch (err) { setFeedback({ type: 'err', text: arabicErrorMessage(err, 'تعذر تحديث التسوية. تأكد من نشر قواعد Firestore المحدثة ثم حاول مرة أخرى.') }); } })(); }}>
                              {isDeliveryOrderSettled(d) ? 'إلغاء التسوية' : 'تسوية'}
                            </button>
                          )}
                        </td>
                        <td className="py-2 px-4 text-left">
                          <button
                            type="button"
                            onClick={() => {
                              void (async () => {
                                try {
                                  await deleteDeliveryPlatformOrder(uid, d.id);
                                } catch (err) {
                                  setFeedback({
                                    type: 'err',
                                    text: arabicErrorMessage(
                                      err,
                                      'تعذر حذف طلب التوصيل. يرجى المحاولة مرة أخرى.',
                                    ),
                                  });
                                }
                              })();
                            }}
                            className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {menuStatusLoaded && !publishedMenu && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs flex items-start gap-2.5 leading-relaxed">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">المنيو غير منشور</div>
                <p className="mt-0.5">
                  {isLocalOnly
                    ? 'أنت في وضع «محلي فقط»: البيانات على هذا الجهاز فقط، فلا يمكن نشر منيو عام يصل للعملاء، والرابط ورموز QR أدناه معاينة محلية ليست جاهزة للعملاء. لتفعيل النشر العام: سجّل الدخول بحسابك وفعّل المزامنة السحابية، ثم انشر المنيو ليفتح الرابط لأي زائر بدون تسجيل دخول.'
                    : `الرابط ورموز QR المعروضة أدناه هي للمعاينة غير المنشورة فقط وليست متاحة للعملاء بعد. ${
                        canPublishMenu
                          ? 'انشر المنيو أولًا لتفعيل النسخ والطباعة.'
                          : 'يلزم أن يقوم المدير بنشر المنيو أولًا.'
                      }`}
                </p>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row items-center gap-6">
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <div
                className={`relative p-3 bg-white border rounded-xl ${
                  publishedMenu ? 'border-slate-200' : 'border-dashed border-amber-300'
                }`}
              >
                <div className={publishedMenu ? '' : 'opacity-40'}>
                  <QRCodeSVG value={baseMenuUrl || 'https://nashar.app'} size={150} />
                </div>
                {!publishedMenu && (
                  <div className="absolute inset-0 flex items-center justify-center p-2">
                    <span className="px-2 py-1 rounded bg-amber-900/90 text-white text-[10px] font-bold text-center">
                      معاينة غير منشورة
                    </span>
                  </div>
                )}
              </div>
              {!publishedMenu && (
                <span className="text-[10px] font-semibold text-amber-800">انشر المنيو أولًا</span>
              )}
            </div>
            <div className="flex-1 space-y-3 text-xs w-full">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-display font-bold text-base text-slate-900">
                  الرابط العام للمنيو الرقمي (للقراءة فقط)
                </div>
                {menuStatusLoaded && (
                  !publishedMenu ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold whitespace-nowrap">
                      <Clock className="w-3.5 h-3.5 text-amber-700" />
                      <span>غير منشور</span>
                    </span>
                  ) : hasUnpublishedChanges ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold whitespace-nowrap">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-700" />
                      <span>توجد تعديلات غير منشورة منذ آخر نشر</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-semibold whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                      <span>
                        منشور · {publishedMenu.items.length} صنف
                        {publishedMenu.updatedAtIso
                          ? ` · آخر تحديث: ${formatDateTimeLabel(publishedMenu.updatedAtIso)}`
                          : ''}
                      </span>
                    </span>
                  )
                )}
              </div>
              <p className="text-slate-600 leading-relaxed">
                {publishedMenu
                  ? 'يفتح للعملاء مباشرة بدون كلمة مرور أو تسجيل دخول، ويعرض أسماء الأصناف والتصنيفات والأحجام والأسعار فقط دون أي بيانات عملاء أو فواتير أو تكاليف.'
                  : 'بعد نشر المنيو سيفتح للعملاء مباشرة بدون كلمة مرور أو تسجيل دخول، ويعرض أسماء الأصناف والتصنيفات والأحجام والأسعار فقط دون أي بيانات عملاء أو فواتير أو تكاليف.'}
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  dir="ltr"
                  value={baseMenuUrl}
                  className="flex-1 px-3 py-2 font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                />
                <button
                  type="button"
                  disabled={!publishedMenu}
                  title={!publishedMenu ? 'انشر المنيو أولًا' : undefined}
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedUrl ? 'تم النسخ' : !publishedMenu ? 'انشر المنيو أولًا' : 'نسخ'}</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canPublishMenu ? (
                  <button
                    type="button"
                    disabled={publishing || isLocalOnly}
                    title={
                      isLocalOnly
                        ? 'النشر العام غير متاح في وضع «محلي فقط» — فعّل المزامنة السحابية أولًا'
                        : undefined
                    }
                    onClick={() => void handlePublishMenu()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${publishing ? 'animate-spin' : ''}`} />
                    <span>
                      {publishing
                        ? 'جارٍ النشر...'
                        : isLocalOnly
                          ? 'النشر العام غير متاح محليًا'
                          : 'نشر / تحديث المنيو الآن'}
                    </span>
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    نشر وتحديث المنيو مقتصر على من يملك صلاحية «نشر المنيو».
                  </span>
                )}
                {publishedMenu && canPublishMenu && (
                  <button
                    type="button"
                    disabled={unpublishing}
                    onClick={() => void handleUnpublishMenu()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-200 hover:bg-red-50 text-red-700 font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{unpublishing ? 'جارٍ إلغاء النشر...' : 'إلغاء النشر'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={!publishedMenu}
                  title={!publishedMenu ? 'انشر المنيو أولًا' : undefined}
                  onClick={() => {
                    if (!publishedMenu) return;
                    const opts = {
                      title: `رموز QR للطاولات — ${shop.shopName}`,
                      shopName: shop.shopName,
                      shopPhone: shop.phone,
                      paperMode: 'a4' as const,
                      fileName: `qr-tables-${todayDateStr()}`,
                    };
                    printReportElement(qrPrintRef.current, {
                      ...opts,
                      onPrintFallbackNeeded: () => {
                        downloadPrintableHtml(qrPrintRef.current, opts);
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{publishedMenu ? 'طباعة رموز QR' : 'انشر المنيو أولًا'}</span>
                </button>
              </div>
            </div>
          </div>

          {tables.length > 0 && (
            <div ref={qrPrintRef} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 print-only">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-sm text-slate-900">
                  رموز QR الخاصة بكل طاولة ({tables.length})
                </div>
                {!publishedMenu && (
                  <span className="text-[11px] font-semibold text-amber-800">
                    معاينة غير منشورة — انشر المنيو أولًا
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {tables.map((t) => {
                  const url = `${baseMenuUrl}&table=${encodeURIComponent(t.name)}`;
                  return (
                    <div
                      key={t.id}
                      className={`border rounded-xl p-3 text-center space-y-2 ${
                        publishedMenu ? 'border-slate-200' : 'border-dashed border-amber-300 bg-amber-50/20'
                      }`}
                    >
                      <div className="font-display font-bold text-sm text-slate-900">{t.name}</div>
                      <div className={`flex justify-center ${publishedMenu ? '' : 'opacity-40'}`}>
                        <QRCodeSVG value={url} size={110} />
                      </div>
                      <div
                        className={`text-[10px] ${
                          publishedMenu ? 'text-slate-500' : 'text-amber-800 font-semibold'
                        }`}
                      >
                        {publishedMenu ? 'امسح الرمز لعرض المنيو' : 'معاينة غير منشورة — انشر المنيو أولًا'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
