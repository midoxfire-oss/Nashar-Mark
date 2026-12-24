import { useCallback, useEffect, useState } from 'react';
import {
  APPEARANCE_EVENT,
  APPEARANCE_STORAGE_KEY,
  applyAppearance,
  loadAppearance,
  resetAppearance,
  saveAppearance,
  type AppearancePrefs,
} from '../lib/theme';

export function useAppearance() {
  const [appearance, setAppearance] = useState<AppearancePrefs>(() => loadAppearance());

  useEffect(() => {
    applyAppearance(appearance);
  }, [appearance]);

  useEffect(() => {
    function handleCustom(e: Event) {
      const detail = (e as CustomEvent<AppearancePrefs>).detail;
      if (detail) {
        setAppearance(detail);
      } else {
        setAppearance(loadAppearance());
      }
    }
    function handleStorage(e: StorageEvent) {
      if (e.key === APPEARANCE_STORAGE_KEY) {
        setAppearance(loadAppearance());
      }
    }
    window.addEventListener(APPEARANCE_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(APPEARANCE_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const updateAppearance = useCallback((partial: Partial<AppearancePrefs>) => {
    const next = saveAppearance(partial);
    setAppearance(next);
  }, []);

  const reset = useCallback(() => {
    const next = resetAppearance();
    setAppearance(next);
  }, []);

  return { appearance, updateAppearance, resetAppearance: reset };
}
