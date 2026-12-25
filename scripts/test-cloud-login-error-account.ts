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

const boundary = readFileSync('src/components/ErrorBoundary.tsx', 'utf8');
check('boundary recognises Arabic permission message', boundary.includes('صلاحيات الأمان'));
check('boundary shows account and sign-out',
  boundary.includes('auth.currentUser?.email') && boundary.includes('تسجيل الخروج / اختيار حساب آخر'));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
