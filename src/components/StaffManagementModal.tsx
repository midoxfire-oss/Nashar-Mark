import { useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  KeyRound,
  Lock,
  Percent,
  Plus,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  clampDiscountPercent,
  DEFAULT_ADMIN_PERMISSIONS,
  getEffectivePermissions,
  getPresetPermissionsForRole,
  hashStaffPin,
  isValidPinFormat,
  PERMISSION_DENIED_MESSAGES,
  syncLegacyPermissions,
  type BooleanPermissionKey,
  type EffectiveStaffPermissions,
} from '../lib/staffAuth';
import { saveStaffUser, deleteStaffUser } from '../services/shopService';
import {
  SCHEMA_LIMITS,
  STAFF_ROLES,
  type Branch,
  type StaffRole,
  type StaffUser,
} from '../types/shop';

interface StaffManagementModalProps {
  uid: string;
  staff: StaffUser[];
  branches?: Pick<Branch, 'id' | 'name' | 'active'>[];
  activeStaffId: string | null;
  canManageStaff?: boolean;
  onSelectStaff: (id: string) => void;
  onRequestSwitchStaff?: (staff: StaffUser) => void;
  onClose: () => void;
}

interface SectionRow {
  label: string;
  view?: BooleanPermissionKey;
  edit?: BooleanPermissionKey;
  exportKey?: BooleanPermissionKey;
}

const SECTION_MATRIX: SectionRow[] = [
  { label: 'لوحة التحكم', view: 'canViewDashboard' },
  { label: 'المبيعات والفواتير', view: 'canViewSales', edit: 'canEditSales', exportKey: 'canExportSales' },
  { label: 'الخزينة وحركاتها', view: 'canViewTreasury', edit: 'canEditTreasury', exportKey: 'canExportTreasury' },
  { label: 'العملاء', view: 'canViewCustomers', edit: 'canEditCustomers', exportKey: 'canExportCustomers' },
  { label: 'الموردون', view: 'canViewSuppliers', edit: 'canEditSuppliers', exportKey: 'canExportSuppliers' },
  { label: 'الأصناف والمخزون', view: 'canViewItems', edit: 'canEditItems', exportKey: 'canExportItems' },
  { label: 'المشتريات', view: 'canViewPurchases', edit: 'canEditPurchases', exportKey: 'canExportPurchases' },
  { label: 'التقارير', view: 'canViewReportsSection', exportKey: 'canExportReports' },
  { label: 'سجل التدقيق', view: 'canViewAuditLog', exportKey: 'canExportAuditLog' },
];

const SPECIAL_PERMISSIONS: {
  key: BooleanPermissionKey;
  label: string;
  hint: string;
}[] = [
  { key: 'canViewDashboardBalances', label: 'إظهار أرصدة الخزينة في لوحة التحكم', hint: 'عرض رصيد الصندوق والتدفقات بالرئيسية' },
  { key: 'canViewCostProfit', label: 'عرض التكلفة والأرباح وتقييم المخزون', hint: 'أسعار الشراء، هامش الربح، تقارير الأرباح' },
  { key: 'canEditPrices', label: 'تعديل أسعار البيع', hint: 'دونها يتطلب تعديل السعر في الفاتورة رمز مدير' },
  { key: 'canDelete', label: 'الحذف النهائي (أصناف / عملاء / موردون)', hint: 'حذف السجلات بشكل دائم' },
  { key: 'canCancelInvoices', label: 'إلغاء فواتير المبيعات والمشتريات', hint: 'عكس أثر الفواتير على المخزون والخزينة' },
  { key: 'canStocktake', label: 'جرد المخزون وتسوية الرصيد', hint: 'اعتماد محاضر الجرد الدوري وتعديل الكميات' },
  { key: 'canManageShifts', label: 'إدارة الورديات وتقرير Z', hint: 'فتح وإقفال الورديات وعرض ملخص الصندوق' },
  { key: 'canClosePeriod', label: 'إقفال الفترة وفك إقفالها', hint: 'تقفيل الفترات المحاسبية ومنع التعديل السابق' },
  { key: 'canBackupRestore', label: 'النسخ الاحتياطي والاستعادة', hint: 'زر «نسخة الآن» وتصدير واستعادة النسخ الكاملة' },
  { key: 'canManageStaff', label: 'إدارة المستخدمين والصلاحيات', hint: 'إضافة وتعديل وحذف المستخدمين وأدوارهم' },
  { key: 'canManageSettings', label: 'إعدادات المحل والضريبة والطباعة', hint: 'تعديل بيانات المنشأة والضريبة والمظهر' },
  { key: 'canChangeBusinessType', label: 'تحديد وتغيير نوع النشاط', hint: 'اختيار نشاط المتجر (سوبر ماركت وهايبر، إكسسوارات، بقالة، أدوات منزلية، منظفات وعناية) — للمدير فقط افتراضياً' },
  { key: 'canPublishMenu', label: 'إدارة القائمة الرقمية', hint: 'صلاحية مستقلة لنشر أو تحديث أو إيقاف رابط قائمة الأصناف للعملاء' },
  { key: 'canManageLicenses', label: 'إدارة التراخيص وأكواد التشغيل', hint: 'صلاحية مستقلة للوصول إلى التراخيص ولوحة المالك' },
];

const ALL_BOOL_KEYS: BooleanPermissionKey[] = [
  'canViewDashboard', 'canViewDashboardBalances',
  'canViewSales', 'canEditSales', 'canExportSales', 'canViewTables',
  'canViewTreasury', 'canEditTreasury', 'canExportTreasury',
  'canViewCustomers', 'canEditCustomers', 'canExportCustomers',
  'canViewSuppliers', 'canEditSuppliers', 'canExportSuppliers',
  'canViewItems', 'canEditItems', 'canEditPrices', 'canViewCostProfit', 'canExportItems',
  'canViewPurchases', 'canEditPurchases', 'canExportPurchases',
  'canViewReportsSection', 'canExportReports',
  'canViewAuditLog', 'canExportAuditLog',
  'canDelete', 'canCancelInvoices', 'canStocktake',
  'canManageShifts', 'canClosePeriod', 'canBackupRestore',
  'canManageStaff', 'canManageSettings', 'canChangeBusinessType', 'canPublishMenu', 'canManageLicenses',
];

export function StaffManagementModal({
  uid,
  staff,
  branches = [],
  activeStaffId,
  canManageStaff = true,
  onSelectStaff,
  onRequestSwitchStaff,
  onClose,
}: StaffManagementModalProps) {
  const [editingUser, setEditingUser] = useState<StaffUser | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<StaffRole>(() => (staff.length === 0 ? 'مدير' : 'كاشير'));
  const [pin, setPin] = useState('');
  const [active, setActive] = useState(true);
  const [assignedBranchId, setAssignedBranchId] = useState('');
  const [permissions, setPermissions] = useState<EffectiveStaffPermissions>(() =>
    staff.length === 0
      ? { ...DEFAULT_ADMIN_PERMISSIONS }
      : getPresetPermissionsForRole('كاشير'),
  );

  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isFirstOwnerSetup = staff.length === 0 && !editingUser;
  const isEditingOwnerAdmin = Boolean(editingUser?.isOwnerAdmin);
  const isLockedRole = isFirstOwnerSetup || isEditingOwnerAdmin;

  useEffect(() => {
    if (!editingUser && staff.length === 0) {
      setRole('مدير');
      setPermissions({ ...DEFAULT_ADMIN_PERMISSIONS });
      setActive(true);
    }
  }, [staff.length, editingUser]);

  function resetFormForNew() {
    setEditingUser(null);
    setName('');
    const nextRole: StaffRole = staff.length === 0 ? 'مدير' : 'كاشير';
    setRole(nextRole);
    setPin('');
    setActive(true);
    setAssignedBranchId('');
    setPermissions(getPresetPermissionsForRole(nextRole));
    setErrorMsg(null);
  }

  function startEdit(u: StaffUser) {
    setEditingUser(u);
    setName(u.name);
    setRole(u.role);
    setPin('');
    setActive(u.active);
    setAssignedBranchId(u.isOwnerAdmin ? '' : u.assignedBranchId || '');
    setPermissions(getEffectivePermissions(u));
    setErrorMsg(null);
    setSuccessMsg(null);
    setConfirmDeleteId(null);
  }

  function handleRoleChange(nextRole: StaffRole) {
    if (isLockedRole) return;
    setRole(nextRole);
    if (nextRole !== 'مخصص') {
      setPermissions(getPresetPermissionsForRole(nextRole));
    }
  }

  function togglePermission(key: BooleanPermissionKey) {
    if (isLockedRole) return;
    setPermissions((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      // If turning on edit/export for a section, automatically enable its view flag
      const row = SECTION_MATRIX.find((r) => r.edit === key || r.exportKey === key);
      if (row?.view && next[key]) {
        next[row.view] = true;
      }
      // If turning off view for a section, also turn off its edit/export flags
      const viewRow = SECTION_MATRIX.find((r) => r.view === key);
      if (viewRow && !next[key]) {
        if (viewRow.edit) next[viewRow.edit] = false;
        if (viewRow.exportKey) next[viewRow.exportKey] = false;
      }
      return syncLegacyPermissions(next);
    });
    setRole('مخصص');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!canManageStaff && !isFirstOwnerSetup) {
      setErrorMsg(PERMISSION_DENIED_MESSAGES.STAFF);
      return;
    }

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('يرجى إدخال اسم المستخدم.');
      return;
    }

    const cleanPin = pin.trim();
    const pinRequired = !editingUser || !editingUser.hasPin || !editingUser.pinHash;
    if (pinRequired && !cleanPin) {
      setErrorMsg('رمز الدخول (PIN) إلزامي لحماية الحساب (4 أرقام على الأقل).');
      return;
    }
    if (cleanPin && !isValidPinFormat(cleanPin)) {
      setErrorMsg('رمز الدخول يجب أن يتكون من 4 إلى 12 رقماً فقط.');
      return;
    }

    setSaving(true);
    try {
      const pinHash = cleanPin ? await hashStaffPin(uid, cleanPin) : undefined;
      const isOwner = isFirstOwnerSetup || isEditingOwnerAdmin;

      const savedId = await saveStaffUser(uid, {
        id: editingUser?.id,
        name: trimmedName,
        role: isOwner ? 'مدير' : role,
        pinHash,
        hasPin: true,
        active: isOwner ? true : active,
        isOwnerAdmin: isOwner,
        assignedBranchId: isOwner ? null : assignedBranchId || null,
        permissions: isOwner ? { ...DEFAULT_ADMIN_PERMISSIONS } : syncLegacyPermissions(permissions),
      });

      if (isFirstOwnerSetup) {
        onSelectStaff(savedId);
      }

      setSuccessMsg(
        editingUser
          ? `تم تحديث صلاحيات المستخدم "${trimmedName}" بنجاح.`
          : `تم إضافة المستخدم "${trimmedName}" بنجاح.`,
      );
      resetFormForNew();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ بيانات المستخدم.');
    } finally {
      setPin('');
      setSaving(false);
    }
  }

  async function handleDelete(u: StaffUser) {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!canManageStaff) {
      setErrorMsg(PERMISSION_DENIED_MESSAGES.STAFF);
      return;
    }
    setDeletingId(u.id);
    try {
      await deleteStaffUser(uid, u.id);
      setConfirmDeleteId(null);
      if (editingUser?.id === u.id) {
        resetFormForNew();
      }
      setSuccessMsg(`تم حذف المستخدم "${u.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف المستخدم.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto no-print"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display font-bold text-base text-slate-900">
                إدارة المستخدمين والصلاحيات المفصلة
              </h3>
              <p className="text-xs text-slate-500">
                تحكم دقيق بصلاحيات العرض والتعديل والتصدير وحد الخصم والتراخيص لكل مستخدم
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Staff List */}
          <div className="lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-800">
                المستخدمون المسجلون ({staff.length})
              </h4>
              {editingUser && (
                <button
                  type="button"
                  onClick={resetFormForNew}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>مستخدم جديد</span>
                </button>
              )}
            </div>

            {staff.length === 0 ? (
              <div className="p-4 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-2 leading-relaxed">
                <div className="font-bold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-sky-700" />
                  <span>الخطوة الأولى: إنشاء حساب المدير الرئيسي</span>
                </div>
                <p>
                  لا يوجد مستخدمون مسجلون حالياً. أنشئ حساب المدير الرئيسي أولاً برمز دخول (PIN) إلزامي.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {staff.map((u) => {
                  const isCurrent = u.id === activeStaffId;
                  const isEditingThis = editingUser?.id === u.id;
                  const eff = getEffectivePermissions(u);
                  const allowedCount = ALL_BOOL_KEYS.filter((k) => eff[k]).length;

                  return (
                    <div
                      key={u.id}
                      className={`p-3 rounded-xl border transition-colors ${
                        isEditingThis ? 'border-sky-500 bg-sky-50/50' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-sm text-slate-900 truncate">{u.name}</span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                u.isOwnerAdmin
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {u.role}
                            </span>
                            {u.isOwnerAdmin && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                                رئيسي
                              </span>
                            )}
                            {!u.active && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold">
                                موقوف
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px] text-slate-500">
                            <span className={`inline-flex items-center gap-1 ${u.hasPin && u.pinHash ? '' : 'text-amber-700 font-semibold'}`}>
                              <KeyRound className="w-3 h-3" />
                              {u.hasPin && u.pinHash ? 'محمي بـ PIN' : 'بدون PIN'}
                            </span>
                            {u.assignedBranchId && !u.isOwnerAdmin && (
                              <span>
                                فرع: {branches.find((b) => b.id === u.assignedBranchId)?.name || u.assignedBranchId}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1">
                              <Lock className="w-3 h-3" />
                              {u.isOwnerAdmin
                                ? 'كامل الصلاحيات'
                                : `${allowedCount} / ${ALL_BOOL_KEYS.length} · خصم حتى ${eff.maxDiscountPercent}%`}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {u.active && !isCurrent && (
                            <button
                              type="button"
                              onClick={() => {
                                if (onRequestSwitchStaff) {
                                  onRequestSwitchStaff(u);
                                } else {
                                  onSelectStaff(u.id);
                                }
                                onClose();
                              }}
                              title="التبديل لهذا المستخدم"
                              className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            >
                              <UserCheck className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEdit(u)}
                            title="تعديل الصلاحيات"
                            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {!u.isOwnerAdmin && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteId(confirmDeleteId === u.id ? null : u.id)
                              }
                              title="حذف المستخدم"
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isCurrent && (
                        <div className="mt-1.5 text-[11px] font-semibold text-sky-700 flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          <span>المستخدم النشط حالياً</span>
                        </div>
                      )}

                      {confirmDeleteId === u.id && (
                        <div className="mt-2.5 p-2 rounded-lg bg-red-50 border border-red-200 flex items-center justify-between gap-2 text-xs">
                          <span className="text-red-800 font-semibold">حذف "{u.name}"؟</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-white border border-slate-200 text-slate-700 cursor-pointer"
                            >
                              تراجع
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === u.id}
                              onClick={() => handleDelete(u)}
                              className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                            >
                              {deletingId === u.id ? '...' : 'حذف'}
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

          {/* Add / Edit Form */}
          <form
            noValidate
            onSubmit={handleSubmit}
            className="lg:col-span-8 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-sky-700" />
                <h4 className="font-bold text-sm text-slate-900">
                  {editingUser
                    ? `تعديل المستخدم: ${editingUser.name}`
                    : isFirstOwnerSetup
                      ? 'إعداد حساب المدير الرئيسي'
                      : 'إضافة مستخدم جديد'}
                </h4>
              </div>
              {editingUser && (
                <button
                  type="button"
                  onClick={resetFormForNew}
                  className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  إلغاء التعديل
                </button>
              )}
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {errorMsg}
              </div>
            )}
            {successMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                {successMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">اسم المستخدم</label>
                <input
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.STAFF_NAME_MAX}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  placeholder={isFirstOwnerSetup ? 'مثال: أحمد (المدير)' : 'مثال: محمد الكاشير'}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  الدور الوظيفي (قالب جاهز)
                </label>
                <select
                  value={isLockedRole ? 'مدير' : role}
                  disabled={isLockedRole}
                  onChange={(e) => handleRoleChange(e.target.value as StaffRole)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-100"
                >
                  {STAFF_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r === 'كاشير' ? 'كاشير (مبيعات فقط)' : r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  الفرع المخصص (كاشير فرع)
                </label>
                <select
                  value={isLockedRole ? '' : assignedBranchId}
                  disabled={isLockedRole}
                  onChange={(e) => setAssignedBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-100"
                >
                  <option value="">كل الفروع</option>
                  {branches
                    .filter((b) => b.active !== false)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {editingUser?.hasPin && editingUser.pinHash
                    ? 'تغيير رمز PIN (اتركه فارغاً للإبقاء)'
                    : 'رمز الدخول PIN * (4 أرقام على الأقل)'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  required={!editingUser || !editingUser.hasPin || !editingUser.pinHash}
                  minLength={4}
                  maxLength={12}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  placeholder="4 أرقام على الأقل"
                  dir="ltr"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                  <Percent className="w-3.5 h-3.5 text-slate-500" />
                  <span>الحد الأقصى للخصم المسموح (%)</span>
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  disabled={isLockedRole}
                  value={isLockedRole ? 100 : permissions.maxDiscountPercent}
                  onChange={(e) => {
                    const val = clampDiscountPercent(e.target.value, 0);
                    setPermissions((prev) => ({ ...prev, maxDiscountPercent: val }));
                    setRole('مخصص');
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-100"
                />
              </div>
            </div>

            {!isLockedRole && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-700"
                />
                <span>حساب نشط (يمكنه الدخول للبرنامج)</span>
              </label>
            )}

            {/* Granular Matrix */}
            <div className="space-y-3 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">صلاحيات الأقسام (عرض / تعديل / تصدير)</span>
                {isLockedRole && (
                  <span className="text-[11px] font-semibold text-emerald-700">
                    المدير الرئيسي يمتلك كافة الصلاحيات
                  </span>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="text-right py-2 px-3 font-bold">القسم</th>
                      <th className="text-center py-2 px-2 font-bold w-20">عرض</th>
                      <th className="text-center py-2 px-2 font-bold w-20">تعديل</th>
                      <th className="text-center py-2 px-2 font-bold w-20">تصدير</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {SECTION_MATRIX.map((row) => (
                      <tr key={row.label} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-semibold text-slate-800">{row.label}</td>
                        <td className="text-center py-2 px-2">
                          {row.view ? (
                            <input
                              type="checkbox"
                              disabled={isLockedRole}
                              checked={isLockedRole ? true : Boolean(permissions[row.view])}
                              onChange={() => togglePermission(row.view!)}
                              className="w-4 h-4 rounded border-slate-300 text-sky-700 cursor-pointer disabled:cursor-not-allowed"
                            />
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="text-center py-2 px-2">
                          {row.edit ? (
                            <input
                              type="checkbox"
                              disabled={isLockedRole}
                              checked={isLockedRole ? true : Boolean(permissions[row.edit])}
                              onChange={() => togglePermission(row.edit!)}
                              className="w-4 h-4 rounded border-slate-300 text-sky-700 cursor-pointer disabled:cursor-not-allowed"
                            />
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="text-center py-2 px-2">
                          {row.exportKey ? (
                            <input
                              type="checkbox"
                              disabled={isLockedRole}
                              checked={isLockedRole ? true : Boolean(permissions[row.exportKey])}
                              onChange={() => togglePermission(row.exportKey!)}
                              className="w-4 h-4 rounded border-slate-300 text-sky-700 cursor-pointer disabled:cursor-not-allowed"
                            />
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="text-xs font-bold text-slate-900 pt-1">صلاحيات العمليات الحساسة</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SPECIAL_PERMISSIONS.map((item) => {
                  const checked = isLockedRole ? true : Boolean(permissions[item.key]);
                  return (
                    <label
                      key={item.key}
                      className={`flex items-start gap-2 p-2.5 rounded-lg border text-xs transition-colors ${
                        checked ? 'bg-white border-sky-200' : 'bg-slate-100/70 border-slate-200'
                      } ${isLockedRole ? 'opacity-80 cursor-not-allowed' : 'cursor-pointer hover:border-sky-300'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isLockedRole}
                        onChange={() => togglePermission(item.key)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-sky-700 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 leading-snug">{item.label}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">{item.hint}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {saving
                    ? 'جارٍ الحفظ...'
                    : editingUser
                      ? 'حفظ تعديلات المستخدم'
                      : isFirstOwnerSetup
                        ? 'إنشاء حساب المدير الرئيسي'
                        : 'إضافة المستخدم'}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
