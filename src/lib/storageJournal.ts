// Diagnostic journal for the closed-shift rollback investigation.
// Records a hash of each local DB key on every save and once at app
// startup (before PIN). Comparing entries distinguishes the two suspects:
// - journal contains the close-save but startup hash differs => the app
//   overwrote newer data during startup.
// - journal itself lacks the close-save => the browser/profile restored
//   an older localStorage snapshot (app code never saw the newer data).
export const STORAGE_JOURNAL_KEY = 'mersaa_storage_journal_v1';
const MAX_ENTRIES = 40;

export interface StorageJournalEntry {
  t: number;
  event: string;
  key: string;
  len: number;
  hash: string;
}

export function hashString(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16)}-${h2.toString(16)}`;
}

export function readStorageJournal(): StorageJournalEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_JOURNAL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function journalStorage(event: string, key: string, raw: string | null): void {
  try {
    const entries = readStorageJournal();
    entries.push({
      t: Date.now(),
      event,
      key,
      len: raw ? raw.length : 0,
      hash: raw ? hashString(raw) : 'absent',
    });
    localStorage.setItem(STORAGE_JOURNAL_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    // Diagnostics must never break saving.
  }
}

export function journalStartupSnapshot(keys: string[]): void {
  for (const key of keys) {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      raw = null;
    }
    journalStorage('startup', key, raw);
  }
}
