// Regression: cloud login with a second account silently reused the
// existing Google session, then a data-load failure dead-ended on a
// generic error screen with no account shown and no sign-out.
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

const firebase = readFileSync('src/lib/firebase.ts', 'utf8');
check('google sign-in always offers account chooser',
  /signInWithGoogle[\s\S]*?prompt: 'select_account'/.test(firebase));

const app = readFileSync('src/App.tsx', 'utf8');
check('fatal load error not thrown to generic boundary', !/throw fatalError/.test(app));
check('fatal screen shows signed-in account', /fatalError[\s\S]*?user\?\.email/.test(app));
check('fatal screen offers retry', app.includes('إعادة المحاولة') && app.includes('setWorkspaceReloadNonce'));
check('fatal screen offers sign out / choose account',
  app.includes('تسجيل الخروج / اختيار حساب آخر') && /signOut\(auth\)/.test(app));
check('missing-shop screen shows account', /cloudShopMissing[\s\S]*?user\?\.email/.test(app));

// Regression: the no-shop/read-only sign-out button routed through
// handleExitWorkspace, whose sync flush always fails in read-only mode
// (and can fail for a wrong account with no shop), silently aborting
// the sign-out with a toast these screens never render.
const handler = app.slice(app.indexOf('async function handleSignOutChooseAccount'),
  app.indexOf('async function handleFactoryReset'));
check('sign-out/chooser handler exists', handler.length > 0);
check('handler signs out before opening chooser',
  handler.indexOf('await signOut(auth)') > -1 &&
  handler.indexOf('await signOut(auth)') < handler.indexOf('await signInWithGoogle()'));
check('handler never sync-flushes (nothing of wrong account to flush)',
  !handler.includes('triggerSyncNow'));
check('handler clears no-shop/error/local state',
  handler.includes('setCloudShopMissing(false)') && handler.includes('setFatalError(null)') &&
  handler.includes('setLocalMode(false)'));
const noShop = app.slice(app.indexOf('if (cloudShopMissing'), app.indexOf('if (!uid || !shop)'));
check('no-shop button uses sign-out/chooser, not exit-workspace',
  noShop.includes('handleSignOutChooseAccount') && !noShop.includes('handleExitWorkspace') &&
  noShop.includes('تسجيل الخروج / اختيار حساب آخر'));
const fatal = app.slice(app.indexOf('if (fatalError)'), app.indexOf('branchResolutionReady) ||'));
check('fatal screen button uses sign-out/chooser', fatal.includes('handleSignOutChooseAccount'));
check('exit-workspace skips sync flush in read-only mode',
  /if \(user && !localMode && !isReadOnlyLicense\) \{\s*\n\s*const res = await triggerSyncNow/.test(app));

const boundary = readFileSync('src/components/ErrorBoundary.tsx', 'utf8');
check('boundary recognises Arabic permission message', boundary.includes('صلاحيات الأمان'));
check('boundary shows account and sign-out',
  boundary.includes('auth.currentUser?.email') && boundary.includes('تسجيل الخروج / اختيار حساب آخر'));

// Quota wording must stay generic: resource-exhausted is not
// necessarily the daily free-tier limit.
check('quota message does not assume daily free limit',
  !firebase.includes('الحد اليومي') && !boundary.includes('الحد اليومي') &&
  !boundary.includes('المجاني') && firebase.includes('حصة استخدام قاعدة البيانات') &&
  boundary.includes('حصة استخدام قاعدة البيانات'));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
