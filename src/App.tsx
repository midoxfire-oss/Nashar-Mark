import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { onSnapshotsInSync } from 'firebase/firestore';
import {
  AlertTriangle,
  Boxes,
  Building2,
  CheckCircle2,
  ChevronDown,
  Clock,
  DatabaseBackup,
  Eye,
  EyeOff,
  HardDrive,
  Headset,
  KeyRound,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  Settings,
  Shield,
  SlidersHorizontal,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import { BackupAndShareModal } from './components/BackupAndShareModal';
import { todayDateStr } from './lib/format';
import { BranchManagementModal } from './components/BranchManagementModal';
import type { BranchWriteContext } from './components/BranchTargetBanner';
import { BusinessActivitySwitcher } from './components/BusinessActivitySwitcher';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IntercomDrawer, useIntercomChannel } from './components/IntercomDrawer';
import { formatDurationMmSs } from './lib/audioRecorder';
import { LicenseGateScreen } from './components/LicenseGateScreen';
import { MersaaLogo } from './components/MersaaLogo';
import { OfflineIndicator, SyncStatusPopover } from './components/OfflineIndicator';
import { OnboardingWizardModal } from './components/OnboardingWizardModal';
import { OtherBranchesStockModal } from './components/OtherBranchesStockModal';
import { OwnerLicensePanel } from './components/OwnerLicensePanel';
import { useAppearance } from './hooks/useAppearance';
import { PrintReceiptModal } from './components/PrintReceiptModal';
import { BUSINESS_TYPE_LIST, getBusinessTypeConfig, resolveBusinessType } from './lib/businessTypes';
import {
  formatAllowedActivitiesLabel,
  getActivityUpgradeMessage,
  getPrimaryAllowedActivity,
  isActivityAllowedByLicense,
  normalizeAllowedActivities,
  serializeAllowedActivitiesKey,
  type LicenseAllowedActivities,
} from './lib/licenseActivity';
import { READ_ONLY_ERROR_MESSAGE, setLicenseReadOnly } from './lib/readOnlyGuard';
import { canOwnerRestoreOnEmptyWorkspace, canRestoreFromSetup, isTrulyNewWorkspace, isUninitializedWorkspace, shouldShowFreshSetup, workspaceDiagnosticLine } from './lib/setupRestore';

declare const __APP_BUILD_ID__: string;
import { collectMarketTaxNumbersFromSales } from './lib/taxUtils';
import { PublicMenuView } from './components/PublicMenuView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsModal } from './components/SettingsModal';
import { SupportContactModal } from './components/SupportContactModal';
import { SignInScreen } from './components/SignInScreen';
import { StaffManagementModal } from './components/StaffManagementModal';
import { ChangePinModal } from './components/ChangePinModal';
import { StaffSwitchModal } from './components/StaffSwitchModal';
import {
  applyLocalLicenseExpiry,
  fetchLicenseStatus,
  lockLicenseSession,
  rescueReadOnlyStatus,
  saveLicenseSnapshot,
  setLicenseExplicitlyLocked,
  upgradeCurrentLicenseActivity,
  verifyLicensePassword,
  type LicenseStatusResponse,
} from './services/licenseService';
import {
  ALL_BRANCHES_ID,
  filterByBranch,
  getItemStockForBranch,
  getMaxBranchesLimit,
  MAIN_BRANCH_ID,
  setActiveWriteBranchId,
} from './lib/branches';
import {
  ensureMainBranch,
  resolveBranchLinkByEmail,
  subscribeBranchDirectory,
  subscribeBranches,
  subscribeBranchStock,
} from './services/branchService';
import { BatchesView } from './components/views/BatchesView';
import { DashboardView } from './components/views/DashboardView';
import { DeliveryAndMenuView } from './components/views/DeliveryAndMenuView';
import { ItemsView } from './components/views/ItemsView';
import { KdsView } from './components/views/KdsView';
import { PartiesView } from './components/views/PartiesView';
import { PurchasesView } from './components/views/PurchasesView';
import { RecipesView } from './components/views/RecipesView';
import { ReportsView } from './components/views/ReportsView';
import { SalesView } from './components/views/SalesView';
import { ShiftsView } from './components/views/ShiftsView';
import { StorageAndClosingView } from './components/views/StorageAndClosingView';
import { SupplierPaymentsView } from './components/views/SupplierPaymentsView';
import { TablesPosView } from './components/views/TablesPosView';
import { TreasuryView } from './components/views/TreasuryView';
import {
  BACKUP_REMINDER_DAYS,
  BACKUP_UPDATED_EVENT,
  downloadJsonBackup,
  getDaysSinceLastBackup,
  getLastBackupLabel,
  LAST_BACKUP_LABEL_KEY,
  LAST_BACKUP_TS_KEY,
  markFirstSeenIfMissing,
} from './lib/backupUtils';
import { auth, completeGoogleRedirectSignIn, db, signInWithGoogle } from './lib/firebase';
import {
  applyReadOnlyPermissions,
  canAccessTab,
  DEFAULT_CASHIER_PERMISSIONS,
  getDefaultTabForPermissions,
  getEffectivePermissions,
  getSavedActiveStaffId,
  hasAnyStaffPermission,
  setSavedActiveStaffId,
} from './lib/staffAuth';
import {
  applyLicenseModules,
  formatAllowedModulesLabel,
  normalizeAllowedModules,
  type LicenseAllowedModules,
} from './lib/licenseModules';
import { ALL_NAV_ITEMS, homeTiles, visibleNavSections } from './lib/homeNav';
import { markSynced, registerLocalUploadHandler, resetPendingWrites, setSyncLocalMode, setSyncReadOnlyMode, triggerSyncNow } from './lib/syncState';
import { uploadMissingLocalRecords } from './services/localToCloudSync';
import { journalStartupSnapshot } from './lib/storageJournal';
import {
  isLocalOfflineModeEnabled,
  LOCAL_OFFLINE_UID,
  setLocalOfflineModeEnabled,
} from './services/localOfflineStore';
import {
  clearAllRestaurantData,
  subscribeBatches,
  subscribeDeliveryOrders,
  subscribeOrders,
  subscribeRecipes,
  subscribeShifts,
  subscribeStockMovements,
  subscribeTables,
} from './services/restaurantService';
import {
  backfillLegacyInvoiceCurrencies,
  buildRestaurantBackupSlice,
  clearDemoData,
  createBackupSnapshot,
  fetchCloudBackupSnapshot,
  ensureDefaultOwnerAdmin,
  ensureShopProfile,
  factoryResetShop,
  logAuditEvent,
  readShopProfileReadOnly,
  saveStaffUser,
  seedSampleFishCatalog,
  subscribeAuditLogs,
  subscribeCheques,
  subscribeClosings,
  subscribeItems,
  subscribeParties,
  subscribePurchases,
  subscribeSales,
  subscribeShopProfile,
  subscribeStaff,
  subscribeStocktakes,
  subscribeTreasury,
  updateShopProfile,
} from './services/shopService';
import { BUSINESS_TYPES } from './types/shop';
import type {
  AppTab,
  AuditActor,
  AuditLogEntry,
  Branch,
  BranchAccessContext,
  BranchDirectoryEntry,
  BranchStockEntry,
  BusinessType,
  CashierShift,
  ChequeRecord,
  ClosingRecord,
  DeliveryPlatformOrder,
  DishRecipe,
  FishItem,
  PartyAccount,
  PurchaseInvoice,
  RestaurantOrder,
  RestaurantTable,
  SaleInvoice,
  ShopProfile,
  StaffUser,
  StockBatch,
  StockMovement,
  StocktakeRecord,
  TreasuryTransaction,
} from './types/shop';

const HIDDEN_RESTAURANT_TABS = new Set<AppTab>(['tables', 'kds', 'recipes', 'delivery']);

const TAB_TITLES: Record<AppTab, string> = {
  dashboard: 'نظرة عامة على المحل',
  tables: 'نقطة البيع',
  kds: 'الأصناف',
  sales: 'فواتير المبيعات ونقطة البيع',
  shifts: 'الورديات وإقفال الكاشير',
  purchases: 'فواتير المشتريات والموردين',
  'supplier-payments': 'سداد حسابات وفواتير الموردين',
  items: 'الأصناف والأسعار والمخزون والجرد',
  recipes: 'الأصناف والمخزون',
  batches: 'الدفعات وتواريخ الصلاحية',
  parties: 'حسابات العملاء والموردين وأرصدة أول المدة',
  treasury: 'الخزينة والمصروفات',
  delivery: 'فواتير المبيعات',
  reports: 'التقارير والتحليلات المالية وسجل العمليات',
  storage: 'المساحة التخزينية للفواتير وإقفال الفترات',
};

function clearAllSavedActiveStaffIds(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('mersaa_active_staff_')) keys.push(k);
    }
    keys.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

interface MainWorkspaceProps {
  licenseStatus: LicenseStatusResponse;
  isReadOnlyLicense: boolean;
  onLockLicense: () => Promise<void>;
  onOpenUpgradeModal: () => void;
  onOpenOwnerPanel: () => void;
  onWorkspaceContextChange?: (ctx: { uid?: string; actor?: AuditActor }) => void;
}

function MainWorkspace({
  licenseStatus,
  isReadOnlyLicense,
  onLockLicense,
  onOpenUpgradeModal,
  onOpenOwnerPanel,
  onWorkspaceContextChange,
}: MainWorkspaceProps) {
  const isOwnerLicense = Boolean(
    licenseStatus.license.valid &&
      licenseStatus.license.mode === 'full' &&
      licenseStatus.license.isOwner,
  );
  const allowedActivities = useMemo<LicenseAllowedActivities>(
    () =>
      isOwnerLicense
        ? 'all'
        : normalizeAllowedActivities(licenseStatus.license.allowedActivities),
    [isOwnerLicense, licenseStatus.license.allowedActivities],
  );
  const allowedModules = useMemo<LicenseAllowedModules>(
    () =>
      isOwnerLicense ? 'all' : normalizeAllowedModules(licenseStatus.license.allowedModules),
    [isOwnerLicense, licenseStatus.license.allowedModules],
  );
  const { appearance, updateAppearance } = useAppearance();
  const sidebarCollapsed = appearance.sidebarCollapsed;
  const isDark = appearance.mode === 'dark';
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [localMode, setLocalMode] = useState<boolean>(() => isLocalOfflineModeEnabled());
  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('tab');
      if (param && ALL_NAV_ITEMS.some((item) => item.key === param)) {
        return param as AppTab;
      }
    }
    return 'dashboard';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Home icon grid is the landing screen; a ?tab= deep link opens that section directly.
  const [homeOpen, setHomeOpen] = useState(
    () =>
      typeof window === 'undefined' ||
      !ALL_NAV_ITEMS.some(
        (item) => item.key === new URLSearchParams(window.location.search).get('tab'),
      ),
  );
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [staffMgmtOpen, setStaffMgmtOpen] = useState(false);
  const [staffSwitchOpen, setStaffSwitchOpen] = useState(false);
  const [changePinOpen, setChangePinOpen] = useState(false);
  const staffSwitchOpenRef = useRef(false);
  staffSwitchOpenRef.current = staffSwitchOpen;
  const [isIdleLocked, setIsIdleLocked] = useState(false);
  const [pendingSwitchUserId, setPendingSwitchUserId] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [restoreFromSetup, setRestoreFromSetup] = useState(false);
  const setupRestoreDoneRef = useRef(false);
  const [printSaleId, setPrintSaleId] = useState<string | null>(null);
  const [backupDays, setBackupDays] = useState<number | null>(() => getDaysSinceLastBackup());
  const [lastBackupLabel, setLastBackupLabel] = useState<string | null>(() => getLastBackupLabel());
  const [backupBannerDismissed, setBackupBannerDismissed] = useState(false);

  const [shop, setShop] = useState<ShopProfile | null>(null);
  const [items, setItems] = useState<FishItem[]>([]);
  const [parties, setParties] = useState<PartyAccount[]>([]);
  const [stocktakes, setStocktakes] = useState<StocktakeRecord[]>([]);
  const [sales, setSales] = useState<SaleInvoice[]>([]);
  const [purchases, setPurchases] = useState<PurchaseInvoice[]>([]);
  const [treasury, setTreasury] = useState<TreasuryTransaction[]>([]);
  const [cheques, setCheques] = useState<ChequeRecord[]>([]);
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [staffLoaded, setStaffLoaded] = useState(false);
  const [loadedCollections, setLoadedCollections] = useState<ReadonlySet<string>>(new Set());
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [closings, setClosings] = useState<ClosingRecord[]>([]);
  const [recipes, setRecipes] = useState<DishRecipe[]>([]);
  const [batches, setBatches] = useState<StockBatch[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [shifts, setShifts] = useState<CashierShift[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [orders, setOrders] = useState<RestaurantOrder[]>([]);
  const [deliveryOrders, setDeliveryOrders] = useState<DeliveryPlatformOrder[]>([]);
  const [branchAccess, setBranchAccess] = useState<BranchAccessContext | null>(null);
  const [branchCheckUid, setBranchCheckUid] = useState<string | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchDirectory, setBranchDirectory] = useState<BranchDirectoryEntry[]>([]);
  const [branchStock, setBranchStock] = useState<BranchStockEntry[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(ALL_BRANCHES_ID);
  const [branchesModalOpen, setBranchesModalOpen] = useState(false);
  const [otherBranchesStockOpen, setOtherBranchesStockOpen] = useState(false);
  const [intercomOpen, setIntercomOpen] = useState(false);
  const [activeStaffId, setActiveStaffId] = useState<string | null>(null);
  const [resetBanner, setResetBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: 'error' | 'success' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string, kind: 'error' | 'success' = 'error') => {
    setToast({ msg, kind });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const [loadingShop, setLoadingShop] = useState(false);
  const [cloudShopMissing, setCloudShopMissing] = useState(false);
  const [creatingCloudShop, setCreatingCloudShop] = useState(false);
  const [workspaceReloadNonce, setWorkspaceReloadNonce] = useState(0);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    journalStartupSnapshot(['mersaa_offline_db_v1', 'mersaa_restaurant_db_v1', 'mersaa_invoice_counters_v1']);
    markFirstSeenIfMissing();
    setBackupDays(getDaysSinceLastBackup());
    setLastBackupLabel(getLastBackupLabel());
    const onBackupUpdated = () => {
      setBackupDays(getDaysSinceLastBackup());
      setLastBackupLabel(getLastBackupLabel());
      setBackupBannerDismissed(false);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LAST_BACKUP_LABEL_KEY || e.key === LAST_BACKUP_TS_KEY || e.key === null) {
        onBackupUpdated();
      }
    };
    window.addEventListener(BACKUP_UPDATED_EVENT, onBackupUpdated);
    window.addEventListener('storage', onStorage);
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
    completeGoogleRedirectSignIn();
    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      // An explicit Local Only choice survives a signed-in Google account:
      // clearing it here silently rerouted local writes to the cloud uid,
      // whose older server snapshot then replaced them after exit/re-login.
      // Leaving local mode is the exit-workspace action only.
      setAuthReady(true);
    });
    return () => {
      window.removeEventListener(BACKUP_UPDATED_EVENT, onBackupUpdated);
      window.removeEventListener('storage', onStorage);
      unsubAuth();
    };
  }, []);

  useEffect(() => {
    if (!authReady || localMode || !user) {
      setBranchAccess(null);
      setBranchCheckUid(null);
      return;
    }
    let cancelled = false;
    resolveBranchLinkByEmail(user.email)
      .then((ctx) => {
        if (cancelled) return;
        setBranchAccess(ctx);
        setBranchCheckUid(user.uid);
        if (ctx) {
          setSelectedBranchId(ctx.branchId);
          setActiveWriteBranchId(ctx.branchId);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setBranchAccess(null);
        setBranchCheckUid(user.uid);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, localMode, user]);

  const branchResolutionReady = Boolean(localMode || !user || branchCheckUid === user.uid);
  const isBranchAccount = Boolean(!localMode && user && branchAccess);
  const uid = localMode
    ? LOCAL_OFFLINE_UID
    : isBranchAccount
      ? branchAccess!.shopId
      : user?.uid;
  const branchQueryFilter = isBranchAccount ? branchAccess!.branchId : undefined;
  const maxBranches = useMemo(() => getMaxBranchesLimit(licenseStatus), [licenseStatus]);
  // Per-branch cashier: an assigned staff member is locked to that branch
  // (owner admin = all branches). Branch Google account still wins.
  const assignedBranchId =
    staff.find((u) => u.id === activeStaffId && u.active !== false && !u.isOwnerAdmin)
      ?.assignedBranchId || undefined;

  useEffect(() => {
    if (isBranchAccount && branchAccess) {
      setActiveWriteBranchId(branchAccess.branchId);
    } else if (assignedBranchId) {
      setActiveWriteBranchId(assignedBranchId);
    } else if (branches.length <= 1) {
      setActiveWriteBranchId(branches[0]?.id || MAIN_BRANCH_ID);
    } else {
      setActiveWriteBranchId(selectedBranchId);
    }
  }, [isBranchAccount, branchAccess, assignedBranchId, branches, selectedBranchId]);

  useEffect(() => {
    setSyncLocalMode(localMode || !user);
  }, [localMode, user]);

  useEffect(() => {
    setSyncReadOnlyMode(isReadOnlyLicense);
  }, [isReadOnlyLicense]);

  // "Sync now" (and auto-sync) also uploads local-only records missing from
  // the cloud. Writable owner cloud workspace only: read-only mode and branch
  // accounts must never upload or merge local records into the shop.
  useEffect(() => {
    if (!localMode && !isReadOnlyLicense && user && !isBranchAccount && uid === user.uid) {
      registerLocalUploadHandler(() => uploadMissingLocalRecords(user.uid));
    } else {
      registerLocalUploadHandler(null);
    }
    return () => registerLocalUploadHandler(null);
  }, [localMode, isReadOnlyLicense, user, isBranchAccount, uid]);

  useEffect(() => {
    if (!authReady && !localMode) return;
    if (!branchResolutionReady) return;
    if (!uid) {
      setShop(null);
      setItems([]);
      setParties([]);
      setStocktakes([]);
      setSales([]);
      setPurchases([]);
      setTreasury([]);
      setStaff([]);
      setStaffLoaded(false);
      setAuditLogs([]);
      setClosings([]);
      setRecipes([]);
      setBatches([]);
      setStockMovements([]);
      setShifts([]);
      setTables([]);
      setOrders([]);
      setDeliveryOrders([]);
      setBranches([]);
      setBranchDirectory([]);
      setBranchStock([]);
      setSelectedBranchId(ALL_BRANCHES_ID);
      setBranchesModalOpen(false);
      setOtherBranchesStockOpen(false);
      setActiveStaffId(null);
      setPendingSwitchUserId(null);
      setStaffSwitchOpen(false);
      setIsIdleLocked(false);
      setOnboardingOpen(false);
      setCloudShopMissing(false);
      setFatalError(null);
      resetPendingWrites();
      return;
    }

    let cancelled = false;
    setLoadingShop(true);
    setCloudShopMissing(false);
    setStaffLoaded(false);
    setLoadedCollections(new Set());
    setFatalError(null);
    setActiveStaffId(getSavedActiveStaffId(uid));

    const unsubs: (() => void)[] = [];

    const startSubscriptions = (initialProfile: ShopProfile | null) => {
      if (cancelled) return;
      if (!isBranchAccount && !localMode && !initialProfile) {
        // Explicit-only policy: do NOT create a missing cloud shop doc on open.
        setShop(null);
        setCloudShopMissing(true);
        setLoadingShop(false);
        return;
      }
      setCloudShopMissing(false);
      if (initialProfile) {
        setShop(initialProfile);
      }
      setLoadingShop(false);

      if (!isBranchAccount && initialProfile) {
        unsubs.push(subscribeBranches(uid, setBranches, () => {}));
      }

      unsubs.push(subscribeBranchDirectory(uid, setBranchDirectory, () => {}));
      unsubs.push(subscribeBranchStock(uid, setBranchStock, () => {}));
      unsubs.push(subscribeShopProfile(uid, (p) => p && setShop(p)));
      unsubs.push(subscribeItems(uid, (rows) => { setItems(rows); setLoadedCollections((prev) => prev.has('items') ? prev : new Set(prev).add('items')); }));
      unsubs.push(subscribeParties(uid, (rows) => { setParties(rows); setLoadedCollections((prev) => prev.has('parties') ? prev : new Set(prev).add('parties')); }));
      unsubs.push(subscribeStocktakes(uid, (rows) => { setStocktakes(rows); setLoadedCollections((prev) => prev.has('stocktakes') ? prev : new Set(prev).add('stocktakes')); }, branchQueryFilter));
      unsubs.push(subscribeSales(uid, (rows) => { setSales(rows); setLoadedCollections((prev) => prev.has('sales') ? prev : new Set(prev).add('sales')); }, branchQueryFilter));
      unsubs.push(subscribePurchases(uid, (rows) => { setPurchases(rows); setLoadedCollections((prev) => prev.has('purchases') ? prev : new Set(prev).add('purchases')); }, branchQueryFilter));
      unsubs.push(subscribeTreasury(uid, (rows) => { setTreasury(rows); setLoadedCollections((prev) => prev.has('treasury') ? prev : new Set(prev).add('treasury')); }, branchQueryFilter));
      unsubs.push(subscribeCheques(uid, (rows) => { setCheques(rows); setLoadedCollections((prev) => prev.has('cheques') ? prev : new Set(prev).add('cheques')); }, branchQueryFilter));
      unsubs.push(
        subscribeStaff(uid, (rows) => {
          setStaff(rows);
          setStaffLoaded(true);
        }),
      );
      unsubs.push(subscribeAuditLogs(uid, (rows) => { setAuditLogs(rows); setLoadedCollections((prev) => prev.has('auditLogs') ? prev : new Set(prev).add('auditLogs')); }, branchQueryFilter));
      if (!isBranchAccount) {
        unsubs.push(subscribeClosings(uid, (rows) => { setClosings(rows); setLoadedCollections((prev) => prev.has('closings') ? prev : new Set(prev).add('closings')); }));
      }
      unsubs.push(subscribeRecipes(uid, (rows) => { setRecipes(rows); setLoadedCollections((prev) => prev.has('recipes') ? prev : new Set(prev).add('recipes')); }));
      unsubs.push(subscribeBatches(uid, (rows) => { setBatches(rows); setLoadedCollections((prev) => prev.has('batches') ? prev : new Set(prev).add('batches')); }, branchQueryFilter));
      unsubs.push(subscribeStockMovements(uid, (rows) => { setStockMovements(rows); setLoadedCollections((prev) => prev.has('stockMovements') ? prev : new Set(prev).add('stockMovements')); }, branchQueryFilter));
      unsubs.push(subscribeShifts(uid, (rows) => { setShifts(rows); setLoadedCollections((prev) => prev.has('shifts') ? prev : new Set(prev).add('shifts')); }, branchQueryFilter));
      unsubs.push(subscribeTables(uid, (rows) => { setTables(rows); setLoadedCollections((prev) => prev.has('tables') ? prev : new Set(prev).add('tables')); }, branchQueryFilter));
      unsubs.push(subscribeOrders(uid, (rows) => { setOrders(rows); setLoadedCollections((prev) => prev.has('orders') ? prev : new Set(prev).add('orders')); }, branchQueryFilter));
      unsubs.push(subscribeDeliveryOrders(uid, (rows) => { setDeliveryOrders(rows); setLoadedCollections((prev) => prev.has('deliveryOrders') ? prev : new Set(prev).add('deliveryOrders')); }, branchQueryFilter));
      if (!localMode && uid !== LOCAL_OFFLINE_UID) {
        unsubs.push(onSnapshotsInSync(db, () => markSynced()));
      }
    };

    if (isBranchAccount) {
      startSubscriptions(null);
    } else {
      // Read-only startup for ALL owner sessions (writable and read-only alike):
      // never create a missing shop document or trigger background writes on open.
      readShopProfileReadOnly(uid)
        .then(startSubscriptions)
        .catch((err) => {
          if (!cancelled) {
            setLoadingShop(false);
            setFatalError(err instanceof Error ? err : new Error(String(err)));
          }
        });
    }

    return () => {
      cancelled = true;
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, branchQueryFilter, branchResolutionReady, isBranchAccount, isReadOnlyLicense, localMode, uid, workspaceReloadNonce]);

  const effectiveFilterBranchId = isBranchAccount
    ? branchAccess!.branchId
    : assignedBranchId || selectedBranchId;

  const branchWriteContext = useMemo<BranchWriteContext>(() => {
    const activeBranches = isBranchAccount
      ? branchDirectory
          .filter((b) => b.active !== false)
          .map((b) => ({ id: b.id, name: b.name, active: b.active }))
      : branches
          .filter((b) => b.active !== false)
          .map((b) => ({ id: b.id, name: b.name, active: b.active }));
    const activeId =
      isBranchAccount && branchAccess
        ? branchAccess.branchId
        : assignedBranchId
          ? assignedBranchId
          : branches.length <= 1
            ? branches[0]?.id || MAIN_BRANCH_ID
            : selectedBranchId;
    const matchedName =
      isBranchAccount && branchAccess
        ? branchAccess.branchName
        : activeId === ALL_BRANCHES_ID
          ? 'كل الفروع'
          : branches.find((b) => b.id === activeId)?.name ||
            branchDirectory.find((b) => b.id === activeId)?.name ||
            (activeId === MAIN_BRANCH_ID ? 'الفرع الرئيسي' : activeId);
    return {
      selectedBranchId: activeId,
      selectedBranchName: matchedName,
      hasMultipleBranches: branches.length > 1 || branchDirectory.length > 1,
      activeBranches,
      isBranchAccount,
    };
  }, [isBranchAccount, branchAccess, assignedBranchId, branches, branchDirectory, selectedBranchId]);

  const visibleItems = useMemo(() => {
    if (!effectiveFilterBranchId || effectiveFilterBranchId === ALL_BRANCHES_ID) {
      return items;
    }
    return items.map((item) => ({
      ...item,
      stockQty: getItemStockForBranch(item.id, effectiveFilterBranchId, item.stockQty, branchStock),
    }));
  }, [items, effectiveFilterBranchId, branchStock]);

  const visibleSales = useMemo(
    () => filterByBranch(sales, effectiveFilterBranchId),
    [sales, effectiveFilterBranchId],
  );
  const visiblePurchases = useMemo(
    () => filterByBranch(purchases, effectiveFilterBranchId),
    [purchases, effectiveFilterBranchId],
  );
  const visibleTreasury = useMemo(
    () => filterByBranch(treasury, effectiveFilterBranchId),
    [treasury, effectiveFilterBranchId],
  );
  const visibleCheques = useMemo(
    () => filterByBranch(cheques, effectiveFilterBranchId),
    [cheques, effectiveFilterBranchId],
  );
  const visibleStocktakes = useMemo(
    () => filterByBranch(stocktakes, effectiveFilterBranchId),
    [stocktakes, effectiveFilterBranchId],
  );
  const visibleAuditLogs = useMemo(
    () => filterByBranch(auditLogs, effectiveFilterBranchId),
    [auditLogs, effectiveFilterBranchId],
  );
  const visibleBatches = useMemo(
    () => filterByBranch(batches, effectiveFilterBranchId),
    [batches, effectiveFilterBranchId],
  );
  const visibleStockMovements = useMemo(
    () => filterByBranch(stockMovements, effectiveFilterBranchId),
    [stockMovements, effectiveFilterBranchId],
  );
  const visibleShifts = useMemo(
    () => filterByBranch(shifts, effectiveFilterBranchId),
    [shifts, effectiveFilterBranchId],
  );
  const visibleTables = useMemo(
    () => filterByBranch(tables, effectiveFilterBranchId),
    [tables, effectiveFilterBranchId],
  );
  const visibleOrders = useMemo(
    () => filterByBranch(orders, effectiveFilterBranchId),
    [orders, effectiveFilterBranchId],
  );
  const visibleDeliveryOrders = useMemo(
    () => filterByBranch(deliveryOrders, effectiveFilterBranchId),
    [deliveryOrders, effectiveFilterBranchId],
  );

  const activeUsers = useMemo(() => staff.filter((u) => u.active !== false), [staff]);
  const ownerAdmin = useMemo(() => staff.find((u) => u.isOwnerAdmin) || null, [staff]);
  const activeShift = useMemo(
    () => visibleShifts.find((s) => s.status === 'مفتوحة') || null,
    [visibleShifts],
  );
  const isWorkspaceEmpty = useMemo(
    () =>
      items.length === 0 &&
      parties.length === 0 &&
      sales.length === 0 &&
      purchases.length === 0 &&
      treasury.length === 0,
    [items.length, parties.length, sales.length, purchases.length, treasury.length],
  );
  const staffWithPinCount = useMemo(
    () => staff.filter((u) => u.hasPin && u.pinHash).length,
    [staff],
  );
  const workspaceCounts = useMemo(
    () => ({
      items: items.length, parties: parties.length, sales: sales.length,
      purchases: purchases.length, treasury: treasury.length,
      stocktakes: stocktakes.length, closings: closings.length,
      recipes: recipes.length, batches: batches.length,
      stockMovements: stockMovements.length, shifts: shifts.length,
      tables: tables.length, orders: orders.length,
      deliveryOrders: deliveryOrders.length,
    }),
    [items.length, parties.length, sales.length, purchases.length, treasury.length,
     stocktakes.length, closings.length, recipes.length, batches.length,
     stockMovements.length, shifts.length, tables.length, orders.length,
     deliveryOrders.length],
  );
  const isTrulyNew = useMemo(
    () =>
      isTrulyNewWorkspace({
        counts: workspaceCounts,
        onboardingCompleted: shop?.onboardingCompleted,
        managerHasPin: Boolean(ownerAdmin?.hasPin && ownerAdmin.pinHash),
        staffWithPinCount,
      }),
    [workspaceCounts, shop?.onboardingCompleted, ownerAdmin, staffWithPinCount],
  );
  // Confirmed-uninitialized: all sections empty + onboarding never
  // completed. A manager PIN from an aborted setup does not make this an
  // existing shop (that was the live dead end: PIN screen, no restore).
  const isUninitialized = useMemo(
    () =>
      isUninitializedWorkspace({
        counts: workspaceCounts,
        onboardingCompleted: shop?.onboardingCompleted,
      }),
    [workspaceCounts, shop?.onboardingCompleted],
  );
  const demoCount = useMemo(
    () => items.filter((i) => i.isDemo).length + treasury.filter((t) => t.isDemo).length,
    [items, treasury],
  );
  const isDemoOnlyWorkspace = useMemo(
    () =>
      demoCount > 0 &&
      items.every((i) => Boolean(i.isDemo)) &&
      treasury.every((t) => Boolean(t.isDemo)) &&
      parties.length === 0 &&
      sales.length === 0 &&
      purchases.length === 0,
    [demoCount, items, treasury, parties.length, sales.length, purchases.length],
  );

  // Explicit-only policy: do NOT auto-create a default owner admin on open.

  const expectedCollectionsCount = isBranchAccount ? 14 : 15;
  const workspaceDataLoaded = staffLoaded && loadedCollections.size >= expectedCollectionsCount;
  const freshSetupEligible =
    !isBranchAccount &&
    shouldShowFreshSetup({
      dataLoaded: workspaceDataLoaded,
      isTrulyNew: isUninitialized,
      isReadOnlyLicense,
      licenseValid: licenseStatus.license.valid,
      restoreFromSetup,
    });
  // Zero-data workspace whose onboarding already completed (setup finished
  // once, no records): no first-manager setup, but the license-verified
  // owner may still restore (backup manager PIN proof unchanged). This
  // was the live dead end: PIN screen with only دخول/تغيير المستخدم.
  const emptyWorkspaceRestoreEligible =
    !isBranchAccount &&
    !restoreFromSetup &&
    canOwnerRestoreOnEmptyWorkspace({
      dataLoaded: workspaceDataLoaded,
      counts: workspaceCounts,
      isReadOnlyLicense,
      licenseValid: licenseStatus.license.valid,
    });

  // Fresh-device setup wizard (two options: new workspace / restore).
  // Reactive, not one-shot: a single check consumed while collections or
  // the license session are still arriving stranded fresh devices on the
  // manager PIN screen. Re-evaluate until setup actually opens; once the
  // manager PIN is set or onboarding completes, isTrulyNew turns false
  // and this never reopens on an existing workspace.
  useEffect(() => {
    if (!uid || !shop || !freshSetupEligible) return;
    setStaffSwitchOpen(false);
    setOnboardingOpen(true);
  }, [uid, shop, freshSetupEligible]);

  // Require explicit operator selection + PIN (no PIN-less auto-login bypass).
  // Suppressed on a truly-new workspace: the auto-created default manager
  // has no PIN yet, so asking for one blocks first setup/restore.
  useEffect(() => {
    if (!uid || activeUsers.length === 0 || onboardingOpen || restoreFromSetup || freshSetupEligible) return;

    const currentValid = activeStaffId && activeUsers.some((u) => u.id === activeStaffId);
    if (currentValid) return;

    const saved = getSavedActiveStaffId(uid);
    if (saved && activeUsers.some((u) => u.id === saved)) {
      setActiveStaffId(saved);
      return;
    }

    if (!workspaceDataLoaded) return;

    setActiveStaffId(null);
    setPendingSwitchUserId((prev) => (staffSwitchOpenRef.current ? prev : null));
    setIsIdleLocked((prev) => (staffSwitchOpenRef.current ? prev : false));
    setStaffSwitchOpen(true);
  }, [uid, activeUsers, activeStaffId, onboardingOpen, restoreFromSetup, freshSetupEligible, workspaceDataLoaded]);

  const activeStaff: StaffUser | null = useMemo(() => {
    if (activeUsers.length === 0) return null;
    return activeUsers.find((u) => u.id === activeStaffId) || null;
  }, [activeUsers, activeStaffId]);

  const needsOperatorSelection =
    activeUsers.length > 0 && !activeStaff && !onboardingOpen && !restoreFromSetup && !freshSetupEligible;

  // Idle auto-lock overlay (keeps <main> mounted so unsaved form data is preserved)
  useEffect(() => {
    if (!activeStaff || !shop || staffSwitchOpen || onboardingOpen) return;
    const lockMinutes = Math.max(1, Number(shop.idleLockMinutes ?? 5));
    const timeoutMs = lockMinutes * 60_000;
    lastActivityRef.current = Date.now();
    let lastRecorded = 0;

    const bump = () => {
      const now = Date.now();
      if (now - lastRecorded >= 1000) {
        lastRecorded = now;
        lastActivityRef.current = now;
      }
    };

    const events: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        setIsIdleLocked(true);
        setPendingSwitchUserId(activeStaff.id);
        setStaffSwitchOpen(true);
      }
    }, 5000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bump));
      window.clearInterval(timer);
    };
  }, [activeStaff, shop, staffSwitchOpen, onboardingOpen]);

  const permissions = useMemo(() => {
    const raw = needsOperatorSelection
      ? { ...DEFAULT_CASHIER_PERMISSIONS }
      : getEffectivePermissions(activeStaff);
    const scoped = applyLicenseModules(raw, allowedModules);
    return isReadOnlyLicense ? applyReadOnlyPermissions(scoped) : scoped;
  }, [needsOperatorSelection, activeStaff, isReadOnlyLicense, allowedModules]);

  const actor: AuditActor = useMemo(
    () => ({
      id: activeStaff?.id || 'owner',
      name: activeStaff?.name || 'المدير العام',
      role: activeStaff?.role || 'مدير',
    }),
    [activeStaff],
  );

  const intercomBranchId =
    effectiveFilterBranchId === ALL_BRANCHES_ID ? MAIN_BRANCH_ID : effectiveFilterBranchId;
  const intercom = useIntercomChannel({
    enabled: Boolean(
      uid &&
        shop &&
        !needsOperatorSelection &&
        !isReadOnlyLicense &&
        hasAnyStaffPermission(permissions),
    ),
    shopId: uid || '',
    branchId: intercomBranchId,
    actor,
    isOpen: intercomOpen,
    isKitchenActive: activeTab === 'kds',
    canAccessKitchen: canAccessTab('kds', permissions),
    canAccessSales: canAccessTab('sales', permissions),
  });

  useEffect(() => {
    onWorkspaceContextChange?.({ uid, actor });
  }, [uid, actor, onWorkspaceContextChange]);

  // Explicit-only policy: no automatic businessType update or license audit write on open.

  const navSections = useMemo(() => visibleNavSections(permissions), [permissions]);
  const tiles = useMemo(() => homeTiles(permissions), [permissions]);
  // Settings is a modal, not a tab, so it needs its own tile/header entry
  // (same permission gate as the sidebar/mobile settings entry).
  const canOpenSettings =
    permissions.canManageSettings ||
    permissions.canManageLicenses ||
    permissions.canChangeBusinessType;

  useEffect(() => {
    if (HIDDEN_RESTAURANT_TABS.has(activeTab)) {
      const next = canAccessTab('items', permissions)
        ? 'items'
        : canAccessTab('dashboard', permissions)
          ? 'dashboard'
          : canAccessTab('sales', permissions)
            ? 'sales'
            : getDefaultTabForPermissions(permissions);
      setActiveTab(HIDDEN_RESTAURANT_TABS.has(next) ? 'items' : next);
      return;
    }
    if (hasAnyStaffPermission(permissions) && !canAccessTab(activeTab, permissions)) {
      const fallback = getDefaultTabForPermissions(permissions);
      setActiveTab(HIDDEN_RESTAURANT_TABS.has(fallback) ? 'items' : fallback);
    }
  }, [activeTab, permissions]);

  function handleSelectStaff(id: string) {
    setActiveStaffId(id);
    if (uid) setSavedActiveStaffId(uid, id);
    setIsIdleLocked(false);
    setPendingSwitchUserId(null);
    lastActivityRef.current = Date.now();
  }

  async function handleQuickBackup() {
    if (!permissions.canBackupRestore) {
      showToast('ليس لديك صلاحية تنزيل النسخ الاحتياطية.', 'error');
      return;
    }
    if (!shop || !uid) return;
    const branchScope = isBranchAccount && branchAccess
      ? { branchId: branchAccess.branchId, branchName: branchAccess.branchName }
      : undefined;
    try {
      // Paged cloud fetch: in-memory lists are capped subscriptions.
      const snapshot = localMode
        ? { ...createBackupSnapshot({
            shop, items, parties, stocktakes, sales, purchases, treasury, cheques,
            staff, auditLogs, closings, branches, branchStock,
            restaurant: buildRestaurantBackupSlice({
              recipes, batches, stockMovements, shifts, tables, orders, deliveryOrders,
            }),
          }), completeness: { complete: true, scope: 'shop' as const } }
        : await fetchCloudBackupSnapshot(uid, branchScope);
      const c = snapshot.completeness;
      downloadJsonBackup(
        snapshot,
        c?.scope === 'branch'
          ? `nashar-backup-branch-${c.branchId || 'branch'}-${todayDateStr()}.json`
          : c && !c.complete
            ? `nashar-backup-INCOMPLETE-${todayDateStr()}.json`
            : undefined,
      );
      if (c?.scope === 'branch') {
        showToast(`نُزّلت نسخة فرع فقط (${c.branchName || c.branchId}) — ليست نسخة كاملة للمحل.`, 'error');
      } else if (c && !c.complete) {
        showToast('تنبيه: النسخة المنزّلة غير مكتملة. أعد التنزيل وأنت متصل قبل الاعتماد عليها.', 'error');
      }
    } catch {
      showToast('تعذّر جلب النسخة الكاملة من السحابة، فلم تُنزّل نسخة ناقصة على أنها كاملة. تحقق من الاتصال وحاول تاني.', 'error');
    }
  }

  async function handleClearDemoData() {
    if (!uid) return;
    if (!permissions.canManageSettings) {
      showToast('ليس لديك صلاحية حذف البيانات التجريبية.', 'error');
      return;
    }
    const demoItemIds = items.filter((i) => i.isDemo).map((i) => i.id);
    const demoTxIds = treasury.filter((t) => t.isDemo).map((t) => t.id);
    await clearDemoData(uid, demoItemIds, demoTxIds, actor);
  }

  async function handleChangeBusinessType(next: BusinessType) {
    if (!uid) return;
    if (isReadOnlyLicense) {
      showToast(READ_ONLY_ERROR_MESSAGE, 'error');
      throw new Error(READ_ONLY_ERROR_MESSAGE);
    }
    if (!permissions.canChangeBusinessType) {
      showToast('تحديد أو تغيير نوع النشاط مقتصر على المدير فقط.', 'error');
      throw new Error('تحديد أو تغيير نوع النشاط مقتصر على المدير فقط.');
    }
    if (!isActivityAllowedByLicense(next, allowedActivities)) {
      const msg = getActivityUpgradeMessage(allowedActivities, resolveBusinessType(shop?.businessType));
      showToast(msg, 'error');
      throw new Error(msg);
    }
    const cfg = getBusinessTypeConfig(next);
    await updateShopProfile(uid, { businessType: next }, actor);
    showToast(`تم تفعيل نشاط «${cfg.label}» وتحديث التصنيفات والمسميات.`, 'success');
  }

  async function handleSeedSampleCatalog(targetType?: BusinessType) {
    if (!uid) return;
    if (isReadOnlyLicense) {
      showToast(READ_ONLY_ERROR_MESSAGE, 'error');
      throw new Error(READ_ONLY_ERROR_MESSAGE);
    }
    // During onboarding no staff is active yet (manager PIN just set), so the
    // permission flags are still the default cashier set — the wizard seed
    // must not fail there. Throw (not return) so callers don't advance as if
    // the catalog loaded.
    const inOnboarding = !shop?.onboardingCompleted;
    if (!inOnboarding && !permissions.canManageSettings && !permissions.canChangeBusinessType) {
      showToast('ليس لديك صلاحية إضافة بيانات تجريبية.', 'error');
      throw new Error('صلاحية غير كافية لتحميل الأصناف التجريبية.');
    }
    const rawTarget = targetType ?? (shop ? resolveBusinessType(shop.businessType) : undefined);
    const effectiveType =
      rawTarget && !isActivityAllowedByLicense(rawTarget, allowedActivities)
        ? getPrimaryAllowedActivity(allowedActivities, 'seafood')
        : rawTarget && shop && resolveBusinessType(shop.businessType) !== rawTarget
          ? permissions.canChangeBusinessType || !shop.onboardingCompleted
            ? rawTarget
            : resolveBusinessType(shop.businessType)
          : rawTarget;
    if (
      effectiveType &&
      shop &&
      resolveBusinessType(shop.businessType) !== effectiveType &&
      (permissions.canChangeBusinessType || !shop.onboardingCompleted) &&
      isActivityAllowedByLicense(effectiveType, allowedActivities)
    ) {
      await updateShopProfile(uid, { businessType: effectiveType }, actor);
    }
    await seedSampleFishCatalog(uid, actor, effectiveType);
    const cfg = getBusinessTypeConfig(effectiveType ?? shop?.businessType);
    showToast(`تم تحميل 8 أصناف بداية لنشاط «${cfg.shortLabel}».`, 'success');
  }

  async function handleReplaceDemoCatalog(targetType: BusinessType) {
    if (!uid) return;
    if (isReadOnlyLicense) {
      showToast(READ_ONLY_ERROR_MESSAGE, 'error');
      return;
    }
    if (!permissions.canManageSettings && !permissions.canChangeBusinessType) {
      showToast('ليس لديك صلاحية تعديل البيانات التجريبية.', 'error');
      return;
    }
    if (!isDemoOnlyWorkspace) {
      showToast('لا يمكن الاستبدال التلقائي لوجود بيانات فعلية. احذف التجريبية فقط من الإعدادات.', 'error');
      return;
    }
    if (!isActivityAllowedByLicense(targetType, allowedActivities)) {
      const msg = getActivityUpgradeMessage(allowedActivities, resolveBusinessType(shop?.businessType));
      showToast(msg, 'error');
      return;
    }
    const effectiveType =
      shop && resolveBusinessType(shop.businessType) !== targetType && !permissions.canChangeBusinessType
        ? resolveBusinessType(shop.businessType)
        : targetType;
    const demoItemIds = items.filter((i) => i.isDemo).map((i) => i.id);
    const demoTxIds = treasury.filter((t) => t.isDemo).map((t) => t.id);
    await clearDemoData(uid, demoItemIds, demoTxIds, actor);
    if (
      shop &&
      resolveBusinessType(shop.businessType) !== effectiveType &&
      permissions.canChangeBusinessType
    ) {
      await updateShopProfile(uid, { businessType: effectiveType }, actor);
    }
    await seedSampleFishCatalog(uid, actor, effectiveType);
    const cfg = getBusinessTypeConfig(effectiveType);
    showToast(`تم تحديث الأصناف التجريبية لتناسب نشاط «${cfg.shortLabel}».`, 'success');
  }

  async function handleCompleteOnboarding() {
    if (uid) {
      try {
        localStorage.setItem(`mersaa_onboarding_done_${uid}`, '1');
      } catch {
        // Ignore storage errors
      }
      await updateShopProfile(uid, { onboardingCompleted: true }, undefined, { skipAudit: true });
      setShop((prev) => (prev ? { ...prev, onboardingCompleted: true } : prev));
      if (ownerAdmin?.hasPin && ownerAdmin.pinHash) {
        setActiveStaffId(ownerAdmin.id);
        setSavedActiveStaffId(uid, ownerAdmin.id);
        setStaffSwitchOpen(false);
      }
    }
    setOnboardingOpen(false);
  }

  function enterLocalOfflineMode() {
    setLocalOfflineModeEnabled(true);
    setLocalMode(true);
  }

  async function handleExitWorkspace() {
    // Signing out with queued/rejected cloud writes is how a closed shift
    // and its invoice silently reverted on re-login: the pending writes
    // showed locally, then the server snapshot replaced them. Flush first;
    // if anything is still pending, stay signed in and say so.
    // Read-only licence: writes are blocked and triggerSyncNow always
    // fails, so flushing here would trap the user in the workspace.
    if (user && !localMode && !isReadOnlyLicense) {
      const res = await triggerSyncNow();
      if (!res.ok) {
        showToast('فيه بيانات لسه ما اتزامنتش مع السحابة، فالخروج اتوقف عشان ما تضيعش. اتأكد من الإنترنت وحاول تاني.', 'error');
        return;
      }
    }
    clearAllSavedActiveStaffIds();
    resetPendingWrites();
    if (user) {
      void signOut(auth);
    } else {
      setLocalOfflineModeEnabled(false);
      setLocalMode(false);
    }
  }

  // No-shop / load-error screens: the signed-in account is the wrong one
  // (or read-only), so there is nothing of its to flush — routing this
  // through handleExitWorkspace let a failing sync (always failing in
  // read-only mode, toast not even rendered on these screens) silently
  // abort the sign-out and trap the user on the wrong account. Sign out
  // directly, then open Google's account chooser (select_account).
  async function handleSignOutChooseAccount() {
    clearAllSavedActiveStaffIds();
    resetPendingWrites();
    setFatalError(null);
    setCloudShopMissing(false);
    setShop(null);
    setLocalOfflineModeEnabled(false);
    setLocalMode(false);
    try {
      await signOut(auth);
    } catch {
      // Still try the chooser; a fresh sign-in replaces the session.
    }
    try {
      await signInWithGoogle();
    } catch {
      // Chooser cancelled/blocked: stay signed out on SignInScreen,
      // whose Google button retries with the same account chooser.
    }
  }

  async function handleFactoryReset(options: { wipeStaff: boolean }) {
    if (!uid) return;
    if (!permissions.canManageSettings) {
      showToast('ليس لديك صلاحية إعادة ضبط المصنع.', 'error');
      return;
    }
    await factoryResetShop(
      uid,
      {
        itemIds: items.map((i) => i.id),
        partyIds: parties.map((p) => p.id),
        stocktakeIds: stocktakes.map((s) => s.id),
        saleIds: sales.map((s) => s.id),
        purchaseIds: purchases.map((p) => p.id),
        txIds: treasury.map((t) => t.id),
        chequeIds: cheques.map((c) => c.id),
        staffIds: staff.map((u) => u.id),
        auditLogIds: auditLogs.map((a) => a.id),
        closingIds: closings.map((c) => c.id),
      },
      options,
    );
    await clearAllRestaurantData(uid, {
      recipeIds: recipes.map((r) => r.id),
      batchIds: batches.map((b) => b.id),
      movementIds: stockMovements.map((m) => m.id),
      shiftIds: shifts.map((s) => s.id),
      tableIds: tables.map((t) => t.id),
      orderIds: orders.map((o) => o.id),
      deliveryIds: deliveryOrders.map((d) => d.id),
    });
    try {
      localStorage.removeItem(`mersaa_onboarding_done_${uid}`);
    } catch {
      // Ignore storage errors
    }
    if (options.wipeStaff) {
      setSavedActiveStaffId(uid, null);
      setActiveStaffId(null);
    }
    setActiveTab('dashboard');
    setResetBanner('تمت إعادة ضبط المصنع وتصفير جميع بيانات البرنامج بنجاح.');
    setTimeout(() => setResetBanner(null), 6000);
  }

  if (fatalError) {
    // A cloud data-load failure must not dead-end on a generic error screen:
    // show which Google account is signed in and offer retry / sign-out so
    // the user can pick another account instead of reloading into the
    // same failure forever.
    return (
      <div className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-6" dir="rtl">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-[var(--card-shadow)]">
          <div className="flex items-center gap-3">
            <MersaaLogo size={40} />
            <div>
              <h1 className="font-display text-base font-bold text-slate-900">
                تعذر تحميل بيانات المحل
              </h1>
              <p className="text-xs text-slate-500">{fatalError.message}</p>
            </div>
          </div>
          {user?.email && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700" dir="ltr">
              {user.email}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setFatalError(null);
              setWorkspaceReloadNonce((n) => n + 1);
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-sm font-semibold cursor-pointer"
          >
            إعادة المحاولة
          </button>
          <button
            type="button"
            onClick={() => void handleSignOutChooseAccount()}
            className="w-full py-2 px-4 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            تسجيل الخروج / اختيار حساب آخر
          </button>
        </div>
      </div>
    );
  }

  if (
    (!authReady && !localMode) ||
    (!localMode && user && !branchResolutionReady) ||
    (uid && (loadingShop || isBranchAccount) && !shop)
  ) {
    return (
      <div className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-6" dir="rtl">
        <div className="text-center space-y-3">
          <MersaaLogo size={44} className="mx-auto" />
          <div className="text-sm font-semibold text-slate-700">
            جارٍ تجهيز مساحة العمل...
          </div>
        </div>
      </div>
    );
  }

  async function handleCreateCloudShopExplicit() {
    if (!uid || isBranchAccount || isReadOnlyLicense || creatingCloudShop) return;
    setCreatingCloudShop(true);
    try {
      const created = await ensureShopProfile(uid);
      setShop(created);
      setCloudShopMissing(false);
      setWorkspaceReloadNonce((n) => n + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إنشاء مستند المحل حالياً.', 'error');
    } finally {
      setCreatingCloudShop(false);
    }
  }

  if (cloudShopMissing && uid && !isBranchAccount && !loadingShop && !shop) {
    return (
      <div className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-6" dir="rtl">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-[var(--card-shadow)]">
          <div className="flex items-center gap-3">
            <MersaaLogo size={40} />
            <div>
              <h1 className="font-display text-base font-bold text-slate-900">
                لا يوجد مستند محل على السحابة لهذا الحساب
              </h1>
              <p className="text-xs text-slate-500">
                تم الفتح بالقراءة فقط — لم يتم إنشاء أي مستند أو رفع أي بيانات تلقائياً.
              </p>
              {user?.email && (
                <p className="text-xs text-slate-700" dir="ltr">{user.email}</p>
              )}
            </div>
          </div>
          {isReadOnlyLicense ? (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              الترخيص حالياً في وضع القراءة فقط، ولا يمكن إنشاء مساحة عمل جديدة.
            </div>
          ) : (
            <button
              type="button"
              disabled={creatingCloudShop}
              onClick={() => void handleCreateCloudShopExplicit()}
              className="w-full py-2.5 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {creatingCloudShop ? 'جارٍ إنشاء مستند المحل...' : 'إنشاء مستند محل جديد الآن'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSignOutChooseAccount()}
            className="w-full py-2 px-4 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            تسجيل الخروج / اختيار حساب آخر
          </button>
        </div>
      </div>
    );
  }

  if (!uid || !shop) {
    return (
      <SignInScreen
        onEnterLocalMode={enterLocalOfflineMode}
        licenseStatus={licenseStatus}
        onLockLicense={() => void onLockLicense()}
        onUpgradeLicense={onOpenUpgradeModal}
      />
    );
  }

  const isLockedAccount = !hasAnyStaffPermission(permissions) && !needsOperatorSelection && !onboardingOpen;

  function handleSelectTab(tab: AppTab) {
    if (!canAccessTab(tab, permissions)) {
      showToast('ليس لديك صلاحية فتح هذا القسم.', 'error');
      return;
    }
    setActiveTab(tab);
    setHomeOpen(false);
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen bg-[var(--app-canvas)] flex flex-col lg:flex-row" dir="rtl">
      <aside
        className={`hidden lg:flex ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-64'
        } lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 bg-[var(--sb-bg)] text-[var(--sb-text)] border-l border-[var(--sb-border)] transition-[width] duration-200 no-print`}
      >
        <div
          className={`${
            sidebarCollapsed
              ? 'px-3 py-4 flex-col items-center gap-2.5'
              : 'px-4 py-4 flex-row items-center justify-between gap-2'
          } border-b border-[var(--sb-border)] flex`}
        >
          <div className={`flex items-center gap-3 min-w-0 ${sidebarCollapsed ? 'justify-center' : ''}`}>
            <MersaaLogo size={38} />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="font-display font-bold text-base text-[var(--sb-heading)] truncate leading-tight">
                  {shop.shopName}
                </div>
                <div className="text-[11px] text-[var(--sb-subtitle)] truncate mt-0.5">
                  {actor.role} · {getBusinessTypeConfig(shop.businessType).shortLabel}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => updateAppearance({ sidebarCollapsed: !sidebarCollapsed })}
            title={sidebarCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
            aria-label={sidebarCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
            className="p-1.5 rounded-lg text-[var(--sb-muted)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelRightOpen className="w-4 h-4" />
            ) : (
              <PanelRightClose className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className={`flex-1 ${sidebarCollapsed ? 'px-2.5' : 'px-3'} py-3 space-y-3 overflow-y-auto`}>
          {navSections.map((section, sectionIdx) => (
            <div key={section.title} className="space-y-0.5">
              {sidebarCollapsed ? (
                sectionIdx > 0 && (
                  <div className="border-t border-[var(--sb-border)] mx-2 mb-2.5" aria-hidden="true" />
                )
              ) : (
                <div className="px-3 pb-1 text-[10px] font-bold text-[var(--sb-section)]">
                  {section.title}
                </div>
              )}
              {section.items.map((item) => {
                const Icon =
                  item.key === 'items'
                    ? getBusinessTypeConfig(shop.businessType).icon
                    : item.icon;
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelectTab(item.key)}
                    title={sidebarCollapsed ? item.label : undefined}
                    aria-label={sidebarCollapsed ? item.label : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={`relative w-full flex items-center ${
                      sidebarCollapsed ? 'justify-center px-0 py-2.5' : 'gap-3 px-3.5 py-2'
                    } rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap group ${
                      active
                        ? 'bg-[var(--sb-active-bg)] text-[var(--sb-active-text)] font-semibold'
                        : 'text-[var(--sb-text)] font-medium hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)]'
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 w-1 h-5 rounded-full bg-[var(--sb-active-bar)]"
                        aria-hidden="true"
                      />
                    )}
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-opacity ${
                        active
                          ? 'text-[var(--sb-active-bar)] opacity-100'
                          : `${section.iconColorClass} opacity-80 group-hover:opacity-100`
                      }`}
                    />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={`${sidebarCollapsed ? 'p-2.5' : 'p-3'} border-t border-[var(--sb-border)] space-y-1 ${settingsMenuOpen && !sidebarCollapsed ? 'max-h-[55vh] overflow-y-auto' : ''}`}>
          {permissions.canViewOtherBranchesStock && branchDirectory.length > 1 && (
            <button
              type="button"
              onClick={() => setOtherBranchesStockOpen(true)}
              title={sidebarCollapsed ? 'مخزون الفروع الأخرى' : undefined}
              aria-label={sidebarCollapsed ? 'مخزون الفروع الأخرى' : undefined}
              className={`w-full flex items-center ${
                sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3.5'
              } py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap`}
            >
              <Boxes className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">مخزون الفروع الأخرى</span>}
            </button>
          )}
          <div>
            <button
              type="button"
              onClick={() => {
                if (sidebarCollapsed) {
                  updateAppearance({ sidebarCollapsed: false });
                  setSettingsMenuOpen(true);
                } else {
                  setSettingsMenuOpen((prev) => !prev);
                }
              }}
              aria-expanded={!sidebarCollapsed && settingsMenuOpen}
              title={sidebarCollapsed ? 'الإعدادات' : undefined}
              aria-label="الإعدادات"
              className={`w-full flex items-center ${
                sidebarCollapsed ? 'justify-center px-0' : 'justify-between gap-2 px-3.5'
              } py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Settings className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">الإعدادات</span>}
              </span>
              {!sidebarCollapsed && (
                <ChevronDown
                  className={`w-4 h-4 shrink-0 text-[var(--sb-muted)] transition-transform duration-150 ${
                    settingsMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              )}
            </button>
            {!sidebarCollapsed && settingsMenuOpen && (
              <div className="mt-1 mr-3 pr-2 border-r border-[var(--sb-border)] space-y-0.5">
                <PWAInstallButton />
                {canAccessTab('storage', permissions) && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('storage')}
                    aria-current={activeTab === 'storage' ? 'page' : undefined}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'storage'
                        ? 'bg-[var(--sb-active-bg)] text-[var(--sb-active-text)] font-semibold'
                        : 'font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)]'
                    }`}
                  >
                    <HardDrive className="w-4 h-4 shrink-0" />
                    <span className="truncate">المساحة والإقفال</span>
                  </button>
                )}
                {permissions.canManageBranches && !isBranchAccount && (
                  <button
                    type="button"
                    onClick={() => setBranchesModalOpen(true)}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Building2 className="w-4 h-4 shrink-0" />
                    <span className="truncate">إدارة الفروع</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => updateAppearance({ mode: isDark ? 'light' : 'dark' })}
                  title={isDark ? 'التبديل للوضع النهاري' : 'التبديل للوضع الليلي'}
                  aria-label={isDark ? 'التبديل للوضع النهاري' : 'التبديل للوضع الليلي'}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isDark ? (
                    <Sun className="w-4 h-4 shrink-0 text-[var(--sb-warn-text)]" />
                  ) : (
                    <Moon className="w-4 h-4 shrink-0 text-[var(--sb-accent-text)]" />
                  )}
                  <span className="truncate">{isDark ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
                </button>
                {activeUsers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsIdleLocked(false);
                      setPendingSwitchUserId(null);
                      setStaffSwitchOpen(true);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-accent-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <UserCheck className="w-4 h-4 shrink-0" />
                    <span className="truncate">تبديل المستخدم ({actor.name})</span>
                  </button>
                )}
                {activeStaff?.hasPin && !isReadOnlyLicense && (
                  <button
                    type="button"
                    onClick={() => setChangePinOpen(true)}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-4 h-4 shrink-0" />
                    <span className="truncate">تغيير رمز PIN بتاعي</span>
                  </button>
                )}
                {permissions.canManageStaff && (
                  <button
                    type="button"
                    onClick={() => setStaffMgmtOpen(true)}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Shield className="w-4 h-4 shrink-0" />
                    <span className="truncate">المستخدمون والصلاحيات</span>
                  </button>
                )}
                {permissions.canBackupRestore && (
                  <button
                    type="button"
                    onClick={() => setBackupOpen(true)}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <DatabaseBackup className="w-4 h-4 shrink-0" />
                    <span className="truncate">النسخ الاحتياطي والمشاركة</span>
                  </button>
                )}
                {canOpenSettings && (
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Settings className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {permissions.canManageSettings
                        ? 'إعدادات المحل والمظهر'
                        : permissions.canManageLicenses
                          ? 'إدارة التراخيص والأكواد'
                          : 'تحديد نوع النشاط'}
                    </span>
                  </button>
                )}
                {isOwnerLicense && permissions.canManageLicenses && !isReadOnlyLicense && (
                  <button
                    type="button"
                    onClick={onOpenOwnerPanel}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-semibold text-[var(--sb-accent-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-4 h-4 shrink-0" />
                    <span className="truncate">لوحة المالك (التراخيص)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void onLockLicense()}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-warn-text)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-4 h-4 shrink-0" />
                  <span className="truncate">قفل البرنامج (كلمة المرور)</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleExitWorkspace}
            title={sidebarCollapsed ? (user ? 'تسجيل الخروج' : 'شاشة الدخول / الربط السحابي') : undefined}
            aria-label={sidebarCollapsed ? (user ? 'تسجيل الخروج' : 'شاشة الدخول') : undefined}
            className={`w-full flex items-center ${
              sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3.5'
            } py-2 rounded-lg text-xs font-medium text-[var(--sb-muted)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] transition-colors cursor-pointer whitespace-nowrap`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && (
              <span className="truncate">
                {user ? 'تسجيل الخروج' : 'شاشة الدخول / الربط السحابي'}
              </span>
            )}
          </button>
        </div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[100] lg:hidden bg-slate-950/60 flex no-print">
          <div className="relative z-[101] w-64 max-w-[85vw] bg-[var(--sb-bg)] text-[var(--sb-text)] border-l border-[var(--sb-border)] h-full flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-4 border-b border-[var(--sb-border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <MersaaLogo size={34} />
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm text-[var(--sb-heading)] truncate leading-tight">
                    {shop.shopName}
                  </div>
                  <div className="text-[11px] text-[var(--sb-subtitle)] truncate">
                    {actor.role} · {getBusinessTypeConfig(shop.businessType).shortLabel}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-[var(--sb-muted)] hover:text-[var(--sb-heading)] hover:bg-[var(--sb-hover)] cursor-pointer shrink-0"
                aria-label="إغلاق القائمة"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-3 overflow-y-auto">
              {navSections.map((section) => (
                <div key={section.title} className="space-y-0.5">
                  <div className="px-3 pb-1 text-[10px] font-bold text-[var(--sb-section)]">
                    {section.title}
                  </div>
                  {section.items.map((item) => {
                    const Icon =
                      item.key === 'items'
                        ? getBusinessTypeConfig(shop.businessType).icon
                        : item.icon;
                    const active = activeTab === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectTab(item.key)}
                        aria-current={active ? 'page' : undefined}
                        className={`relative w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[var(--sb-active-bg)] text-[var(--sb-active-text)] font-semibold'
                            : 'text-[var(--sb-text)] font-medium hover:bg-[var(--sb-hover)]'
                        }`}
                      >
                        {active && (
                          <span
                            className="absolute right-0.5 top-1/2 -translate-y-1/2 w-1 h-5 rounded-full bg-[var(--sb-active-bar)]"
                            aria-hidden="true"
                          />
                        )}
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            active ? 'text-[var(--sb-active-bar)]' : `${section.iconColorClass} opacity-85`
                          }`}
                        />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className={`p-3 border-t border-[var(--sb-border)] space-y-1 ${settingsMenuOpen ? 'max-h-[55vh] overflow-y-auto' : ''}`}>
              {permissions.canViewOtherBranchesStock && branchDirectory.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setOtherBranchesStockOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                >
                  <Boxes className="w-4 h-4" />
                  <span>مخزون الفروع الأخرى</span>
                </button>
              )}
              <div>
                <button
                  type="button"
                  onClick={() => setSettingsMenuOpen((prev) => !prev)}
                  aria-expanded={settingsMenuOpen}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <Settings className="w-4 h-4" />
                    <span>الإعدادات</span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 text-[var(--sb-muted)] transition-transform duration-150 ${
                      settingsMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {settingsMenuOpen && (
                  <div className="mt-1 mr-3 pr-2 border-r border-[var(--sb-border)] space-y-0.5">
                    <PWAInstallButton />
                    {canAccessTab('storage', permissions) && (
                      <button
                        type="button"
                        onClick={() => handleSelectTab('storage')}
                        aria-current={activeTab === 'storage' ? 'page' : undefined}
                        className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs cursor-pointer ${
                          activeTab === 'storage'
                            ? 'bg-[var(--sb-active-bg)] text-[var(--sb-active-text)] font-semibold'
                            : 'text-[var(--sb-text)] hover:bg-[var(--sb-hover)]'
                        }`}
                      >
                        <HardDrive className="w-4 h-4" />
                        <span>المساحة والإقفال</span>
                      </button>
                    )}
                    {permissions.canManageBranches && !isBranchAccount && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setBranchesModalOpen(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                      >
                        <Building2 className="w-4 h-4" />
                        <span>إدارة الفروع</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => updateAppearance({ mode: isDark ? 'light' : 'dark' })}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                    >
                      {isDark ? (
                        <Sun className="w-4 h-4 text-[var(--sb-warn-text)]" />
                      ) : (
                        <Moon className="w-4 h-4 text-[var(--sb-accent-text)]" />
                      )}
                      <span>{isDark ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
                    </button>
                    {activeUsers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setIsIdleLocked(false);
                          setPendingSwitchUserId(null);
                          setStaffSwitchOpen(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-accent-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                      >
                        <UserCheck className="w-4 h-4" />
                        <span>تبديل المستخدم</span>
                      </button>
                    )}
                    {activeStaff?.hasPin && !isReadOnlyLicense && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setChangePinOpen(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>تغيير رمز PIN بتاعي</span>
                      </button>
                    )}
                    {permissions.canManageStaff && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setStaffMgmtOpen(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                      >
                        <Shield className="w-4 h-4" />
                        <span>المستخدمون والصلاحيات</span>
                      </button>
                    )}
                    {permissions.canBackupRestore && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setBackupOpen(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                      >
                        <DatabaseBackup className="w-4 h-4" />
                        <span>النسخ الاحتياطي والمشاركة</span>
                      </button>
                    )}
                    {canOpenSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setSettingsOpen(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                      >
                        <Settings className="w-4 h-4" />
                        <span>
                          {permissions.canManageSettings
                            ? 'إعدادات المحل والمظهر'
                            : permissions.canManageLicenses
                              ? 'إدارة التراخيص والأكواد'
                              : 'تحديد نوع النشاط'}
                        </span>
                      </button>
                    )}
                    {isOwnerLicense && permissions.canManageLicenses && !isReadOnlyLicense && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          onOpenOwnerPanel();
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-semibold text-[var(--sb-accent-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                      >
                        <SlidersHorizontal className="w-4 h-4" />
                        <span>لوحة المالك (التراخيص)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        void onLockLicense();
                      }}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-warn-text)] hover:bg-[var(--sb-hover)] cursor-pointer"
                    >
                      <Lock className="w-4 h-4" />
                      <span>قفل البرنامج (كلمة المرور)</span>
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={handleExitWorkspace}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-[var(--sb-muted)] hover:bg-[var(--sb-hover)] cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{user ? 'تسجيل الخروج' : 'شاشة الدخول / الربط السحابي'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        className={`flex-1 ${
          sidebarCollapsed ? 'lg:pr-[76px]' : 'lg:pr-64'
        } transition-[padding] duration-200 flex flex-col min-w-0 print:pr-0 print:block`}
      >
        <header className="bg-[var(--app-surface)] border-b border-[var(--app-border)] px-3 py-2 xl:px-8 xl:py-0 xl:h-16 flex flex-col xl:flex-row xl:items-center justify-between gap-2 xl:gap-4 sticky top-0 z-30 no-print overflow-x-clip">
          <div className="flex items-center gap-2 min-w-0 w-full xl:w-auto">
            <button
              type="button"
              onClick={() => setHomeOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold cursor-pointer shrink-0 ${
                homeOpen
                  ? 'bg-teal-50 text-teal-800'
                  : 'bg-teal-700 text-white hover:bg-teal-800'
              }`}
              aria-label="العودة للرئيسية"
              aria-current={homeOpen ? 'page' : undefined}
              title="العودة لشبكة الأقسام الرئيسية"
            >
              <LayoutGrid className="w-5 h-5" />
              <span>الرئيسية</span>
            </button>
            <button
              type="button"
              onClick={() => setSupportOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold cursor-pointer shrink-0 bg-emerald-700 text-white hover:bg-emerald-800"
              aria-label="تواصل / دعم"
              title="تواصل / دعم (واتساب أو اتصال)"
            >
              <Headset className="w-5 h-5" />
              <span>تواصل / دعم</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label="القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display font-bold text-sm sm:text-base lg:text-lg text-slate-900 truncate min-w-0 flex-1 xl:flex-none">
              {isLockedAccount
                ? 'الحساب بدون صلاحيات'
                : homeOpen
                  ? 'الرئيسية'
                  : TAB_TITLES[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 xl:gap-2 w-full xl:w-auto min-w-0">
            {isBranchAccount && branchAccess ? (
              <div
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 text-xs font-bold min-w-0 flex-1 xl:flex-none"
                title="الفرع المرتبط بهذا الحساب"
              >
                <Building2 className="w-3.5 h-3.5 text-teal-700" />
                <span className="truncate">{branchAccess.branchName}</span>
              </div>
            ) : assignedBranchId ? (
              <div
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 text-xs font-bold min-w-0 flex-1 xl:flex-none"
                title="الفرع المخصص لهذا المستخدم"
              >
                <Building2 className="w-3.5 h-3.5 text-teal-700" />
                <span>
                  {branches.find((b) => b.id === assignedBranchId)?.name ||
                    branchDirectory.find((b) => b.id === assignedBranchId)?.name ||
                    assignedBranchId}
                </span>
              </div>
            ) : (
              permissions.canViewAllBranches &&
              branches.length > 1 && (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs min-w-0 flex-1 xl:flex-none">
                  <Building2 className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                  <select
                    value={selectedBranchId}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSelectedBranchId(next);
                      setActiveWriteBranchId(next);
                    }}
                    aria-label="اختيار الفرع"
                    className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer min-w-0 w-full truncate"
                  >
                    <option value={ALL_BRANCHES_ID}>كل الفروع ({branches.length})</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.active === false ? ' (معطّل)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )
            )}
            {permissions.canViewOtherBranchesStock && branchDirectory.length > 1 && (
              <button
                type="button"
                onClick={() => setOtherBranchesStockOpen(true)}
                className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-xs font-semibold text-teal-800 cursor-pointer whitespace-nowrap shrink-0"
                title="عرض مخزون باقي الفروع"
              >
                <Boxes className="w-3.5 h-3.5" />
                <span>مخزون الفروع</span>
              </button>
            )}
            <div className="hidden sm:block shrink-0">
            <BusinessActivitySwitcher
              businessType={shop.businessType}
              canChangeBusinessType={permissions.canChangeBusinessType}
              allowedActivities={allowedActivities}
              isReadOnly={isReadOnlyLicense}
              isWorkspaceEmpty={isWorkspaceEmpty}
              isDemoOnlyWorkspace={isDemoOnlyWorkspace}
              onSelectBusinessType={handleChangeBusinessType}
              onSeedSampleData={handleSeedSampleCatalog}
              onReplaceDemoData={handleReplaceDemoCatalog}
              onOpenUpgradeModal={onOpenUpgradeModal}
            />
            </div>
            <SyncStatusPopover
              onUnlinkCloud={handleExitWorkspace}
              accountEmail={user?.email || undefined}
            />
            {!isLockedAccount && !isReadOnlyLicense && (
              <button
                type="button"
                onClick={() => setIntercomOpen(true)}
                className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-xs font-semibold text-teal-900 cursor-pointer whitespace-nowrap shrink-0"
                title="التواصل الصوتي والنصي المُعلن بين المالك والكاشير"
                aria-label="تواصل"
              >
                <Radio className="w-3.5 h-3.5 text-teal-700" />
                <span className="hidden sm:inline">تواصل</span>
                {intercom.unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none">
                    {intercom.unreadCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (activeUsers.length > 0) {
                  setIsIdleLocked(false);
                  setPendingSwitchUserId(null);
                  setStaffSwitchOpen(true);
                } else if (permissions.canManageStaff) {
                  setStaffMgmtOpen(true);
                }
              }}
              className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
              title="المستخدم النشط حالياً"
            >
              <UserCheck className="w-3.5 h-3.5 text-sky-700" />
              <span>{actor.name}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                {actor.role}
              </span>
            </button>
            {canOpenSettings && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="الإعدادات"
                title="الإعدادات"
              >
                <Settings className="w-5 h-5" />
              </button>
            )}
            {permissions.canViewSales && !isReadOnlyLicense && (
              <button
                type="button"
                onClick={() => handleSelectTab('sales')}
                className="px-2.5 sm:px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="sm:hidden">+ فاتورة</span>
                <span className="hidden sm:inline">فاتورة مبيعات جديدة</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 pb-10 lg:p-8 max-w-[1360px] w-full mx-auto space-y-4 print:p-0 print:m-0 print:max-w-none print:w-full">
          <OfflineIndicator />
          {intercom.latestAlert && !intercomOpen && (
            <div className="no-print px-3.5 py-2.5 rounded-xl bg-teal-50 border border-teal-300 shadow-sm flex flex-wrap items-center justify-between gap-2 text-xs text-teal-950">
              <div className="flex items-center gap-2 min-w-0">
                <Radio className="w-4 h-4 text-teal-700 shrink-0 animate-pulse" />
                <div className="min-w-0">
                  <span className="font-bold">{intercom.latestAlert.senderName}</span>
                  <span className="text-teal-700 mx-1">({intercom.latestAlert.senderRole} ← {intercom.latestAlert.targetChannel}):</span>
                  <span className="truncate">
                    {intercom.latestAlert.text ||
                      intercom.latestAlert.transcript ||
                      (intercom.latestAlert.durationSec > 0
                        ? `رسالة صوتية (${formatDurationMmSs(intercom.latestAlert.durationSec)})`
                        : 'رسالة صوتية جديدة')}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    intercom.dismissAlert();
                    setIntercomOpen(true);
                  }}
                  className="px-3 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold cursor-pointer"
                >
                  فتح وسماع
                </button>
                <button
                  type="button"
                  onClick={() => intercom.dismissAlert()}
                  className="p-1 rounded-lg text-teal-700 hover:bg-teal-100 cursor-pointer"
                  aria-label="إغلاق التنبيه"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          {isReadOnlyLicense ? (
            <div className="p-4 rounded-xl bg-red-50 border-2 border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs text-red-950 no-print">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-bold text-sm">انتهى الترخيص، جدد للمتابعة</div>
                  <div className="text-red-900">
                    البرنامج حالياً في وضع القراءة فقط — جميع بياناتك محفوظة بأمان ويمكنك استعراضها
                    وتنزيل نسخة احتياطية. أدخل كوداً جديداً للعودة إلى العمل الكامل فوراً.
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onOpenUpgradeModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>تجديد الترخيص / إدخال كود جديد</span>
                </button>
                {permissions.canBackupRestore && (
                  <button
                    type="button"
                    onClick={handleQuickBackup}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-red-300 hover:bg-red-100 text-red-900 font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <DatabaseBackup className="w-3.5 h-3.5" />
                    <span>نسخة احتياطية</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void onLockLicense()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-red-300 hover:bg-red-100 text-red-900 font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>قفل</span>
                </button>
              </div>
            </div>
          ) : licenseStatus.license.mode === 'demo' ? (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 no-print">
              <div className="flex items-center gap-2.5 min-w-0">
                <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                <div className="tabular-nums">
                  <span className="font-bold">النسخة التجريبية — </span>
                  <span className="font-semibold">
                    {formatAllowedActivitiesLabel(allowedActivities)} · {formatAllowedModulesLabel(allowedModules)}
                  </span>
                  <span>
                    {' '}
                    · متبقي {licenseStatus.license.remainingDays ?? 0}{' '}
                    {(licenseStatus.license.remainingDays ?? 0) === 1 ? 'يوم' : 'أيام'}
                  </span>
                  {licenseStatus.license.expiresAtMs && (
                    <span className="text-amber-800">
                      {' '}
                      (تنتهي في{' '}
                      {new Date(licenseStatus.license.expiresAtMs).toLocaleDateString('ar-EG')})
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onOpenUpgradeModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>ترقية / إدخال كود</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onLockLicense()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>قفل</span>
                </button>
              </div>
            </div>
          ) : !isOwnerLicense && (licenseStatus.license.expiresAtMs || allowedActivities !== 'all' || allowedModules !== 'all') ? (
            <div className="px-3.5 py-2.5 rounded-xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-950 no-print">
              <div className="flex items-center gap-2 min-w-0 tabular-nums">
                <Shield className="w-4 h-4 text-sky-700 shrink-0" />
                <span>
                  الترخيص الكامل: <strong>{formatAllowedActivitiesLabel(allowedActivities)} · {formatAllowedModulesLabel(allowedModules)}</strong>
                  {licenseStatus.license.expiresAtMs && (
                    <span className="text-sky-800">
                      {' '}
                      · ينتهي في{' '}
                      {new Date(licenseStatus.license.expiresAtMs).toLocaleDateString('ar-EG')} (متبقي{' '}
                      {licenseStatus.license.remainingDays ?? 0}{' '}
                      {(licenseStatus.license.remainingDays ?? 0) === 1 ? 'يوم' : 'أيام'})
                    </span>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenUpgradeModal}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-sky-300 hover:bg-sky-100 text-sky-900 font-semibold cursor-pointer whitespace-nowrap"
              >
                <KeyRound className="w-3 h-3" />
                <span>ترقية / إدخال كود</span>
              </button>
            </div>
          ) : null}

          {permissions.canBackupRestore &&
            !isWorkspaceEmpty &&
            !backupBannerDismissed &&
            backupDays !== null &&
            backupDays >= BACKUP_REMINDER_DAYS && (
              <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-3 text-xs text-sky-950 no-print">
                <div className="flex items-center gap-2 min-w-0">
                  <DatabaseBackup className="w-4 h-4 text-sky-700 shrink-0" />
                  <span>
                    مرّ <strong>{backupDays}</strong> أيام دون تنزيل نسخة احتياطية من بياناتك. يُنصح بحفظ نسخة دورية لحماية سجلاتك.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleQuickBackup}
                    className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    تنزيل نسخة احتياطية الآن
                  </button>
                  <button
                    type="button"
                    onClick={() => setBackupBannerDismissed(true)}
                    className="p-1 rounded-lg text-sky-700 hover:bg-sky-100 cursor-pointer"
                    aria-label="إخفاء التذكير"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

          {resetBanner && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center gap-2 no-print">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{resetBanner}</span>
            </div>
          )}

          {isLockedAccount ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center max-w-md mx-auto mt-10 space-y-4">
              <Lock className="w-10 h-10 text-slate-400 mx-auto" />
              <div className="text-base font-bold text-slate-900">
                لا توجد صلاحيات مفعلة لحسابك حالياً
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                يرجى مراجعة المدير لتفعيل الأقسام المسموح بها أو التبديل إلى مستخدم آخر.
              </p>
              {activeUsers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsIdleLocked(false);
                    setPendingSwitchUserId(null);
                    setStaffSwitchOpen(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>تبديل المستخدم</span>
                </button>
              )}
            </div>
          ) : homeOpen ? (
            <section aria-label="أقسام البرنامج" className="no-print home-hero relative isolate overflow-hidden -mx-4 -mb-10 px-4 py-5 min-h-[calc(100dvh-8rem)] sm:mx-0 sm:mb-0 sm:rounded-3xl sm:px-6 shadow-lg">
              <div aria-hidden="true" className="home-watermark pointer-events-none fixed inset-0 z-0 flex items-center justify-center">
                <MersaaLogo variant="mark" monochrome size={440} className="-rotate-12" />
              </div>
              <div className="relative z-10">
              <div className="flex items-center justify-center gap-4 py-2">
                <div className="flex flex-col items-center gap-1 min-w-0">
                  <MersaaLogo size={56} />
                  <span className="text-xs font-bold text-[var(--home-heading)]">نشار مارك · Nashar Group</span>
                </div>
                <span className="w-px self-stretch bg-white/25" aria-hidden="true" />
                <div className="flex flex-col items-center gap-1 min-w-0">
                  {shop.logoUrl ? (
                    <img
                      src={shop.logoUrl}
                      alt=""
                      className="w-14 h-14 rounded-2xl object-contain bg-white border border-[var(--app-border)]"
                    />
                  ) : (
                    <span className="w-14 h-14 rounded-2xl bg-teal-700 text-white flex items-center justify-center font-display font-bold text-xl">
                      {shop.shopName.trim().charAt(0) || 'م'}
                    </span>
                  )}
                  <span className="text-xs font-bold text-[var(--home-heading)] truncate max-w-[10rem]">
                    {shop.shopName}
                  </span>
                </div>
              </div>
              <div className="home-grid grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mt-4">
                {tiles.map((item) => {
                  const Icon =
                    item.key === 'items'
                      ? getBusinessTypeConfig(shop.businessType).icon
                      : item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleSelectTab(item.key)}
                      aria-current={activeTab === item.key ? 'page' : undefined}
                      className="home-tile flex flex-col items-center justify-center gap-2.5 rounded-2xl px-3 py-6 shadow-sm hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer"
                    >
                      <span
                        className="home-chip w-14 h-14 rounded-2xl flex items-center justify-center"
                      >
                        <Icon className="w-7 h-7" />
                      </span>
                      <span className="text-sm font-bold text-center leading-snug">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
                {canOpenSettings && (
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="home-tile flex flex-col items-center justify-center gap-2.5 rounded-2xl px-3 py-6 shadow-sm hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer"
                  >
                    <span className="home-chip w-14 h-14 rounded-2xl flex items-center justify-center">
                      <Settings className="w-7 h-7" />
                    </span>
                    <span className="text-sm font-bold text-center leading-snug">
                      الإعدادات
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSupportOpen(true)}
                  className="home-tile flex flex-col items-center justify-center gap-2.5 rounded-2xl px-3 py-6 shadow-sm hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer"
                >
                  <span className="home-chip w-14 h-14 rounded-2xl flex items-center justify-center">
                    <Headset className="w-7 h-7" />
                  </span>
                  <span className="text-sm font-bold text-center leading-snug">
                    تواصل / دعم
                  </span>
                </button>
              </div>
              </div>
            </section>
          ) : (
            <>
              {activeTab === 'dashboard' && canAccessTab('dashboard', permissions) && (
                <DashboardView
                  shop={shop}
                  items={visibleItems}
                  parties={parties}
                  sales={visibleSales}
                  purchases={visiblePurchases}
                  treasury={visibleTreasury}
                  batches={visibleBatches}
                  activeShift={activeShift}
                  lastBackupLabel={lastBackupLabel}
                  backupDays={backupDays}
                  permissions={permissions}
                  onNavigate={handleSelectTab}
                  onSeedSampleData={async () => {
                    if (!permissions.canManageSettings) {
                      showToast('ليس لديك صلاحية إضافة بيانات تجريبية.', 'error');
                      return;
                    }
                    await seedSampleFishCatalog(uid, actor);
                  }}
                  onOpenStaffModal={() => {
                    if (!permissions.canManageStaff) {
                      showToast('ليس لديك صلاحية إدارة المستخدمين والصلاحيات.', 'error');
                      return;
                    }
                    setStaffMgmtOpen(true);
                  }}
                  onOpenOnboarding={() => {
                    if (!permissions.canManageSettings) {
                      showToast('ليس لديك صلاحية تشغيل معالج الإعداد.', 'error');
                      return;
                    }
                    setOnboardingOpen(true);
                  }}
                  onQuickBackup={permissions.canBackupRestore ? handleQuickBackup : undefined}
                />
              )}
              {activeTab === 'tables' && canAccessTab('tables', permissions) && (
                <TablesPosView
                  uid={uid}
                  shop={shop}
                  items={visibleItems}
                  recipes={recipes}
                  batches={visibleBatches}
                  purchases={visiblePurchases}
                  tables={visibleTables}
                  orders={visibleOrders}
                  closings={closings}
                  activeShift={activeShift}
                  actor={actor}
                  staff={staff}
                  permissions={permissions}
                  branchContext={branchWriteContext}
                  onSaleCreated={setPrintSaleId}
                />
              )}
              {activeTab === 'kds' && canAccessTab('kds', permissions) && (
                <KdsView
                  uid={uid}
                  shop={shop}
                  orders={visibleOrders}
                  onOpenIntercom={() => setIntercomOpen(true)}
                  intercomUnread={intercom.unreadCount}
                />
              )}
              {activeTab === 'sales' && canAccessTab('sales', permissions) && (
                <SalesView
                  uid={uid}
                  shop={shop}
                  items={visibleItems}
                  parties={parties}
                  sales={visibleSales}
                  treasury={visibleTreasury}
                  closings={closings}
                  activeShift={activeShift}
                  recipes={recipes}
                  batches={visibleBatches}
                  purchases={visiblePurchases}
                  staff={staff}
                  permissions={permissions}
                  actor={actor}
                  branchContext={branchWriteContext}
                  onNavigate={handleSelectTab}
                />
              )}
              {activeTab === 'shifts' && canAccessTab('shifts', permissions) && (
                <ShiftsView
                  uid={uid}
                  shop={shop}
                  shifts={visibleShifts}
                  activeShift={activeShift}
                  sales={visibleSales}
                  treasury={visibleTreasury}
                  actor={actor}
                  permissions={permissions}
                />
              )}
              {activeTab === 'purchases' && canAccessTab('purchases', permissions) && (
                <PurchasesView
                  uid={uid}
                  shop={shop}
                  items={visibleItems}
                  parties={parties}
                  purchases={visiblePurchases}
                  treasury={visibleTreasury}
                  closings={closings}
                  permissions={permissions}
                  actor={actor}
                  branchContext={branchWriteContext}
                  activeShift={activeShift}
                  onNavigate={handleSelectTab}
                />
              )}
              {activeTab === 'supplier-payments' &&
                canAccessTab('supplier-payments', permissions) && (
                  <SupplierPaymentsView
                    uid={uid}
                    shop={shop}
                    parties={parties}
                    purchases={visiblePurchases}
                    treasury={visibleTreasury}
                    permissions={permissions}
                    onNavigate={handleSelectTab}
                  />
                )}
              {activeTab === 'items' && canAccessTab('items', permissions) && (
                <ItemsView
                  uid={uid}
                  shop={shop}
                  items={visibleItems}
                  stocktakes={visibleStocktakes}
                  batches={visibleBatches}
                  permissions={permissions}
                  actor={actor}
                  branchContext={branchWriteContext}
                  isWorkspaceEmpty={isWorkspaceEmpty}
                  onSeedSampleData={
                    permissions.canManageSettings ? () => handleSeedSampleCatalog() : undefined
                  }
                />
              )}
              {activeTab === 'recipes' && canAccessTab('recipes', permissions) && (
                <RecipesView
                  uid={uid}
                  shop={shop}
                  items={visibleItems}
                  recipes={recipes}
                  sales={visibleSales}
                  purchases={visiblePurchases}
                  movements={visibleStockMovements}
                />
              )}
              {activeTab === 'batches' && canAccessTab('batches', permissions) && (
                <BatchesView
                  uid={uid}
                  shop={shop}
                  items={visibleItems}
                  batches={visibleBatches}
                  movements={visibleStockMovements}
                  actor={actor}
                  branchContext={branchWriteContext}
                  canViewCost={permissions.canViewCostProfit}
                />
              )}
              {activeTab === 'parties' && canAccessTab('parties', permissions) && (
                <PartiesView
                  uid={uid}
                  shop={shop}
                  parties={parties}
                  sales={visibleSales}
                  purchases={visiblePurchases}
                  treasury={visibleTreasury}
                  permissions={permissions}
                  actor={actor}
                />
              )}
              {activeTab === 'treasury' && canAccessTab('treasury', permissions) && (
                <TreasuryView
                  uid={uid}
                  shop={shop}
                  treasury={visibleTreasury}
                  cheques={visibleCheques}
                  parties={parties}
                  sales={visibleSales}
                  purchases={visiblePurchases}
                  closings={closings}
                  activeShift={activeShift}
                  permissions={permissions}
                  branchContext={branchWriteContext}
                />
              )}
              {activeTab === 'delivery' && canAccessTab('delivery', permissions) && (
                <DeliveryAndMenuView
                  uid={uid}
                  shop={shop}
                  items={visibleItems}
                  recipes={recipes}
                  tables={visibleTables}
                  deliveryOrders={visibleDeliveryOrders}
                  permissions={permissions}
                  branchContext={branchWriteContext}
                />
              )}
              {activeTab === 'reports' && canAccessTab('reports', permissions) && (
                <ReportsView
                  shop={shop}
                  items={visibleItems}
                  parties={parties}
                  sales={visibleSales}
                  purchases={visiblePurchases}
                  treasury={visibleTreasury}
                  auditLogs={visibleAuditLogs}
                  staff={staff}
                  closings={closings}
                  recipes={recipes}
                  movements={visibleStockMovements}
                  batches={visibleBatches}
                  deliveryOrders={visibleDeliveryOrders}
                  permissions={permissions}
                />
              )}
              {activeTab === 'storage' && canAccessTab('storage', permissions) && (
                <StorageAndClosingView
                  uid={uid}
                  isCloudSynced={Boolean(user)}
                  shop={shop}
                  items={visibleItems}
                  parties={parties}
                  stocktakes={visibleStocktakes}
                  sales={visibleSales}
                  purchases={visiblePurchases}
                  treasury={visibleTreasury}
                  staff={staff}
                  auditLogs={visibleAuditLogs}
                  closings={closings}
                  branches={branches}
                  branchStock={branchStock}
                  fullBackup={{ items, stocktakes, sales, purchases, treasury, auditLogs }}
                  permissions={permissions}
                  actor={actor}
                  onOpenBackupModal={() => {
                    if (!permissions.canBackupRestore) {
                      showToast('ليس لديك صلاحية النسخ الاحتياطي والاستعادة.', 'error');
                      return;
                    }
                    setBackupOpen(true);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      {onboardingOpen && !isReadOnlyLicense && (
        <OnboardingWizardModal
          uid={uid}
          shop={shop}
          ownerAdmin={ownerAdmin}
          allowedActivities={allowedActivities}
          isWorkspaceEmpty={isWorkspaceEmpty}
          onSeedSampleData={handleSeedSampleCatalog}
          onRestoreBackup={
            canRestoreFromSetup({
              isWorkspaceEmpty: isUninitialized,
              onboardingCompleted: shop.onboardingCompleted,
              managerHasPin: Boolean(ownerAdmin?.hasPin && ownerAdmin.pinHash),
              staffWithPinCount,
              isReadOnlyLicense,
              licenseValid: licenseStatus.license.valid,
            })
              ? () => {
                  setupRestoreDoneRef.current = false;
                  setRestoreFromSetup(true);
                  setOnboardingOpen(false);
                  setBackupOpen(true);
                }
              : undefined
          }
          onComplete={handleCompleteOnboarding}
        />
      )}

      {supportOpen && (
        <SupportContactModal
          supportPhone={shop.supportPhone}
          market={shop.market}
          canManageSettings={permissions.canManageSettings}
          onOpenSettings={() => {
            setSupportOpen(false);
            setSettingsOpen(true);
          }}
          onClose={() => setSupportOpen(false)}
        />
      )}

      {settingsOpen &&
        (permissions.canManageSettings ||
          permissions.canManageLicenses ||
          permissions.canChangeBusinessType) && (
        <SettingsModal
          uid={uid}
          shop={shop}
          hasItems={items.length > 0}
          isWorkspaceEmpty={isWorkspaceEmpty}
          isDemoOnlyWorkspace={isDemoOnlyWorkspace}
          demoCount={demoCount}
          activeStaff={activeStaff}
          permissions={permissions}
          licenseStatus={licenseStatus}
          allowedActivities={allowedActivities}
          isReadOnly={isReadOnlyLicense}
          onLockLicense={onLockLicense}
          onOpenUpgradeModal={onOpenUpgradeModal}
          onOpenOwnerPanel={onOpenOwnerPanel}
          onSave={async (updates) => {
            if (isReadOnlyLicense) {
              showToast(READ_ONLY_ERROR_MESSAGE, 'error');
              throw new Error(READ_ONLY_ERROR_MESSAGE);
            }
            if (
              updates.businessType !== undefined &&
              updates.businessType !== resolveBusinessType(shop.businessType) &&
              !isActivityAllowedByLicense(updates.businessType, allowedActivities)
            ) {
              const msg = getActivityUpgradeMessage(
                allowedActivities,
                resolveBusinessType(shop.businessType),
              );
              showToast(msg, 'error');
              throw new Error(msg);
            }
            if (!permissions.canManageSettings) {
              const keys = Object.keys(updates).filter(
                (k) => updates[k as keyof typeof updates] !== undefined,
              );
              const onlyBusinessType =
                permissions.canChangeBusinessType &&
                keys.length === 1 &&
                keys[0] === 'businessType' &&
                updates.businessType !== undefined;
              if (!onlyBusinessType) {
                showToast('ليس لديك صلاحية تعديل إعدادات المحل.', 'error');
                throw new Error('ليس لديك صلاحية تعديل إعدادات المحل.');
              }
              await updateShopProfile(uid, { businessType: updates.businessType }, actor);
              return;
            }
            const sanitized = { ...updates };
            if (!permissions.canChangeBusinessType && 'businessType' in sanitized) {
              delete sanitized.businessType;
            }
            await updateShopProfile(uid, sanitized, actor);
          }}
          onSeedSampleData={handleSeedSampleCatalog}
          onReplaceDemoData={handleReplaceDemoCatalog}
          onClearDemoData={handleClearDemoData}
          onDownloadBackup={handleQuickBackup}
          onFactoryReset={handleFactoryReset}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {backupOpen && (permissions.canBackupRestore || restoreFromSetup) && (
        <BackupAndShareModal
          uid={uid}
          userEmail={user?.email || 'حفظ محلي على الجهاز'}
          shop={shop}
          items={items}
          parties={parties}
          stocktakes={stocktakes}
          sales={sales}
          purchases={purchases}
          treasury={treasury}
          cheques={cheques}
          staff={staff}
          auditLogs={auditLogs}
          closings={closings}
          branches={branches}
          branchStock={branchStock}
          recipes={recipes}
          batches={batches}
          stockMovements={stockMovements}
          shifts={shifts}
          tables={tables}
          orders={orders}
          deliveryOrders={deliveryOrders}
          actor={actor}
          canBackupRestore={permissions.canBackupRestore || restoreFromSetup}
          branchScope={isBranchAccount && branchAccess ? { branchId: branchAccess.branchId, branchName: branchAccess.branchName } : undefined}
          requireBackupManagerPin={restoreFromSetup}
          onRestored={() => {
            setupRestoreDoneRef.current = true;
          }}
          onClose={() => {
            setBackupOpen(false);
            if (restoreFromSetup) {
              setRestoreFromSetup(false);
              // Cancelled without restoring: back to setup wizard.
              // Restored: stay out; staff selection now asks for the
              // restored manager's PIN.
              if (!setupRestoreDoneRef.current && isUninitialized) setOnboardingOpen(true);
            }
          }}
        />
      )}

      {branchesModalOpen && permissions.canManageBranches && !isBranchAccount && (
        <BranchManagementModal
          ownerId={uid}
          ownerEmail={user?.email || null}
          branches={branches}
          maxBranches={maxBranches}
          readOnly={isReadOnlyLicense}
          onClose={() => setBranchesModalOpen(false)}
          onNotify={(msg) => showToast(msg, 'success')}
        />
      )}

      {otherBranchesStockOpen && permissions.canViewOtherBranchesStock && (
        <OtherBranchesStockModal
          items={items}
          branches={branchDirectory}
          branchStock={branchStock}
          currentBranchId={
            effectiveFilterBranchId === ALL_BRANCHES_ID
              ? MAIN_BRANCH_ID
              : effectiveFilterBranchId
          }
          onClose={() => setOtherBranchesStockOpen(false)}
        />
      )}

      <IntercomDrawer
        open={intercomOpen}
        actor={actor}
        state={intercom}
        canClearAll={permissions.canManageStaff || actor.role === 'مدير'}
        onClose={() => setIntercomOpen(false)}
      />

      {changePinOpen && activeStaff && (
        <ChangePinModal uid={uid} staff={activeStaff} onClose={() => setChangePinOpen(false)}
          onChanged={() => void logAuditEvent(uid, { actor, action: 'تعديل', entityType: 'مستخدم', entityId: activeStaff.id, entityLabel: activeStaff.name, details: 'غيّر المستخدم رمز PIN بتاعه بنفسه.' })} />
      )}

      {staffMgmtOpen && permissions.canManageStaff && (
        <StaffManagementModal
          uid={uid}
          staff={staff}
          branches={branches.length ? branches : branchDirectory}
          activeStaffId={activeStaff?.id || null}
          canManageStaff={permissions.canManageStaff}
          onSelectStaff={handleSelectStaff}
          onRequestSwitchStaff={(target) => {
            setStaffMgmtOpen(false);
            setPendingSwitchUserId(target.id);
            setIsIdleLocked(false);
            setStaffSwitchOpen(true);
          }}
          onClose={() => setStaffMgmtOpen(false)}
        />
      )}

      {staffSwitchOpen && activeUsers.length > 0 && !onboardingOpen && !restoreFromSetup && (
        <StaffSwitchModal
          uid={uid}
          staff={staff}
          activeStaffId={activeStaff?.id || null}
          canDismiss={!needsOperatorSelection && !isIdleLocked}
          isIdleLock={isIdleLocked}
          isCloudWorkspace={!localMode && uid !== LOCAL_OFFLINE_UID}
          initialSelectedUserId={pendingSwitchUserId}
          onUserSelectionChange={setPendingSwitchUserId}
          onSwitch={handleSelectStaff}
          onFreshSetup={
            freshSetupEligible
              ? () => {
                  setStaffSwitchOpen(false);
                  setOnboardingOpen(true);
                }
              : undefined
          }
          onRestoreBackup={
            freshSetupEligible || emptyWorkspaceRestoreEligible
              ? () => {
                  setupRestoreDoneRef.current = false;
                  setRestoreFromSetup(true);
                  setStaffSwitchOpen(false);
                  setOnboardingOpen(false);
                  setBackupOpen(true);
                }
              : undefined
          }
          diagnostic={workspaceDiagnosticLine({
            counts: workspaceCounts,
            onboardingCompleted: shop.onboardingCompleted,
            licenseValid: licenseStatus.license.valid,
            isReadOnlyLicense,
            staffLoaded,
            loadedCollections: loadedCollections.size,
            totalCollections: expectedCollectionsCount,
            buildId: typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : undefined,
          })}
          onSetInitialPin={async (targetUser, pinHash) => {
            await saveStaffUser(uid, {
              id: targetUser.id,
              name: targetUser.name,
              role: targetUser.role,
              pinHash,
              hasPin: true,
              active: targetUser.active,
              isOwnerAdmin: targetUser.isOwnerAdmin,
              permissions: targetUser.permissions,
            });
          }}
          onOwnerPinReset={async (manager, pinHash) => {
            await saveStaffUser(uid, {
              id: manager.id,
              name: manager.name,
              role: manager.role,
              pinHash,
              hasPin: true,
              active: manager.active,
              isOwnerAdmin: manager.isOwnerAdmin,
              permissions: manager.permissions,
            });
            void logAuditEvent(uid, {
              actor: { id: manager.id, name: manager.name, role: manager.role },
              action: 'تعديل',
              entityType: 'مستخدم',
              entityId: manager.id,
              entityLabel: manager.name,
              details: 'أُعيد تعيين رمز PIN المدير بعد التحقق بكلمة مرور المالك من شاشة الدخول.',
            });
          }}
          onPinFailed={(targetUser, attempts) => {
            void logAuditEvent(uid, {
              actor: { id: targetUser.id, name: targetUser.name, role: targetUser.role },
              action: 'محاولة دخول خاطئة',
              entityType: 'مستخدم',
              entityId: targetUser.id,
              entityLabel: targetUser.name,
              details: `إدخال رمز PIN خاطئ (المحاولة رقم ${attempts}).`,
            });
          }}
          onClose={() => {
            setIsIdleLocked(false);
            setPendingSwitchUserId(null);
            setStaffSwitchOpen(false);
          }}
        />
      )}

      {printSaleId &&
        (() => {
          const targetSale = sales.find((s) => s.id === printSaleId);
          if (!targetSale) return null;
          return (
            <PrintReceiptModal
              uid={uid}
              sale={targetSale}
              shop={shop}
              fallbackMarketTaxNumbers={collectMarketTaxNumbersFromSales(
                sales,
                shop.market || (shop.currency === 'ر.س' ? 'SA' : 'EG'),
              )}
              onClose={() => setPrintSaleId(null)}
            />
          );
        })()}

      {toast && (
        <div
          role="alert"
          className={`fixed bottom-4 left-4 z-50 max-w-sm px-4 py-3 rounded-xl border shadow-lg text-xs font-semibold flex items-center gap-2 no-print ${
            toast.kind === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

    </div>
  );
}

function isOwnerUrlRequested(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('owner') === '1' || window.location.pathname === '/owner';
}

function LicenseProtectedApp() {
  const [licenseLoading, setLicenseLoading] = useState(true);
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatusResponse | null>(null);
  const [licenseFetchError, setLicenseFetchError] = useState<string | null>(null);
  const [ownerPanelOpen, setOwnerPanelOpen] = useState<boolean>(() => isOwnerUrlRequested());
  const clockOffsetRef = useRef<number>(0);
  const licenseStatusRef = useRef<LicenseStatusResponse | null>(null);
  // Offline expiry: the moment server-time reaches expiresAtMs this
  // session drops to read-only locally, without waiting for a status
  // refresh that may never arrive while offline.
  const enforceLocalExpiry = useCallback((): boolean => {
    const current = licenseStatusRef.current;
    if (!current) return false;
    const next = applyLocalLicenseExpiry(current, Date.now(), clockOffsetRef.current);
    if (next === current) return false;
    licenseStatusRef.current = next;
    setLicenseReadOnly(true);
    setLicenseStatus(next);
    return true;
  }, []);
  const workspaceCtxRef = useRef<{ uid?: string; actor?: AuditActor }>({});

  // Upgrade / renewal modal (uncontrolled refs — never store secrets in useState)
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [upgradeTab, setUpgradeTab] = useState<'code' | 'owner'>('code');
  const upgradeCodeRef = useRef<HTMLInputElement | null>(null);
  const overridePwdRef = useRef<HTMLInputElement | null>(null);
  const [upgradeNonce, setUpgradeNonce] = useState(0);
  const [showUpgradePass, setShowUpgradePass] = useState(false);
  const [overrideAll, setOverrideAll] = useState(false);
  const [overrideSelection, setOverrideSelection] = useState<BusinessType[]>([]);
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const [upgradeErr, setUpgradeErr] = useState<string | null>(null);

  const isReadOnlyLicense = Boolean(
    licenseStatus &&
      !licenseStatus.license.valid &&
      (licenseStatus.license.readOnly || licenseStatus.license.expired),
  );
  setLicenseReadOnly(isReadOnlyLicense);

  useEffect(() => {
    setLicenseReadOnly(isReadOnlyLicense);
  }, [isReadOnlyLicense]);

  useEffect(() => {
    licenseStatusRef.current = licenseStatus;
  }, [licenseStatus]);

  const clearUpgradeInputs = useCallback((bumpNonce = true) => {
    if (upgradeCodeRef.current) upgradeCodeRef.current.value = '';
    if (overridePwdRef.current) overridePwdRef.current.value = '';
    if (bumpNonce) setUpgradeNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    return () => clearUpgradeInputs(false);
  }, [clearUpgradeInputs]);

  const handleWorkspaceContextChange = useCallback(
    (ctx: { uid?: string; actor?: AuditActor }) => {
      workspaceCtxRef.current = ctx;
    },
    [],
  );

  const openOwnerPanel = useCallback(() => {
    setUpgradeModalOpen(false);
    clearUpgradeInputs(true);
    setOwnerPanelOpen(true);
  }, [clearUpgradeInputs]);

  const closeOwnerPanel = useCallback(() => {
    setOwnerPanelOpen(false);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      let changed = false;
      if (url.searchParams.has('owner')) {
        url.searchParams.delete('owner');
        changed = true;
      }
      if (url.pathname === '/owner') {
        url.pathname = '/';
        changed = true;
      }
      if (changed) {
        window.history.replaceState({}, '', url.pathname + url.search);
      }
    }
  }, []);

  const refreshLicense = useCallback(async () => {
    try {
      setLicenseFetchError(null);
      const fetched = await fetchLicenseStatus();
      clockOffsetRef.current = fetched.serverNowMs - Date.now();
      saveLicenseSnapshot(fetched);
      const next = rescueReadOnlyStatus(
        applyLocalLicenseExpiry(fetched, Date.now(), clockOffsetRef.current),
      );
      setLicenseReadOnly(
        Boolean(!next.license.valid && (next.license.readOnly || next.license.expired)),
      );
      licenseStatusRef.current = next;
      setLicenseStatus(next);
    } catch (err) {
      // Refresh failed (offline): a license that expired meanwhile
      // still drops to read-only instead of staying writable.
      enforceLocalExpiry();
      if (!licenseStatusRef.current) {
        const rescued = rescueReadOnlyStatus({
          configured: false,
          envConfigured: false,
          hasFullPassword: false,
          hasDemoPassword: false,
          serverNowMs: Date.now(),
          backendUnavailable: true,
          license: { valid: false, readOnly: false, mode: null, isOwner: false, expired: false },
        });
        if (rescued.license.readOnly) {
          setLicenseReadOnly(true);
          licenseStatusRef.current = rescued;
          setLicenseStatus(rescued);
        }
      }
      setLicenseFetchError(
        err instanceof Error ? err.message : 'تعذر الاتصال بخدمة التحقق من الترخيص.',
      );
    } finally {
      setLicenseLoading(false);
    }
  }, [enforceLocalExpiry]);

  useEffect(() => {
    void refreshLicense();
  }, [refreshLicense]);

  // Poll for any code-bound session so upgrades, device deactivations, and expiry propagate promptly
  useEffect(() => {
    const hasCodeSession = Boolean(licenseStatus?.license.codeId);
    const isDemoWithoutCode =
      Boolean(licenseStatus?.license.valid && licenseStatus.license.mode === 'demo');
    if (!hasCodeSession && !isDemoWithoutCode) return;

    const expiresAtMs = licenseStatus?.license.expiresAtMs;
    const intervalId = window.setInterval(() => {
      void refreshLicense();
    }, 60_000);
    // Local expiry clock: exact timeout at expiry plus a 15s check
    // (device sleep / clock jumps), independent of network refresh.
    const expiryCheckId = window.setInterval(() => {
      if (enforceLocalExpiry()) void refreshLicense();
    }, 15_000);
    let expiryTimeoutId: number | undefined;
    if (expiresAtMs) {
      const remaining = expiresAtMs - (Date.now() + clockOffsetRef.current);
      if (remaining <= 0) {
        if (enforceLocalExpiry()) void refreshLicense();
      } else if (remaining <= 2_147_483_647) {
        expiryTimeoutId = window.setTimeout(() => {
          if (enforceLocalExpiry()) void refreshLicense();
        }, remaining + 250);
      }
    }

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        enforceLocalExpiry();
        void refreshLicense();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.clearInterval(expiryCheckId);
      if (expiryTimeoutId) window.clearTimeout(expiryTimeoutId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [
    licenseStatus?.license.codeId,
    licenseStatus?.license.valid,
    licenseStatus?.license.mode,
    licenseStatus?.license.expiresAtMs,
    refreshLicense,
    enforceLocalExpiry,
  ]);

  async function handleLockLicense() {
    setLicenseExplicitlyLocked(true);
    clearAllSavedActiveStaffIds();
    try {
      await lockLicenseSession();
    } catch {
      // Proceed to refresh state even if cookie was already cleared
    }
    setUpgradeModalOpen(false);
    clearUpgradeInputs(true);
    setOwnerPanelOpen(false);
    await refreshLicense();
  }

  function openUpgradeModal() {
    setUpgradeErr(null);
    setShowUpgradePass(false);
    setUpgradeTab('code');
    const norm = normalizeAllowedActivities(licenseStatus?.license.allowedActivities);
    setOverrideAll(norm === 'all');
    setOverrideSelection(norm === 'all' ? [...BUSINESS_TYPES] : [...norm]);
    clearUpgradeInputs(true);
    setUpgradeModalOpen(true);
  }

  function closeUpgradeModal() {
    clearUpgradeInputs(true);
    setShowUpgradePass(false);
    setUpgradeErr(null);
    setUpgradeModalOpen(false);
  }

  async function handleUpgradeSubmit(e: FormEvent) {
    e.preventDefault();
    setUpgradeErr(null);
    const code = (upgradeCodeRef.current?.value || '').trim();
    clearUpgradeInputs(true);
    if (!code) {
      setUpgradeErr('يرجى إدخال كود التفعيل أو الترقية أو كلمة مرور المالك.');
      return;
    }
    setUpgradeBusy(true);
    try {
      const next = await verifyLicensePassword(code, false, false);
      setLicenseExplicitlyLocked(false);
      saveLicenseSnapshot(next);
      clockOffsetRef.current = next.serverNowMs - Date.now();
      const nextReadOnly = Boolean(
        !next.license.valid && (next.license.readOnly || next.license.expired),
      );
      setLicenseReadOnly(nextReadOnly);
      setLicenseStatus(next);
      if (nextReadOnly) {
        setUpgradeErr('الكود المدخل منتهي الصلاحية. يرجى إدخال كود فعال جديد للمتابعة.');
        return;
      }
      closeUpgradeModal();
    } catch (err) {
      setUpgradeErr(err instanceof Error ? err.message : 'كود التفعيل غير صحيح.');
    } finally {
      setShowUpgradePass(false);
      setUpgradeBusy(false);
    }
  }

  async function handleOwnerOverrideSubmit(e: FormEvent) {
    e.preventDefault();
    setUpgradeErr(null);
    const pwd = (overridePwdRef.current?.value || '').trim();
    clearUpgradeInputs(true);
    if (!pwd) {
      setUpgradeErr('يرجى إدخال كلمة مرور النسخة الكاملة (المالك).');
      return;
    }
    const nextAllowed: LicenseAllowedActivities =
      overrideAll || overrideSelection.length === BUSINESS_TYPES.length
        ? 'all'
        : [...overrideSelection];
    if (nextAllowed !== 'all' && nextAllowed.length === 0) {
      setUpgradeErr('يرجى اختيار نشاط واحد على الأقل.');
      return;
    }
    setUpgradeBusy(true);
    try {
      const next = await upgradeCurrentLicenseActivity({
        adminPassword: pwd,
        allowedActivities: nextAllowed,
        actorName: workspaceCtxRef.current.actor?.name || 'المالك',
      });
      clockOffsetRef.current = next.serverNowMs - Date.now();
      setLicenseStatus(next);
      closeUpgradeModal();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'كلمة مرور المالك غير صحيحة.';
      setUpgradeErr(msg);
      const { uid, actor } = workspaceCtxRef.current;
      if (uid) {
        void logAuditEvent(uid, {
          actor,
          action: 'محاولة دخول خاطئة',
          entityType: 'ترخيص/كود',
          entityId: licenseStatus?.license.codeId || 'override',
          entityLabel: 'تغيير النشاط',
          details: 'محاولة تغيير النشاط بكلمة مرور مالك خاطئة',
        }).catch(() => {});
      }
    } finally {
      setShowUpgradePass(false);
      setUpgradeBusy(false);
    }
  }

  if (licenseLoading) {
    return (
      <div className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-6" dir="rtl">
        <div className="text-center space-y-3">
          <MersaaLogo size={44} className="mx-auto" />
          <div className="text-sm font-semibold text-slate-700">جارٍ التحقق من ترخيص البرنامج...</div>
        </div>
      </div>
    );
  }

  if (licenseFetchError && !licenseStatus) {
    return (
      <div className="min-h-screen bg-[var(--app-canvas)] flex items-center justify-center p-6" dir="rtl">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-4">
          <div className="text-sm font-bold text-slate-900">تعذر التحقق من الترخيص</div>
          <p className="text-xs text-slate-600">{licenseFetchError}</p>
          <button
            type="button"
            onClick={() => {
              setLicenseLoading(true);
              void refreshLicense();
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  // Dedicated standalone Owner Panel page (owner-only, protected by master full password)
  if (ownerPanelOpen && licenseStatus && licenseStatus.configured && !licenseStatus.backendUnavailable) {
    return (
      <OwnerLicensePanel
        licenseStatus={licenseStatus}
        uid={workspaceCtxRef.current.uid}
        actor={workspaceCtxRef.current.actor}
        onLicenseUpdated={async (next) => {
          if (next) {
            clockOffsetRef.current = next.serverNowMs - Date.now();
            setLicenseReadOnly(
              Boolean(!next.license.valid && (next.license.readOnly || next.license.expired)),
            );
            setLicenseStatus(next);
          } else {
            await refreshLicense();
          }
        }}
        onClose={closeOwnerPanel}
        onLockLicense={handleLockLicense}
      />
    );
  }

  if (!licenseStatus || (!licenseStatus.license.valid && !licenseStatus.license.readOnly)) {
    const fallbackStatus: LicenseStatusResponse = licenseStatus || {
      configured: false,
      envConfigured: false,
      hasFullPassword: false,
      hasDemoPassword: false,
      serverNowMs: Date.now(),
      backendUnavailable: true,
      license: { valid: false, readOnly: false, mode: null, isOwner: false, expired: false },
    };
    return (
      <LicenseGateScreen
        status={fallbackStatus}
        onUnlocked={(next) => {
          setLicenseExplicitlyLocked(false);
          saveLicenseSnapshot(next);
          clearAllSavedActiveStaffIds();
          clockOffsetRef.current = next.serverNowMs - Date.now();
          setLicenseReadOnly(
            Boolean(!next.license.valid && (next.license.readOnly || next.license.expired)),
          );
          setLicenseStatus(next);
        }}
        onRefreshStatus={() => void refreshLicense()}
        onOpenOwnerPanel={
          fallbackStatus.configured && !fallbackStatus.backendUnavailable ? openOwnerPanel : undefined
        }
      />
    );
  }

  const canShowOwnerOverrideTab = Boolean(
    licenseStatus.license.valid &&
      !licenseStatus.license.isOwner &&
      licenseStatus.license.codeId,
  );

  return (
    <>
      <MainWorkspace
        licenseStatus={licenseStatus}
        isReadOnlyLicense={isReadOnlyLicense}
        onLockLicense={handleLockLicense}
        onOpenUpgradeModal={openUpgradeModal}
        onOpenOwnerPanel={openOwnerPanel}
        onWorkspaceContextChange={handleWorkspaceContextChange}
      />

      {upgradeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          dir="rtl"
        >
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2 font-display text-sm font-bold text-slate-900">
                <KeyRound className="w-4 h-4 text-sky-700" />
                <span>{isReadOnlyLicense ? 'تجديد الترخيص' : 'ترقية الترخيص / تغيير النشاط'}</span>
              </div>
              <button
                type="button"
                onClick={closeUpgradeModal}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {canShowOwnerOverrideTab && (
              <div className="px-5 pt-4">
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setUpgradeTab('code');
                      setUpgradeErr(null);
                      clearUpgradeInputs(true);
                    }}
                    className={`py-1.5 rounded-md font-semibold cursor-pointer ${
                      upgradeTab === 'code'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    إدخال كود ترقية
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUpgradeTab('owner');
                      setUpgradeErr(null);
                      clearUpgradeInputs(true);
                    }}
                    className={`py-1.5 rounded-md font-semibold cursor-pointer ${
                      upgradeTab === 'owner'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    بكلمة مرور المالك
                  </button>
                </div>
              </div>
            )}

            {upgradeTab === 'code' || !canShowOwnerOverrideTab ? (
              <form noValidate onSubmit={handleUpgradeSubmit} autoComplete="off" className="p-5 space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  {isReadOnlyLicense
                    ? 'انتهى الترخيص — أدخل كود تجديد جديد أو كلمة مرور المالك للعودة إلى العمل الكامل فوراً دون فقد أي بيانات.'
                    : 'أدخل كود الترقية أو التفعيل الجديد (تجريبي أو كامل) أو كلمة مرور المالك. تُفتح الأنشطة الإضافية فوراً دون فقد أي بيانات.'}
                </p>

                {upgradeErr && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {upgradeErr}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    كود التفعيل / الترقية أو كلمة مرور المالك *
                  </label>
                  <div className="relative">
                    <input
                      key={`upg-code-${upgradeNonce}`}
                      ref={upgradeCodeRef}
                      type={showUpgradePass ? 'text' : 'password'}
                      required
                      autoFocus
                      autoComplete="new-password"
                      defaultValue=""
                      dir="ltr"
                      placeholder="MRS-XXXXX-XXXXX أو كلمة المرور"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowUpgradePass((v) => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="إظهار أو إخفاء الكود"
                    >
                      {showUpgradePass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={closeUpgradeModal}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={upgradeBusy}
                    className="px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {upgradeBusy ? 'جارٍ التفعيل...' : isReadOnlyLicense ? 'تجديد الترخيص' : 'تفعيل الترقية'}
                  </button>
                </div>
              </form>
            ) : (
              <form
                noValidate
                onSubmit={handleOwnerOverrideSubmit}
                autoComplete="off"
                className="p-5 space-y-4"
              >
                <p className="text-xs text-slate-600 leading-relaxed">
                  لتوسيع الأنشطة المسموحة على هذا الجهاز مباشرةً (دون منح صلاحية لوحة المالك للجهاز)،
                  اختر الأنشطة وأدخل كلمة مرور النسخة الكاملة للمالك.
                </p>

                {upgradeErr && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {upgradeErr}
                  </div>
                )}

                <div className="space-y-2">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-emerald-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overrideAll}
                      onChange={(e) => {
                        setOverrideAll(e.target.checked);
                        if (e.target.checked) setOverrideSelection([...BUSINESS_TYPES]);
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-emerald-700"
                    />
                    <span>كل الأنشطة</span>
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {BUSINESS_TYPE_LIST.map((cfg) => {
                      const checked = overrideAll || overrideSelection.includes(cfg.id);
                      return (
                        <label
                          key={cfg.id}
                          className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setOverrideAll(false);
                              if (e.target.checked) {
                                setOverrideSelection((prev) =>
                                  prev.includes(cfg.id) ? prev : [...prev, cfg.id],
                                );
                              } else {
                                setOverrideSelection((prev) => prev.filter((x) => x !== cfg.id));
                              }
                            }}
                            className="w-3.5 h-3.5 rounded border-slate-300 text-sky-700"
                          />
                          <span>{cfg.shortLabel}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    كلمة مرور النسخة الكاملة (المالك) *
                  </label>
                  <div className="relative">
                    <input
                      key={`ovr-pwd-${upgradeNonce}`}
                      ref={overridePwdRef}
                      type={showUpgradePass ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      defaultValue=""
                      dir="ltr"
                      placeholder="أدخل كلمة مرور المالك..."
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowUpgradePass((v) => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="إظهار أو إخفاء كلمة المرور"
                    >
                      {showUpgradePass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={closeUpgradeModal}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={upgradeBusy}
                    className="px-5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {upgradeBusy ? 'جارٍ الحفظ...' : 'تحديث الأنشطة'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export default function App() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const menuShopId = params.get('menu');
    if (menuShopId) {
      return (
        <ErrorBoundary>
          <PublicMenuView shopId={menuShopId} tableName={params.get('table')} />
        </ErrorBoundary>
      );
    }
  }
  return (
    <ErrorBoundary>
      <LicenseProtectedApp />
    </ErrorBoundary>
  );
}
