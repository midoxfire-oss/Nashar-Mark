import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Mic,
  Radio,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  formatDurationMmSs,
  isAudioRecordingSupported,
  playIntercomChime,
  startAudioRecorder,
  type AudioRecorderSession,
  type RecordedAudioClip,
} from '../lib/audioRecorder';
import type { AuditActor } from '../types/shop';

export type IntercomChannel = 'الكل' | 'المالك' | 'الكاشير' | 'المطبخ';

export interface IntercomMessage {
  id: string;
  shopId: string;
  branchId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  targetChannel: IntercomChannel;
  text: string;
  transcript: string;
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  announcedConsent: true;
  createdAtMs: number;
}

const CHANNELS: IntercomChannel[] = ['الكل', 'المالك', 'الكاشير'];

const QUICK_ALERTS: Array<{ channel: IntercomChannel; label: string }> = [
  { channel: 'الكاشير', label: 'الطلب جاهز للتسليم' },
  { channel: 'الكاشير', label: 'صنف نفذ من المخزون' },
  { channel: 'المالك', label: 'محتاج مساعدة عند الكاشير' },
  { channel: 'الكل', label: 'استلمت، جاري التنفيذ' },
];

function roleMatchesChannel(
  role: string,
  target: IntercomChannel,
  hints?: { isKitchenActive?: boolean; canAccessKitchen?: boolean; canAccessSales?: boolean },
): boolean {
  if (target === 'الكل') return true;
  if (target === 'المالك') return /مدير|مالك/.test(role);
  if (target === 'الكاشير') {
    return Boolean(hints?.canAccessSales) || /كاشير|نادل|ويتر|صالة|مدير|مالك/.test(role);
  }
  if (target === 'المطبخ') {
    return (
      Boolean(hints?.isKitchenActive) ||
      Boolean(hints?.canAccessKitchen) ||
      /مطبخ|شيف|طباخ|مدير|مالك/.test(role)
    );
  }
  return true;
}

export interface UseIntercomState {
  messages: IntercomMessage[];
  unreadCount: number;
  latestAlert: IntercomMessage | null;
  connected: boolean;
  soundOn: boolean;
  setSoundOn: (next: boolean) => void;
  dismissAlert: () => void;
  markAllRead: () => void;
  sendMessage: (payload: {
    targetChannel: IntercomChannel;
    text?: string;
    audioBase64?: string;
    mimeType?: string;
    durationSec?: number;
    transcribe?: boolean;
  }) => Promise<void>;
  deleteMessage: (id: string) => Promise<void>;
  clearRoom: () => Promise<void>;
}

export function useIntercomChannel(params: {
  enabled: boolean;
  shopId: string;
  branchId: string;
  actor: AuditActor;
  isOpen: boolean;
  isKitchenActive?: boolean;
  canAccessKitchen?: boolean;
  canAccessSales?: boolean;
}): UseIntercomState {
  const {
    enabled,
    shopId,
    branchId,
    actor,
    isOpen,
    isKitchenActive,
    canAccessKitchen,
    canAccessSales,
  } = params;
  const [messages, setMessages] = useState<IntercomMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [latestAlert, setLatestAlert] = useState<IntercomMessage | null>(null);
  const [connected, setConnected] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  const soundOnRef = useRef(soundOn);
  const actorRef = useRef(actor);
  const hintsRef = useRef({ isKitchenActive, canAccessKitchen, canAccessSales });

  isOpenRef.current = isOpen;
  soundOnRef.current = soundOn;
  actorRef.current = actor;
  hintsRef.current = { isKitchenActive, canAccessKitchen, canAccessSales };

  const mergeIncoming = useCallback((incoming: IntercomMessage[], notify: boolean) => {
    setMessages((prev) => {
      const map = new Map<string, IntercomMessage>();
      for (const m of prev) map.set(m.id, m);
      let newlyAddedForMe: IntercomMessage | null = null;
      let addedCount = 0;

      for (const m of incoming) {
        if (!m || !m.id) continue;
        const already = seenIdsRef.current.has(m.id);
        map.set(m.id, m);
        seenIdsRef.current.add(m.id);
        if (
          notify &&
          !already &&
          m.senderId !== actorRef.current.id &&
          roleMatchesChannel(actorRef.current.role, m.targetChannel, hintsRef.current)
        ) {
          newlyAddedForMe = m;
          addedCount += 1;
        }
      }

      if (newlyAddedForMe) {
        playIntercomChime(soundOnRef.current);
        if (!isOpenRef.current) {
          setUnreadCount((c) => c + addedCount);
          setLatestAlert(newlyAddedForMe);
        }
      }

      return Array.from(map.values())
        .sort((a, b) => a.createdAtMs - b.createdAtMs)
        .slice(-60);
    });
  }, []);

  useEffect(() => {
    if (!enabled || !shopId) {
      setMessages([]);
      setConnected(false);
      return;
    }
    const safeBranch = branchId || 'main';
    let cancelled = false;
    initializedRef.current = false;
    seenIdsRef.current = new Set();

    async function fetchAll(notify: boolean) {
      try {
        const res = await fetch(
          `/api/intercom/messages?shopId=${encodeURIComponent(shopId)}&branchId=${encodeURIComponent(safeBranch)}`,
          { cache: 'no-store' },
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { messages?: IntercomMessage[] };
        if (!cancelled && Array.isArray(data.messages)) {
          mergeIncoming(data.messages, notify);
          initializedRef.current = true;
        }
      } catch {
        // Retry via SSE/poll
      }
    }

    void fetchAll(false);

    let es: EventSource | null = null;
    try {
      es = new EventSource(
        `/api/intercom/stream?shopId=${encodeURIComponent(shopId)}&branchId=${encodeURIComponent(safeBranch)}`,
      );
      es.addEventListener('connected', () => {
        if (!cancelled) setConnected(true);
      });
      es.addEventListener('message', (ev) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse((ev as MessageEvent).data) as IntercomMessage;
          mergeIncoming([msg], initializedRef.current);
        } catch {
          // Ignore malformed event
        }
      });
      es.addEventListener('deleted', (ev) => {
        if (cancelled) return;
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as { id?: string };
          if (payload?.id) {
            setMessages((prev) => prev.filter((m) => m.id !== payload.id));
          }
        } catch {
          // Ignore
        }
      });
      es.addEventListener('cleared', () => {
        if (cancelled) return;
        seenIdsRef.current = new Set();
        setMessages([]);
        setUnreadCount(0);
        setLatestAlert(null);
      });
      es.onerror = () => {
        if (!cancelled) setConnected(false);
      };
    } catch {
      setConnected(false);
    }

    // Fallback poll keeps updates reliable behind proxies that buffer SSE
    const pollId = window.setInterval(() => {
      void fetchAll(initializedRef.current);
    }, 8000);

    return () => {
      cancelled = true;
      window.clearInterval(pollId);
      es?.close();
    };
  }, [enabled, shopId, branchId, mergeIncoming]);

  useEffect(() => {
    if (isOpen) {
      setUnreadCount(0);
      setLatestAlert(null);
    }
  }, [isOpen]);

  const sendMessage = useCallback(
    async (payload: {
      targetChannel: IntercomChannel;
      text?: string;
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      transcribe?: boolean;
    }) => {
      const safeBranch = branchId || 'main';
      const resp = await fetch('/api/intercom/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          shopId,
          branchId: safeBranch,
          senderId: actor.id,
          senderName: actor.name,
          senderRole: actor.role,
          ...payload,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        message?: IntercomMessage;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'تعذّر إرسال الرسالة.');
      }
      if (data.message) {
        mergeIncoming([data.message], false);
      }
    },
    [shopId, branchId, actor, mergeIncoming],
  );

  const deleteMessage = useCallback(
    async (id: string) => {
      const safeBranch = branchId || 'main';
      const resp = await fetch(
        `/api/intercom/messages/${encodeURIComponent(id)}?shopId=${encodeURIComponent(shopId)}&branchId=${encodeURIComponent(safeBranch)}`,
        {
          method: 'DELETE',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        },
      );
      if (resp.ok) {
        setMessages((prev) => prev.filter((m) => m.id !== id));
      }
    },
    [shopId, branchId],
  );

  const clearRoom = useCallback(async () => {
    const safeBranch = branchId || 'main';
    const resp = await fetch('/api/intercom/clear', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ shopId, branchId: safeBranch }),
    });
    if (resp.ok) {
      seenIdsRef.current = new Set();
      setMessages([]);
      setUnreadCount(0);
      setLatestAlert(null);
    }
  }, [shopId, branchId]);

  return {
    messages,
    unreadCount,
    latestAlert,
    connected,
    soundOn,
    setSoundOn,
    dismissAlert: () => setLatestAlert(null),
    markAllRead: () => {
      setUnreadCount(0);
      setLatestAlert(null);
    },
    sendMessage,
    deleteMessage,
    clearRoom,
  };
}

interface IntercomDrawerProps {
  open: boolean;
  actor: AuditActor;
  state: UseIntercomState;
  canClearAll: boolean;
  onClose: () => void;
}

export function IntercomDrawer({
  open,
  actor,
  state,
  canClearAll,
  onClose,
}: IntercomDrawerProps) {
  const [targetChannel, setTargetChannel] = useState<IntercomChannel>('الكل');
  const [filterChannel, setFilterChannel] = useState<'الكل' | IntercomChannel>('الكل');
  const [textInput, setTextInput] = useState('');
  const [transcribeVoice, setTranscribeVoice] = useState(false);
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const [level, setLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [pendingClip, setPendingClip] = useState<{ clip: RecordedAudioClip; previewUrl: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const recorderRef = useRef<AudioRecorderSession | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const visibleMessages = useMemo(() => {
    if (filterChannel === 'الكل') return state.messages;
    return state.messages.filter((m) => m.targetChannel === filterChannel || m.targetChannel === 'الكل');
  }, [state.messages, filterChannel]);

  useEffect(() => {
    if (open) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else {
      recorderRef.current?.cancel();
      recorderRef.current = null;
      setRecording(false);
      setLevel(0);
      setElapsedSec(0);
      setPendingClip((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return null;
      });
    }
  }, [open, visibleMessages.length]);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pendingClip) URL.revokeObjectURL(pendingClip.previewUrl);
    };
  }, [pendingClip]);

  if (!open) return null;

  function clearPendingClip() {
    setPendingClip((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }

  async function sendClip(clip: RecordedAudioClip) {
    setSending(true);
    setErrorMsg(null);
    try {
      await state.sendMessage({
        targetChannel,
        audioBase64: clip.base64,
        mimeType: clip.mimeType,
        durationSec: clip.durationSec,
        transcribe: transcribeVoice,
      });
      clearPendingClip();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر إرسال الرسالة الصوتية.');
    } finally {
      setSending(false);
    }
  }

  async function handleStartRecord() {
    clearPendingClip();
    setErrorMsg(null);
    setElapsedSec(0);
    setLevel(0);
    try {
      const session = await startAudioRecorder({
        maxDurationSec: 30,
        onLevel: setLevel,
        onTick: setElapsedSec,
        onAutoStop: (clip) => {
          recorderRef.current = null;
          setRecording(false);
          setLevel(0);
          setPendingClip({ clip, previewUrl: URL.createObjectURL(clip.blob) });
        },
      });
      recorderRef.current = session;
      setRecording(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر تشغيل الميكروفون.');
      setRecording(false);
    }
  }

  async function handleStopForPreview() {
    const session = recorderRef.current;
    if (!session) return;
    recorderRef.current = null;
    setRecording(false);
    setLevel(0);
    try {
      const clip = await session.stop();
      setPendingClip({ clip, previewUrl: URL.createObjectURL(clip.blob) });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر إنهاء التسجيل.');
    }
  }

  async function handleStopAndSend() {
    const session = recorderRef.current;
    if (!session) return;
    recorderRef.current = null;
    setRecording(false);
    setLevel(0);
    try {
      const clip = await session.stop();
      await sendClip(clip);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر إنهاء التسجيل.');
    }
  }

  function handleCancelRecord() {
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setRecording(false);
    setLevel(0);
    setElapsedSec(0);
  }

  async function handleSendText(text?: string) {
    const content = (text ?? textInput).trim();
    if (!content) return;
    setSending(true);
    setErrorMsg(null);
    try {
      await state.sendMessage({ targetChannel, text: content });
      if (!text) setTextInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر إرسال التنبيه.');
    } finally {
      setSending(false);
    }
  }

  const supported = isAudioRecordingSupported();

  return (
    <div className="fixed inset-0 z-50 flex justify-start bg-slate-900/50 backdrop-blur-xs" role="dialog" aria-modal="true" aria-label="التواصل الصوتي المُعلن">
      <div className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Radio className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">التواصل المُعلن (إنتركم)</h3>
              <p className="text-[11px] text-slate-500">
                المالك • الكاشير
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => state.setSoundOn(!state.soundOn)}
              title={state.soundOn ? 'كتم صوت التنبيه' : 'تشغيل صوت التنبيه'}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                state.soundOn
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-white border-slate-200 text-slate-500'
              }`}
            >
              {state.soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            {canClearAll && state.messages.length > 0 && (
              <button
                type="button"
                onClick={() => void state.clearRoom()}
                title="مسح رسائل التواصل"
                className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                handleCancelRecord();
                onClose();
              }}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-3 py-2 bg-teal-50 border-b border-teal-200 text-[11px] text-teal-900 leading-relaxed">
          تواصل مُعلن وبموافقة الجهاز: الميكروفون لا يعمل إطلاقاً إلا أثناء ضغطك على زر التسجيل، وتصل الرسالة بإشعار واضح ومسموع.
        </div>

        <div className="px-3 py-2 border-b border-slate-200 flex items-center gap-1 overflow-x-auto bg-white">
          <span className="text-[11px] text-slate-500 font-semibold ml-1 shrink-0">عرض:</span>
          {CHANNELS.map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setFilterChannel(ch)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                filterChannel === ch
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {ch}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50/70">
          {visibleMessages.length === 0 ? (
            <div className="text-center py-12 text-xs text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">لا توجد رسائل تواصل حالياً</p>
              <p>سجّل رسالة صوتية قصيرة أو أرسل تنبيهاً سريعاً للمالك أو الكاشير.</p>
            </div>
          ) : (
            visibleMessages.map((msg) => {
              const isMine = msg.senderId === actor.id;
              const timeStr = new Date(msg.createdAtMs).toLocaleTimeString('ar-EG', {
                hour: '2-digit',
                minute: '2-digit',
              });
              const audioSrc = msg.audioBase64
                ? `data:${msg.mimeType || 'audio/webm'};base64,${msg.audioBase64}`
                : '';
              return (
                <div
                  key={msg.id}
                  className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                    isMine
                      ? 'bg-sky-50 border-sky-200 mr-6'
                      : 'bg-white border-slate-200 ml-6'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-slate-900 truncate">{msg.senderName}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600">
                        {msg.senderRole}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 font-semibold">
                        إلى: {msg.targetChannel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] text-slate-400 font-mono">{timeStr}</span>
                      {(isMine || canClearAll) && (
                        <button
                          type="button"
                          onClick={() => void state.deleteMessage(msg.id)}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                          aria-label="حذف الرسالة"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {msg.text && <p className="text-slate-800 leading-relaxed">{msg.text}</p>}

                  {audioSrc && (
                    <div className="space-y-1">
                      <audio controls preload="none" src={audioSrc} className="w-full h-9" />
                      {msg.durationSec > 0 && (
                        <div className="text-[10px] text-slate-500 font-mono">
                          المدة: {formatDurationMmSs(msg.durationSec)}
                        </div>
                      )}
                    </div>
                  )}

                  {msg.transcript && (
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 leading-relaxed">
                      <span className="font-bold text-slate-900">النص: </span>
                      {msg.transcript}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        <div className="p-3 border-t border-slate-200 bg-white space-y-2.5">
          {errorMsg && (
            <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[11px] font-semibold text-slate-600">إرسال إلى:</span>
              {CHANNELS.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setTargetChannel(ch)}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer ${
                    targetChannel === ch
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {QUICK_ALERTS.map((qa) => (
              <button
                key={`${qa.channel}-${qa.label}`}
                type="button"
                disabled={sending || recording}
                onClick={() => {
                  setTargetChannel(qa.channel);
                  void state.sendMessage({ targetChannel: qa.channel, text: qa.label }).catch((err) =>
                    setErrorMsg(err instanceof Error ? err.message : 'تعذّر الإرسال.'),
                  );
                }}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {qa.channel}: {qa.label}
              </button>
            ))}
          </div>

          {recording ? (
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse shrink-0" />
                  <div className="text-xs font-bold text-red-800 whitespace-nowrap">
                    جاري تسجيل رسالة صوتية... <span className="font-mono">{formatDurationMmSs(elapsedSec)}</span>
                  </div>
                </div>
                <div className="w-20 h-2 rounded-full bg-red-100 overflow-hidden shrink-0">
                  <div
                    style={{ width: `${Math.min(100, Math.round(level * 100))}%` }}
                    className="h-full bg-red-600 transition-[width] duration-75"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5 justify-end">
                <button
                  type="button"
                  onClick={() => void handleStopForPreview()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-300 bg-white hover:bg-red-50 text-red-700 text-xs font-bold cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  إيقاف ومعاينة
                </button>
                <button
                  type="button"
                  onClick={() => void handleStopAndSend()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  إرسال الصوت
                </button>
                <button
                  type="button"
                  onClick={handleCancelRecord}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          ) : pendingClip ? (
            <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-teal-900">معاينة الرسالة الصوتية قبل الإرسال</span>
                <span className="font-mono text-[11px] text-teal-700">
                  {formatDurationMmSs(pendingClip.clip.durationSec)}
                </span>
              </div>
              <audio controls src={pendingClip.previewUrl} className="w-full h-9" />
              <div className="flex items-center gap-1.5 justify-end">
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void sendClip(pendingClip.clip)}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  إرسال الرسالة الصوتية
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleStartRecord()}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  إعادة
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={clearPendingClip}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-red-600 cursor-pointer"
                >
                  حذف
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!supported || sending}
                onClick={() => void handleStartRecord()}
                title="اضغط لتسجيل رسالة صوتية مُعلنة وإرسالها كما هي"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:bg-slate-300 text-white text-xs font-bold cursor-pointer shrink-0 whitespace-nowrap"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                تسجيل صوت
              </button>
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendText();
                  }
                }}
                placeholder={`رسالة نصية إلى ${targetChannel}...`}
                className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="button"
                disabled={sending || !textInput.trim()}
                onClick={() => void handleSendText()}
                className="p-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white cursor-pointer shrink-0"
                aria-label="إرسال"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          )}

          <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={transcribeVoice}
              onChange={(e) => setTranscribeVoice(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>إرفاق نص مكتوب مع الرسالة الصوتية (اختياري)</span>
          </label>
        </div>
      </div>
    </div>
  );
}
