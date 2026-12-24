import type { EtaEnvironment, EtaStatus } from '../lib/etaUtils';

export interface EtaServerStatus {
  configured: boolean;
  environment: EtaEnvironment;
}

export interface EtaSubmitResult {
  ok: boolean;
  status: EtaStatus;
  uuid?: string;
  submissionId?: string;
  longId?: string;
  message: string;
}

export async function fetchEtaServerStatus(): Promise<EtaServerStatus> {
  try {
    const res = await fetch('/api/eta/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { configured: false, environment: 'preprod' };
    }
    const data = (await res.json()) as Partial<EtaServerStatus>;
    return {
      configured: Boolean(data.configured),
      environment: data.environment === 'prod' ? 'prod' : 'preprod',
    };
  } catch {
    return { configured: false, environment: 'preprod' };
  }
}

export async function submitEtaInvoiceDocument(
  document: Record<string, unknown>,
  environment: EtaEnvironment,
): Promise<EtaSubmitResult> {
  const res = await fetch('/api/eta/submit', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ document, environment }),
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  const message =
    typeof payload.message === 'string' && payload.message.trim()
      ? payload.message.trim()
      : res.ok
        ? 'تم إرسال الفاتورة إلى منظومة ETA.'
        : 'تعذر إرسال الفاتورة إلى منظومة ETA. تحقق من الإعدادات وحاول مرة أخرى.';

  if (!res.ok) {
    return {
      ok: false,
      status: 'error',
      message,
    };
  }

  const rawStatus = payload.status;
  const status: EtaStatus =
    rawStatus === 'valid' ||
    rawStatus === 'submitted' ||
    rawStatus === 'pending' ||
    rawStatus === 'invalid' ||
    rawStatus === 'rejected' ||
    rawStatus === 'error'
      ? rawStatus
      : 'submitted';

  return {
    ok: status !== 'error' && status !== 'rejected' && status !== 'invalid',
    status,
    uuid: typeof payload.uuid === 'string' ? payload.uuid : undefined,
    submissionId: typeof payload.submissionId === 'string' ? payload.submissionId : undefined,
    longId: typeof payload.longId === 'string' ? payload.longId : undefined,
    message,
  };
}
