// Regression: cloud linking inside the Android WebView wrapper showed a
// blank white screen because Firebase popup auth replaced the app page.
// The wrapper must use redirect sign-in; popup stays browser-only.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

const firebase = readFileSync('src/lib/firebase.ts', 'utf8');
check('wrapper detected by UA token', /MarsaaAndroid\\\//.test(firebase));
check('wrapper uses redirect', /isMarsaaAndroidWrapper\(\)\) \{\s*await signInWithRedirect/.test(firebase));
check('browser keeps popup', /return signInWithPopup/.test(firebase));
check('redirect result completed on startup', /getRedirectResult/.test(firebase));

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const offenders = walk('src').filter((p) => p !== 'src/lib/firebase.ts')
  .filter((p) => /signInWithPopup/.test(readFileSync(p, 'utf8')));
check('no direct popup sign-in outside firebase.ts', offenders.length === 0);
if (offenders.length) console.log('  offenders:', offenders.join(', '));

const app = readFileSync('src/App.tsx', 'utf8');
check('App completes redirect sign-in', /completeGoogleRedirectSignIn\(\)/.test(app));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
