import { useEffect, useMemo, useState } from 'react';
import { Search, UtensilsCrossed } from 'lucide-react';
import { MersaaLogo } from './MersaaLogo';
import { formatMoney, formatTableLabel } from '../lib/format';
import { fetchPublicMenu } from '../services/restaurantService';
import type { PublicMenuDoc } from '../types/shop';

interface PublicMenuViewProps {
  shopId: string;
  tableName?: string | null;
}

export function PublicMenuView({ shopId, tableName }: PublicMenuViewProps) {
  const [menu, setMenu] = useState<PublicMenuDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('الكل');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let mounted = true;
    fetchPublicMenu(shopId)
      .then((doc) => {
        if (mounted) setMenu(doc);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [shopId]);

  const categories = useMemo(() => {
    if (!menu) return ['الكل'];
    const set = new Set(menu.items.map((i) => i.category));
    return ['الكل', ...Array.from(set)];
  }, [menu]);

  const filtered = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.items.filter(
      (i) =>
        (category === 'الكل' || i.category === category) &&
        (!q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)),
    );
  }, [menu, category, search]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-500" dir="rtl">
        جارٍ تحميل القائمة...
      </div>
    );
  }

  if (!menu) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-sm w-full text-center space-y-2">
          <UtensilsCrossed className="w-8 h-8 text-slate-300 mx-auto" />
          <h1 className="font-display font-bold text-base text-slate-900">القائمة غير منشورة حالياً</h1>
          <p className="text-xs text-slate-500">
            يرجى الطلب من إدارة المتجر نشر قائمة الأصناف والأسعار.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-12" dir="rtl">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-4 py-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <MersaaLogo size={38} />
              <div>
                <h1 className="font-display font-bold text-lg text-slate-900 leading-tight">
                  {menu.shopName}
                </h1>
                <div className="text-xs text-slate-500">قائمة الأصناف والأسعار</div>
              </div>
            </div>
            {tableName && (
              <span className="px-2.5 py-1 rounded bg-sky-50 border border-sky-200 text-sky-900 text-xs font-bold whitespace-nowrap">
                {formatTableLabel(tableName)}
              </span>
            )}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث في القائمة..."
              className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  category === c
                    ? 'bg-sky-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-5 space-y-3">
        {filtered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            لا توجد أصناف مطابقة للبحث.
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={item.id}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-bold text-sm text-slate-900">{item.name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {item.category} · {item.unit}
                  </div>
                </div>
                <div className="font-mono font-bold text-sm text-sky-800 tabular-nums whitespace-nowrap">
                  {formatMoney(item.sellPrice, menu.currency)}
                </div>
              </div>
              {item.sizes && item.sizes.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                  {item.sizes.map((sz, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 rounded bg-slate-50 border border-slate-200 text-xs text-slate-800 tabular-nums"
                    >
                      {sz.name}:{' '}
                      <strong className="font-mono">{formatMoney(sz.sellPrice, menu.currency)}</strong>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </main>
    </div>
  );
}
