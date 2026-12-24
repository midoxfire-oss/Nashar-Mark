import type {
  AuditLogEntry,
  ClosingRecord,
  FishItem,
  PartyAccount,
  PurchaseInvoice,
  SaleInvoice,
  ShopProfile,
  StaffUser,
  StocktakeRecord,
  TreasuryTransaction,
} from '../types/shop';

const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function estimateJsonBytes(data: unknown): number {
  try {
    const raw = JSON.stringify(data);
    return encoder ? encoder.encode(raw).length : raw.length * 2;
  } catch {
    return 0;
  }
}

export function formatBytesAr(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 بايت';
  if (bytes < 1024) return `${Math.round(bytes)} بايت`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} ك.ب`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} م.ب`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} ج.ب`;
}

/** Local-only DB lives in localStorage (~5MB); early-warning ratio for banners. */
export function localStorageUsagePercent(): number {
  try {
    let bytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
    return Math.min(100, Math.round((bytes / (5 * 1024 * 1024)) * 1000) / 10);
  } catch {
    return 0;
  }
}

export interface StorageCategoryStat {
  key: 'sales' | 'purchases' | 'treasury' | 'items' | 'stocktakes' | 'parties' | 'logs' | 'closings';
  label: string;
  count: number;
  bytes: number;
  percent: number;
  colorClass: string;
}

export interface ShopStorageBreakdown {
  totalBytes: number;
  invoicesBytes: number;
  invoicesCount: number;
  embeddedImagesBytes: number;
  localStorageBytes: number;
  recommendedBudgetBytes: number;
  usageRatioPercent: number;
  categories: StorageCategoryStat[];
}

export function computeShopStorageBreakdown(data: {
  shop: ShopProfile;
  items: FishItem[];
  parties: PartyAccount[];
  stocktakes: StocktakeRecord[];
  sales: SaleInvoice[];
  purchases: PurchaseInvoice[];
  treasury: TreasuryTransaction[];
  staff: StaffUser[];
  auditLogs: AuditLogEntry[];
  closings: ClosingRecord[];
}): ShopStorageBreakdown {
  const salesBytes = estimateJsonBytes(data.sales);
  const purchasesBytes = estimateJsonBytes(data.purchases);
  const treasuryBytes = estimateJsonBytes(data.treasury);
  const itemsBytes = estimateJsonBytes(data.items) + estimateJsonBytes(data.shop);
  const stocktakesBytes = estimateJsonBytes(data.stocktakes);
  const partiesBytes = estimateJsonBytes(data.parties) + estimateJsonBytes(data.staff);
  const logsBytes = estimateJsonBytes(data.auditLogs);
  const closingsBytes = estimateJsonBytes(data.closings);

  const embeddedImagesBytes = data.items.reduce((acc, item) => {
    if (item.imageUrl && item.imageUrl.startsWith('data:')) {
      return acc + estimateJsonBytes(item.imageUrl);
    }
    return acc;
  }, 0);

  const totalBytes =
    salesBytes +
    purchasesBytes +
    treasuryBytes +
    itemsBytes +
    stocktakesBytes +
    partiesBytes +
    logsBytes +
    closingsBytes;

  let localStorageBytes = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        const val = localStorage.getItem(k) || '';
        localStorageBytes += (k.length + val.length) * 2;
      }
    }
  } catch {
    localStorageBytes = 0;
  }

  // Soft target capacity budget for active browser/local cache & fast sync (5 MB)
  const recommendedBudgetBytes = 5 * 1024 * 1024;
  const usageRatioPercent = Math.min(
    100,
    Math.round((Math.max(totalBytes, localStorageBytes) / recommendedBudgetBytes) * 1000) / 10,
  );

  const safeTotal = Math.max(totalBytes, 1);
  const rawCats: Omit<StorageCategoryStat, 'percent'>[] = [
    {
      key: 'sales',
      label: 'فواتير المبيعات',
      count: data.sales.length,
      bytes: salesBytes,
      colorClass: 'bg-sky-600',
    },
    {
      key: 'purchases',
      label: 'فواتير المشتريات',
      count: data.purchases.length,
      bytes: purchasesBytes,
      colorClass: 'bg-indigo-600',
    },
    {
      key: 'treasury',
      label: 'حركات الخزينة والمصروفات',
      count: data.treasury.length,
      bytes: treasuryBytes,
      colorClass: 'bg-emerald-600',
    },
    {
      key: 'items',
      label: 'الأصناف والصور والملف',
      count: data.items.length,
      bytes: itemsBytes,
      colorClass: 'bg-amber-500',
    },
    {
      key: 'stocktakes',
      label: 'محاضر الجرد',
      count: data.stocktakes.length,
      bytes: stocktakesBytes,
      colorClass: 'bg-cyan-600',
    },
    {
      key: 'parties',
      label: 'العملاء والموردون والمستخدمون',
      count: data.parties.length + data.staff.length,
      bytes: partiesBytes,
      colorClass: 'bg-violet-600',
    },
    {
      key: 'logs',
      label: 'سجل التعديلات والحذف',
      count: data.auditLogs.length,
      bytes: logsBytes,
      colorClass: 'bg-rose-500',
    },
    {
      key: 'closings',
      label: 'محاضر الإقفالات السابقة',
      count: data.closings.length,
      bytes: closingsBytes,
      colorClass: 'bg-slate-600',
    },
  ];

  const categories: StorageCategoryStat[] = rawCats.map((c) => ({
    ...c,
    percent: Math.round((c.bytes / safeTotal) * 1000) / 10,
  }));

  return {
    totalBytes,
    invoicesBytes: salesBytes + purchasesBytes,
    invoicesCount: data.sales.length + data.purchases.length,
    embeddedImagesBytes,
    localStorageBytes,
    recommendedBudgetBytes,
    usageRatioPercent,
    categories,
  };
}

export async function getBrowserStorageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
} | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && typeof est.quota === 'number') {
        return { usageBytes: est.usage, quotaBytes: est.quota };
      }
    }
  } catch {
    // Storage estimate unavailable
  }
  return null;
}
