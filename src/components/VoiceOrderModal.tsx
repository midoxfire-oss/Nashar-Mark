import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Mic,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import {
  formatDurationMmSs,
  isAudioRecordingSupported,
  startAudioRecorder,
  type AudioRecorderSession,
  type RecordedAudioClip,
} from '../lib/audioRecorder';
import { formatMoney, roundQty } from '../lib/format';
import type { DishRecipe, FishItem, PaymentMethod } from '../types/shop';

export interface ParsedVoiceLine {
  itemId: string;
  itemName: string;
  qty: number;
  sizeId?: string;
  sizeName?: string;
  prepNote?: string;
}

export interface ParsedVoiceOrderResult {
  transcript: string;
  lines: ParsedVoiceLine[];
  unmatchedItems: string[];
  orderType?: 'صالة' | 'سفري' | 'توصيل' | '';
  paymentMethod?: PaymentMethod | '';
  discountAmount?: number;
  customerName?: string;
  customerPhone?: string;
  tableName?: string;
  notes?: string;
}

interface VoiceOrderModalProps {
  title?: string;
  businessType?: string;
  currency: string;
  items: FishItem[];
  recipes?: DishRecipe[];
  tableNames?: string[];
  onClose: () => void;
  onApply: (result: ParsedVoiceOrderResult) => void;
}

type ModalPhase = 'idle' | 'recording' | 'analyzing' | 'review';

export function VoiceOrderModal({
  title = 'أمر بيع صوتي بالعامية المصرية',
  businessType = 'general',
  currency,
  items,
  recipes = [],
  tableNames = [],
  onClose,
  onApply,
}: VoiceOrderModalProps) {
  const [phase, setPhase] = useState<ModalPhase>('idle');
  const [level, setLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ParsedVoiceOrderResult | null>(null);
  const [selectedMap, setSelectedMap] = useState<Record<number, boolean>>({});
  const [qtyOverrides, setQtyOverrides] = useState<Record<number, string>>({});
  const recorderRef = useRef<AudioRecorderSession | null>(null);
  const mountedRef = useRef(true);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const recipeByDishId = useMemo(() => {
    const map = new Map<string, DishRecipe>();
    for (const r of recipes) {
      map.set(r.dishItemId, r);
    }
    return map;
  }, [recipes]);

  const catalogPayload = useMemo(
    () =>
      items
        .filter((it) => it.active !== false)
        .slice(0, 250)
        .map((it) => {
          const r = recipeByDishId.get(it.id);
          return {
            id: it.id,
            name: it.name,
            unit: it.unit,
            sellPrice: it.sellPrice,
            category: it.category || '',
            sizes: r?.sizes?.map((s) => ({ id: s.id, name: s.name, price: s.sellPrice })) || [],
          };
        }),
    [items, recipeByDishId],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, []);

  async function analyzeClip(clip: RecordedAudioClip) {
    if (!mountedRef.current) return;
    setPhase('analyzing');
    setErrorMsg(null);
    setLevel(0);
    try {
      const resp = await fetch('/api/ai/voice-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          audioBase64: clip.base64,
          mimeType: clip.mimeType,
          mode: 'order',
          businessType,
          items: catalogPayload,
          tables: tableNames.slice(0, 60),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as Partial<ParsedVoiceOrderResult> & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'تعذّر تحليل الأمر الصوتي على السيرفر.');
      }
      if (!mountedRef.current) return;
      const lines = Array.isArray(data.lines) ? data.lines : [];
      const nextResult: ParsedVoiceOrderResult = {
        transcript: typeof data.transcript === 'string' ? data.transcript : '',
        lines,
        unmatchedItems: Array.isArray(data.unmatchedItems) ? data.unmatchedItems : [],
        orderType: data.orderType || '',
        paymentMethod: data.paymentMethod || '',
        discountAmount: Number(data.discountAmount || 0) > 0 ? Number(data.discountAmount) : 0,
        customerName: typeof data.customerName === 'string' ? data.customerName : '',
        customerPhone: typeof data.customerPhone === 'string' ? data.customerPhone : '',
        tableName: typeof data.tableName === 'string' ? data.tableName : '',
        notes: typeof data.notes === 'string' ? data.notes : '',
      };
      const initSelected: Record<number, boolean> = {};
      const initQty: Record<number, string> = {};
      lines.forEach((ln, idx) => {
        initSelected[idx] = true;
        initQty[idx] = String(ln.qty);
      });
      setSelectedMap(initSelected);
      setQtyOverrides(initQty);
      setResult(nextResult);
      setPhase('review');
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر تحليل الأمر الصوتي.');
      setPhase('idle');
    }
  }

  async function handleStartRecording() {
    setErrorMsg(null);
    setResult(null);
    setElapsedSec(0);
    setLevel(0);
    try {
      const session = await startAudioRecorder({
        maxDurationSec: 45,
        onLevel: (lvl) => {
          if (mountedRef.current) setLevel(lvl);
        },
        onTick: (sec) => {
          if (mountedRef.current) setElapsedSec(sec);
        },
        onAutoStop: (clip) => {
          recorderRef.current = null;
          void analyzeClip(clip);
        },
      });
      recorderRef.current = session;
      if (mountedRef.current) setPhase('recording');
      else session.cancel();
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذّر تشغيل الميكروفون.');
        setPhase('idle');
      }
    }
  }

  async function handleStopAndAnalyze() {
    const session = recorderRef.current;
    if (!session) return;
    recorderRef.current = null;
    try {
      const clip = await session.stop();
      await analyzeClip(clip);
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذّر إنهاء التسجيل.');
        setPhase('idle');
      }
    }
  }

  function handleCancelRecording() {
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setLevel(0);
    setElapsedSec(0);
    setPhase('idle');
  }

  function handleConfirmApply() {
    if (!result) return;
    const chosenLines: ParsedVoiceLine[] = [];
    result.lines.forEach((ln, idx) => {
      if (!selectedMap[idx]) return;
      const parsedQty = Number(String(qtyOverrides[idx] ?? ln.qty).replace(',', '.'));
      const qty = Number.isFinite(parsedQty) && parsedQty > 0 ? roundQty(parsedQty) : ln.qty;
      chosenLines.push({ ...ln, qty });
    });
    if (
      chosenLines.length === 0 &&
      !result.notes &&
      !result.customerName &&
      !result.customerPhone &&
      !result.paymentMethod &&
      !(result.discountAmount && result.discountAmount > 0)
    ) {
      setErrorMsg('اختر صنفاً واحداً على الأقل أو أعد التسجيل.');
      return;
    }
    onApply({ ...result, lines: chosenLines });
    onClose();
  }

  const supported = isAudioRecordingSupported();
  const levelBars = [0.35, 0.65, 1, 0.8, 0.5, 0.9, 0.45];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                phase === 'recording' ? 'bg-red-600 text-white animate-pulse' : 'bg-sky-700 text-white'
              }`}
            >
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">{title}</h3>
              <p className="text-[11px] text-slate-500">تحليل صوتي على السيرفر — يعمل على جميع المتصفحات</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              handleCancelRecording();
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          <div className="px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-[11px] text-sky-900 leading-relaxed">
            الميكروفون يعمل على جهازك فقط أثناء الضغط على زر التسجيل، ويتوقف فور الضغط على إيقاف. راجع الأصناف دائماً قبل إضافتها للفاتورة.
          </div>

          {!supported && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              المتصفح الحالي لا يدعم تسجيل الصوت أو أن الصفحة لا تعمل عبر رابط آمن (HTTPS).
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {phase === 'idle' && (
            <div className="flex flex-col items-center text-center py-5 space-y-4">
              <button
                type="button"
                disabled={!supported}
                onClick={() => void handleStartRecording()}
                className="w-24 h-24 rounded-full bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 text-white shadow-lg flex flex-col items-center justify-center gap-1 cursor-pointer transition-transform active:scale-95"
              >
                <Mic className="w-9 h-9" />
                <span className="text-[11px] font-bold">ابدأ</span>
              </button>
              <div className="space-y-1 max-w-sm">
                <p className="text-xs font-semibold text-slate-800">اضغط وابدأ كلامك بالعامية المصرية</p>
                <p className="text-[11px] text-slate-500">
                  مثال: «اتنين كيلو بوري مشوي ونص جمبري وسط وواحد طحينة بدون شطة، دفع فيزا، خصم 10 جنيه»
                </p>
              </div>
            </div>
          )}

          {phase === 'recording' && (
            <div className="flex flex-col items-center text-center py-4 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
                <span>الميكروفون مفتوح الآن — جاري التسجيل</span>
                <span className="font-mono tabular-nums">{formatDurationMmSs(elapsedSec)}</span>
              </div>

              <div className="flex items-end justify-center gap-1.5 h-12" aria-hidden="true">
                {levelBars.map((weight, idx) => {
                  const h = Math.max(12, Math.round(Math.min(1, level * weight + 0.12) * 44));
                  return (
                    <span
                      key={idx}
                      style={{ height: `${h}px` }}
                      className="w-2 rounded-full bg-red-500 transition-[height] duration-75"
                    />
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-500">الحد الأقصى للتسجيل الواحد 45 ثانية</p>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleStopAndAnalyze()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  إيقاف وتحليل الطلب
                </button>
                <button
                  type="button"
                  onClick={handleCancelRecording}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}

          {phase === 'analyzing' && (
            <div className="flex flex-col items-center text-center py-8 space-y-3">
              <Loader2 className="w-10 h-10 text-sky-700 animate-spin" />
              <p className="text-sm font-bold text-slate-900">جاري تحويل الصوت وفهم الطلب على السيرفر...</p>
              <p className="text-[11px] text-slate-500">يتم تفريغ العامية المصرية ومطابقة الأصناف مع قائمة المحل</p>
            </div>
          )}

          {phase === 'review' && result && (
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-700">النص المسموع:</label>
                  <button
                    type="button"
                    onClick={() => {
                      setPhase('idle');
                      setResult(null);
                      setErrorMsg(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:text-sky-900 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    إعادة التسجيل
                  </button>
                </div>
                <textarea
                  value={result.transcript}
                  onChange={(e) => setResult({ ...result, transcript: e.target.value })}
                  rows={2}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-slate-50 text-slate-900"
                />
              </div>

              {(result.orderType ||
                result.paymentMethod ||
                result.customerName ||
                result.customerPhone ||
                result.tableName ||
                (result.discountAmount && result.discountAmount > 0) ||
                result.notes) && (
                <div className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 flex flex-wrap gap-1.5 text-[11px] text-emerald-900">
                  {result.orderType && (
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-semibold">
                      النوع: {result.orderType}
                    </span>
                  )}
                  {result.tableName && (
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-semibold">
                      المرجع: {result.tableName}
                    </span>
                  )}
                  {result.paymentMethod && (
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-semibold">
                      الدفع: {result.paymentMethod}
                    </span>
                  )}
                  {result.customerName && (
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-semibold">
                      العميل: {result.customerName}
                    </span>
                  )}
                  {result.customerPhone && (
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-semibold font-mono" dir="ltr">
                      {result.customerPhone}
                    </span>
                  )}
                  {Boolean(result.discountAmount && result.discountAmount > 0) && (
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-semibold">
                      خصم: {formatMoney(result.discountAmount || 0, currency)}
                    </span>
                  )}
                  {result.notes && (
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-200">
                      ملاحظة: {result.notes}
                    </span>
                  )}
                </div>
              )}

              <div>
                <div className="text-[11px] font-bold text-slate-700 mb-1.5">
                  الأصناف المطابقة ({result.lines.length}):
                </div>
                {result.lines.length === 0 ? (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 text-center">
                    لم يتم مطابقة أي صنف تلقائياً مع القائمة. جرّب إعادة التسجيل بذكر اسم الصنف كما هو مسجّل.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {result.lines.map((ln, idx) => {
                      const item = itemById.get(ln.itemId);
                      const checked = Boolean(selectedMap[idx]);
                      const unitPrice = (() => {
                        const r = recipeByDishId.get(ln.itemId);
                        const sz = r?.sizes?.find(
                          (s) => (ln.sizeId && s.id === ln.sizeId) || (ln.sizeName && s.name === ln.sizeName),
                        );
                        return sz?.sellPrice ?? item?.sellPrice ?? 0;
                      })();
                      return (
                        <div
                          key={`${ln.itemId}-${idx}`}
                          className={`p-2.5 rounded-lg border flex items-center gap-2.5 text-xs ${
                            checked
                              ? 'bg-sky-50/70 border-sky-300'
                              : 'bg-slate-50 border-slate-200 opacity-60'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedMap((prev) => ({ ...prev, [idx]: !prev[idx] }))
                            }
                            className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                              checked
                                ? 'bg-sky-700 border-sky-700 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                            aria-label="تحديد الصنف"
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </button>
                          <div className="flex-1 min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {ln.itemName}
                              {ln.sizeName && (
                                <span className="mr-1.5 text-[10px] px-1.5 py-0.5 rounded bg-white border border-sky-200 text-sky-800">
                                  {ln.sizeName}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-600">
                              <span className="font-mono">{formatMoney(unitPrice, currency)}</span>
                              {item?.unit && <span>/ {item.unit}</span>}
                              {ln.prepNote && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">
                                  {ln.prepNote}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[10px] text-slate-500">الكمية</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              value={qtyOverrides[idx] ?? String(ln.qty)}
                              onChange={(e) =>
                                setQtyOverrides((prev) => ({ ...prev, [idx]: e.target.value }))
                              }
                              className="w-16 px-2 py-1 text-xs font-mono text-center border border-slate-300 rounded bg-white"
                            />
                            {item?.unit && (
                              <span className="text-[10px] text-slate-500">{item.unit}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {result.unmatchedItems.length > 0 && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                  <div className="font-bold mb-1 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    عبارات لم تتطابق مع أصناف القائمة:
                  </div>
                  <p>{result.unmatchedItems.join('، ')}</p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              handleCancelRecording();
              onClose();
            }}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            إغلاق
          </button>
          {phase === 'review' && result && (
            <button
              type="button"
              onClick={handleConfirmApply}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              إضافة للطلب / الفاتورة
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
