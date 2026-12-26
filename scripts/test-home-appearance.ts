import assert from 'node:assert';
import { readFileSync } from 'node:fs';

// Persistence: appearance choice survives save -> load (localStorage round trip).
const store = new Map<string, string>();
const attrs = new Map<string, string>();
const classes = new Set<string>();
(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  },
  dispatchEvent: () => true,
};
(globalThis as any).document = {
  documentElement: {
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) },
  },
  querySelector: () => null,
};
const { saveAppearance, loadAppearance, sanitizeAppearance } = await import('../src/lib/theme');
saveAppearance({ palette: 'ledger', mode: 'dark' });
assert.equal(loadAppearance().palette, 'ledger', 'palette choice must persist');
assert.equal(loadAppearance().mode, 'dark', 'mode choice must persist');
assert.equal(attrs.get('data-theme'), 'ledger', 'saved palette must apply to <html>');
assert(classes.has('dark'), 'saved dark mode must apply');
assert.equal(sanitizeAppearance({ palette: 'bogus' }).palette, 'harbor', 'unknown palette falls back');

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/components/SettingsModal.tsx', import.meta.url), 'utf8');

// Every palette (and dark) defines a distinct, non-white home background + chips.
const homeBgs = [...css.matchAll(/--home-bg:\s*([^;]+);/g)].map((m) => m[1]);
assert(homeBgs.length >= 6, 'each palette + dark needs --home-bg');
assert.equal(new Set(homeBgs).size, homeBgs.length, 'home backgrounds must differ per theme');
for (const bg of homeBgs) assert(!/#ffffff|#fff\b/i.test(bg), 'home background must not be white');
for (const theme of ['harbor', 'mediterranean', 'ledger']) {
  assert(css.includes(`html[data-theme="${theme}"]`), `palette ${theme} missing`);
}
assert((css.match(/--home-chip-\d-fg:/g) ?? []).length >= 18, 'icon chip colors per palette');
assert(css.includes('.home-hero') && css.includes('.home-tile') && css.includes('.home-chip'));
assert(css.includes('.home-grid > :nth-child(6n+6) .home-chip'), 'chips cycle theme colors');

// Home grid uses themed surfaces + big Marsaa watermark, no fixed pastel palette.
assert(app.includes('home-hero'), 'home section must use themed background');
assert(app.includes('home-watermark') && app.includes('variant="mark"'), 'Marsaa watermark behind icons');
assert(app.includes('pointer-events-none'), 'watermark must not block taps');
assert(app.includes('home-tile') && app.includes('home-chip'), 'tiles/chips must be themed');
assert(!app.includes('bg-teal-50 text-teal-700'), 'fixed pastel icon palette must be gone');
assert(!app.includes('bg-[var(--app-surface)] border border-[var(--app-border)] px-3 py-6'), 'white tile surface must be gone');

// Settings choices write through the persisted appearance store.
assert(settings.includes("updateAppearance({ palette: p.id, mode: 'light' })"), 'settings palette choice');
assert(settings.includes("updateAppearance({ mode: 'dark' })"), 'settings dark choice');

// ArkWeb regression: blurred translucent tiles repainted as white bands, white labels invisible.
assert(!/\.home-tile \{[^}]*backdrop-filter/s.test(css), 'home tiles must not use backdrop-filter');
const tileBgs=[...css.matchAll(/--home-tile-bg:\s*([^;]+);/g)].map(m=>m[1]);
assert(tileBgs.length>=4 && tileBgs.every(v=>/^#[0-9a-f]{6}$/i.test(v)), 'home tiles must be opaque in every theme');
assert(app.includes('min-h-[calc(100dvh-8rem)]') && app.includes('-mx-4 -mb-10'), 'themed home background must fill mobile page through scroll');
assert(app.includes('home-watermark pointer-events-none fixed inset-0'), 'watermark stays behind tiles while scrolling');
assert(app.includes('fixed inset-0 z-[100] lg:hidden'), 'mobile drawer must paint above home grid');
assert(app.includes('relative z-[101] w-64 max-w-[85vw]'), 'drawer panel must be opaque layer above grid');

console.log('test-home-appearance: all passed');
