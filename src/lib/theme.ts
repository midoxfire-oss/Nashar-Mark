export type ThemePalette = 'harbor' | 'mediterranean' | 'ledger';
export type ThemeMode = 'light' | 'dark';
export type IconStyle = 'duotone' | 'bold' | 'classic';
export type AppFont = 'alexandria' | 'cairo' | 'tajawal' | 'classic';

export interface AppearancePrefs {
  palette: ThemePalette;
  mode: ThemeMode;
  iconStyle: IconStyle;
  font: AppFont;
  sidebarCollapsed: boolean;
}

export const APPEARANCE_STORAGE_KEY = 'mersaa_appearance_v1';
export const APPEARANCE_EVENT = 'mersaa:appearance-changed';

export const DEFAULT_APPEARANCE: AppearancePrefs = {
  palette: 'harbor',
  mode: 'light',
  iconStyle: 'duotone',
  font: 'alexandria',
  sidebarCollapsed: false,
};

export interface ThemePaletteMeta {
  id: ThemePalette;
  label: string;
  description: string;
  sidebar: string;
  canvas: string;
  accent: string;
  accentSoft: string;
  themeColor: string;
}

export const THEME_PALETTES: ThemePaletteMeta[] = [
  {
    id: 'harbor',
    label: 'الميناء الدافئ',
    description: 'أزرق بترولي عميق مع خلفية عاجية دافئة ولمسة نحاسية هادئة',
    sidebar: '#0a2d36',
    canvas: '#f6f5f1',
    accent: '#0f5666',
    accentSoft: '#c89a4b',
    themeColor: '#0a2d36',
  },
  {
    id: 'mediterranean',
    label: 'متوسطي مشرق',
    description: 'قائمة جانبية فاتحة ومشرقة مع درجات أزرق ساحلي نظيفة',
    sidebar: '#ffffff',
    canvas: '#f4f7fb',
    accent: '#1d5fa7',
    accentSoft: '#93c5fd',
    themeColor: '#1d5fa7',
  },
  {
    id: 'ledger',
    label: 'محاسبي هادئ',
    description: 'زمردي مريح للعين مع تظليل خفيف لصفوف الجداول والتقارير',
    sidebar: '#0d2b26',
    canvas: '#f6f8f7',
    accent: '#0f6b58',
    accentSoft: '#73c7b2',
    themeColor: '#0d2b26',
  },
];

export const DARK_THEME_COLOR = '#0b1220';

export const ICON_STYLES: { id: IconStyle; label: string; description: string }[] = [
  { id: 'duotone', label: 'ثنائي اللون', description: 'تعبئة داخلية ناعمة مع خط واضح' },
  { id: 'bold', label: 'عريض وواضح', description: 'خطوط سميكة مثالية للمس ونقطة البيع' },
  { id: 'classic', label: 'كلاسيكي', description: 'الخط الرفيع الافتراضي البسيط' },
];

export const APP_FONTS: { id: AppFont; label: string; sample: string; familyCss: string }[] = [
  {
    id: 'alexandria',
    label: 'Alexandria',
    sample: 'نشار — فواتير واضحة',
    familyCss: "'Alexandria', 'IBM Plex Sans Arabic', system-ui, sans-serif",
  },
  {
    id: 'cairo',
    label: 'Cairo',
    sample: 'نشار — فواتير واضحة',
    familyCss: "'Cairo', 'IBM Plex Sans Arabic', system-ui, sans-serif",
  },
  {
    id: 'tajawal',
    label: 'Tajawal',
    sample: 'نشار — فواتير واضحة',
    familyCss: "'Tajawal', 'IBM Plex Sans Arabic', system-ui, sans-serif",
  },
  {
    id: 'classic',
    label: 'الكلاسيكي',
    sample: 'نشار — فواتير واضحة',
    familyCss: "'Readex Pro', 'IBM Plex Sans Arabic', system-ui, sans-serif",
  },
];

const VALID_PALETTES = new Set<string>(['harbor', 'mediterranean', 'ledger']);
const VALID_MODES = new Set<string>(['light', 'dark']);
const VALID_ICON_STYLES = new Set<string>(['duotone', 'bold', 'classic']);
const VALID_FONTS = new Set<string>(['alexandria', 'cairo', 'tajawal', 'classic']);

export function sanitizeAppearance(raw: unknown): AppearancePrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_APPEARANCE };
  const obj = raw as Record<string, unknown>;
  return {
    palette:
      typeof obj.palette === 'string' && VALID_PALETTES.has(obj.palette)
        ? (obj.palette as ThemePalette)
        : DEFAULT_APPEARANCE.palette,
    mode:
      typeof obj.mode === 'string' && VALID_MODES.has(obj.mode)
        ? (obj.mode as ThemeMode)
        : DEFAULT_APPEARANCE.mode,
    iconStyle:
      typeof obj.iconStyle === 'string' && VALID_ICON_STYLES.has(obj.iconStyle)
        ? (obj.iconStyle as IconStyle)
        : DEFAULT_APPEARANCE.iconStyle,
    font:
      typeof obj.font === 'string' && VALID_FONTS.has(obj.font)
        ? (obj.font as AppFont)
        : DEFAULT_APPEARANCE.font,
    sidebarCollapsed: Boolean(obj.sidebarCollapsed),
  };
}

export function loadAppearance(): AppearancePrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_APPEARANCE };
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    return sanitizeAppearance(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function applyAppearance(prefs: AppearancePrefs): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', prefs.palette);
  root.setAttribute('data-icon-style', prefs.iconStyle);
  root.setAttribute('data-font', prefs.font);
  root.classList.toggle('dark', prefs.mode === 'dark');

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const paletteMeta = THEME_PALETTES.find((p) => p.id === prefs.palette) ?? THEME_PALETTES[0];
    meta.setAttribute('content', prefs.mode === 'dark' ? DARK_THEME_COLOR : paletteMeta.themeColor);
  }
}

export function saveAppearance(partial: Partial<AppearancePrefs>): AppearancePrefs {
  const next = sanitizeAppearance({ ...loadAppearance(), ...partial });
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota/privacy restrictions
    }
    applyAppearance(next);
    window.dispatchEvent(new CustomEvent<AppearancePrefs>(APPEARANCE_EVENT, { detail: next }));
  } else {
    applyAppearance(next);
  }
  return next;
}

export function resetAppearance(): AppearancePrefs {
  return saveAppearance({ ...DEFAULT_APPEARANCE });
}
