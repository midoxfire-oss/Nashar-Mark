// Silent local-save regression: quota failure must throw Arabic, never swallow.
import { readFileSync } from 'node:fs';
import { storageWarningAr } from '../src/lib/syncSchedule';

let pass = 0;
const ok = (cond: boolean, name: string) => {
  if (!cond) throw new Error(`FAIL ${name}`);
  pass++;
  console.log(`PASS ${name}`);
};

for (const [file, fn] of [
  ['src/services/localOfflineStore.ts', 'saveState'],
  ['src/services/restaurantService.ts', 'saveRestState'],
  ['src/services/branchService.ts', 'writeLocalBranches'],
] as const) {
  const src = readFileSync(file, 'utf8');
  const start = src.indexOf(`function ${fn}`);
  const body = src.slice(start, src.indexOf('\n}\n', start));
  ok(body.includes('throw new Error') && /تعذّر حفظ/.test(body), `${fn} throws Arabic on quota failure`);
  ok(!/Ignore storage/.test(body), `${fn} does not swallow storage error`);
}

// Early warning thresholds (local mode)
ok(storageWarningAr(59, false) === null, 'no warning below 60%');
ok(!!storageWarningAr(60, false)?.includes('المحلي فقط'), 'warning at 60% local');
ok(!!storageWarningAr(85, false)?.includes('قربت تمتلئ'), 'strong warning at 85% local');
ok(!!storageWarningAr(85, true)?.includes('متزامنة سحابياً'), 'cloud wording differs');

// Global banner wired in local mode
const ind = readFileSync('src/components/OfflineIndicator.tsx', 'utf8');
ok(ind.includes('localStorageUsagePercent') && ind.includes('storageWarningAr(localUsage, false)'), 'global local-mode banner wired');

console.log(`ALL PASS (${pass})`);
