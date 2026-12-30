import { useEffect, useState } from 'react';
import { Headset, MessageCircle, Phone, X } from 'lucide-react';
import { openExternalUrl } from '../lib/sharePdf';
import {
  fetchCentralSupportContact,
  normalizeSupportPhone,
  readCachedCentralSupportContact,
  SUPPORT_NOT_SET_MESSAGE,
  supportTelUrl,
  supportWhatsAppUrl,
} from '../lib/supportContact';

/**
 * «تواصل / دعم»: WhatsApp or a phone call to the CENTRAL support number
 * Ahmed sets once in the owner panel (GET /api/support-contact). Customers
 * cannot change it; the legacy per-shop number is never used. The last
 * known central value is cached for offline use. When unset and no cache,
 * say so plainly instead of leaving a dead button.
 */
export function SupportContactModal({ onClose }: { onClose: () => void }) {
  const [phone, setPhone] = useState<string | null>(
    () => readCachedCentralSupportContact()?.phone ?? null,
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void fetchCentralSupportContact().then((contact) => {
      if (cancelled) return;
      setPhone(contact?.phone ?? null);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const digits = normalizeSupportPhone(phone ?? undefined);
  return (
    <div className="fixed inset-0 z-[120] bg-slate-950/60 flex items-center justify-center p-4 no-print" dir="rtl">
      <div className="bg-white rounded-xl w-full max-w-sm p-5 space-y-3" role="dialog" aria-label="تواصل / دعم">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-sm flex items-center gap-2">
            <Headset className="w-4 h-4 text-teal-700" /> تواصل / دعم
          </h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        {digits ? (
          <>
            <p className="text-xs text-slate-600 leading-relaxed">
              للمساعدة في برنامج نشار-مارك تواصل مع الدعم على الرقم{' '}
              <span dir="ltr" className="font-bold text-slate-900">+{digits}</span>:
            </p>
            <button
              type="button"
              onClick={() => openExternalUrl(supportWhatsAppUrl(digits))}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" /> واتساب
            </button>
            <a
              href={supportTelUrl(digits)}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-sm font-bold cursor-pointer"
            >
              <Phone className="w-4 h-4" /> اتصال هاتفي
            </a>
          </>
        ) : (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 leading-relaxed font-semibold">
            {loading ? 'جارٍ تحميل رقم الدعم…' : SUPPORT_NOT_SET_MESSAGE}
          </p>
        )}
      </div>
    </div>
  );
}
