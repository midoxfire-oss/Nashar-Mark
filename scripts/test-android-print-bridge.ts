import assert from 'node:assert/strict';
import fs from 'node:fs';

// APK print (batch D): hidden-iframe win.print() is a no-op in Android
// WebView; the standalone document must go to MarsaaAndroid.printHtml.
const src = fs.readFileSync('src/lib/printReport.ts', 'utf8');
let passed = 0;
function check(name: string, ok: boolean) {
  assert.ok(ok, name);
  passed += 1;
  console.log(`ok - ${name}`);
}

check('bridge printHtml used with standalone html',
  src.includes('bridge.printHtml(') &&
  src.includes('buildStandalonePrintableHtml(source, options, false)'));
check('bridge route runs before iframe creation',
  src.indexOf('bridge.printHtml(') < src.indexOf("document.createElement('iframe')"));
check('old wrapper without printHtml falls back, not silent iframe print',
  src.includes('/MarsaaAndroid\\//.test(navigator.userAgent)') &&
  src.includes("onPrintFallbackNeeded?.('blocked')"));
check('browser iframe path kept for non-wrapper',
  src.includes('win.print();'));
console.log(`${passed} passed`);
