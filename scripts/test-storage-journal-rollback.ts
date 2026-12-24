// Rollback-before-PIN diagnosis: journal distinguishes app overwrite
// (close-save journaled, startup hash differs) from browser/profile
// snapshot restore (journal itself lacks the close-save).
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const { journalStorage, journalStartupSnapshot, readStorageJournal, hashString } =
  await import('../src/lib/storageJournal.ts');

let pass = 0, fail = 0;
const check = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };

// Session: shift open -> sale+close saves
store.set('mersaa_restaurant_db_v1', '{"shifts":[{"status":"open"}]}');
journalStorage('save', 'mersaa_restaurant_db_v1', store.get('mersaa_restaurant_db_v1')!);
store.set('mersaa_restaurant_db_v1', '{"shifts":[{"status":"closed","counted":275}]}');
journalStorage('save', 'mersaa_restaurant_db_v1', store.get('mersaa_restaurant_db_v1')!);
const closedHash = hashString(store.get('mersaa_restaurant_db_v1')!);

// Case A: browser restores old snapshot incl. journal -> close-save absent
const snapshotA = new Map(store);
snapshotA.set('mersaa_restaurant_db_v1', '{"shifts":[{"status":"open"}]}');
snapshotA.set('mersaa_storage_journal_v1', JSON.stringify(readStorageJournal().slice(0, 1)));
store.clear(); snapshotA.forEach((v, k) => store.set(k, v));
journalStartupSnapshot(['mersaa_restaurant_db_v1']);
let j = readStorageJournal();
check('A: journal lacks close-save => profile/browser rollback',
  !j.some((e) => e.event === 'save' && e.hash === closedHash));

// Case B: journal intact, data old at startup => app/startup overwrite
store.clear();
store.set('mersaa_restaurant_db_v1', '{"shifts":[{"status":"open"}]}');
store.set('mersaa_storage_journal_v1', JSON.stringify([
  { t: 1, event: 'save', key: 'mersaa_restaurant_db_v1', len: 40, hash: closedHash },
]));
journalStartupSnapshot(['mersaa_restaurant_db_v1']);
j = readStorageJournal();
const startup = j[j.length - 1];
check('B: close-save journaled but startup hash differs => overwrite after save',
  j.some((e) => e.event === 'save' && e.hash === closedHash) && startup.hash !== closedHash);

// Case C: healthy restart, hashes match
store.set('mersaa_restaurant_db_v1', '{"shifts":[{"status":"closed","counted":275}]}');
journalStartupSnapshot(['mersaa_restaurant_db_v1']);
j = readStorageJournal();
check('C: startup hash equals closed hash => persisted', j[j.length - 1].hash === closedHash);

console.log(`${pass}/${pass + fail}`);
if (fail) process.exit(1);
