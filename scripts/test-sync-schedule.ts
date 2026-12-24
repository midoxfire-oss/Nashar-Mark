import { readFileSync } from 'node:fs';
import {
  isSyncConfirmationDue,
  parseSyncIntervalMode,
  storageWarningAr,
} from '../src/lib/syncSchedule';
let pass = 0;
const ok = (n: string, c: boolean) => { console.log(c ? 'PASS' : 'FAIL', n); if (c) pass++; else process.exitCode = 1; };
const H = 3600_000;
const now = new Date('2026-12-19T15:00:00').getTime();
ok('realtime never periodic (subscriptions confirm)', !isSyncConfirmationDue('realtime', null, now));
ok('hourly due after 1h, not before', isSyncConfirmationDue('hourly', now - H, now) && !isSyncConfirmationDue('hourly', now - H + 1, now));
ok('12h due after 12h, not before', isSyncConfirmationDue('12h', now - 12 * H, now) && !isSyncConfirmationDue('12h', now - 11 * H, now));
ok('never synced = due', isSyncConfirmationDue('hourly', null, now));
const beforeNight = new Date('2026-12-19T22:00:00').getTime();
const afterNight = new Date('2026-12-19T23:30:00').getTime();
ok('nightly not due before 23:00 if synced today', !isSyncConfirmationDue('nightly', new Date('2026-12-19T10:00:00').getTime(), beforeNight));
ok('nightly due after 23:00, and catch-up next morning', isSyncConfirmationDue('nightly', new Date('2026-12-19T10:00:00').getTime(), afterNight)
  && isSyncConfirmationDue('nightly', new Date('2026-12-18T10:00:00').getTime(), now)
  && !isSyncConfirmationDue('nightly', afterNight, new Date('2026-12-20T09:00:00').getTime()));
ok('invalid mode -> realtime', parseSyncIntervalMode('junk') === 'realtime' && parseSyncIntervalMode('nightly') === 'nightly');
ok('storage warning thresholds + guidance, no block', storageWarningAr(12.4, true) === null
  && (storageWarningAr(60, false) || '').includes('المزامنة السحابية')
  && (storageWarningAr(90, true) || '').includes('لن يتوقف إصدار الفواتير')
  && (storageWarningAr(90, false) || '').includes('لا حاجة لشراء'));
const read = (p: string) => readFileSync(p, 'utf8');
ok('explicit-only sync + advisory scheduled timer + persisted setting',
  read('src/lib/syncState.ts').includes('autoSyncEnabled: false')
  && read('src/lib/syncState.ts').includes('isSyncConfirmationDue(state.syncIntervalMode')
  && read('src/lib/syncState.ts').includes('mersaa_sync_interval'));
ok('cache capped, GC synced-only (no clearPersistence)',
  read('src/lib/firebase.ts').includes('cacheSizeBytes: 50 * 1024 * 1024')
  && !read('src/lib/firebase.ts').includes('clearPersistence'));
ok('UI selector + storage banner wired',
  read('src/components/OfflineIndicator.tsx').includes('فترة تأكيد المزامنة')
  && read('src/components/views/StorageAndClosingView.tsx').includes('storageWarningAr(breakdown'));
console.log(`${pass} PASS`);
