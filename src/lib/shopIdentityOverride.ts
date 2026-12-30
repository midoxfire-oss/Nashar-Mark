// Device-first shop identity (name/logo/phone/address/footer message): published Firestore rules may
// predate logoUrl and reject the cloud write, which made a saved name/logo
// vanish on reopen and never reach the printed invoice. Keep the latest
// identity on this device and merge it over the cloud profile until the cloud accepts
// that exact field (only then is it cleared).
import { sanitizeInvoiceFooterMessage, sanitizeShopLogoUrl, type ShopProfile } from '../types/shop';

export interface ShopIdentityOverride {
  shopName?: string;
  logoUrl?: string;
  phone?: string;
  address?: string;
  invoiceFooterMessage?: string;
  supportPhone?: string;
  savedAt: number;
  /** Per-field local save time (ms). */
  fieldSavedAt?: Partial<Record<IdentityField, number>>;
  /** Last server value seen per field, to detect a newer server edit. */
  seenServer?: Partial<Record<IdentityField, { value: string | null; updatedAtMs: number }>>;
}

export type IdentityField = 'shopName' | 'logoUrl' | 'phone' | 'address' | 'invoiceFooterMessage' | 'supportPhone';
const IDENTITY_FIELDS: IdentityField[] = ['shopName', 'logoUrl', 'phone', 'address', 'invoiceFooterMessage', 'supportPhone'];

const keyFor = (uid: string) => `marsaa-shop-identity:${uid}`;

export function saveShopIdentityOverride(
  uid: string,
  patch: { shopName?: string; logoUrl?: string; phone?: string; address?: string; invoiceFooterMessage?: string; supportPhone?: string },
  // Server values seen just before this edit: baseline so a later doc
  // updatedAt bump (own main save / unrelated settings) is not mistaken
  // for a newer server edit of this field.
  baseline?: Partial<Record<IdentityField, string | null>>,
): void {
  try {
    const prev = readShopIdentityOverride(uid);
    const next: ShopIdentityOverride = {
      ...prev,
      ...(patch.shopName !== undefined ? { shopName: patch.shopName } : {}),
      ...(patch.logoUrl !== undefined ? { logoUrl: sanitizeShopLogoUrl(patch.logoUrl) } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone.slice(0, 30) } : {}),
      ...(patch.address !== undefined ? { address: patch.address.slice(0, 150) } : {}),
      ...(patch.invoiceFooterMessage !== undefined ? { invoiceFooterMessage: sanitizeInvoiceFooterMessage(patch.invoiceFooterMessage) } : {}),
      ...(patch.supportPhone !== undefined ? { supportPhone: patch.supportPhone.slice(0, 30) } : {}),
      savedAt: Date.now(),
      fieldSavedAt: {
        ...(prev?.fieldSavedAt || {}),
        ...Object.fromEntries(
          IDENTITY_FIELDS.filter((k) => patch[k] !== undefined).map((k) => [k, Date.now()]),
        ),
      },
      seenServer: {
        ...(prev?.seenServer || {}),
        ...Object.fromEntries(
          IDENTITY_FIELDS.filter((k) => patch[k] !== undefined && baseline?.[k] !== undefined)
            .map((k) => [k, { value: baseline![k]!, updatedAtMs: Date.now() }]),
        ),
      },
    };
    localStorage.setItem(keyFor(uid), JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('marsaa-shop-identity', { detail: uid }));
  } catch {
    // Storage full/blocked: cloud save remains the source of truth.
  }
}

export function readShopIdentityOverride(uid: string): ShopIdentityOverride | null {
  try {
    const raw = localStorage.getItem(keyFor(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ShopIdentityOverride;
    if (!parsed || typeof parsed.savedAt !== 'number') return null;
    return {
      ...(typeof parsed.shopName === 'string' && parsed.shopName ? { shopName: parsed.shopName } : {}),
      ...(parsed.logoUrl !== undefined ? { logoUrl: sanitizeShopLogoUrl(parsed.logoUrl) } : {}),
      ...(typeof parsed.phone === 'string' ? { phone: parsed.phone.slice(0, 30) } : {}),
      ...(typeof parsed.address === 'string' ? { address: parsed.address.slice(0, 150) } : {}),
      ...(typeof parsed.invoiceFooterMessage === 'string' ? { invoiceFooterMessage: sanitizeInvoiceFooterMessage(parsed.invoiceFooterMessage) } : {}),
      ...(typeof parsed.supportPhone === 'string' ? { supportPhone: parsed.supportPhone.slice(0, 30) } : {}),
      savedAt: parsed.savedAt,
      ...(parsed.fieldSavedAt ? { fieldSavedAt: parsed.fieldSavedAt } : {}),
      ...(parsed.seenServer ? { seenServer: parsed.seenServer } : {}),
    };
  } catch {
    return null;
  }
}

export function clearShopIdentityOverride(uid: string): void {
  try {
    localStorage.removeItem(keyFor(uid));
  } catch {
    // ignore
  }
}

export type ShopIdentityFields = Partial<
  Pick<ShopIdentityOverride, 'shopName' | 'logoUrl' | 'phone' | 'address' | 'invoiceFooterMessage' | 'supportPhone'>
>;

/**
 * Clear ONLY the identity fields the cloud just accepted, and only if
 * the stored override still holds that exact value (a newer edit made
 * while the save was in flight must survive). An unrelated settings
 * save must never wipe a logo/footer the cloud previously rejected.
 */
export function clearShopIdentityOverrideFields(uid: string, accepted: ShopIdentityFields): void {
  try {
    const current = readShopIdentityOverride(uid);
    if (!current) return;
    const next: ShopIdentityOverride = { ...current };
    let changed = false;
    (Object.keys(accepted) as (keyof ShopIdentityFields)[]).forEach((k) => {
      if (accepted[k] !== undefined && next[k] === accepted[k]) {
        delete next[k];
        changed = true;
      }
    });
    if (!changed) return;
    const { savedAt: _savedAt, fieldSavedAt: _f, seenServer: _s, ...fields } = next;
    if (Object.keys(fields).length === 0) localStorage.removeItem(keyFor(uid));
    else localStorage.setItem(keyFor(uid), JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function mergeShopIdentityOverride(
  uid: string,
  shop: ShopProfile | null,
): ShopProfile | null {
  if (!shop) return shop;
  const override = readShopIdentityOverride(uid);
  if (!override) return shop;
  const serverUpdatedMs = (() => {
    const u = (shop as { updatedAt?: { toMillis?: () => number } }).updatedAt;
    try { return typeof u?.toMillis === 'function' ? u.toMillis() : 0; } catch { return 0; }
  })();
  const accepted: ShopIdentityFields = {};
  const superseded: ShopIdentityFields = {};
  const seenServer = { ...(override.seenServer || {}) };
  let seenChanged = false;
  for (const k of IDENTITY_FIELDS) {
    const local = override[k];
    if (local === undefined || (k === 'shopName' && !local)) continue;
    const rawServer = (shop as unknown as Record<string, unknown>)[k];
    // Explicit '' (field cleared on server) is a real value; a missing
    // field is not. Conflating them let a pending local footer overwrite
    // a newer server-side clear.
    const serverPresent = typeof rawServer === 'string';
    const server = serverPresent ? rawServer : '';
    if (serverPresent && server === local) { accepted[k] = local; continue; }
    const seen = seenServer[k];
    const localSavedMs = override.fieldSavedAt?.[k] || override.savedAt;
    if (serverUpdatedMs > localSavedMs && serverPresent && (k !== 'shopName' || server) && (!seen || seen.value !== server)) {
      // Server doc is newer than our pending local edit and holds a
      // different value (explicit empty counts) — even on first sighting (no baseline
      // was ever recorded): newest wins, drop the stale local field
      // instead of overwriting the newer server value.
      superseded[k] = local;
    } else if (!seen || seen.value !== (serverPresent ? server : null)) {
      // First sighting (or an older server change): remember it so a
      // later server edit can be recognised; keep the local value,
      // since an unrelated settings save also bumps shop.updatedAt.
      seenServer[k] = { value: serverPresent ? server : null, updatedAtMs: serverUpdatedMs };
      seenChanged = true;
    }
  }
  const drop = { ...accepted, ...superseded };
  if (Object.keys(drop).length > 0) clearShopIdentityOverrideFields(uid, drop);
  const remaining = readShopIdentityOverride(uid);
  if (remaining && seenChanged) {
    try {
      localStorage.setItem(keyFor(uid), JSON.stringify({ ...remaining, seenServer }));
    } catch { /* ignore */ }
  }
  if (!remaining) return shop;
  return {
    ...shop,
    ...(remaining.shopName ? { shopName: remaining.shopName } : {}),
    ...(remaining.logoUrl !== undefined ? { logoUrl: remaining.logoUrl } : {}),
    ...(remaining.phone !== undefined ? { phone: remaining.phone } : {}),
    ...(remaining.address !== undefined ? { address: remaining.address } : {}),
    ...(remaining.invoiceFooterMessage !== undefined ? { invoiceFooterMessage: remaining.invoiceFooterMessage } : {}),
    ...(remaining.supportPhone !== undefined ? { supportPhone: remaining.supportPhone } : {}),
  };
}
