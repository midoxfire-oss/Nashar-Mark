import { useMemo, useState } from 'react';
import { Boxes, Search, X } from 'lucide-react';
import { getItemStockForBranch, MAIN_BRANCH_ID } from '../lib/branches';
import type { BranchDirectoryEntry, BranchStockEntry, FishItem } from '../types/shop';

interface OtherBranchesStockModalProps {
  items: FishItem[];
  branches: BranchDirectoryEntry[];
  branchStock: BranchStockEntry[];
  currentBranchId?: string;
  onClose: () => void;
}

/**
 * Read-only stock quantity view across all active branches.
 * Intentionally excludes prices, costs, sales, treasury, and branch contact PII.
 */
export function OtherBranchesStockModal({
  items,
  branches,
  branchStock,
  currentBranchId,
  onClose,
}: OtherBranchesStockModalProps) {
  const [search, setSearch] = useState('');

  const activeBranches = useMemo(() => {
    const visible = branches.filter((b) => b.active !== false);
    if (visible.length > 0) return visible;
    return [{ id: MAIN_BRANCH_ID, ownerId: '', name: 'الفرع الرئيسي', isMain: true, active: true }];
  }, [branches]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const active = items.filter((i) => i.active !== false);
    if (!q) return active;
    return active.filter(
      (i) => i.name.toLowerCase().includes(q) || (i.category || '').toLowerCase().includes(q),
    );
  }, [items, search]);

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="مخزون الفروع"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Boxes className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-base text-slate-900 truncate">
                عرض مخزون باقي الفروع
              </h2>
              <p className="text-xs text-slate-600 truncate">
                للاطلاع فقط على الكميات المتوفرة في كل فرع دون إظهار الأسعار أو المبيعات.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search */}
        <div className="px-5 py-3 border-b border-slate-100 bg-white">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم الصنف أو التصنيف..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white"
            />
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto">
          {filteredItems.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              لا توجد أصناف مطابقة للبحث.
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="text-right font-bold text-slate-700 px-4 py-3 whitespace-nowrap">
                    الصنف
                  </th>
                  <th className="text-center font-bold text-slate-600 px-3 py-3 whitespace-nowrap">
                    الوحدة
                  </th>
                  {activeBranches.map((b) => {
                    const isCurrent = Boolean(currentBranchId && b.id === currentBranchId);
                    return (
                      <th
                        key={b.id}
                        className={`text-center font-bold px-3 py-3 whitespace-nowrap ${
                          isCurrent ? 'text-teal-800 bg-teal-50/70' : 'text-slate-700'
                        }`}
                      >
                        {b.name}
                        {isCurrent && (
                          <span className="block text-[10px] font-semibold text-teal-700">
                            (فرعك الحالي)
                          </span>
                        )}
                      </th>
                    );
                  })}
                  <th className="text-center font-bold text-slate-800 px-3 py-3 whitespace-nowrap">
                    الإجمالي
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map((item) => {
                  const perBranch = activeBranches.map((b) =>
                    getItemStockForBranch(item.id, b.id, item.stockQty, branchStock),
                  );
                  const totalQty =
                    Math.round(perBranch.reduce((acc, q) => acc + q, 0) * 1000) / 1000;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        <div>{item.name}</div>
                        {item.category && (
                          <div className="text-[10px] font-normal text-slate-500">
                            {item.category}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center text-slate-600 whitespace-nowrap">
                        {item.unit}
                      </td>
                      {activeBranches.map((b, idx) => {
                        const qty = perBranch[idx];
                        const isLow = qty <= 0;
                        const isCurrent = Boolean(currentBranchId && b.id === currentBranchId);
                        return (
                          <td
                            key={b.id}
                            className={`px-3 py-2.5 text-center tabular-nums font-bold whitespace-nowrap ${
                              isCurrent ? 'bg-teal-50/40' : ''
                            } ${isLow ? 'text-red-600' : 'text-slate-900'}`}
                          >
                            {qty}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-center tabular-nums font-bold text-slate-800 whitespace-nowrap">
                        {totalQty}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
