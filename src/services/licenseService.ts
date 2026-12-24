import type { LicenseAllowedActivities, LicenseCodeType } from '../lib/licenseActivity';
import type { LicenseAllowedModules } from '../lib/licenseModules';

export type LicenseMode = 'full' | 'demo';
export type DemoCodeStatus = 'active' | 'used' | 'expired' | 'revoked';

export interface CodeDeviceInfo {
  didHash: string;
  fingerprint: string;
  label: string;
  activatedAtMs: number;
  expiresAtMs: number | null;
  expired: boolean;
}

export interface DemoCodeSummary {
  id: string;
  codeHint: string;
  label: string;
  codeType: LicenseCodeType;
  allowedActivities: LicenseAllowedActivities;
  allowedModules?: LicenseAllowedModules;
  durationDays: number | null;
  maxUses: number;
  maxBranches?: number;
  usedCount: number;
  liveDevicesCount: number;
  allDevicesExpired: boolean;
  devices: CodeDeviceInfo[];
  createdAtMs: number;
  codeExpiresAtMs: number;
  revokedAtMs: number | null;
  createdBy: string;
  status: DemoCodeStatus;
}

export interface LicenseAuditEntry {
  id: string;
  action: string;
  outcome: 'ok' | 'fail' | 'blocked';
  timestampMs: number;
  actorName: string;
  codeHint?: string;
  deviceFingerprint: string;
  details: string;
}

export interface LicenseStatusResponse {
  configured: boolean;
  envConfigured: boolean;
  activeDemoCodesCount?: number;
  hasFullPassword: boolean;
  hasDemoPassword: boolean;
  serverNowMs: number;
  backendUnavailable?: boolean;
  license: {
    valid: boolean;
    readOnly?: boolean;
    mode: LicenseMode | null;
    isOwner?: boolean;
    codeId?: string | null;
    codeType?: LicenseCodeType | null;
    allowedActivities?: LicenseAllowedActivities;
    allowedModules?: LicenseAllowedModules;
    maxBranches?: number | null;
    activatedAtMs?: number | null;
    expiresAtMs?: number | null;
    remainingMs?: number | null;
    remainingDays?: number | null;
    durationDays?: number | null;
    expired?: boolean;
  };
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('BACKEND_UNAVAILABLE');
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    const err = new Error(data.error || 'تعذر إتمام الطلب.');
    (err as Error & { data?: unknown }).data = data;
    throw err;
  }
  return data;
}

export async function fetchLicenseStatus(): Promise<LicenseStatusResponse> {
  try {
    const res = await fetch('/api/license/status', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        configured: false,
        envConfigured: false,
        hasFullPassword: false,
        hasDemoPassword: false,
        serverNowMs: Date.now(),
        backendUnavailable: true,
        license: {
          valid: false,
          readOnly: false,
          mode: null,
          isOwner: false,
          allowedActivities: 'all',
          allowedModules: 'all',
          expired: false,
        },
      };
    }
    if (!res.ok) {
      throw new Error('تعذر التحقق من حالة الترخيص.');
    }
    return (await res.json()) as LicenseStatusResponse;
  } catch (err) {
    if (err instanceof Error && err.message === 'BACKEND_UNAVAILABLE') {
      return {
        configured: false,
        envConfigured: false,
        hasFullPassword: false,
        hasDemoPassword: false,
        serverNowMs: Date.now(),
        backendUnavailable: true,
        license: {
          valid: false,
          readOnly: false,
          mode: null,
          isOwner: false,
          allowedActivities: 'all',
          allowedModules: 'all',
          expired: false,
        },
      };
    }
    throw err;
  }
}

export async function setupLicensePasswords(fullPassword: string): Promise<LicenseStatusResponse> {
  const res = await fetch('/api/license/setup', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ fullPassword }),
  });
  return parseJsonResponse<LicenseStatusResponse>(res);
}

export async function verifyLicensePassword(
  password: string,
  requireFull = false,
  requireOwner = false,
): Promise<LicenseStatusResponse> {
  const res = await fetch('/api/license/verify', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ password, requireFull, requireOwner }),
  });
  return parseJsonResponse<LicenseStatusResponse>(res);
}

export async function lockLicenseSession(): Promise<void> {
  const res = await fetch('/api/license/lock', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  await parseJsonResponse<{ locked: boolean }>(res);
}

export async function updateLicensePasswords(payload: {
  currentFullPassword: string;
  newFullPassword: string;
  revokeAllDemoCodes: boolean;
  actorName?: string;
}): Promise<void> {
  const res = await fetch('/api/license/update-passwords', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  await parseJsonResponse<{ updated: boolean }>(res);
}

export async function listDemoCodes(): Promise<{ codes: DemoCodeSummary[]; serverNowMs: number }> {
  const res = await fetch('/api/license/demo-codes', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJsonResponse<{ codes: DemoCodeSummary[]; serverNowMs: number }>(res);
}

export async function fetchLicenseAudit(): Promise<{
  entries: LicenseAuditEntry[];
  serverNowMs: number;
}> {
  const res = await fetch('/api/license/audit', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJsonResponse<{ entries: LicenseAuditEntry[]; serverNowMs: number }>(res);
}

export async function generateDemoCode(payload: {
  adminPassword: string;
  label?: string;
  codeType: LicenseCodeType;
  allowedActivities: LicenseAllowedActivities;
  allowedModules?: LicenseAllowedModules;
  durationDays: number | null;
  maxUses: number;
  maxBranches?: number;
  ttlHours: number;
  revokePreviousUnused: boolean;
  createdBy?: string;
}): Promise<{ code: string; record: DemoCodeSummary }> {
  const res = await fetch('/api/license/demo-codes', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ code: string; record: DemoCodeSummary }>(res);
}

export async function upgradeCodeActivities(payload: {
  adminPassword: string;
  id: string;
  allowedActivities: LicenseAllowedActivities;
  allowedModules?: LicenseAllowedModules;
  actorName?: string;
}): Promise<{ updated: boolean; record: DemoCodeSummary }> {
  const res = await fetch('/api/license/codes/upgrade', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ updated: boolean; record: DemoCodeSummary }>(res);
}

export async function upgradeCurrentLicenseActivity(payload: {
  adminPassword: string;
  allowedActivities: LicenseAllowedActivities;
  allowedModules?: LicenseAllowedModules;
  actorName?: string;
}): Promise<LicenseStatusResponse> {
  const res = await fetch('/api/license/upgrade-activity', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<LicenseStatusResponse>(res);
}

export async function deactivateCodeDevice(payload: {
  adminPassword: string;
  id: string;
  didHash: string;
  actorName?: string;
}): Promise<{ deactivated: boolean; record: DemoCodeSummary }> {
  const res = await fetch('/api/license/codes/deactivate-device', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ deactivated: boolean; record: DemoCodeSummary }>(res);
}

export async function revokeDemoCode(payload: {
  adminPassword: string;
  id: string;
  actorName?: string;
}): Promise<{ revoked: boolean; record: DemoCodeSummary }> {
  const res = await fetch('/api/license/demo-codes/revoke', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ revoked: boolean; record: DemoCodeSummary }>(res);
}

export async function revokeAllDemoCodes(payload: {
  adminPassword: string;
  actorName?: string;
}): Promise<{ revokedCount: number }> {
  const res = await fetch('/api/license/demo-codes/revoke-all', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ revokedCount: number }>(res);
}

/**
 * Local expiry enforcement while the app stays open: once server-time
 * (device clock + offset learned from the last status response) reaches
 * expiresAtMs, the session becomes read-only immediately — even if the
 * status refresh then fails because the device went offline. Returns
 * the same object when not expired / already read-only / no expiry.
 */
export function applyLocalLicenseExpiry(
  status: LicenseStatusResponse,
  nowMs: number,
  serverOffsetMs: number,
): LicenseStatusResponse {
  const expiresAtMs = status.license.expiresAtMs;
  if (!expiresAtMs || status.license.isOwner) return status;
  if (!status.license.valid && (status.license.readOnly || status.license.expired)) return status;
  if (nowMs + serverOffsetMs < expiresAtMs) return status;
  return {
    ...status,
    license: {
      ...status.license,
      valid: false,
      readOnly: true,
      expired: true,
      remainingMs: 0,
      remainingDays: 0,
    },
  };
}

/**
 * Expiry rescue: the license session cookie can be lost after expiry
 * (partitioned-cookie context change, browser cleanup, secret
 * rotation), and the server then reports plain unauthenticated. The
 * activation gate must not lock the customer out of data already on
 * this device: with an existing local shop, an unauthenticated status
 * becomes read-only (view + backup, every write rejected by
 * readOnlyGuard) until a renewal code restores full access. A device
 * with no shop data still gets the activation gate, and an explicit
 * lock in this tab still goes to the gate.
 */
const LICENSE_SNAPSHOT_KEY = 'mersaa_license_snapshot_v1';
const LICENSE_LOCKED_KEY = 'mersaa_license_locked_v1';
const LOCAL_DB_KEY = 'mersaa_offline_db_v1';

type LicenseSnapshot = LicenseStatusResponse['license'];

export function saveLicenseSnapshot(status: LicenseStatusResponse): void {
  try {
    if (status.license.codeId && (status.license.valid || status.license.readOnly)) {
      localStorage.setItem(LICENSE_SNAPSHOT_KEY, JSON.stringify(status.license));
    }
  } catch { /* storage blocked: rescue falls back to local-data check */ }
}

export function setLicenseExplicitlyLocked(locked: boolean): void {
  try {
    if (locked) sessionStorage.setItem(LICENSE_LOCKED_KEY, '1');
    else sessionStorage.removeItem(LICENSE_LOCKED_KEY);
  } catch { /* ignore */ }
}

function isExplicitlyLocked(): boolean {
  try {
    return sessionStorage.getItem(LICENSE_LOCKED_KEY) === '1';
  } catch {
    return false;
  }
}

export function hasExistingLocalShopData(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) || '';
      if (
        key.startsWith('mersaa_onboarding_done_') ||
        key.startsWith('mersaa_active_staff_') ||
        key === 'mersaa_local_cloud_binding_v1'
      ) {
        return true;
      }
    }
    const raw = localStorage.getItem(LOCAL_DB_KEY);
    if (!raw) return false;
    const db = JSON.parse(raw) as Record<string, unknown>;
    const shop = (db.shop || {}) as Record<string, unknown>;
    if (shop.onboardingCompleted === true) return true;
    if (typeof shop.shopName === 'string' && shop.shopName && shop.shopName !== 'نشار' && shop.shopName !== 'Nashar') return true;
    for (const field of ['sales', 'purchases', 'items', 'parties', 'treasury', 'stocktakes', 'closings']) {
      if (Array.isArray(db[field]) && (db[field] as unknown[]).length > 0) return true;
    }
    if (Array.isArray(db.staff)) {
      return (db.staff as Record<string, unknown>[]).some(
        (s) => s && (s.hasPin === true || (typeof s.pinHash === 'string' && s.pinHash.length > 0)),
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function rescueReadOnlyStatus(
  status: LicenseStatusResponse,
  hasLocalData: boolean = hasExistingLocalShopData(),
): LicenseStatusResponse {
  if (status.license.valid || status.license.readOnly || status.license.expired) return status;
  if (!hasLocalData || isExplicitlyLocked()) return status;
  let snapshot: LicenseSnapshot | null = null;
  try {
    const raw = localStorage.getItem(LICENSE_SNAPSHOT_KEY);
    if (raw) snapshot = JSON.parse(raw) as LicenseSnapshot;
  } catch { /* ignore */ }
  return {
    ...status,
    license: {
      ...(snapshot || {}),
      valid: false,
      readOnly: true,
      expired: true,
      isOwner: false,
      mode: snapshot?.mode ?? 'demo',
      codeId: snapshot?.codeId ?? null,
      allowedActivities: snapshot?.allowedActivities ?? 'all',
      allowedModules: snapshot?.allowedModules ?? 'all',
      maxBranches: snapshot?.maxBranches ?? null,
      remainingMs: 0,
      remainingDays: 0,
    },
  };
}
