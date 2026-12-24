// Run: npx tsx scripts/test-exit-flush-persistence.ts
// Guards the Q24F/Q25F revert: session writes (closed shift, invoice,
// stock, counter) showed locally, then full exit + PIN re-entry reverted
// them. Exit must flush pending cloud writes first, and a late offline
// rejection must surface instead of vanishing.
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };
const app = readFileSync('src/App.tsx', 'utf8');
const shop = readFileSync('src/services/shopService.ts', 'utf8');
const exit = app.slice(app.indexOf('async function handleExitWorkspace'), app.indexOf('async function handleFactoryReset'));
ok('exit flushes pending writes before signOut', exit.indexOf('await triggerSyncNow()') > -1 && exit.indexOf('await triggerSyncNow()') < exit.indexOf('signOut(auth)'));
ok('exit blocked when flush fails', exit.includes('if (!res.ok)') && exit.includes('الخروج اتوقف'));
ok('local exit unchanged (no cloud flush)', exit.includes('if (user && !localMode)'));
ok('offline late rejection surfaces sync error', shop.includes('markSyncError(') && shop.includes('اترفضت من السحابة'));
ok('online commit still awaited (PR46)', shop.includes('await writePromise;'));
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
