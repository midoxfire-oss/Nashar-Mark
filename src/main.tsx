import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { applyAppearance, loadAppearance } from './lib/theme';

applyAppearance(loadAppearance());

declare const __APP_BUILD_ID__: string;

const CURRENT_BUILD_ID = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : '';
const RELOAD_GUARD_KEY = 'mersaa_reloaded_build';

let swRegistration: ServiceWorkerRegistration | undefined;
let lastVersionCheckAt = 0;
let reloadScheduled = false;
let pendingBuildReload = false;

function isLoginPinScreenActive(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.body?.dataset?.pinPromptActive === '1'
  );
}

async function checkForNewBuild(): Promise<void> {
  if (typeof window === 'undefined' || reloadScheduled) return;
  const now = Date.now();
  if (now - lastVersionCheckAt < 15_000) return;
  lastVersionCheckAt = now;

  if (swRegistration) {
    try {
      await swRegistration.update();
    } catch {
      // Ignore offline/transient SW update errors
    }
  }

  if (!import.meta.env.PROD || !CURRENT_BUILD_ID) return;

  try {
    const res = await fetch(`/version.json?t=${now}`, { cache: 'no-store' });
    if (!res.ok) return;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return;

    const data = (await res.json()) as { buildId?: string };
    const remoteBuildId = typeof data?.buildId === 'string' ? data.buildId.trim() : '';
    if (!remoteBuildId || remoteBuildId === CURRENT_BUILD_ID) return;

    let alreadyReloadedFor: string | null = null;
    try {
      alreadyReloadedFor = sessionStorage.getItem(RELOAD_GUARD_KEY);
    } catch {
      // Ignore sessionStorage restrictions
    }
    if (alreadyReloadedFor === remoteBuildId) return;

    if (isLoginPinScreenActive()) {
      pendingBuildReload = true;
      return;
    }

    reloadScheduled = true;
    try {
      sessionStorage.setItem(RELOAD_GUARD_KEY, remoteBuildId);
    } catch {
      // Ignore sessionStorage restrictions
    }

    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister()));
    }
    if ('caches' in window) {
      const cacheKeys = await caches.keys();
      await Promise.all(cacheKeys.map((key) => caches.delete(key)));
    }

    window.location.reload();
  } catch {
    // Offline or network error — stay on local cached version
  }
}

const hadInitialController =
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  Boolean(navigator.serviceWorker.controller);

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    swRegistration = registration;
    if (registration) {
      void registration.update();
    }
    void checkForNewBuild();
  },
  onNeedRefresh() {
    if (isLoginPinScreenActive()) {
      pendingBuildReload = true;
      return;
    }
    void updateSW(true);
  },
});

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // First-ever SW activation (null -> active controller) already loaded
    // the latest build from network; reloading would wipe active UI/PIN state.
    if (!hadInitialController) return;
    if (isLoginPinScreenActive()) {
      pendingBuildReload = true;
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('mersaa:pin-screen-closed', () => {
    if (!pendingBuildReload || reloadScheduled) return;
    pendingBuildReload = false;
    void checkForNewBuild();
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForNewBuild();
    }
  });
  window.addEventListener('focus', () => {
    void checkForNewBuild();
  });
  window.addEventListener('online', () => {
    void checkForNewBuild();
  });
  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkForNewBuild();
    }
  }, 60_000);
}

createRoot(document.getElementById('root')!).render(<App />);

