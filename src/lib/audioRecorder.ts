export interface AudioRecorderSession {
  stop: () => Promise<RecordedAudioClip>;
  cancel: () => void;
  getElapsedSec: () => number;
}

export interface RecordedAudioClip {
  blob: Blob;
  base64: string;
  mimeType: string;
  durationSec: number;
}

const PREFERRED_AUDIO_MIMES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
];

export function stripMimeParams(mimeType: string): string {
  return String(mimeType || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const candidate of PREFERRED_AUDIO_MIMES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      // Ignore browser quirks
    }
  }
  return '';
}

export function isAudioRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function mapMicErrorArabic(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (!isAudioRecordingSupported()) {
    return 'المتصفح الحالي لا يدعم تسجيل الصوت أو أن الصفحة لا تعمل عبر رابط آمن (HTTPS).';
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /denied|permission/i.test(msg)) {
    return 'لم يتم منح إذن الميكروفون. اسمح للموقع باستخدام الميكروفون من إعدادات المتصفح ثم حاول مرة أخرى.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'لم يتم العثور على ميكروفون متصل بهذا الجهاز.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'الميكروفون مستخدم حالياً من برنامج آخر. أغلقه ثم حاول مرة أخرى.';
  }
  if (name === 'SecurityError') {
    return 'تشغيل الميكروفون يتطلب اتصالاً آمناً (HTTPS).';
  }
  return 'تعذّر بدء تسجيل الصوت على هذا الجهاز.';
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذّر قراءة التسجيل الصوتي.'));
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

export interface StartRecorderOptions {
  maxDurationSec?: number;
  onLevel?: (level01: number) => void;
  onTick?: (elapsedSec: number) => void;
  onAutoStop?: (clip: RecordedAudioClip) => void;
}

/**
 * Browser-agnostic MediaRecorder wrapper (does NOT use Chrome's Web Speech API).
 * Always releases every MediaStreamTrack on stop, cancel, or auto-stop so the
 * browser's visible microphone indicator turns off immediately.
 */
export async function startAudioRecorder(
  options: StartRecorderOptions = {},
): Promise<AudioRecorderSession> {
  if (!isAudioRecordingSupported()) {
    throw new Error(mapMicErrorArabic(new Error('unsupported')));
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  } catch (err) {
    throw new Error(mapMicErrorArabic(err));
  }

  const chosenMime = pickSupportedAudioMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = chosenMime
      ? new MediaRecorder(stream, { mimeType: chosenMime, audioBitsPerSecond: 32000 })
      : new MediaRecorder(stream);
  } catch {
    try {
      recorder = new MediaRecorder(stream);
    } catch (err) {
      for (const t of stream.getTracks()) t.stop();
      throw new Error(mapMicErrorArabic(err));
    }
  }

  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  let finished = false;
  let cancelled = false;
  let tickTimer: number | null = null;
  let rafId: number | null = null;
  let audioCtx: AudioContext | null = null;
  let stopPromise: Promise<RecordedAudioClip> | null = null;

  function cleanupHardware() {
    if (tickTimer !== null) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore
      }
    }
  }

  if (options.onLevel) {
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor) {
        audioCtx = new AudioCtxCtor();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const pump = () => {
          if (finished) return;
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const level = Math.min(1, Math.max(0, rms * 3.8));
          options.onLevel?.(level);
          rafId = window.requestAnimationFrame(pump);
        };
        rafId = window.requestAnimationFrame(pump);
      }
    } catch {
      // Visual meter is optional; recording continues cleanly
    }
  }

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  function getElapsedSec(): number {
    return Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  }

  function finalizeStop(): Promise<RecordedAudioClip> {
    if (stopPromise) return stopPromise;
    stopPromise = new Promise<RecordedAudioClip>((resolve, reject) => {
      if (finished) {
        reject(new Error('تم إنهاء التسجيل مسبقاً.'));
        return;
      }
      const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      recorder.onstop = async () => {
        finished = true;
        cleanupHardware();
        if (cancelled) {
          reject(new Error('تم إلغاء التسجيل.'));
          return;
        }
        try {
          const rawMime = recorder.mimeType || chosenMime || 'audio/webm';
          const mimeType = stripMimeParams(rawMime);
          const blob = new Blob(chunks, { type: mimeType });
          if (blob.size < 256) {
            reject(new Error('التسجيل قصير جداً أو فارغ. اضغط وحاول التحدث بوضوح.'));
            return;
          }
          const base64 = await blobToBase64(blob);
          resolve({ blob, base64, mimeType, durationSec });
        } catch (err) {
          reject(err instanceof Error ? err : new Error('تعذّر تجهيز التسجيل الصوتي.'));
        }
      };
      recorder.onerror = () => {
        finished = true;
        cleanupHardware();
        reject(new Error('حدث خطأ أثناء تسجيل الصوت.'));
      };
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          cleanupHardware();
          reject(new Error('توقف التسجيل قبل التقاط الصوت.'));
        }
      } catch {
        finished = true;
        cleanupHardware();
        reject(new Error('تعذّر إيقاف التسجيل الصوتي.'));
      }
    });
    return stopPromise;
  }

  recorder.start(250);

  tickTimer = window.setInterval(() => {
    if (finished) return;
    const elapsed = getElapsedSec();
    options.onTick?.(elapsed);
    if (options.maxDurationSec && elapsed >= options.maxDurationSec) {
      if (tickTimer !== null) {
        window.clearInterval(tickTimer);
        tickTimer = null;
      }
      void finalizeStop()
        .then((clip) => options.onAutoStop?.(clip))
        .catch(() => {});
    }
  }, 250);

  return {
    stop: finalizeStop,
    cancel: () => {
      if (finished) return;
      cancelled = true;
      finished = true;
      try {
        if (recorder.state !== 'inactive') {
          recorder.onstop = () => cleanupHardware();
          recorder.stop();
        } else {
          cleanupHardware();
        }
      } catch {
        cleanupHardware();
      }
    },
    getElapsedSec,
  };
}

export function playIntercomChime(enabled = true): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return;
    const ctx = new AudioCtxCtor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.09);
    osc.frequency.setValueAtTime(1046, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.09, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.44);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export function formatDurationMmSs(sec: number): string {
  const safe = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
