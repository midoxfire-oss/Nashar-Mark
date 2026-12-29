// Scheduled sync confirmation. Firestore itself already syncs realtime via
// onSnapshot subscriptions + persistent cache; delaying uploads would only
// grow local storage and risk losing the only copy, so the interval below
// controls a periodic "confirm everything is uploaded" check, never a delay.
export type SyncIntervalMode = 'realtime' | 'hourly' | '12h' | 'nightly';

export const SYNC_INTERVAL_OPTIONS: { value: SyncIntervalMode; label: string }[] = [
  { value: 'realtime', label: 'لحظي (موصى به)' },
  { value: 'hourly', label: 'تأكيد كل ساعة' },
  { value: '12h', label: 'تأكيد كل 12 ساعة' },
  { value: 'nightly', label: 'تأكيد ليلي (11 مساءً)' },
];

export function parseSyncIntervalMode(raw: unknown): SyncIntervalMode {
  return raw === 'hourly' || raw === '12h' || raw === 'nightly' ? raw : 'realtime';
}

const HOUR_MS = 60 * 60 * 1000;

export function isSyncConfirmationDue(
  mode: SyncIntervalMode,
  lastSyncedAtMs: number | null,
  nowMs: number,
): boolean {
  if (mode === 'realtime') return false; // realtime subscriptions already confirm
  if (mode === 'nightly') {
    const boundary = new Date(nowMs);
    boundary.setHours(23, 0, 0, 0);
    if (boundary.getTime() > nowMs) boundary.setDate(boundary.getDate() - 1);
    return lastSyncedAtMs === null || lastSyncedAtMs < boundary.getTime();
  }
  const intervalMs = mode === 'hourly' ? HOUR_MS : 12 * HOUR_MS;
  return lastSyncedAtMs === null || nowMs - lastSyncedAtMs >= intervalMs;
}

/** Arabic storage guidance; null while usage is comfortable. Never blocks work. */
export function storageWarningAr(usageRatioPercent: number, isCloudSynced: boolean): string | null {
  if (usageRatioPercent >= 85) {
    return isCloudSynced
      ? 'المساحة المحلية قربت تمتلئ. بياناتك متزامنة سحابياً، والبرنامج ينظّف الكاش القديم تلقائياً دون حذف أي سجل غير متزامن. خذ نسخة احتياطية الآن، وقلّل صور الأصناف الكبيرة إن وجدت — لن تحتاج شراء مساحة ولن يتوقف إصدار الفواتير.'
      : 'المساحة المحلية قربت تمتلئ وأنت في الوضع المحلي فقط. فعّل المزامنة السحابية بحساب Google (مجانية) وخذ نسخة احتياطية الآن حتى لا تتوقف الفواتير — لا حاجة لشراء أي مساحة.';
  }
  if (usageRatioPercent >= 60) {
    return isCloudSynced
      ? 'المساحة المحلية تتزايد، لكن المزامنة السحابية نشطة والكاش القديم يُنظَّف تلقائياً. يُفضّل أخذ نسخة احتياطية دورية.'
      : 'المساحة المحلية تتزايد وأنت في الوضع المحلي فقط. يُفضّل تفعيل المزامنة السحابية المجانية وأخذ نسخة احتياطية قبل الامتلاء.';
  }
  return null;
}

/** Cloud subscription caps (Firestore limit() per collection in shopService,
 *  restaurantService and branchService). At the cap the loaded list may be a
 *  truncated subset, so totals/reports can silently miss records. */
export const CLOUD_COLLECTION_CAPS: Record<string, { label: string; cap: number }> = {
  items: { label: 'الأصناف', cap: 500 },
  parties: { label: 'العملاء/الموردون', cap: 500 },
  stocktakes: { label: 'الجرد', cap: 300 },
  sales: { label: 'المبيعات', cap: 1000 },
  purchases: { label: 'المشتريات', cap: 1000 },
  treasury: { label: 'الخزينة', cap: 1500 },
  cheques: { label: 'الشيكات', cap: 1000 },
  staff: { label: 'المستخدمون', cap: 100 },
  auditLogs: { label: 'سجل التدقيق', cap: 500 },
  closings: { label: 'الإقفالات', cap: 100 },
  recipes: { label: 'الوصفات', cap: 500 },
  batches: { label: 'الدفعات', cap: 1000 },
  stockMovements: { label: 'حركات المخزون', cap: 1500 },
  shifts: { label: 'الورديات', cap: 500 },
  tables: { label: 'الطاولات', cap: 200 },
  orders: { label: 'الطلبات', cap: 400 },
  deliveryOrders: { label: 'طلبات التوصيل', cap: 800 },
  branches: { label: 'الفروع', cap: 100 },
  branchDirectory: { label: 'دليل الفروع', cap: 100 },
  branchStock: { label: 'مخزون الفروع', cap: 1000 },
};

/** Persistent Arabic warning when a subscribed cloud collection sits exactly
 *  at its display cap; null below every cap. Exactly-at-cap may be complete,
 *  so the wording says records *may* be missing, never that they are. */
export function cloudTruncationWarningAr(counts: Record<string, number>): string | null {
  const atCap = Object.entries(CLOUD_COLLECTION_CAPS)
    .filter(([key, { cap }]) => (counts[key] ?? 0) >= cap)
    .map(([, { label, cap }]) => `${label} (${cap})`);
  if (atCap.length === 0) return null;
  return `تنبيه: وصلت بعض البيانات لحد العرض السحابي: ${atCap.join('، ')}. قد توجد سجلات إضافية محفوظة في السحابة لا تظهر هنا، فالتقارير والأرصدة قد لا تشملها. خذ نسخة احتياطية الآن وتواصل مع الدعم قبل الاعتماد على هذه الأرقام.`;
}
