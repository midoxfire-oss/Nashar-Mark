import { initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  type UserCredential,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentSingleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentSingleTabManager({ forceOwnership: true }),
          // Keep local storage light: Firestore GC evicts already-synced
          // cached docs above this size; pending unsynced writes are kept.
          cacheSizeBytes: 50 * 1024 * 1024,
        }),
      },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

/**
 * The Marsaa Android wrapper (WebView) cannot host Firebase's popup flow:
 * window.open replaces the app page with the blank auth handler and the
 * opener postMessage never arrives (white screen on cloud linking).
 * Inside the wrapper use the redirect flow instead; the auth-state
 * listener picks the session up when Google returns to the app origin.
 */
export function isMarsaaAndroidWrapper(): boolean {
  return typeof navigator !== 'undefined' && /MarsaaAndroid\//.test(navigator.userAgent);
}

export async function signInWithGoogle(): Promise<UserCredential | null> {
  // Always offer the account chooser: without it Google silently reuses the
  // existing browser session, so "sign in with the second account" opened
  // the first account's shop (or its permission error) with no way to tell.
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  if (isMarsaaAndroidWrapper()) {
    await signInWithRedirect(auth, googleProvider);
    return null; // page navigates away; result arrives via auth state
  }
  return signInWithPopup(auth, googleProvider);
}

/** Surface (and clear) any pending redirect sign-in result on startup. */
export function completeGoogleRedirectSignIn(): void {
  void getRedirectResult(auth).catch(() => {
    // Errors leave the user signed out on the sign-in screen, where the
    // Google button can be retried; nothing else to recover here.
  });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface RedactedFirestoreDiagnostic {
  op: OperationType;
  col: string;
  code: string;
}

export function extractRedactedFirestoreDiagnostic(
  error: unknown,
  op: OperationType,
  path: string | null,
): RedactedFirestoreDiagnostic {
  const rawCode = (error as { code?: unknown } | null)?.code;
  const code = typeof rawCode === 'string' && rawCode.trim()
    ? rawCode.trim().slice(0, 64)
    : error instanceof Error && error.message.includes('Missing or insufficient permissions')
      ? 'permission-denied'
      : 'unknown';
  const segments = (path || '').split('/').filter(Boolean);
  // Keep collection names only (even indices in Firestore paths); never log document IDs.
  const col = segments.length >= 2
    ? segments.filter((_, idx) => idx % 2 === 0).join('/')
    : segments[0] || 'root';
  return { op, col, code };
}

export function arabicFirestoreMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string } | null)?.code || '';
  if (code.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
    return 'تعذر الحفظ بسبب صلاحيات الأمان. تأكد أنك مسجل الدخول بنفس حساب Google صاحب المحل، ثم حاول مرة أخرى.';
  }
  if (code.includes('unavailable') || raw.includes('offline') || raw.includes('network')) {
    return 'تعذر الاتصال بقاعدة البيانات. تحقق من الإنترنت ثم حاول مرة أخرى.';
  }
  if (code.includes('not-found')) {
    return 'السجل المطلوب غير موجود. حدّث الصفحة ثم حاول مرة أخرى.';
  }
  if (code.includes('resource-exhausted') || raw.includes('Quota exceeded')) {
    return 'تم تجاوز حصة استخدام قاعدة البيانات حالياً. حاول مرة أخرى لاحقاً، وإذا استمر الخطأ تواصل مع الدعم.';
  }
  if (code.includes('unauthenticated')) {
    return 'انتهت جلسة تسجيل الدخول. سجل الدخول بحساب Google صاحب المحل ثم حاول مرة أخرى.';
  }
  return 'تعذر إكمال العملية. حاول مرة أخرى، وإذا تكرر الخطأ أعد تحميل الصفحة.';
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const diag = extractRedactedFirestoreDiagnostic(error, operationType, path);
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  // Full diagnostics stay in the console only: the thrown message is shown
  // to shop users and must never leak raw JSON, auth info, or paths.
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  console.warn('[firestore-diag]', JSON.stringify(diag));
  throw new Error(arabicFirestoreMessage(error));
}

function isLocalOnlyPreference(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('mersaa_local_offline_mode') === '1';
  } catch {
    return false;
  }
}

async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }
  if (isLocalOnlyPreference()) {
    return;
  }
  try {
    await auth.authStateReady();
    if (!auth.currentUser || isLocalOnlyPreference()) {
      return;
    }
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const code = (error as { code?: string } | null)?.code || '';
    const msg = error instanceof Error ? error.message : String(error);
    if (
      code === 'unavailable' ||
      code === 'failed-precondition' ||
      msg.includes('the client is offline')
    ) {
      console.warn('Working offline with local Firestore cache.');
    }
  }
}

void testConnection();
