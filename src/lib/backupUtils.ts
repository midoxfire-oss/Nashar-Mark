import { todayDateStr } from './format';

export const LAST_BACKUP_LABEL_KEY = 'mersaa_last_backup_at';
export const LAST_BACKUP_TS_KEY = 'mersaa_last_backup_ts';
export const FIRST_SEEN_TS_KEY = 'mersaa_first_seen_ts';
export const LOCAL_WARNING_SEEN_KEY = 'mersaa_local_warning_seen';
export const BACKUP_UPDATED_EVENT = 'mersaa-backup-updated';
export const BACKUP_REMINDER_DAYS = 7;

export function markFirstSeenIfMissing(): void {
  try {
    if (!localStorage.getItem(FIRST_SEEN_TS_KEY)) {
      localStorage.setItem(FIRST_SEEN_TS_KEY, String(Date.now()));
    }
  } catch {
    // Ignore storage errors
  }
}

function parseFlexibleTimestamp(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{10,15}$/.test(trimmed)) {
    const num = Number(trimmed);
    return trimmed.length === 10 ? num * 1000 : num;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) return parsed;
  return null;
}

export function getLastBackupLabel(): string | null {
  try {
    return localStorage.getItem(LAST_BACKUP_LABEL_KEY);
  } catch {
    return null;
  }
}

export function getLastBackupTimestampMs(): number | null {
  try {
    const fromTs = parseFlexibleTimestamp(localStorage.getItem(LAST_BACKUP_TS_KEY));
    if (fromTs !== null) return fromTs;
    const fromLabel = parseFlexibleTimestamp(localStorage.getItem(LAST_BACKUP_LABEL_KEY));
    if (fromLabel !== null) return fromLabel;
  } catch {
    // Ignore
  }
  return null;
}

export function getDaysSinceLastBackup(): number | null {
  const lastMs = getLastBackupTimestampMs();
  const now = Date.now();
  if (lastMs !== null) {
    return Math.max(0, Math.floor((now - lastMs) / (24 * 60 * 60 * 1000)));
  }
  try {
    const firstSeen = parseFlexibleTimestamp(localStorage.getItem(FIRST_SEEN_TS_KEY));
    if (firstSeen !== null) {
      return Math.max(0, Math.floor((now - firstSeen) / (24 * 60 * 60 * 1000)));
    }
  } catch {
    // Ignore
  }
  return null;
}

export function recordBackupCompleted(): string {
  const now = new Date();
  const nowLabel = now.toLocaleString('ar-EG');
  try {
    localStorage.setItem(LAST_BACKUP_LABEL_KEY, nowLabel);
    localStorage.setItem(LAST_BACKUP_TS_KEY, String(now.getTime()));
    window.dispatchEvent(new CustomEvent(BACKUP_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
  return nowLabel;
}

export function downloadJsonBackup(snapshot: unknown, filename?: string): string {
  const json = JSON.stringify(snapshot, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || `nashar-backup-${todayDateStr()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return recordBackupCompleted();
}
