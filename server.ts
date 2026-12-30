import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type PresetKey =
  | 'tilapia_nile'
  | 'sea_bream_mullet'
  | 'salmon_steak'
  | 'shrimp_crustaceans'
  | 'calamari_fillet'
  | 'cooked_seafood'
  | 'beef_meat'
  | 'fresh_poultry'
  | 'mixed_grill'
  | 'roasted_chicken'
  | 'sides_salads';

type BusinessTypeKey = 'seafood' | 'meat' | 'poultry' | 'grills' | 'general' | 'cafe';
const VALID_BUSINESS_TYPES: BusinessTypeKey[] = [
  'seafood',
  'meat',
  'poultry',
  'grills',
  'general',
  'cafe',
];

const PRESET_MAP: Record<PresetKey, { url: string; label: string }> = {
  tilapia_nile: {
    url: '/src/assets/images/item_tilapia_nile_1797003829829.jpg',
    label: 'بلطي وأسماك نيلية طازجة',
  },
  sea_bream_mullet: {
    url: '/src/assets/images/item_sea_bream_mullet_1797003830375.jpg',
    label: 'بوري ودنيس وأسماك بحرية',
  },
  salmon_steak: {
    url: '/src/assets/images/item_salmon_steak_1797003830046.jpg',
    label: 'سلمون وماكريل وتونة',
  },
  shrimp_crustaceans: {
    url: '/src/assets/images/item_shrimp_crustaceans_1797003830802.jpg',
    label: 'جمبري وكابوريا وقشريات',
  },
  calamari_fillet: {
    url: '/src/assets/images/item_calamari_fillet_1797003830352.jpg',
    label: 'فيليه وسبيط وكاليماري',
  },
  cooked_seafood: {
    url: '/src/assets/images/item_cooked_seafood_1797003830732.jpg',
    label: 'وجبات ومشويات بحرية جاهزة',
  },
  beef_meat: {
    url: '/src/assets/images/item_beef_meat.jpg',
    label: 'لحوم طازجة وستيك',
  },
  fresh_poultry: {
    url: '/src/assets/images/item_fresh_poultry.jpg',
    label: 'دواجن وبانيه طازج',
  },
  mixed_grill: {
    url: '/src/assets/images/item_mixed_grill.jpg',
    label: 'مشويات وكباب وكفتة',
  },
  roasted_chicken: {
    url: '/src/assets/images/item_roasted_chicken.jpg',
    label: 'فراخ مشوية وشيش طاووق',
  },
  sides_salads: {
    url: '/src/assets/images/item_sides_salads.jpg',
    label: 'سلطات وأرز ومقبلات',
  },
};

const VALID_PRESET_KEYS: PresetKey[] = [
  'tilapia_nile',
  'sea_bream_mullet',
  'salmon_steak',
  'shrimp_crustaceans',
  'calamari_fillet',
  'cooked_seafood',
  'beef_meat',
  'fresh_poultry',
  'mixed_grill',
  'roasted_chicken',
  'sides_salads',
];

const FALLBACK_PRESET_BY_BUSINESS: Record<BusinessTypeKey, PresetKey> = {
  seafood: 'sea_bream_mullet',
  meat: 'beef_meat',
  poultry: 'fresh_poultry',
  grills: 'mixed_grill',
  general: 'mixed_grill',
  cafe: 'sides_salads',
};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedAudioAiKey = '';
let cachedAudioAiClient: GoogleGenAI | null = null;
function getAudioGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedAudioAiClient || cachedAudioAiKey !== apiKey) {
    cachedAudioAiKey = apiKey;
    cachedAudioAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAiClient;
}

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/aac',
  'audio/x-m4a',
  'audio/flac',
]);

function normalizeAudioMime(raw: unknown): string | null {
  const clean = String(raw ?? '').split(';')[0].trim().toLowerCase();
  if (!clean) return 'audio/webm';
  return ALLOWED_AUDIO_MIMES.has(clean) ? clean : null;
}

async function transcribeArabicAudio(
  audioBase64: string,
  mimeType: string,
  hintText: string,
): Promise<string> {
  const audioAi = getAudioGeminiClient();
  if (!audioAi) {
    throw new Error('MISSING_GEMINI_API_KEY');
  }
  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: audioBase64,
        mime_type: mimeType,
      },
      {
        type: 'text',
        text: hintText,
      },
    ],
    store: false,
  });
  return (interaction.output_text ?? '').trim();
}

const INTERCOM_CHANNELS = ['الكل', 'المالك', 'الكاشير', 'المطبخ'] as const;
type IntercomChannel = (typeof INTERCOM_CHANNELS)[number];

interface IntercomMessageRecord {
  id: string;
  roomKey: string;
  shopId: string;
  branchId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  targetChannel: IntercomChannel;
  text: string;
  transcript: string;
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  announcedConsent: true;
  createdAtMs: number;
}

const INTERCOM_STORE_PATH = path.join('/tmp', 'nashar_intercom_store_v1.json');
const INTERCOM_MAX_PER_ROOM = 60;
const INTERCOM_TTL_MS = 24 * 60 * 60 * 1000;
const intercomRooms = new Map<string, IntercomMessageRecord[]>();
const intercomSseClients = new Map<string, Set<Response>>();
let intercomLoaded = false;

function sanitizeRoomToken(raw: unknown, fallback = 'default'): string {
  const clean = String(raw ?? '').trim();
  if (!clean) return fallback;
  return /^[a-zA-Z0-9_-]{1,128}$/.test(clean) ? clean : '';
}

function buildIntercomRoomKey(shopIdRaw: unknown, branchIdRaw: unknown): {
  shopId: string;
  branchId: string;
  roomKey: string;
} | null {
  const shopId = sanitizeRoomToken(shopIdRaw, '');
  const branchId = sanitizeRoomToken(branchIdRaw, 'main');
  if (!shopId || !branchId) return null;
  return { shopId, branchId, roomKey: `${shopId}::${branchId}` };
}

function pruneIntercomList(list: IntercomMessageRecord[], nowMs = Date.now()): IntercomMessageRecord[] {
  return list
    .filter((m) => m && nowMs - m.createdAtMs <= INTERCOM_TTL_MS)
    .slice(-INTERCOM_MAX_PER_ROOM);
}

function ensureIntercomLoaded(): void {
  if (intercomLoaded) return;
  intercomLoaded = true;
  try {
    if (!fs.existsSync(INTERCOM_STORE_PATH)) return;
    const raw = fs.readFileSync(INTERCOM_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, IntercomMessageRecord[]>;
    const nowMs = Date.now();
    for (const [k, v] of Object.entries(parsed || {})) {
      if (!Array.isArray(v)) continue;
      const pruned = pruneIntercomList(v, nowMs);
      if (pruned.length > 0) intercomRooms.set(k, pruned);
    }
  } catch {
    // Start fresh if temp store is unreadable
  }
}

function persistIntercomStore(): void {
  try {
    const obj: Record<string, IntercomMessageRecord[]> = {};
    const nowMs = Date.now();
    for (const [k, list] of intercomRooms.entries()) {
      const pruned = pruneIntercomList(list, nowMs);
      if (pruned.length > 0) {
        intercomRooms.set(k, pruned);
        obj[k] = pruned;
      } else {
        intercomRooms.delete(k);
      }
    }
    const tmp = `${INTERCOM_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, INTERCOM_STORE_PATH);
  } catch {
    // Ignore disk persistence error on read-only containers; in-memory still delivers
  }
}

function broadcastIntercomEvent(roomKey: string, event: string, payload: unknown): void {
  const clients = intercomSseClients.get(roomKey);
  if (!clients || clients.size === 0) return;
  const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of Array.from(clients)) {
    try {
      res.write(chunk);
    } catch {
      clients.delete(res);
    }
  }
}

interface SuggestInputItem {
  id?: string;
  name: string;
  category?: string;
}

interface GeminiMatchItem {
  index: number;
  presetKey: PresetKey;
  reasonAr: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_DEMO_DURATION_DAYS = 1;
const MAX_DEMO_DURATION_DAYS = 365;
const MAX_FULL_DURATION_DAYS = 3650;
const MIN_DEMO_MAX_USES = 1;
const MAX_DEMO_MAX_USES = 50;
const MIN_MAX_BRANCHES = 1;
const MAX_MAX_BRANCHES = 50;
const MIN_CODE_TTL_HOURS = 1;
const MAX_CODE_TTL_HOURS = 30 * 24;
const DEFAULT_CODE_TTL_HOURS = 7 * 24;
const MAX_ACTIVE_DEMO_CODES = 50;
const MAX_STORED_DEMO_CODES = 100;
const MAX_LICENSE_AUDIT_LOG = 200;
const MAX_FAILED_ATTEMPTS = 6;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const DEMO_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 unambiguous chars (256 % 32 === 0)
const DEMO_CODE_PREFIX = 'MRS';
const LICENSE_COOKIE_NAME = 'mersaa_license';
const DEVICE_COOKIE_NAME = 'mersaa_did';
const LICENSE_STORE_PATH = path.resolve(
  process.env.LICENSE_STORE_PATH?.trim() || path.resolve(__dirname, '.mersaa-license.json'),
);
// Session-token signing secret. Root cause of the 2026-12-18
// "activation screen after publish" bug: this used to fall back to a
// fresh random secret on every process start, so every redeploy
// invalidated all license cookies even though the Firestore registry
// (codes + registered devices) survived. The secret now lives in the
// durable license store (generated once, persisted to Firestore), so
// sessions survive redeploys. LICENSE_SIGNING_SECRET env still wins.
let ephemeralSigningSecret: string | null = null;

type DemoCodeStatus = 'active' | 'used' | 'expired' | 'revoked';
type LicenseCodeType = 'demo' | 'full';
type LicenseAllowedActivities = 'all' | BusinessTypeKey[];
const LICENSE_MODULE_KEYS = ['sales','purchases','treasury','customers','suppliers','inventory','restaurant','reports','settings'] as const;
type LicenseModuleKey = (typeof LICENSE_MODULE_KEYS)[number];
type LicenseAllowedModules = 'all' | LicenseModuleKey[];
const MODULE_AR: Record<LicenseModuleKey,string> = {sales:'المبيعات',purchases:'المشتريات',treasury:'الخزنة',customers:'العملاء',suppliers:'الموردون',inventory:'المخزون والأصناف',restaurant:'الطاولات والمطبخ والتوصيل',reports:'التقارير',settings:'الإعدادات'};

const SINGLE_ACTIVITY_AR: Record<BusinessTypeKey, string> = {
  seafood: 'أسماك فقط',
  poultry: 'دواجن فقط',
  meat: 'لحوم فقط',
  grills: 'مشويات فقط',
  general: 'مطعم عام',
  cafe: 'كافيه فقط',
};

const SHORT_ACTIVITY_AR: Record<BusinessTypeKey, string> = {
  seafood: 'أسماك وبحريات',
  poultry: 'دواجن وطيور',
  meat: 'لحوم وجزارة',
  grills: 'مشويات وكباب',
  general: 'مطعم عام',
  cafe: 'كافيه',
};

function isValidBusinessTypeKey(val: unknown): val is BusinessTypeKey {
  return typeof val === 'string' && (VALID_BUSINESS_TYPES as string[]).includes(val);
}

function parseAllowedActivitiesStrict(raw: unknown): LicenseAllowedActivities | null {
  if (raw === 'all') return 'all';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === 'all') return 'all';
    if (isValidBusinessTypeKey(trimmed)) return [trimmed];
    return null;
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    const seen = new Set<BusinessTypeKey>();
    const out: BusinessTypeKey[] = [];
    for (const entry of raw) {
      if (entry === 'all') return 'all';
      if (!isValidBusinessTypeKey(entry)) return null;
      if (!seen.has(entry)) {
        seen.add(entry);
        out.push(entry);
      }
    }
    if (out.length === 0) return null;
    if (VALID_BUSINESS_TYPES.every((t) => seen.has(t))) return 'all';
    return out;
  }
  return null;
}

function sanitizeStoredAllowedActivities(raw: unknown): LicenseAllowedActivities {
  if (raw === undefined || raw === null) return [];
  return parseAllowedActivitiesStrict(raw) ?? [];
}

function parseAllowedModulesStrict(raw: unknown): LicenseAllowedModules | null {
  if (raw === 'all') return 'all';
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (t === 'all') return 'all';
    return (LICENSE_MODULE_KEYS as readonly string[]).includes(t) ? [t as LicenseModuleKey] : null;
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    const seen = new Set<LicenseModuleKey>(); const out: LicenseModuleKey[] = [];
    for (const e of raw) {
      if (e === 'all') return 'all';
      if (typeof e !== 'string' || !(LICENSE_MODULE_KEYS as readonly string[]).includes(e)) return null;
      const k = e as LicenseModuleKey;
      if (!seen.has(k)) { seen.add(k); out.push(k); }
    }
    return LICENSE_MODULE_KEYS.every((k) => seen.has(k)) ? 'all' : out;
  }
  return null;
}
// Old codes without the field = all; present-but-corrupt = [] (fail closed).
function sanitizeStoredAllowedModules(raw: unknown): LicenseAllowedModules {
  if (raw === undefined) return 'all';
  return parseAllowedModulesStrict(raw) ?? [];
}
function formatAllowedModulesAr(allowed: LicenseAllowedModules): string {
  if (allowed === 'all') return 'كل الوحدات';
  if (allowed.length === 0) return 'لا وحدات';
  return allowed.map((m) => MODULE_AR[m]).join(' + ');
}
function formatAllowedActivitiesAr(allowed: LicenseAllowedActivities): string {
  if (allowed === 'all') return 'كل الأنشطة';
  if (allowed.length === 0) return 'لا نشاط مسموح';
  if (allowed.length === 1) return SINGLE_ACTIVITY_AR[allowed[0]];
  if (VALID_BUSINESS_TYPES.every((t) => allowed.includes(t))) return 'كل الأنشطة';
  return allowed.map((a) => SHORT_ACTIVITY_AR[a]).join(' + ');
}

function formatDurationAr(durationDays: number | null): string {
  if (durationDays === null) return 'دائم';
  if (durationDays === 1) return 'يوم واحد';
  if (durationDays === 2) return 'يومان';
  if (durationDays <= 10) return `${durationDays} أيام`;
  return `${durationDays} يوم`;
}

type LicenseAuditAction =
  | 'setup'
  | 'verify_full_ok'
  | 'verify_full_fail'
  | 'verify_full_code_ok'
  | 'verify_full_code_fail'
  | 'verify_demo_ok'
  | 'verify_demo_fail'
  | 'rate_limited'
  | 'code_generated'
  | 'code_revoked'
  | 'codes_revoked_all'
  | 'activity_upgraded'
  | 'device_deactivated'
  | 'license_expired'
  | 'password_updated'
  | 'reset_demos'
  | 'support_contact_updated'
  | 'locked';

interface LicenseAuditEntry {
  id: string;
  action: LicenseAuditAction;
  outcome: 'ok' | 'fail' | 'blocked';
  timestampMs: number;
  actorName: string;
  codeHint?: string;
  deviceFingerprint: string;
  details: string;
}

interface StoredDeviceInfo {
  fingerprint: string;
  label: string;
  activatedAtMs: number;
}

interface DemoCodeRecord {
  id: string;
  codeHash: string;
  codeTail: string;
  label: string;
  codeType: LicenseCodeType;
  allowedActivities: LicenseAllowedActivities;
  allowedModules: LicenseAllowedModules;
  durationDays: number | null; // null = permanent (full codes only)
  maxUses: number;
  maxBranches: number;
  usedCount: number;
  usedDevices: Record<string, number>;
  deviceInfo?: Record<string, StoredDeviceInfo>;
  expiredLoggedDevices?: Record<string, number>;
  /** did -> deactivation time; merge must not resurrect a deactivated device. */
  deactivatedDevices?: Record<string, number>;
  /** Last mutation of this record; merge takes scalar fields from the newer copy. */
  updatedAtMs?: number;
  createdAtMs: number;
  codeExpiresAtMs: number;
  revokedAtMs?: number;
  createdBy: string;
}

// Central owner-controlled support contact, namespaced per program inside
// the durable license registry (Firestore licenseStore/main, server-only via
// service account — no client rules expose it). Key 'nashar-mark' so it can
// never collide with Marsaa even if infrastructure were shared.
const SUPPORT_CONTACT_PROGRAM_KEY = 'nashar-mark';
interface SupportContactRecord {
  phone: string | null; // +<digits>, or null when cleared/unset
  updatedAt: string; // ISO timestamp of last owner change
}

interface LicenseStoreData {
  supportContact?: Record<string, SupportContactRecord>;
  signingSecret?: string;
  fullHash?: string;
  ownerPasswordOverrideHash?: string; // set via panel; takes precedence over APP_FULL_PASSWORD secret
  demoHash?: string; // Legacy only: no longer accepted for new sign-ins
  demoDevices: Record<string, number>; // Legacy only
  demoCodes: DemoCodeRecord[];
  auditLog?: LicenseAuditEntry[];
  updatedAtMs?: number;
}

interface LicenseTokenPayload {
  mode: 'full' | 'demo';
  isOwner?: boolean;
  did: string;
  activatedAtMs: number;
  expiresAtMs: number | null;
  issuedAtMs: number;
  pwVer: string;
  codeId?: string;
  durationDays?: number | null;
}

let inMemoryLicenseStore: LicenseStoreData | null = null;
const verifyAttemptsByKey = new Map<string, { count: number; resetAtMs: number }>();

function sanitizeDemoCodeRecord(raw: unknown): DemoCodeRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<DemoCodeRecord>;
  if (
    typeof r.id !== 'string' ||
    !r.id ||
    typeof r.codeHash !== 'string' ||
    !r.codeHash ||
    typeof r.codeTail !== 'string' ||
    typeof r.createdAtMs !== 'number' ||
    typeof r.codeExpiresAtMs !== 'number'
  ) {
    return null;
  }
  const usedDevices: Record<string, number> = {};
  if (r.usedDevices && typeof r.usedDevices === 'object') {
    for (const [k, v] of Object.entries(r.usedDevices)) {
      if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)) {
        usedDevices[k] = v;
      }
    }
  }
  const codeType: LicenseCodeType = r.codeType === 'full' ? 'full' : 'demo';
  const allowedActivities = sanitizeStoredAllowedActivities(r.allowedActivities);
  const allowedModules = sanitizeStoredAllowedModules((r as {allowedModules?: unknown}).allowedModules);
  let durationDays: number | null;
  if (codeType === 'full' && (r.durationDays === null || r.durationDays === 0)) {
    durationDays = null;
  } else {
    const maxDays = codeType === 'full' ? MAX_FULL_DURATION_DAYS : MAX_DEMO_DURATION_DAYS;
    durationDays = Math.min(maxDays, Math.max(MIN_DEMO_DURATION_DAYS, Math.floor(Number(r.durationDays) || 7)));
  }
  const maxUses = Math.min(
    MAX_DEMO_MAX_USES,
    Math.max(MIN_DEMO_MAX_USES, Math.floor(Number(r.maxUses) || 1)),
  );
  const maxBranches = Math.min(
    MAX_MAX_BRANCHES,
    Math.max(MIN_MAX_BRANCHES, Math.floor(Number(r.maxBranches) || 1)),
  );
  const deviceInfo: Record<string, StoredDeviceInfo> = {};
  if (r.deviceInfo && typeof r.deviceInfo === 'object') {
    for (const [k, v] of Object.entries(r.deviceInfo)) {
      if (
        typeof k === 'string' &&
        v &&
        typeof v === 'object' &&
        Object.prototype.hasOwnProperty.call(usedDevices, k)
      ) {
        const info = v as Partial<StoredDeviceInfo>;
        deviceInfo[k] = {
          fingerprint:
            typeof info.fingerprint === 'string' && info.fingerprint
              ? info.fingerprint.slice(0, 32)
              : `DEV-${shortDigest(k).toUpperCase()}`,
          label:
            typeof info.label === 'string' && info.label.trim()
              ? info.label.trim().slice(0, 60)
              : 'جهاز مسجل',
          activatedAtMs:
            typeof info.activatedAtMs === 'number' && Number.isFinite(info.activatedAtMs)
              ? info.activatedAtMs
              : usedDevices[k],
        };
      }
    }
  }
  const expiredLoggedDevices: Record<string, number> = {};
  if (r.expiredLoggedDevices && typeof r.expiredLoggedDevices === 'object') {
    for (const [k, v] of Object.entries(r.expiredLoggedDevices)) {
      if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)) {
        expiredLoggedDevices[k] = v;
      }
    }
  }
  const deactivatedDevices: Record<string, number> = {};
  if (r.deactivatedDevices && typeof r.deactivatedDevices === 'object') {
    for (const [k, v] of Object.entries(r.deactivatedDevices)) {
      if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)) {
        deactivatedDevices[k] = v;
      }
    }
  }
  // A tombstone at/after the activation wins; a later re-activation wins back.
  for (const [did, at] of Object.entries(deactivatedDevices)) {
    if (typeof usedDevices[did] === 'number' && at >= usedDevices[did]) {
      delete usedDevices[did];
      delete deviceInfo[did];
      delete expiredLoggedDevices[did];
    }
  }
  const usedCount = Object.keys(usedDevices).length;
  return {
    id: r.id.slice(0, 64),
    codeHash: r.codeHash,
    codeTail: r.codeTail.toUpperCase().slice(-4),
    label: typeof r.label === 'string' ? r.label.trim().slice(0, 60) : '',
    codeType,
    allowedActivities,
    allowedModules,
    durationDays,
    maxUses,
    maxBranches,
    usedCount,
    usedDevices,
    deviceInfo,
    expiredLoggedDevices,
    deactivatedDevices,
    updatedAtMs: typeof r.updatedAtMs === 'number' && Number.isFinite(r.updatedAtMs) ? r.updatedAtMs : undefined,
    createdAtMs: r.createdAtMs,
    codeExpiresAtMs: r.codeExpiresAtMs,
    revokedAtMs: typeof r.revokedAtMs === 'number' ? r.revokedAtMs : undefined,
    createdBy: typeof r.createdBy === 'string' && r.createdBy.trim() ? r.createdBy.trim().slice(0, 40) : 'المدير',
  };
}

function sanitizeAuditEntry(raw: unknown): LicenseAuditEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<LicenseAuditEntry>;
  if (typeof r.action !== 'string' || typeof r.timestampMs !== 'number') return null;
  return {
    id: typeof r.id === 'string' && r.id ? r.id.slice(0, 64) : crypto.randomUUID(),
    action: r.action as LicenseAuditAction,
    outcome: r.outcome === 'ok' || r.outcome === 'blocked' ? r.outcome : 'fail',
    timestampMs: r.timestampMs,
    actorName: typeof r.actorName === 'string' && r.actorName.trim() ? r.actorName.trim().slice(0, 60) : 'مستخدم',
    codeHint: typeof r.codeHint === 'string' && r.codeHint.trim() ? r.codeHint.trim().slice(0, 32) : undefined,
    deviceFingerprint: typeof r.deviceFingerprint === 'string' && r.deviceFingerprint ? r.deviceFingerprint.slice(0, 32) : 'DEV-UNKNOWN',
    details: typeof r.details === 'string' ? r.details.slice(0, 240) : '',
  };
}

function appendLicenseAudit(
  store: LicenseStoreData,
  entry: Omit<LicenseAuditEntry, 'id'>,
  persist = true,
): void {
  const list = Array.isArray(store.auditLog) ? store.auditLog : [];
  store.auditLog = [{ id: crypto.randomUUID(), ...entry }, ...list].slice(0, MAX_LICENSE_AUDIT_LOG);
  if (persist) {
    saveLicenseStore(store);
  }
}

function computeDeviceFingerprint(req: Request, did: string): string {
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 120) : '';
  return `DEV-${shortDigest(`${did}|${ua}`).toUpperCase()}`;
}

function parseDeviceLabel(req: Request): string {
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  let os = 'جهاز';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let browser = 'متصفح';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  return `${os} · ${browser}`;
}

/** Normalize an international support number to +<digits>, or null when
 *  empty/invalid. Accepts +, 00, spaces/dashes/parentheses/dots and
 *  Arabic-Indic digits. A bare local number (leading 0) is invalid: the
 *  country code is required so WhatsApp never misroutes. */
function normalizeCentralSupportPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[٠-٩۰-۹]/g, (ch) => {
      const code = ch.charCodeAt(0);
      return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
    })
    .trim()
    .replace(/[\s\-().]/g, '');
  if (!cleaned) return null;
  const digits = cleaned.startsWith('+')
    ? cleaned.slice(1)
    : cleaned.startsWith('00')
      ? cleaned.slice(2)
      : cleaned;
  if (!/^\d{7,15}$/.test(digits) || digits.startsWith('0')) return null;
  return `+${digits}`;
}

function sanitizeSupportContact(raw: unknown): Record<string, SupportContactRecord> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, SupportContactRecord> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const r = value as Partial<SupportContactRecord>;
    const phone =
      r.phone === null ? null : normalizeCentralSupportPhone(r.phone);
    if (r.phone !== null && !phone) continue;
    out[key.slice(0, 40)] = {
      phone,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt.slice(0, 40) : '',
    };
  }
  return Object.keys(out).length ? out : undefined;
}

function parseLicenseStoreData(raw: unknown): LicenseStoreData {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LicenseStoreData>;
  const demoCodes = Array.isArray(r.demoCodes)
    ? r.demoCodes.map(sanitizeDemoCodeRecord).filter((c): c is DemoCodeRecord => c !== null)
    : [];
  const auditLog = Array.isArray(r.auditLog)
    ? r.auditLog.map(sanitizeAuditEntry).filter((a): a is LicenseAuditEntry => a !== null)
    : [];
  return {
    supportContact: sanitizeSupportContact(r.supportContact),
    signingSecret:
      typeof r.signingSecret === 'string' && r.signingSecret.length >= 32
        ? r.signingSecret
        : undefined,
    fullHash: typeof r.fullHash === 'string' ? r.fullHash : undefined,
    ownerPasswordOverrideHash: typeof r.ownerPasswordOverrideHash === 'string' ? r.ownerPasswordOverrideHash : undefined,
    demoHash: undefined,
    demoDevices: {},
    demoCodes,
    auditLog,
    updatedAtMs: typeof r.updatedAtMs === 'number' ? r.updatedAtMs : undefined,
  };
}

function licenseStoreHasData(store: LicenseStoreData): boolean {
  return Boolean(
    store.signingSecret ||
      store.fullHash ||
      store.ownerPasswordOverrideHash ||
      Boolean(store.supportContact && Object.keys(store.supportContact).length) ||
      store.demoCodes.length > 0 ||
      (Array.isArray(store.auditLog) && store.auditLog.length > 0),
  );
}

function loadLocalLicenseStore(): LicenseStoreData {
  try {
    if (fs.existsSync(LICENSE_STORE_PATH)) {
      return parseLicenseStoreData(JSON.parse(fs.readFileSync(LICENSE_STORE_PATH, 'utf-8')));
    }
  } catch {
    // Corrupt/unreadable local cache: fall through to empty; durable store may restore it.
  }
  return { demoDevices: {}, demoCodes: [], auditLog: [] };
}

function loadLicenseStore(): LicenseStoreData {
  if (!inMemoryLicenseStore) {
    inMemoryLicenseStore = loadLocalLicenseStore();
  }
  return inMemoryLicenseStore;
}

function saveLocalLicenseStore(store: LicenseStoreData): void {
  const serialized = JSON.stringify(store, null, 2);
  const tmpPath = `${LICENSE_STORE_PATH}.tmp`;
  try {
    fs.writeFileSync(tmpPath, serialized, { mode: 0o600 });
    fs.renameSync(tmpPath, LICENSE_STORE_PATH);
  } catch {
    try {
      fs.writeFileSync(LICENSE_STORE_PATH, serialized, { mode: 0o600 });
    } catch {
      // Read-only/ephemeral filesystem: durable store (Firestore) is the source of truth.
    }
  }
}

// ---------------------------------------------------------------------------
// Durable license storage (Firestore via REST + service account).
//
// Root cause of the 2026-12-17 wipe: licenses lived only in
// .mersaa-license.json on the AI Studio app server, whose filesystem is
// ephemeral — every redeploy started with an empty registry (0 codes,
// 0 devices). The local JSON file is now only a cache/migration source;
// when a Firebase service account is configured, the authoritative copy
// lives in Firestore document `licenseStore/main` and survives redeploys.
// Codes stay hashed exactly as before; owner auth is unchanged.
// Setup (Arabic): see LICENSE-STORAGE-SETUP.md
// ---------------------------------------------------------------------------

interface ServiceAccountCreds {
  clientEmail: string;
  privateKey: string;
  projectId?: string;
  tokenUri: string;
}

interface LicenseStorageStatus {
  mode: 'firestore' | 'local-ephemeral';
  durable: boolean;
  lastPersistOkMs: number | null;
  lastError: string | null;
}

const licenseStorageStatus: LicenseStorageStatus = {
  mode: 'local-ephemeral',
  durable: false,
  lastPersistOkMs: null,
  lastError: null,
};

let cachedServiceAccount: ServiceAccountCreds | null | undefined;
let cachedAccessToken: { token: string; expiresAtMs: number } | null = null;
let firestorePersistQueue: Promise<void> = Promise.resolve();
// Remote writes stay blocked until the authoritative Firestore store has
// been loaded successfully at boot. Otherwise a transient read failure
// after a redeploy (empty local file) would let the next save overwrite
// every license code and device in Firestore with that empty store.
let firestoreLoaded = false;

function readServiceAccount(): ServiceAccountCreds | null {
  if (cachedServiceAccount !== undefined) return cachedServiceAccount;
  cachedServiceAccount = null;
  try {
    let rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
    if (rawJson && !rawJson.startsWith('{')) {
      // Allow base64-encoded JSON (easier to paste into some secret stores).
      rawJson = Buffer.from(rawJson, 'base64').toString('utf-8');
    }
    if (!rawJson) {
      const credPath = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
      if (credPath && fs.existsSync(credPath)) {
        rawJson = fs.readFileSync(credPath, 'utf-8');
      }
    }
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email : '';
    const privateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
    if (!clientEmail || !privateKey) return null;
    cachedServiceAccount = {
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, '\n'),
      projectId: typeof parsed.project_id === 'string' ? parsed.project_id : undefined,
      tokenUri:
        (process.env.GOOGLE_OAUTH_TOKEN_URL || '').trim() ||
        (typeof parsed.token_uri === 'string' && parsed.token_uri
          ? parsed.token_uri
          : 'https://oauth2.googleapis.com/token'),
    };
  } catch {
    cachedServiceAccount = null;
  }
  return cachedServiceAccount;
}

function readFirebaseAppletConfig(): { projectId?: string; firestoreDatabaseId?: string } {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Record<string, unknown>;
      return {
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId : undefined,
        firestoreDatabaseId:
          typeof parsed.firestoreDatabaseId === 'string' ? parsed.firestoreDatabaseId : undefined,
      };
    }
  } catch {
    // ignore: env vars / service account may still provide the ids
  }
  return {};
}

function firestoreDocUrl(sa: ServiceAccountCreds): string | null {
  const applet = readFirebaseAppletConfig();
  const projectId =
    (process.env.FIREBASE_PROJECT_ID || '').trim() || applet.projectId || sa.projectId || '';
  const databaseId =
    (process.env.FIRESTORE_DATABASE_ID || '').trim() ||
    applet.firestoreDatabaseId ||
    '(default)';
  if (!projectId) return null;
  const base =
    (process.env.FIRESTORE_REST_BASE_URL || '').trim().replace(/\/$/, '') ||
    'https://firestore.googleapis.com/v1';
  return `${base}/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/licenseStore/main`;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function getFirestoreAccessToken(sa: ServiceAccountCreds): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAtMs > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: sa.tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const unsigned = `${header}.${claims}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.privateKey);
  const assertion = `${unsigned}.${base64UrlEncode(signature)}`;
  const res = await fetch(sa.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`OAuth token request failed: HTTP ${res.status}`);
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error('OAuth token response missing access_token');
  cachedAccessToken = {
    token: body.access_token,
    expiresAtMs: Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000,
  };
  return cachedAccessToken.token;
}

async function fetchFirestoreLicenseStoreRaw(): Promise<{ store: LicenseStoreData; updateTime?: string } | null> {
  const sa = readServiceAccount();
  if (!sa) return null;
  const url = firestoreDocUrl(sa);
  if (!url) throw new Error('Firestore project id is not configured');
  const token = await getFirestoreAccessToken(sa);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore read failed: HTTP ${res.status}`);
  const doc = (await res.json()) as {
    fields?: { data?: { stringValue?: string } };
    updateTime?: string;
  };
  const dataJson = doc.fields?.data?.stringValue;
  // A document that exists but has no readable payload is corrupt, not
  // empty: throw so boot marks Firestore unloaded and blocks writes
  // instead of treating it as a fresh store and overwriting it.
  if (!dataJson) throw new Error('Firestore license document is missing its data field');
  return { store: parseLicenseStoreData(JSON.parse(dataJson)), updateTime: doc.updateTime };
}

async function fetchFirestoreLicenseStore(): Promise<LicenseStoreData | null> {
  const raw = await fetchFirestoreLicenseStoreRaw();
  return raw ? raw.store : null;
}

async function persistLicenseStoreToFirestore(store: LicenseStoreData): Promise<void> {
  const sa = readServiceAccount();
  if (!sa) return;
  const url = firestoreDocUrl(sa);
  if (!url) throw new Error('Firestore project id is not configured');
  // Read-merge-write guarded by the document updateTime precondition: if
  // another instance wrote between our read and PATCH, Firestore rejects
  // (412) and we re-read/re-merge instead of overwriting its codes/devices
  // (e.g. two simultaneous activations both taking the last device slot).
  for (let attempt = 0; attempt < 4; attempt++) {
    let precondition = '';
    try {
      const remote = await fetchFirestoreLicenseStoreRaw();
      if (remote) {
        store = mergeLicenseStores(store, remote.store);
        inMemoryLicenseStore = store;
        saveLocalLicenseStore(store);
        if (remote.updateTime) {
          precondition = `&currentDocument.updateTime=${encodeURIComponent(remote.updateTime)}`;
        }
      } else {
        precondition = '&currentDocument.exists=false';
      }
    } catch (err) {
      // A failed pre-read must not silently become an unguarded overwrite
      // of a store we could not see; surface it so callers that check the
      // durable result fail closed and the next save retries.
      throw err instanceof Error ? err : new Error('Firestore license pre-read failed');
    }
    const token = await getFirestoreAccessToken(sa);
    const patchUrl = `${url}?updateMask.fieldPaths=data&updateMask.fieldPaths=updatedAtMs&updateMask.fieldPaths=version${precondition}`;
    const res = await fetch(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          data: { stringValue: JSON.stringify(store) },
          updatedAtMs: { integerValue: String(store.updatedAtMs || Date.now()) },
          version: { integerValue: '1' },
        },
      }),
    });
    if (res.status === 412 || res.status === 409) continue; // lost the race: re-read + re-merge
    if (!res.ok) throw new Error(`Firestore write failed: HTTP ${res.status}`);
    licenseStorageStatus.mode = 'firestore';
    licenseStorageStatus.durable = true;
    licenseStorageStatus.lastPersistOkMs = Date.now();
    licenseStorageStatus.lastError = null;
    return;
  }
  throw new Error('Firestore write failed: license store kept changing (precondition)');
}

// Multiple app instances each cache the license store in memory at boot.
// Without re-reading Firestore, a code generated on one instance is
// unknown to another (activation 401) and a stale instance's next save
// overwrites newer codes/devices. Merge is union-based so no instance
// can clobber another's codes, devices, revocations or audit entries.
function mergeLicenseStores(
  local: LicenseStoreData,
  remote: LicenseStoreData,
): LicenseStoreData {
  const newer = (remote.updatedAtMs || 0) >= (local.updatedAtMs || 0) ? remote : local;
  const byId = new Map<string, DemoCodeRecord>();
  for (const c of [...local.demoCodes, ...remote.demoCodes]) {
    const prev = byId.get(c.id);
    if (!prev) { byId.set(c.id, c); continue; }
    // Scalar fields (activities/modules/duration/limits/label) come from
    // the copy mutated most recently, so a stale instance cannot revert
    // an owner upgrade; devices/tombstones union so neither side's
    // activation or deactivation is lost. Legacy records without
    // updatedAtMs fall back to createdAtMs (remote wins ties, as before).
    const prevRev = prev.updatedAtMs ?? prev.createdAtMs;
    const cRev = c.updatedAtMs ?? c.createdAtMs;
    const scalarWinner = cRev >= prevRev ? c : prev;
    const scalarLoser = scalarWinner === c ? prev : c;
    const deactivatedDevices: Record<string, number> = { ...(prev.deactivatedDevices || {}) };
    for (const [did, at] of Object.entries(c.deactivatedDevices || {})) {
      if (!(did in deactivatedDevices) || at > deactivatedDevices[did]) deactivatedDevices[did] = at;
    }
    const usedDevices = { ...prev.usedDevices };
    for (const [did, at] of Object.entries(c.usedDevices)) {
      if (!(did in usedDevices) || at < usedDevices[did]) usedDevices[did] = at;
    }
    for (const [did, at] of Object.entries(deactivatedDevices)) {
      if (typeof usedDevices[did] === 'number' && at >= usedDevices[did]) delete usedDevices[did];
    }
    const deviceInfo: Record<string, StoredDeviceInfo> = {
      ...(scalarLoser.deviceInfo || {}),
      ...(scalarWinner.deviceInfo || {}),
    };
    const expiredLoggedDevices = {
      ...(prev.expiredLoggedDevices || {}),
      ...(c.expiredLoggedDevices || {}),
    };
    for (const did of Object.keys(deviceInfo)) {
      if (!(did in usedDevices)) delete deviceInfo[did];
    }
    for (const did of Object.keys(expiredLoggedDevices)) {
      if (!(did in usedDevices)) delete expiredLoggedDevices[did];
    }
    const revoked = [prev.revokedAtMs, c.revokedAtMs].filter(
      (v): v is number => typeof v === 'number',
    );
    byId.set(c.id, {
      ...scalarWinner, usedDevices, deviceInfo, expiredLoggedDevices, deactivatedDevices,
      revokedAtMs: revoked.length ? Math.min(...revoked) : undefined,
      updatedAtMs: Math.max(prevRev, cRev),
      usedCount: Object.keys(usedDevices).length,
    });
  }
  const auditById = new Map<string, LicenseAuditEntry>();
  for (const a of [...(local.auditLog || []), ...(remote.auditLog || [])]) auditById.set(a.id, a);
  const supportContact: Record<string, SupportContactRecord> = {};
  for (const src of [local.supportContact, remote.supportContact]) {
    for (const [key, rec] of Object.entries(src || {})) {
      const prev = supportContact[key];
      if (!prev || rec.updatedAt >= prev.updatedAt) supportContact[key] = rec;
    }
  }
  return {
    supportContact: Object.keys(supportContact).length ? supportContact : undefined,
    // First persisted secret wins so all instances converge on one signer.
    signingSecret: remote.signingSecret || local.signingSecret,
    fullHash: newer.fullHash,
    ownerPasswordOverrideHash: newer.ownerPasswordOverrideHash,
    demoHash: undefined,
    demoDevices: {},
    demoCodes: [...byId.values()].sort((a, b) => b.createdAtMs - a.createdAtMs),
    auditLog: [...auditById.values()]
      .sort((a, b) => b.timestampMs - a.timestampMs)
      .slice(0, MAX_LICENSE_AUDIT_LOG),
    updatedAtMs: Math.max(local.updatedAtMs || 0, remote.updatedAtMs || 0),
  };
}

let lastLicenseRefreshMs = 0;
async function refreshLicenseStoreFromFirestore(force = false): Promise<void> {
  if (!readServiceAccount() || !firestoreLoaded) return;
  const now = Date.now();
  if (!force && now - lastLicenseRefreshMs < 1500) return;
  lastLicenseRefreshMs = now;
  try {
    const remote = await fetchFirestoreLicenseStore();
    if (!remote) return;
    const merged = mergeLicenseStores(loadLicenseStore(), remote);
    inMemoryLicenseStore = merged;
    saveLocalLicenseStore(merged);
  } catch (err) {
    licenseStorageStatus.lastError =
      err instanceof Error ? err.message : 'Firestore license refresh failed';
    console.error('[license-storage] refresh failed:', licenseStorageStatus.lastError);
  }
}

let licenseStoreSeq = 0;
let licensePersistedSeq = 0;
let firestorePersistRunning = false;
let firestorePersistAgain = false;

function queueFirestorePersist(): void {
  if (!readServiceAccount() || !firestoreLoaded) return;
  if (firestorePersistRunning) { firestorePersistAgain = true; return; }
  firestorePersistRunning = true;
  firestorePersistQueue = (async () => {
    try {
      do {
        firestorePersistAgain = false;
        const seq = licenseStoreSeq;
        const latest = inMemoryLicenseStore;
        if (!latest) break;
        await persistLicenseStoreToFirestore(latest);
        licensePersistedSeq = Math.max(licensePersistedSeq, seq);
      } while (firestorePersistAgain || licensePersistedSeq < licenseStoreSeq);
    } catch (err) {
      licenseStorageStatus.lastError =
        err instanceof Error ? err.message : 'Firestore persist failed';
      console.error('[license-storage] Firestore persist failed:', licenseStorageStatus.lastError);
    } finally {
      firestorePersistRunning = false;
    }
  })();
}

// Await the queued Firestore write; false means THIS change is not durable
// yet and must not be presented as done (e.g. an activation token issued
// for a device registration another instance cannot see / a redeploy
// would lose). Sequence-tracked so a stale lastError or an earlier
// coalesced write cannot masquerade as this change having persisted.
async function persistLicenseStoreDurably(): Promise<boolean> {
  if (!readServiceAccount()) return true;
  if (!firestoreLoaded) return false;
  const target = licenseStoreSeq;
  for (let attempt = 0; attempt < 2; attempt++) {
    queueFirestorePersist();
    await firestorePersistQueue;
    if (licensePersistedSeq >= target) return true;
  }
  return licensePersistedSeq >= target;
}

/**
 * Load the authoritative license store before serving traffic.
 * Firestore wins when present; a non-empty local JSON (pre-fix deploys) is
 * migrated up when Firestore is empty or older. Without a service account
 * we keep the old local-file behaviour but flag it as ephemeral so the
 * owner panel/status can warn instead of silently losing customer codes.
 */
async function initLicenseStore(): Promise<void> {
  const local = loadLocalLicenseStore();
  inMemoryLicenseStore = local;
  const sa = readServiceAccount();
  if (!sa) {
    licenseStorageStatus.mode = 'local-ephemeral';
    licenseStorageStatus.durable = false;
    console.warn(
      '[license-storage] WARNING: FIREBASE_SERVICE_ACCOUNT_JSON is not set; ' +
        'licenses are stored only in the local JSON file and WILL be lost on redeploy. ' +
        'See LICENSE-STORAGE-SETUP.md',
    );
    return;
  }
  try {
    const remote = await fetchFirestoreLicenseStore();
    // Authoritative load succeeded (a missing document counts as an
    // empty store); only now may saves write back to Firestore.
    firestoreLoaded = true;
    const localUpdated = local.updatedAtMs || 0;
    const remoteUpdated = remote?.updatedAtMs || 0;
    if (remote && licenseStoreHasData(remote) && remoteUpdated >= localUpdated) {
      inMemoryLicenseStore = remote;
      saveLocalLicenseStore(remote);
      licenseStorageStatus.mode = 'firestore';
      licenseStorageStatus.durable = true;
      licenseStorageStatus.lastPersistOkMs = Date.now();
      console.log(
        `[license-storage] Loaded ${remote.demoCodes.length} license code(s) from Firestore.`,
      );
    } else if (licenseStoreHasData(local)) {
      // Migration path: existing JSON from before this fix becomes durable.
      await persistLicenseStoreToFirestore(local);
      console.log(
        `[license-storage] Migrated ${local.demoCodes.length} license code(s) from local JSON to Firestore.`,
      );
    } else {
      licenseStorageStatus.mode = 'firestore';
      licenseStorageStatus.durable = true;
      console.log('[license-storage] Firestore license store is empty; starting fresh (durable).');
    }
  } catch (err) {
    licenseStorageStatus.mode = 'local-ephemeral';
    licenseStorageStatus.durable = false;
    licenseStorageStatus.lastError =
      err instanceof Error ? err.message : 'Firestore init failed';
    console.error(
      '[license-storage] Firestore init failed, falling back to local JSON; ' +
        'Firestore writes stay blocked until a restart loads it successfully:',
      licenseStorageStatus.lastError,
    );
  }
}

function saveLicenseStore(store: LicenseStoreData): void {
  licenseStoreSeq += 1;
  inMemoryLicenseStore = store;
  saveLocalLicenseStore(store);
  queueFirestorePersist();
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordScrypt(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifyPasswordPlainTimingSafe(candidate: string, target: string): boolean {
  const h1 = crypto.createHash('sha256').update(candidate).digest();
  const h2 = crypto.createHash('sha256').update(target).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function shortDigest(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function generateDemoCodePlain(): string {
  const bytes = crypto.randomBytes(10);
  let body = '';
  for (let i = 0; i < 10; i++) {
    body += DEMO_CODE_ALPHABET[bytes[i] & 31];
  }
  return `${DEMO_CODE_PREFIX}-${body.slice(0, 5)}-${body.slice(5, 10)}`;
}

function normalizeDemoCode(raw: string): string {
  return raw
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .trim()
    .toUpperCase()
    .replace(/[\s\-_]+/g, '');
}

function getDemoCodeStatus(record: DemoCodeRecord, nowMs: number): DemoCodeStatus {
  if (typeof record.revokedAtMs === 'number') return 'revoked';
  if (record.usedCount >= record.maxUses) return 'used';
  if (nowMs > record.codeExpiresAtMs) return 'expired';
  return 'active';
}

function serializeDemoCode(record: DemoCodeRecord, nowMs: number) {
  const devices = Object.entries(record.usedDevices)
    .map(([did, activatedAtMs]) => {
      const info = record.deviceInfo && record.deviceInfo[did];
      const expiresAtMs =
        record.durationDays === null ? null : activatedAtMs + record.durationDays * DAY_MS;
      const expired = expiresAtMs !== null && expiresAtMs <= nowMs;
      return {
        didHash: shortDigest(did),
        fingerprint: info?.fingerprint || `DEV-${shortDigest(did).toUpperCase()}`,
        label: info?.label || 'جهاز مسجل',
        activatedAtMs,
        expiresAtMs,
        expired,
      };
    })
    .sort((a, b) => b.activatedAtMs - a.activatedAtMs);
  const liveDevicesCount = devices.filter((d) => !d.expired).length;
  const allDevicesExpired = devices.length > 0 && liveDevicesCount === 0;
  return {
    id: record.id,
    codeHint: `${DEMO_CODE_PREFIX}-•••••-•${record.codeTail}`,
    label: record.label,
    codeType: record.codeType,
    allowedActivities: record.allowedActivities,
    allowedModules: record.allowedModules,
    durationDays: record.durationDays,
    maxUses: record.maxUses,
    maxBranches: record.maxBranches,
    usedCount: devices.length,
    liveDevicesCount,
    allDevicesExpired,
    devices,
    createdAtMs: record.createdAtMs,
    codeExpiresAtMs: record.codeExpiresAtMs,
    revokedAtMs: typeof record.revokedAtMs === 'number' ? record.revokedAtMs : null,
    createdBy: record.createdBy,
    status: getDemoCodeStatus(record, nowMs),
  };
}

function hasLiveTrialSession(record: DemoCodeRecord, nowMs: number): boolean {
  if (typeof record.revokedAtMs === 'number') return false;
  if (record.durationDays === null) {
    return Object.keys(record.usedDevices).length > 0;
  }
  const durationMs = record.durationDays * DAY_MS;
  return Object.values(record.usedDevices).some((activatedAt) => activatedAt + durationMs > nowMs);
}

function pruneDemoCodes(codes: DemoCodeRecord[], nowMs: number): DemoCodeRecord[] {
  if (codes.length <= MAX_STORED_DEMO_CODES) return codes;
  const keep = codes.filter(
    (c) => getDemoCodeStatus(c, nowMs) === 'active' || hasLiveTrialSession(c, nowMs),
  );
  const keepIds = new Set(keep.map((c) => c.id));
  const archive = codes
    .filter((c) => !keepIds.has(c.id))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  const keepArchiveCount = Math.max(0, MAX_STORED_DEMO_CODES - keep.length);
  return [...keep, ...archive.slice(0, keepArchiveCount)].sort(
    (a, b) => b.createdAtMs - a.createdAtMs,
  );
}

function getLicenseConfigState() {
  const envFull = (process.env.APP_FULL_PASSWORD || '').trim();
  const fullEnvConfigured = Boolean(envFull);
  const store = loadLicenseStore();
  const nowMs = Date.now();

  const hasFull = Boolean(envFull || store.fullHash || store.ownerPasswordOverrideHash);
  const activeDemoCodesCount = store.demoCodes.filter(
    (c) => getDemoCodeStatus(c, nowMs) === 'active',
  ).length;
  const configured = hasFull;

  const fullVer = store.ownerPasswordOverrideHash
    ? shortDigest(`override-full:${store.ownerPasswordOverrideHash}`)
    : envFull
      ? shortDigest(`env-full:${envFull}`)
      : store.fullHash
        ? shortDigest(`store-full:${store.fullHash}`)
        : 'none';

  return {
    envFull,
    envConfigured: fullEnvConfigured,
    store,
    hasFull,
    hasDemo: activeDemoCodesCount > 0,
    activeDemoCodesCount,
    configured,
    fullVer,
  };
}

function verifyFullPassword(candidate: string, cfg: ReturnType<typeof getLicenseConfigState>): boolean {
  if (!candidate || candidate.length > 100) return false;
  if (cfg.store.ownerPasswordOverrideHash) {
    return verifyPasswordScrypt(candidate, cfg.store.ownerPasswordOverrideHash);
  }
  if (cfg.envFull) {
    return verifyPasswordPlainTimingSafe(candidate, cfg.envFull);
  }
  return Boolean(cfg.store.fullHash && verifyPasswordScrypt(candidate, cfg.store.fullHash));
}

function isKeyLimited(key: string, nowMs: number): boolean {
  const attempt = verifyAttemptsByKey.get(key);
  return Boolean(attempt && nowMs < attempt.resetAtMs && attempt.count >= MAX_FAILED_ATTEMPTS);
}

function isRateLimited(ip: string, did: string, nowMs: number): boolean {
  return isKeyLimited(`ip:${ip}`, nowMs) || (Boolean(did) && isKeyLimited(`did:${did}`, nowMs));
}

function bumpKey(key: string, nowMs: number): void {
  const attempt = verifyAttemptsByKey.get(key);
  const active = attempt && nowMs < attempt.resetAtMs;
  verifyAttemptsByKey.set(key, {
    count: active ? attempt.count + 1 : 1,
    resetAtMs: active ? attempt.resetAtMs : nowMs + RATE_LIMIT_WINDOW_MS,
  });
}

function recordFailedAttempt(ip: string, did: string, nowMs: number): void {
  if (verifyAttemptsByKey.size > 5000) {
    for (const [k, v] of verifyAttemptsByKey.entries()) {
      if (nowMs >= v.resetAtMs) verifyAttemptsByKey.delete(k);
    }
  }
  bumpKey(`ip:${ip}`, nowMs);
  if (did) bumpKey(`did:${did}`, nowMs);
}

function clearFailedAttempts(ip: string, did: string): void {
  verifyAttemptsByKey.delete(`ip:${ip}`);
  if (did) verifyAttemptsByKey.delete(`did:${did}`);
}

function getSigningSecret(): string {
  const envSecret = process.env.LICENSE_SIGNING_SECRET?.trim();
  if (envSecret) return envSecret;
  const store = loadLicenseStore();
  if (store.signingSecret && store.signingSecret.length >= 32) {
    return store.signingSecret;
  }
  // Generate once and persist with the registry so the next redeploy
  // verifies existing cookies. If Firestore is configured but failed
  // to load at boot, writes are blocked (firestoreLoaded guard) and we
  // keep an ephemeral secret for this process only rather than risk
  // persisting over the authoritative store.
  const generated = crypto.randomBytes(32).toString('hex');
  if (!readServiceAccount() || firestoreLoaded) {
    store.signingSecret = generated;
    store.updatedAtMs = Date.now();
    saveLicenseStore(store);
    return generated;
  }
  if (!ephemeralSigningSecret) ephemeralSigningSecret = generated;
  return ephemeralSigningSecret;
}

function signLicenseToken(payload: LicenseTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function parseLicenseTokenPayload(encoded: string): LicenseTokenPayload | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8'),
    ) as Partial<LicenseTokenPayload>;
    if (
      (parsed.mode !== 'full' && parsed.mode !== 'demo') ||
      typeof parsed.did !== 'string' ||
      !DEVICE_ID_RE.test(parsed.did) ||
      typeof parsed.activatedAtMs !== 'number' ||
      !Number.isFinite(parsed.activatedAtMs) ||
      typeof parsed.issuedAtMs !== 'number' ||
      !Number.isFinite(parsed.issuedAtMs) ||
      typeof parsed.pwVer !== 'string' ||
      !parsed.pwVer
    ) {
      return null;
    }
    return {
      mode: parsed.mode,
      isOwner: typeof parsed.isOwner === 'boolean' ? parsed.isOwner : undefined,
      did: parsed.did,
      activatedAtMs: parsed.activatedAtMs,
      expiresAtMs: typeof parsed.expiresAtMs === 'number' ? parsed.expiresAtMs : null,
      issuedAtMs: parsed.issuedAtMs,
      pwVer: parsed.pwVer,
      codeId: typeof parsed.codeId === 'string' ? parsed.codeId : undefined,
      durationDays:
        parsed.durationDays === null
          ? null
          : typeof parsed.durationDays === 'number'
            ? parsed.durationDays
            : undefined,
    };
  } catch {
    return null;
  }
}

function verifyLicenseToken(token: string): LicenseTokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const dotIdx = token.indexOf('.');
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;
  try {
    const expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(encoded)
      .digest('base64url');
    const b1 = Buffer.from(sig);
    const b2 = Buffer.from(expectedSig);
    if (b1.length !== b2.length || !crypto.timingSafeEqual(b1, b2)) {
      return null;
    }
    return parseLicenseTokenPayload(encoded);
  } catch {
    return null;
  }
}

/**
 * Recover a session whose cookie was signed before the signing secret
 * became durable (or before an env-secret rotation). The payload alone
 * is NOT trusted: the server registry must confirm, for this exact
 * device cookie, a registered device whose activation timestamp and
 * code id match the payload exactly (owner: pwVer must equal the
 * current full-password version). Only then is a fresh token issued —
 * no new device slot, no expiry change. Anything else stays
 * unauthenticated (confirmed rejection, not a temporary error).
 */
function recoverLicenseToken(
  rawToken: string,
  cookies: Record<string, string>,
  cfg: ReturnType<typeof getLicenseConfigState>,
): LicenseTokenPayload | null {
  if (!rawToken || !rawToken.includes('.')) return null;
  const payload = parseLicenseTokenPayload(rawToken.slice(0, rawToken.indexOf('.')));
  if (!payload) return null;
  const deviceCookie = cookies[DEVICE_COOKIE_NAME] || '';
  if (!deviceCookie || deviceCookie !== payload.did) return null;
  if (payload.codeId) {
    const record = cfg.store.demoCodes.find((c) => c.id === payload.codeId);
    if (!record || typeof record.revokedAtMs === 'number') return null;
    if (payload.pwVer !== record.id || payload.mode !== record.codeType) return null;
    if (record.usedDevices[payload.did] !== payload.activatedAtMs) return null;
    return { ...payload, issuedAtMs: Date.now() };
  }
  if (payload.mode === 'full' && payload.isOwner === true && payload.pwVer === cfg.fullVer) {
    return { ...payload, issuedAtMs: Date.now() };
  }
  return null;
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

const DEVICE_ID_RE = /^[0-9a-f-]{16,64}$/i;

function getOrCreateDeviceId(cookies: Record<string, string>): string {
  const raw = Object.prototype.hasOwnProperty.call(cookies, DEVICE_COOKIE_NAME)
    ? cookies[DEVICE_COOKIE_NAME]
    : '';
  return DEVICE_ID_RE.test(raw) ? raw : crypto.randomUUID();
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

function formatCookie(req: Request, name: string, value: string, maxAgeSec: number): string {
  const https = isHttpsRequest(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
    'HttpOnly',
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function verifyLicensePostOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin) {
    try {
      const originHost = new URL(origin).host;
      const expectedHost =
        (typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host'].split(',')[0].trim()
          : '') || req.headers.host;
      if (expectedHost && originHost === expectedHost) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return req.headers['x-requested-with'] === 'XMLHttpRequest';
}

function getClientIp(req: Request): string {
  // trust proxy=1: req.ip is the proxy-verified client; raw XFF is spoofable.
  return req.ip || 'unknown';
}

function buildStatusResponse(req: Request, res?: Response) {
  const cfg = getLicenseConfigState();
  const cookies = parseCookies(req);
  const rawToken = cookies[LICENSE_COOKIE_NAME] || '';
  let token = verifyLicenseToken(rawToken);
  if (!token && cfg.configured && rawToken) {
    token = recoverLicenseToken(rawToken, cookies, cfg);
    if (token && res) {
      // Re-issue under the durable secret; same device, same expiry.
      const maxAgeSec =
        token.codeId && token.expiresAtMs
          ? Math.max(30 * 24 * 60 * 60, Math.ceil((token.expiresAtMs - Date.now()) / 1000) + 30 * 24 * 60 * 60)
          : 365 * 24 * 60 * 60;
      res.setHeader('Set-Cookie', [
        formatCookie(req, DEVICE_COOKIE_NAME, token.did, 365 * 24 * 60 * 60),
        formatCookie(req, LICENSE_COOKIE_NAME, signLicenseToken(token), maxAgeSec),
      ]);
    }
  }
  const nowMs = Date.now();

  const unauthenticated = {
    licenseStorage: {
      mode: licenseStorageStatus.mode,
      durable: licenseStorageStatus.durable,
    },
    configured: cfg.configured,
    envConfigured: cfg.envConfigured,
    hasFullPassword: cfg.hasFull,
    hasDemoPassword: cfg.hasDemo,
    serverNowMs: nowMs,
    license: {
      valid: false,
      readOnly: false,
      mode: null as 'full' | 'demo' | null,
      isOwner: false,
      codeId: null as string | null,
      codeType: null as LicenseCodeType | null,
      allowedActivities: 'all' as LicenseAllowedActivities,
      allowedModules: 'all' as LicenseAllowedModules,
      maxBranches: 1 as number | null,
      expired: false,
    },
  };

  if (!cfg.configured || !token) {
    return unauthenticated;
  }

  // Any code-bound session (trial or generated full code) is read live from the server store
  if (token.codeId) {
    const record = cfg.store.demoCodes.find((c) => c.id === token.codeId);
    if (!record || typeof record.revokedAtMs === 'number' || token.pwVer !== record.id) {
      return unauthenticated;
    }
    if (
      !Object.prototype.hasOwnProperty.call(record.usedDevices, token.did) ||
      typeof record.usedDevices[token.did] !== 'number'
    ) {
      return unauthenticated;
    }
    const durationDays = record.durationDays;
    const expiresAtMs =
      durationDays === null
        ? null
        : record.usedDevices[token.did] + durationDays * DAY_MS;
    const remainingMs = expiresAtMs === null ? null : Math.max(0, expiresAtMs - nowMs);
    const expired = remainingMs !== null && remainingMs <= 0;

    if (expired) {
      if (!record.expiredLoggedDevices) record.expiredLoggedDevices = {};
      if (!record.expiredLoggedDevices[token.did]) {
        record.expiredLoggedDevices[token.did] = nowMs;
        cfg.store.updatedAtMs = nowMs;
        appendLicenseAudit(
          cfg.store,
          {
            action: 'license_expired',
            outcome: 'blocked',
            timestampMs: nowMs,
            actorName: record.label || (record.codeType === 'full' ? 'عميل مرخّص' : 'مستخدم تجريبي'),
            codeHint: `${DEMO_CODE_PREFIX}-•••••-•${record.codeTail}`,
            deviceFingerprint:
              record.deviceInfo?.[token.did]?.fingerprint || computeDeviceFingerprint(req, token.did),
            details: `انتهت مدة الترخيص (${record.codeType === 'full' ? 'كامل' : 'تجريبي'} · ${formatAllowedActivitiesAr(record.allowedActivities)}) وتحوّل إلى وضع القراءة فقط.`,
          },
          true,
        );
      }
    }

    return {
      configured: cfg.configured,
      envConfigured: cfg.envConfigured,
      hasFullPassword: cfg.hasFull,
      hasDemoPassword: cfg.hasDemo,
      serverNowMs: nowMs,
      license: {
        valid: !expired,
        readOnly: expired,
        mode: record.codeType as 'full' | 'demo' | null,
        isOwner: false,
        codeId: record.id,
        codeType: record.codeType,
        allowedActivities: record.allowedActivities,
        allowedModules: record.allowedModules,
        maxBranches: record.maxBranches,
        activatedAtMs: record.usedDevices[token.did],
        expiresAtMs,
        remainingMs,
        remainingDays: remainingMs === null ? null : Math.ceil(remainingMs / DAY_MS),
        durationDays,
        expired,
      },
    };
  }

  if (token.mode === 'demo' || token.isOwner === false) {
    return unauthenticated;
  }

  if (token.pwVer !== cfg.fullVer) {
    return unauthenticated;
  }

  return {
    configured: cfg.configured,
    envConfigured: cfg.envConfigured,
    activeDemoCodesCount: cfg.activeDemoCodesCount,
    hasFullPassword: cfg.hasFull,
    hasDemoPassword: cfg.hasDemo,
    serverNowMs: nowMs,
    license: {
      valid: true,
      mode: 'full' as const,
      isOwner: true,
      codeId: null,
      codeType: 'full' as const,
      allowedActivities: 'all' as const,
      allowedModules: 'all' as const,
      maxBranches: null as number | null,
      activatedAtMs: token.activatedAtMs,
      expiresAtMs: null,
      remainingMs: null,
      remainingDays: null,
      durationDays: null,
      expired: false,
    },
  };
}

function findMatchingDemoCode(normalized: string, codes: DemoCodeRecord[]): DemoCodeRecord | null {
  if (normalized.length < 8 || normalized.length > 32) return null;
  const tail = normalized.slice(-4);
  for (const record of codes) {
    if (record.codeTail !== tail) continue;
    if (verifyPasswordScrypt(normalized, record.codeHash)) {
      return record;
    }
  }
  return null;
}

async function startServer(): Promise<void> {
  await initLicenseStore();
  const app = express();
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.post('/api/ai/voice-order', express.json({ limit: '6mb' }));
  app.post('/api/intercom/messages', express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '1mb' }));

  app.use(['/api/license', '/api/support-contact'], async (req, _res, next) => {
    // Status/registry reads decide session validity and what the owner
    // sees, so they always re-read; writes use the short throttle plus
    // a forced retry on a code miss (see verify).
    const force = req.method === 'GET';
    await refreshLicenseStoreFromFirestore(force);
    next();
  });

  app.get('/api/license/status', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildStatusResponse(req, res));
  });

  app.post('/api/license/setup', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const cfg = getLicenseConfigState();
    if (cfg.configured) {
      res.status(409).json({ error: 'تم إعداد كلمة مرور البرنامج مسبقاً.' });
      return;
    }
    // Fail closed: a durable store that failed to load must not open owner setup to first visitor.
    if (readServiceAccount() && !firestoreLoaded) {
      res.status(503).json({ error: 'تعذّر تحميل مخزن التراخيص. أعد المحاولة لاحقاً.' });
      return;
    }
    const bootstrap = (process.env.LICENSE_SETUP_TOKEN || '').trim();
    if (bootstrap) {
      const given = typeof (req.body as { setupToken?: unknown })?.setupToken === 'string'
        ? String((req.body as { setupToken?: unknown }).setupToken) : '';
      if (!verifyPasswordPlainTimingSafe(given, bootstrap)) {
        res.status(403).json({ error: 'رمز إعداد غير صحيح.' });
        return;
      }
    }

    const body = (req.body || {}) as { fullPassword?: unknown };
    const fullPassword = typeof body.fullPassword === 'string' ? body.fullPassword.trim() : '';

    if (fullPassword.length < 10 || fullPassword.length > 100) {
      res.status(400).json({ error: 'كلمة مرور النسخة الكاملة يجب أن تكون بين 10 و100 حرف.' });
      return;
    }

    const store = cfg.store;
    const cookies = parseCookies(req);
    const did = getOrCreateDeviceId(cookies);
    const nowMs = Date.now();
    store.fullHash = hashPasswordScrypt(fullPassword);
    store.demoHash = undefined;
    store.updatedAtMs = nowMs;
    appendLicenseAudit(
      store,
      {
        action: 'setup',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName: 'المدير العام',
        deviceFingerprint: computeDeviceFingerprint(req, did),
        details: 'تم إعداد كلمة مرور النسخة الكاملة لأول مرة.',
      },
      true,
    );

    const nextCfg = getLicenseConfigState();
    const token = signLicenseToken({
      mode: 'full',
      isOwner: true,
      did,
      activatedAtMs: nowMs,
      expiresAtMs: null,
      issuedAtMs: nowMs,
      pwVer: nextCfg.fullVer,
    });

    res.setHeader('Set-Cookie', [
      formatCookie(req, DEVICE_COOKIE_NAME, did, 365 * 24 * 60 * 60),
      formatCookie(req, LICENSE_COOKIE_NAME, token, 365 * 24 * 60 * 60),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: true,
      envConfigured: false,
      activeDemoCodesCount: nextCfg.activeDemoCodesCount,
      hasFullPassword: true,
      hasDemoPassword: nextCfg.hasDemo,
      serverNowMs: nowMs,
      license: {
        valid: true,
        mode: 'full',
        isOwner: true,
        codeId: null,
        codeType: 'full',
        allowedActivities: 'all',
        allowedModules: 'all',
        maxBranches: null,
        activatedAtMs: nowMs,
        expiresAtMs: null,
        remainingMs: null,
        remainingDays: null,
        durationDays: null,
        expired: false,
      },
    });
  });

  app.post('/api/license/verify', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    let cfg = getLicenseConfigState();
    if (!cfg.configured) {
      res.status(400).json({ error: 'لم يتم إعداد كلمة مرور البرنامج بعد.' });
      return;
    }

    const ip = getClientIp(req);
    const cookies = parseCookies(req);
    const did = getOrCreateDeviceId(cookies);
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    if (isRateLimited(ip, did, nowMs)) {
      appendLicenseAudit(cfg.store, {
        action: 'rate_limited',
        outcome: 'blocked',
        timestampMs: nowMs,
        actorName: 'مستخدم',
        deviceFingerprint: fp,
        details: 'تم حظر محاولة تفعيل مؤقتاً بعد تجاوز الحد المسموح من المحاولات الفاشلة.',
      });
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as { password?: unknown; requireFull?: unknown; requireOwner?: unknown };
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    const requireFull = body.requireFull === true;
    const requireOwner = body.requireOwner === true;
    if (!password || password.length > 100) {
      res.status(400).json({ error: 'يرجى إدخال كلمة المرور أو كود التشغيل.' });
      return;
    }

    const prevToken = verifyLicenseToken(cookies[LICENSE_COOKIE_NAME] || '');
    const prevRecord = prevToken?.codeId
      ? cfg.store.demoCodes.find((c) => c.id === prevToken.codeId)
      : undefined;

    if (verifyFullPassword(password, cfg)) {
      clearFailedAttempts(ip, did);
      appendLicenseAudit(cfg.store, {
        action: prevRecord ? 'activity_upgraded' : 'verify_full_ok',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName: 'المالك',
        deviceFingerprint: fp,
        details: prevRecord
          ? `ترقية الجلسة من (${formatAllowedActivitiesAr(prevRecord.allowedActivities)}) إلى النسخة الكاملة للمالك (كل الأنشطة).`
          : 'تم تفعيل النسخة الكاملة (المالك — كل الأنشطة) بنجاح.',
      });
      const token = signLicenseToken({
        mode: 'full',
        isOwner: true,
        did,
        activatedAtMs: nowMs,
        expiresAtMs: null,
        issuedAtMs: nowMs,
        pwVer: cfg.fullVer,
      });
      res.setHeader('Set-Cookie', [
        formatCookie(req, DEVICE_COOKIE_NAME, did, 365 * 24 * 60 * 60),
        formatCookie(req, LICENSE_COOKIE_NAME, token, 365 * 24 * 60 * 60),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        configured: true,
        envConfigured: cfg.envConfigured,
        activeDemoCodesCount: cfg.activeDemoCodesCount,
        hasFullPassword: cfg.hasFull,
        hasDemoPassword: cfg.hasDemo,
        serverNowMs: nowMs,
        license: {
          valid: true,
          mode: 'full',
          isOwner: true,
          codeId: null,
          codeType: 'full',
          allowedActivities: 'all',
          allowedModules: 'all',
          maxBranches: null,
          activatedAtMs: nowMs,
          expiresAtMs: null,
          remainingMs: null,
          remainingDays: null,
          durationDays: null,
          expired: false,
        },
      });
      return;
    }

    // Check owner-generated dynamic activation codes (trial or full)
    const normalized = normalizeDemoCode(password);
    let matchedCode = findMatchingDemoCode(normalized, cfg.store.demoCodes);
    if (!matchedCode) {
      // The code may have been generated on another instance after our
      // last refresh; one forced re-read before rejecting it.
      await refreshLicenseStoreFromFirestore(true);
      cfg = getLicenseConfigState();
      matchedCode = findMatchingDemoCode(normalized, cfg.store.demoCodes);
    }
    if (matchedCode) {
      const hint = `${DEMO_CODE_PREFIX}-•••••-•${matchedCode.codeTail}`;
      const isFullCode = matchedCode.codeType === 'full';
      const failAction: LicenseAuditAction = isFullCode ? 'verify_full_code_fail' : 'verify_demo_fail';
      const codeKindLabel = isFullCode ? 'كود كامل' : 'كود تجريبي';
      const scopeLabel = formatAllowedActivitiesAr(matchedCode.allowedActivities);

      if (requireOwner) {
        recordFailedAttempt(ip, did, nowMs);
        appendLicenseAudit(cfg.store, {
          action: failAction,
          outcome: 'fail',
          timestampMs: nowMs,
          actorName: 'مستخدم',
          codeHint: hint,
          deviceFingerprint: fp,
          details: 'محاولة دخول إلى لوحة المالك باستخدام كود عميل بدلاً من كلمة مرور المالك.',
        });
        res.status(403).json({
          error: 'لوحة المالك مخصصة للمالك فقط. يرجى إدخال كلمة مرور النسخة الكاملة للمالك.',
        });
        return;
      }

      if (requireFull && !isFullCode) {
        recordFailedAttempt(ip, did, nowMs);
        appendLicenseAudit(cfg.store, {
          action: failAction,
          outcome: 'fail',
          timestampMs: nowMs,
          actorName: 'مستخدم',
          codeHint: hint,
          deviceFingerprint: fp,
          details: 'محاولة استخدام كود تجريبي لترقية النسخة الكاملة.',
        });
        res.status(400).json({
          error: 'هذا كود تشغيل تجريبي؛ يرجى إدخال كود نسخة كاملة أو كلمة مرور المالك للترقية.',
        });
        return;
      }
      if (typeof matchedCode.revokedAtMs === 'number') {
        recordFailedAttempt(ip, did, nowMs);
        appendLicenseAudit(cfg.store, {
          action: failAction,
          outcome: 'fail',
          timestampMs: nowMs,
          actorName: 'مستخدم',
          codeHint: hint,
          deviceFingerprint: fp,
          details: `محاولة تفعيل بـ${codeKindLabel} مُلغى.`,
        });
        res.status(403).json({
          error: 'تم إلغاء كود التفعيل هذا من قِبل المالك. يرجى طلب كود جديد.',
        });
        return;
      }

      const existingActivation = Object.prototype.hasOwnProperty.call(matchedCode.usedDevices, did)
        ? matchedCode.usedDevices[did]
        : undefined;
      const isNewDevice = typeof existingActivation !== 'number';
      let activatedAtMs: number;
      if (!matchedCode.deviceInfo) matchedCode.deviceInfo = {};
      if (typeof existingActivation === 'number') {
        activatedAtMs = existingActivation;
        matchedCode.deviceInfo[did] = {
          fingerprint: fp,
          label: parseDeviceLabel(req),
          activatedAtMs,
        };
      } else {
        const currentUsed = Object.keys(matchedCode.usedDevices).length;
        matchedCode.usedCount = currentUsed;
        if (currentUsed >= matchedCode.maxUses) {
          recordFailedAttempt(ip, did, nowMs);
          appendLicenseAudit(cfg.store, {
            action: failAction,
            outcome: 'fail',
            timestampMs: nowMs,
            actorName: 'مستخدم',
            codeHint: hint,
            deviceFingerprint: fp,
            details: `تم رفض تفعيل جهاز إضافي: بلغ الكود الحد الأقصى (${currentUsed}/${matchedCode.maxUses}).`,
          });
          res.status(403).json({
            error: `تم الوصول إلى الحد الأقصى للأجهزة المسموح بها لهذا الكود (${currentUsed}/${matchedCode.maxUses}). يرجى إلغاء تفعيل جهاز سابق من لوحة المالك أو طلب كود جديد.`,
          });
          return;
        }
        if (nowMs > matchedCode.codeExpiresAtMs) {
          recordFailedAttempt(ip, did, nowMs);
          appendLicenseAudit(cfg.store, {
            action: failAction,
            outcome: 'fail',
            timestampMs: nowMs,
            actorName: 'مستخدم',
            codeHint: hint,
            deviceFingerprint: fp,
            details: `محاولة تفعيل بـ${codeKindLabel} منتهي صلاحية التفعيل.`,
          });
          res.status(403).json({
            error: 'انتهت صلاحية تفعيل هذا الكود. يرجى طلب كود جديد من المالك.',
          });
          return;
        }
        activatedAtMs = nowMs;
        matchedCode.usedDevices[did] = activatedAtMs;
        if (matchedCode.deactivatedDevices) delete matchedCode.deactivatedDevices[did];
        matchedCode.updatedAtMs = nowMs;
        matchedCode.deviceInfo[did] = {
          fingerprint: fp,
          label: parseDeviceLabel(req),
          activatedAtMs,
        };
        matchedCode.usedCount = Object.keys(matchedCode.usedDevices).length;
        cfg.store.updatedAtMs = nowMs;
      }

      const expiresAtMs =
        matchedCode.durationDays === null
          ? null
          : activatedAtMs + matchedCode.durationDays * DAY_MS;
      const remainingMs = expiresAtMs === null ? null : Math.max(0, expiresAtMs - nowMs);
      if (remainingMs !== null && remainingMs <= 0) {
        if (!matchedCode.expiredLoggedDevices) matchedCode.expiredLoggedDevices = {};
        if (!matchedCode.expiredLoggedDevices[did]) {
          matchedCode.expiredLoggedDevices[did] = nowMs;
          appendLicenseAudit(cfg.store, {
            action: 'license_expired',
            outcome: 'blocked',
            timestampMs: nowMs,
            actorName: matchedCode.label || 'مستخدم',
            codeHint: hint,
            deviceFingerprint: fp,
            details: `انتهت مدة ${codeKindLabel} (${scopeLabel}) وتم فتحه في وضع القراءة فقط.`,
          });
        } else {
          saveLicenseStore(cfg.store);
        }
        const expiredToken = signLicenseToken({
          mode: matchedCode.codeType,
          isOwner: false,
          did,
          activatedAtMs,
          expiresAtMs,
          issuedAtMs: nowMs,
          pwVer: matchedCode.id,
          codeId: matchedCode.id,
          durationDays: matchedCode.durationDays,
        });
        res.setHeader('Set-Cookie', [
          formatCookie(req, DEVICE_COOKIE_NAME, did, 365 * 24 * 60 * 60),
          formatCookie(req, LICENSE_COOKIE_NAME, expiredToken, 30 * 24 * 60 * 60),
        ]);
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          configured: true,
          envConfigured: cfg.envConfigured,
          hasFullPassword: cfg.hasFull,
          hasDemoPassword: cfg.hasDemo,
          serverNowMs: nowMs,
          license: {
            valid: false,
            readOnly: true,
            mode: matchedCode.codeType,
            isOwner: false,
            codeId: matchedCode.id,
            codeType: matchedCode.codeType,
            allowedActivities: matchedCode.allowedActivities,
            allowedModules: matchedCode.allowedModules,
            maxBranches: matchedCode.maxBranches,
            activatedAtMs,
            expiresAtMs,
            remainingMs: 0,
            remainingDays: 0,
            durationDays: matchedCode.durationDays,
            expired: true,
          },
        });
        return;
      }

      clearFailedAttempts(ip, did);
      const isUpgradeFromPrev = Boolean(prevRecord && prevRecord.id !== matchedCode.id);
      const okAction: LicenseAuditAction = isUpgradeFromPrev
        ? 'activity_upgraded'
        : isFullCode
          ? 'verify_full_code_ok'
          : 'verify_demo_ok';
      appendLicenseAudit(cfg.store, {
        action: okAction,
        outcome: 'ok',
        timestampMs: nowMs,
        actorName: matchedCode.label || (isFullCode ? 'عميل مرخّص' : 'مستخدم تجريبي'),
        codeHint: hint,
        deviceFingerprint: fp,
        details: isUpgradeFromPrev && prevRecord
          ? `ترقية/تبديل الترخيص من (${formatAllowedActivitiesAr(prevRecord.allowedActivities)}) إلى (${scopeLabel}) · ${codeKindLabel} · ${formatDurationAr(matchedCode.durationDays)}.`
          : `تفعيل ${codeKindLabel} (${scopeLabel}) · المدة: ${formatDurationAr(matchedCode.durationDays)}.`,
      });

      if (!(await persistLicenseStoreDurably())) {
        // Registration is not durable: issuing a token would strand this
        // device (other instances/redeploy lose it, slot accounting
        // diverges). Roll back a brand-new registration and fail closed.
        if (isNewDevice) {
          const cur = loadLicenseStore().demoCodes.find((c) => c.id === matchedCode.id);
          if (cur && cur.usedDevices[did] === activatedAtMs) {
            delete cur.usedDevices[did];
            if (cur.deviceInfo) delete cur.deviceInfo[did];
            cur.usedCount = Object.keys(cur.usedDevices).length;
            cur.updatedAtMs = Date.now();
            loadLicenseStore().updatedAtMs = cur.updatedAtMs;
            saveLicenseStore(loadLicenseStore());
          }
        }
        res.status(503).json({
          error: 'تعذّر تأكيد حفظ التفعيل في مخزن التراخيص الدائم، فلم يتم التفعيل. تحقق من الاتصال وأعد المحاولة.',
        });
        return;
      }
      if (isNewDevice) {
        // Cross-instance race guard: two instances may both take the
        // last slot before either persists. Re-read the durable store;
        // earliest activations keep the slots and any excess device is
        // tombstoned (its session then fails status checks) — if the
        // excess is us, we reject instead of issuing a token. The last
        // persister always sees both registrations, so the registry
        // converges to maxUses even if both briefly got a 200.
        await refreshLicenseStoreFromFirestore(true);
        const merged = loadLicenseStore().demoCodes.find((c) => c.id === matchedCode.id);
        if (merged && typeof merged.usedDevices[did] === 'number') {
          const ranked = Object.entries(merged.usedDevices)
            .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
            .map(([d]) => d);
          const excess = ranked.slice(merged.maxUses);
          if (excess.length > 0) {
            for (const d of excess) {
              delete merged.usedDevices[d];
              if (merged.deviceInfo) delete merged.deviceInfo[d];
              merged.deactivatedDevices = { ...(merged.deactivatedDevices || {}), [d]: Date.now() };
            }
            merged.usedCount = Object.keys(merged.usedDevices).length;
            merged.updatedAtMs = Date.now();
            loadLicenseStore().updatedAtMs = merged.updatedAtMs;
            saveLicenseStore(loadLicenseStore());
            await persistLicenseStoreDurably();
            if (excess.includes(did)) {
              recordFailedAttempt(ip, did, nowMs);
              res.status(403).json({
                error: `تم الوصول إلى الحد الأقصى للأجهزة المسموح بها لهذا الكود (${merged.maxUses}/${merged.maxUses}). يرجى إلغاء تفعيل جهاز سابق من لوحة المالك أو طلب كود جديد.`,
              });
              return;
            }
          }
          // Adopt merged scope (an upgrade may have landed concurrently).
          matchedCode.allowedActivities = merged.allowedActivities;
          matchedCode.allowedModules = merged.allowedModules;
          matchedCode.maxBranches = merged.maxBranches;
          matchedCode.durationDays = merged.durationDays;
        }
      }
      const finalExpiresAtMs =
        matchedCode.durationDays === null
          ? null
          : activatedAtMs + matchedCode.durationDays * DAY_MS;
      const token = signLicenseToken({
        mode: matchedCode.codeType,
        isOwner: false,
        did,
        activatedAtMs,
        expiresAtMs: finalExpiresAtMs,
        issuedAtMs: nowMs,
        pwVer: matchedCode.id,
        codeId: matchedCode.id,
        durationDays: matchedCode.durationDays,
      });
      // Keep the license cookie alive 30 days past expiry so expired sessions smoothly enter read-only mode
      const cookieMaxAgeSec =
        remainingMs === null
          ? 365 * 24 * 60 * 60
          : Math.max(30 * 24 * 60 * 60, Math.ceil(remainingMs / 1000) + 30 * 24 * 60 * 60);
      res.setHeader('Set-Cookie', [
        formatCookie(req, DEVICE_COOKIE_NAME, did, 365 * 24 * 60 * 60),
        formatCookie(req, LICENSE_COOKIE_NAME, token, cookieMaxAgeSec),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        configured: true,
        envConfigured: cfg.envConfigured,
        hasFullPassword: cfg.hasFull,
        hasDemoPassword: cfg.hasDemo,
        serverNowMs: nowMs,
        license: {
          valid: true,
          readOnly: false,
          mode: matchedCode.codeType,
          isOwner: false,
          codeId: matchedCode.id,
          codeType: matchedCode.codeType,
          allowedActivities: matchedCode.allowedActivities,
          allowedModules: matchedCode.allowedModules,
          maxBranches: matchedCode.maxBranches,
          activatedAtMs,
          expiresAtMs: finalExpiresAtMs,
          remainingMs: finalExpiresAtMs === null ? null : Math.max(0, finalExpiresAtMs - nowMs),
          remainingDays: finalExpiresAtMs === null ? null : Math.ceil(Math.max(0, finalExpiresAtMs - nowMs) / DAY_MS),
          durationDays: matchedCode.durationDays,
          expired: false,
        },
      });
      return;
    }

    recordFailedAttempt(ip, did, nowMs);
    appendLicenseAudit(cfg.store, {
      action: 'verify_full_fail',
      outcome: 'fail',
      timestampMs: nowMs,
      actorName: 'مستخدم',
      deviceFingerprint: fp,
      details: 'محاولة تفعيل بكلمة مرور أو كود غير صحيح.',
    });
    res.status(401).json({ error: 'كلمة المرور أو كود التشغيل غير صحيح.' });
  });

  app.post('/api/license/lock', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const cfg = getLicenseConfigState();
    const did = getOrCreateDeviceId(parseCookies(req));
    appendLicenseAudit(cfg.store, {
      action: 'locked',
      outcome: 'ok',
      timestampMs: Date.now(),
      actorName: 'مستخدم',
      deviceFingerprint: computeDeviceFingerprint(req, did),
      details: 'تم قفل جلسة الترخيص.',
    });
    res.setHeader('Set-Cookie', [formatCookie(req, LICENSE_COOKIE_NAME, '', 0)]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ locked: true });
  });

  // Central support contact: public read (phone only), owner-only write.
  app.get('/api/support-contact', (_req: Request, res: Response) => {
    const rec = loadLicenseStore().supportContact?.[SUPPORT_CONTACT_PROGRAM_KEY];
    res.setHeader('Cache-Control', 'no-store');
    res.json({ phone: rec?.phone ?? null, updatedAt: rec?.updatedAt || null });
  });

  app.post('/api/support-contact', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'تغيير رقم الدعم المركزي متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    const cfg = getLicenseConfigState();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }
    const body = (req.body || {}) as { adminPassword?: unknown; phone?: unknown };
    const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword.trim() : '';
    if (!verifyFullPassword(adminPassword, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName: 'المالك',
        deviceFingerprint: fp,
        details: 'فشل تغيير رقم الدعم المركزي: كلمة مرور المالك غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور المالك (النسخة الكاملة) غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phone = rawPhone ? normalizeCentralSupportPhone(rawPhone) : null;
    if (rawPhone && !phone) {
      res.status(400).json({
        error: 'رقم الدعم غير صحيح. اكتبه بكود الدولة، مثال: ‎+20xxxxxxxxxx‎ أو ‎+966xxxxxxxxx‎، أو اتركه فارغًا لمسحه.',
      });
      return;
    }
    const store = cfg.store;
    const updatedAt = new Date(nowMs).toISOString();
    store.supportContact = {
      ...(store.supportContact || {}),
      [SUPPORT_CONTACT_PROGRAM_KEY]: { phone, updatedAt },
    };
    store.updatedAtMs = nowMs;
    appendLicenseAudit(
      store,
      {
        action: 'support_contact_updated',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName: 'المالك',
        deviceFingerprint: fp,
        details: phone ? 'تم تحديث رقم التواصل / الدعم المركزي.' : 'تم مسح رقم التواصل / الدعم المركزي.',
      },
      true,
    );
    if (!(await persistLicenseStoreDurably())) {
      res.status(503).json({
        error: 'تعذّر حفظ رقم الدعم في المخزن الدائم، فلم يتم تغييره. أعد المحاولة بعد قليل.',
      });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ phone, updatedAt });
  });

  app.get('/api/license/demo-codes', (req: Request, res: Response) => {
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'عرض أكواد التفعيل متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const cfg = getLicenseConfigState();
    const nowMs = Date.now();
    const codes = cfg.store.demoCodes
      .map((c) => serializeDemoCode(c, nowMs))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      codes,
      serverNowMs: nowMs,
      licenseStorage: {
        mode: licenseStorageStatus.mode,
        durable: licenseStorageStatus.durable,
        lastPersistOkMs: licenseStorageStatus.lastPersistOkMs,
        lastError: licenseStorageStatus.lastError,
      },
    });
  });

  app.get('/api/license/audit', (req: Request, res: Response) => {
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'عرض سجل التراخيص متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const cfg = getLicenseConfigState();
    const entries = Array.isArray(cfg.store.auditLog) ? cfg.store.auditLog : [];
    res.setHeader('Cache-Control', 'no-store');
    res.json({ entries, serverNowMs: Date.now() });
  });

  app.post('/api/license/demo-codes', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'توليد أكواد التفعيل متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    const cfg = getLicenseConfigState();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as {
      adminPassword?: unknown;
      label?: unknown;
      codeType?: unknown;
      allowedActivities?: unknown;
      allowedModules?: unknown;
      durationDays?: unknown;
      maxUses?: unknown;
      maxBranches?: unknown;
      ttlHours?: unknown;
      revokePreviousUnused?: unknown;
      createdBy?: unknown;
    };
    const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword.trim() : '';
    const createdBy =
      typeof body.createdBy === 'string' && body.createdBy.trim()
        ? body.createdBy.trim().slice(0, 40)
        : 'المالك';
    if (!verifyFullPassword(adminPassword, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName: createdBy,
        deviceFingerprint: fp,
        details: 'فشل توليد كود تفعيل: كلمة مرور المالك غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور المالك (النسخة الكاملة) غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);

    const rawCodeType = body.codeType === undefined ? 'demo' : body.codeType;
    if (rawCodeType !== 'demo' && rawCodeType !== 'full') {
      res.status(400).json({ error: 'نوع الكود غير صالح (تجريبي أو كامل فقط).' });
      return;
    }
    const codeType: LicenseCodeType = rawCodeType;

    const allowedActivities = parseAllowedActivitiesStrict(body.allowedActivities);
    if (!allowedActivities) {
      res.status(400).json({ error: 'يرجى اختيار نشاط مسموح واحد على الأقل أو كل الأنشطة.' });
      return;
    }
    const allowedModules = body.allowedModules === undefined ? 'all' as LicenseAllowedModules : parseAllowedModulesStrict(body.allowedModules);
    if (!allowedModules) {
      res.status(400).json({ error: 'يرجى اختيار وحدة واحدة على الأقل أو كل الوحدات.' });
      return;
    }

    let durationDays: number | null;
    if (codeType === 'full' && (body.durationDays === null || body.durationDays === 0 || body.durationDays === '')) {
      durationDays = null;
    } else {
      const rawDuration = Number(body.durationDays ?? (codeType === 'full' ? 365 : 7));
      const maxDays = codeType === 'full' ? MAX_FULL_DURATION_DAYS : MAX_DEMO_DURATION_DAYS;
      durationDays = Number.isFinite(rawDuration)
        ? Math.min(maxDays, Math.max(MIN_DEMO_DURATION_DAYS, Math.floor(rawDuration)))
        : codeType === 'full'
          ? 365
          : 7;
    }

    const rawMaxUses = Number(body.maxUses ?? 1);
    const rawMaxBranches = Number(body.maxBranches ?? 1);
    const rawTtlHours = Number(body.ttlHours ?? DEFAULT_CODE_TTL_HOURS);
    const maxUses = Number.isFinite(rawMaxUses)
      ? Math.min(MAX_DEMO_MAX_USES, Math.max(MIN_DEMO_MAX_USES, Math.floor(rawMaxUses)))
      : 1;
    const maxBranches = Number.isFinite(rawMaxBranches)
      ? Math.min(MAX_MAX_BRANCHES, Math.max(MIN_MAX_BRANCHES, Math.floor(rawMaxBranches)))
      : 1;
    const ttlHours = Number.isFinite(rawTtlHours)
      ? Math.min(MAX_CODE_TTL_HOURS, Math.max(MIN_CODE_TTL_HOURS, Math.floor(rawTtlHours)))
      : DEFAULT_CODE_TTL_HOURS;
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 60) : '';
    const revokePreviousUnused = body.revokePreviousUnused === true;

    const store = cfg.store;
    let revokedPrevCount = 0;
    if (revokePreviousUnused) {
      for (const existing of store.demoCodes) {
        if (typeof existing.revokedAtMs !== 'number' && existing.usedCount === 0) {
          existing.revokedAtMs = nowMs;
          existing.updatedAtMs = nowMs;
          revokedPrevCount += 1;
        }
      }
    }

    const activeCount = store.demoCodes.filter((c) => getDemoCodeStatus(c, nowMs) === 'active').length;
    if (activeCount >= MAX_ACTIVE_DEMO_CODES) {
      res.status(400).json({
        error: 'تم بلوغ الحد الأقصى للأكواد النشطة. يرجى إلغاء بعض الأكواد غير المستخدمة أولاً.',
      });
      return;
    }

    const plainCode = generateDemoCodePlain();
    const normalized = normalizeDemoCode(plainCode);
    const record: DemoCodeRecord = {
      id: crypto.randomUUID(),
      codeHash: hashPasswordScrypt(normalized),
      codeTail: normalized.slice(-4),
      label,
      codeType,
      allowedActivities,
      allowedModules,
      durationDays,
      maxUses,
      maxBranches,
      usedCount: 0,
      usedDevices: {},
      deactivatedDevices: {},
      updatedAtMs: nowMs,
      createdAtMs: nowMs,
      codeExpiresAtMs: nowMs + ttlHours * 60 * 60 * 1000,
      createdBy,
    };

    store.demoCodes = pruneDemoCodes([record, ...store.demoCodes], nowMs);
    store.demoHash = undefined;
    store.updatedAtMs = nowMs;
    const hint = `${DEMO_CODE_PREFIX}-•••••-•${record.codeTail}`;
    const scopeLabel = formatAllowedActivitiesAr(allowedActivities);
    appendLicenseAudit(
      store,
      {
        action: 'code_generated',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName: createdBy,
        codeHint: hint,
        deviceFingerprint: fp,
        details: `توليد كود ${codeType === 'full' ? 'كامل' : 'تجريبي'} (${scopeLabel} · ${formatAllowedModulesAr(allowedModules)} · ${formatDurationAr(durationDays)} · ${maxUses} جهاز · ${maxBranches} فرع${label ? ` · ${label}` : ''})${
          revokedPrevCount > 0 ? ` — تم إلغاء ${revokedPrevCount} كود سابق غير مستخدم` : ''
        }`,
      },
      true,
    );

    if (!(await persistLicenseStoreDurably())) {
      res.status(503).json({
        error: 'تعذّر حفظ الكود في مخزن التراخيص الدائم، فلم يتم إصداره. أعد المحاولة بعد قليل.',
      });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      code: plainCode,
      record: serializeDemoCode(record, nowMs),
    });
  });

  // Owner remotely upgrades allowed activities for any existing activation code
  app.post('/api/license/codes/upgrade', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'ترقية نشاط الأكواد متاحة لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    const cfg = getLicenseConfigState();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as {
      adminPassword?: unknown;
      id?: unknown;
      allowedActivities?: unknown;
      allowedModules?: unknown;
      actorName?: unknown;
    };
    const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword.trim() : '';
    const id = typeof body.id === 'string' ? body.id.trim().slice(0, 64) : '';
    const actorName =
      typeof body.actorName === 'string' && body.actorName.trim()
        ? body.actorName.trim().slice(0, 40)
        : 'المالك';
    if (!verifyFullPassword(adminPassword, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: 'فشل ترقية نشاط كود: كلمة مرور المالك غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور المالك (النسخة الكاملة) غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);

    const nextAllowed = parseAllowedActivitiesStrict(body.allowedActivities);
    if (!nextAllowed) {
      res.status(400).json({ error: 'يرجى اختيار نشاط مسموح واحد على الأقل أو كل الأنشطة.' });
      return;
    }
    const record = cfg.store.demoCodes.find((c) => c.id === id);
    if (!record) {
      res.status(404).json({ error: 'لم يتم العثور على الكود المطلوب.' });
      return;
    }
    if (typeof record.revokedAtMs === 'number') {
      res.status(400).json({ error: 'لا يمكن ترقية نشاط كود مُلغى.' });
      return;
    }

    const nextModules = body.allowedModules === undefined ? null : parseAllowedModulesStrict(body.allowedModules);
    if (body.allowedModules !== undefined && !nextModules) {
      res.status(400).json({ error: 'يرجى اختيار وحدة واحدة على الأقل أو كل الوحدات.' });
      return;
    }
    const prevLabel = formatAllowedActivitiesAr(record.allowedActivities);
    const nextLabel = formatAllowedActivitiesAr(nextAllowed);
    const prevModulesLabel = formatAllowedModulesAr(record.allowedModules);
    record.allowedActivities = nextAllowed;
    if (nextModules) record.allowedModules = nextModules;
    record.updatedAtMs = nowMs;
    cfg.store.updatedAtMs = nowMs;
    appendLicenseAudit(
      cfg.store,
      {
        action: 'activity_upgraded',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName,
        codeHint: `${DEMO_CODE_PREFIX}-•••••-•${record.codeTail}`,
        deviceFingerprint: fp,
        details: `ترقية نشاط الكود من (${prevLabel}) إلى (${nextLabel})${nextModules ? ` · الوحدات من (${prevModulesLabel}) إلى (${formatAllowedModulesAr(nextModules)})` : ''}${record.label ? ` · ${record.label}` : ''}.`,
      },
      true,
    );
    if (!(await persistLicenseStoreDurably())) {
      res.status(503).json({ error: 'تعذّر تأكيد حفظ الترقية في مخزن التراخيص الدائم. أعد المحاولة بعد قليل وتحقق من حالة الكود.' });
      return;
    }
    const fresh = loadLicenseStore().demoCodes.find((c) => c.id === record.id) || record;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ updated: true, record: serializeDemoCode(fresh, nowMs) });
  });

  // Owner deactivates a specific registered device from an activation code (frees the device slot)
  app.post('/api/license/codes/deactivate-device', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'إلغاء تفعيل الأجهزة متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    const cfg = getLicenseConfigState();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as {
      adminPassword?: unknown;
      id?: unknown;
      didHash?: unknown;
      actorName?: unknown;
    };
    const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword.trim() : '';
    const id = typeof body.id === 'string' ? body.id.trim().slice(0, 64) : '';
    const didHash = typeof body.didHash === 'string' ? body.didHash.trim().slice(0, 32) : '';
    const actorName =
      typeof body.actorName === 'string' && body.actorName.trim()
        ? body.actorName.trim().slice(0, 40)
        : 'المالك';
    if (!verifyFullPassword(adminPassword, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: 'فشل إلغاء تفعيل جهاز: كلمة مرور المالك غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور المالك (النسخة الكاملة) غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);

    const record = cfg.store.demoCodes.find((c) => c.id === id);
    if (!record) {
      res.status(404).json({ error: 'لم يتم العثور على الكود المطلوب.' });
      return;
    }
    const targetDid = Object.keys(record.usedDevices).find((k) => shortDigest(k) === didHash);
    if (!targetDid) {
      res.status(404).json({ error: 'لم يتم العثور على الجهاز المطلوب ضمن هذا الكود.' });
      return;
    }
    const removedInfo = record.deviceInfo?.[targetDid];
    delete record.usedDevices[targetDid];
    if (record.deviceInfo) delete record.deviceInfo[targetDid];
    if (record.expiredLoggedDevices) delete record.expiredLoggedDevices[targetDid];
    // Tombstone: a stale instance's union-merge must not resurrect it.
    record.deactivatedDevices = { ...(record.deactivatedDevices || {}), [targetDid]: nowMs };
    record.updatedAtMs = nowMs;
    record.usedCount = Object.keys(record.usedDevices).length;
    cfg.store.updatedAtMs = nowMs;
    appendLicenseAudit(
      cfg.store,
      {
        action: 'device_deactivated',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName,
        codeHint: `${DEMO_CODE_PREFIX}-•••••-•${record.codeTail}`,
        deviceFingerprint: fp,
        details: `تم إلغاء تفعيل الجهاز (${removedInfo?.label || 'جهاز'} · ${removedInfo?.fingerprint || didHash}). المستخدم الآن ${record.usedCount}/${record.maxUses}.`,
      },
      true,
    );

    if (!(await persistLicenseStoreDurably())) {
      res.status(503).json({ error: 'تعذّر تأكيد حفظ إلغاء تفعيل الجهاز في مخزن التراخيص الدائم. أعد المحاولة بعد قليل وتحقق من حالة الكود.' });
      return;
    }
    const fresh = loadLicenseStore().demoCodes.find((c) => c.id === record.id) || record;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ deactivated: true, record: serializeDemoCode(fresh, nowMs) });
  });

  // On-device owner upgrade of the client's current code-bound license without elevating session to owner
  app.post('/api/license/upgrade-activity', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.isOwner || !status.license.codeId) {
      res.status(400).json({ error: 'لا يوجد ترخيص عميل مقيّد مرتبط بهذه الجلسة.' });
      return;
    }
    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    const cfg = getLicenseConfigState();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as {
      adminPassword?: unknown;
      allowedActivities?: unknown;
      allowedModules?: unknown;
      actorName?: unknown;
    };
    const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword.trim() : '';
    const actorName =
      typeof body.actorName === 'string' && body.actorName.trim()
        ? body.actorName.trim().slice(0, 40)
        : 'المالك';
    if (!verifyFullPassword(adminPassword, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: 'فشل ترقية نشاط الجلسة الحالية: كلمة مرور المالك غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور المالك (النسخة الكاملة) غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);

    const nextAllowed = parseAllowedActivitiesStrict(body.allowedActivities);
    if (!nextAllowed) {
      res.status(400).json({ error: 'يرجى اختيار نشاط مسموح واحد على الأقل أو كل الأنشطة.' });
      return;
    }
    const record = cfg.store.demoCodes.find((c) => c.id === status.license.codeId);
    if (!record || typeof record.revokedAtMs === 'number') {
      res.status(404).json({ error: 'لم يتم العثور على الترخيص النشط أو تم إلغاؤه.' });
      return;
    }

    const nextModules = body.allowedModules === undefined ? null : parseAllowedModulesStrict(body.allowedModules);
    if (body.allowedModules !== undefined && !nextModules) {
      res.status(400).json({ error: 'يرجى اختيار وحدة واحدة على الأقل أو كل الوحدات.' });
      return;
    }
    const prevLabel = formatAllowedActivitiesAr(record.allowedActivities);
    const nextLabel = formatAllowedActivitiesAr(nextAllowed);
    record.allowedActivities = nextAllowed;
    if (nextModules) record.allowedModules = nextModules;
    record.updatedAtMs = nowMs;
    cfg.store.updatedAtMs = nowMs;
    appendLicenseAudit(
      cfg.store,
      {
        action: 'activity_upgraded',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName,
        codeHint: `${DEMO_CODE_PREFIX}-•••••-•${record.codeTail}`,
        deviceFingerprint: fp,
        details: `ترقية نشاط الترخيص على الجهاز من (${prevLabel}) إلى (${nextLabel}) بكلمة مرور المالك.`,
      },
      true,
    );
    if (!(await persistLicenseStoreDurably())) {
      res.status(503).json({ error: 'تعذّر تأكيد حفظ الترقية في مخزن التراخيص الدائم. أعد المحاولة بعد قليل.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildStatusResponse(req));
  });

  app.post('/api/license/demo-codes/revoke', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'إلغاء الأكواد متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    const cfg = getLicenseConfigState();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as { adminPassword?: unknown; id?: unknown; actorName?: unknown };
    const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword.trim() : '';
    const id = typeof body.id === 'string' ? body.id.trim().slice(0, 64) : '';
    const actorName =
      typeof body.actorName === 'string' && body.actorName.trim()
        ? body.actorName.trim().slice(0, 40)
        : 'المدير';
    if (!verifyFullPassword(adminPassword, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: 'فشل إلغاء كود تجريبي: كلمة مرور المدير غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور المدير (النسخة الكاملة) غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);

    const record = cfg.store.demoCodes.find((c) => c.id === id);
    if (!record) {
      res.status(404).json({ error: 'لم يتم العثور على الكود المطلوب.' });
      return;
    }
    if (typeof record.revokedAtMs !== 'number') {
      record.revokedAtMs = nowMs;
      record.updatedAtMs = nowMs;
      cfg.store.updatedAtMs = nowMs;
      appendLicenseAudit(
        cfg.store,
        {
          action: 'code_revoked',
          outcome: 'ok',
          timestampMs: nowMs,
          actorName,
          codeHint: `${DEMO_CODE_PREFIX}-•••••-•${record.codeTail}`,
          deviceFingerprint: fp,
          details: `تم إلغاء الكود${record.label ? ` (${record.label})` : ''}.`,
        },
        true,
      );
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ revoked: true, record: serializeDemoCode(record, nowMs) });
  });

  app.post('/api/license/demo-codes/revoke-all', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'إلغاء الأكواد متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    const cfg = getLicenseConfigState();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as { adminPassword?: unknown; actorName?: unknown };
    const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword.trim() : '';
    const actorName =
      typeof body.actorName === 'string' && body.actorName.trim()
        ? body.actorName.trim().slice(0, 40)
        : 'المدير';
    if (!verifyFullPassword(adminPassword, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: 'فشل إلغاء جميع الأكواد: كلمة مرور المدير غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور المدير (النسخة الكاملة) غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);

    let revokedCount = 0;
    for (const record of cfg.store.demoCodes) {
      if (typeof record.revokedAtMs !== 'number') {
        record.revokedAtMs = nowMs;
        record.updatedAtMs = nowMs;
        revokedCount += 1;
      }
    }
    cfg.store.demoHash = undefined;
    cfg.store.demoDevices = {};
    cfg.store.updatedAtMs = nowMs;
    appendLicenseAudit(
      cfg.store,
      {
        action: 'codes_revoked_all',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: `تم إلغاء جميع الأكواد التجريبية (${revokedCount} كود).`,
      },
      true,
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json({ revokedCount });
  });

  app.post('/api/license/update-passwords', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'تعديل كلمة المرور متاح لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const cfg = getLicenseConfigState();

    const ip = getClientIp(req);
    const did = getOrCreateDeviceId(parseCookies(req));
    const fp = computeDeviceFingerprint(req, did);
    const nowMs = Date.now();
    if (isRateLimited(ip, did, nowMs)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من المحاولات الفاشلة. يرجى الانتظار 5 دقائق ثم المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as {
      currentFullPassword?: unknown;
      newFullPassword?: unknown;
      revokeAllDemoCodes?: unknown;
      actorName?: unknown;
    };
    const currentFull = typeof body.currentFullPassword === 'string' ? body.currentFullPassword.trim() : '';
    const newFull = typeof body.newFullPassword === 'string' ? body.newFullPassword.trim() : '';
    const actorName =
      typeof body.actorName === 'string' && body.actorName.trim()
        ? body.actorName.trim().slice(0, 40)
        : 'المدير';

    if (!verifyFullPassword(currentFull, cfg)) {
      recordFailedAttempt(ip, did, nowMs);
      appendLicenseAudit(cfg.store, {
        action: 'verify_full_fail',
        outcome: 'fail',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: 'فشل تحديث كلمة مرور الترخيص: كلمة المرور الحالية غير صحيحة.',
      });
      res.status(401).json({ error: 'كلمة مرور النسخة الكاملة الحالية غير صحيحة.' });
      return;
    }
    clearFailedAttempts(ip, did);

    if (newFull.length < 10 || newFull.length > 100) {
      res.status(400).json({ error: 'يجب أن تتراوح كلمة المرور الجديدة بين 10 و100 حرف.' });
      return;
    }
    if (newFull === currentFull) {
      res.status(400).json({ error: 'كلمة المرور الجديدة نفس الحالية، اختر كلمة مختلفة.' });
      return;
    }
    // pwVer derives from fullHash, so changing it invalidates every
    // other owner session; only this response re-issues a fresh token.

    const store = cfg.store;
    store.ownerPasswordOverrideHash = hashPasswordScrypt(newFull);
    store.fullHash = store.ownerPasswordOverrideHash;
    store.demoHash = undefined;
    const revokeAll = body.revokeAllDemoCodes === true;
    if (revokeAll) {
      for (const record of store.demoCodes) {
        if (typeof record.revokedAtMs !== 'number') {
          record.revokedAtMs = nowMs;
        record.updatedAtMs = nowMs;
        }
      }
      store.demoDevices = {};
    }
    store.updatedAtMs = nowMs;
    appendLicenseAudit(
      store,
      {
        action: 'password_updated',
        outcome: 'ok',
        timestampMs: nowMs,
        actorName,
        deviceFingerprint: fp,
        details: revokeAll
          ? 'تم تحديث كلمة مرور النسخة الكاملة وإلغاء جميع الأكواد التجريبية.'
          : 'تم تحديث كلمة مرور النسخة الكاملة.',
      },
      true,
    );

    const nextCfg = getLicenseConfigState();
    const token = signLicenseToken({
      mode: 'full',
      isOwner: true,
      did,
      activatedAtMs: nowMs,
      expiresAtMs: null,
      issuedAtMs: nowMs,
      pwVer: nextCfg.fullVer,
    });
    res.setHeader('Set-Cookie', [formatCookie(req, LICENSE_COOKIE_NAME, token, 365 * 24 * 60 * 60)]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ updated: true });
  });

  app.post('/api/license/reset-demos', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || status.license.mode !== 'full' || !status.license.isOwner) {
      res.status(403).json({ error: 'إعادة ضبط الفترات التجريبية متاحة لحساب المالك (النسخة الكاملة) فقط.' });
      return;
    }
    const cfg = getLicenseConfigState();
    const did = getOrCreateDeviceId(parseCookies(req));
    cfg.store.demoDevices = {};
    appendLicenseAudit(
      cfg.store,
      {
        action: 'reset_demos',
        outcome: 'ok',
        timestampMs: Date.now(),
        actorName: 'المدير',
        deviceFingerprint: computeDeviceFingerprint(req, did),
        details: 'تمت إعادة ضبط سجلات الأجهزة التجريبية القديمة.',
      },
      true,
    );
    res.json({ reset: true });
  });

  app.post('/api/ai/suggest-item-image', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const aiIp = getClientIp(req);
    if (isKeyLimited(`ai:${aiIp}`, Date.now())) {
      res.status(429).json({ error: 'طلبات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.' });
      return;
    }
    bumpKey(`ai:${aiIp}`, Date.now());
    try {
      const licenseStatus = buildStatusResponse(req);
      if (!licenseStatus.license.valid) {
        res.status(403).json({
          error: licenseStatus.license.readOnly
            ? 'انتهى الترخيص، جدد للمتابعة. البرنامج في وضع القراءة فقط.'
            : 'يجب تفعيل الترخيص أولاً.',
        });
        return;
      }
      const body = req.body as { items?: SuggestInputItem[]; businessType?: string } | undefined;
      const rawItems = Array.isArray(body?.items) ? body.items : [];
      const rawBiz = typeof body?.businessType === 'string' ? body.businessType : '';
      const businessType: BusinessTypeKey = isValidBusinessTypeKey(rawBiz) ? rawBiz : 'general';
      const businessLabelMap: Record<BusinessTypeKey, string> = {
        seafood: 'أسماك ومأكولات بحرية',
        meat: 'لحوم وجزارة',
        poultry: 'دواجن وطيور',
        grills: 'مشويات وكباب',
        general: 'مطعم متنوع',
        cafe: 'كافيه ومشروبات',
      };

      const sanitizedItems = rawItems
        .slice(0, 40)
        .map((item, idx) => ({
          index: idx,
          id: typeof item?.id === 'string' ? item.id : undefined,
          name: typeof item?.name === 'string' ? item.name.trim().slice(0, 100) : '',
          category: typeof item?.category === 'string' ? item.category.trim().slice(0, 50) : '',
        }))
        .filter((item) => item.name.length > 0);

      if (sanitizedItems.length === 0) {
        res.status(400).json({ error: 'يرجى إدخال اسم الصنف أولاً لاقتراح صورة مشابهة.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'مفتاح GEMINI_API_KEY غير مضبوط. يرجى إضافته في إعدادات Secrets بالمنصة.',
        });
        return;
      }

      const promptPayload = sanitizedItems.map((item) => ({
        index: item.index,
        name: item.name,
        category: item.category || 'غير محدد',
      }));

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `نوع نشاط المطعم/المحل: ${businessLabelMap[businessType]}.\nطابق كل صنف من القائمة التالية مع أنسب صورة بصرية من المكتبة المتاحة:\n${JSON.stringify(promptPayload)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction: `أنت خبير تصنيف بصري لأصناف المطاعم والمحلات الغذائية في الأسواق العربية (مصر والخليج والشام): أسماك وبحريات، لحوم وجزارة، دواجن وطيور، مشويات وكباب، ومطاعم متنوعة.
لكل صنف في الإدخال، اختر أنسب مفتاح صورة (presetKey) من الخيارات الأحد عشر التالية فقط:
1. "mixed_grill": مشويات وكباب وكفتة وريش مشوية وطرب وميكس جريل وحواوشي وساندوتشات مشويات وبرجر مشوي وسجق.
2. "roasted_chicken": فراخ/دجاج مشوي على الفحم أو الشواية، شيش طاووق، دجاج تندوري أو مسحب، شاورما أو وجبات فراخ مطبوخة، أجنحة مشوية.
3. "beef_meat": لحوم حمراء طازجة غير مطبوخة مثل كندوز، بتلو، ضاني، ماعز، موزة، بوفتيك، ستيك نيء، لحم مفروم، كبدة طازجة، ريش نيئة، عرق فلتو.
4. "fresh_poultry": دواجن وطيور طازجة نيئة مثل فراخ كاملة، صدور بانيه، فيليه دجاج، وراك، دبابيس، كبد وقوانص، أجنحة نيئة، بط أو حمام أو رومي نيء.
5. "sides_salads": سلطات ومقبلات وأرز وخبز وحلويات ومشروبات وأطباق جانبية مثل طحينة، ثومية، حمص، بابا غنوج، مخلل، أرز بسمتي/صيادية/شعرية، بطاطس، شوربة، ملوخية، محشي، مشروبات.
6. "tilapia_nile": أسماك نيلية وطازجة كاملة مثل البلطي، الشبار، القراميط، المبروك، البياض النيلي الكامل.
7. "sea_bream_mullet": أسماك بحرية كاملة فضية أو حمراء مثل البوري، الدنيس، القاروص، اللوت، المكرونة، البربون، الشعور، الهامور، الناجل، الوقار، السيباس، السي بريم، السردين، المرجان، الرنجة والفسيخ الكامل.
8. "salmon_steak": شرائح أو فيليه سلمون برتقالي، تونة، ماكريل، كنعد شرائح، أو أسماك دهنية مقطعة شرائح/ستيك.
9. "shrimp_crustaceans": جمبري، روبيان، كابوريا، سلطعون، استاكوزا، قشريات، بطارخ أو أم الخلول/محار بقشره.
10. "calamari_fillet": فيليه سمك أبيض مخلي (مثل فيليه قشر بياض أو بانجاسيوس)، سبيط، كاليماري، حبار، أخطبوط، جندوفلي أو لحم محار مقشر.
11. "cooked_seafood": وجبات بحرية جاهزة أو مطبوخة مثل سمك مشوي، مقلي، سنجاري، صينية سمك، طاجن سي فود، أو وجبات غداء بحرية.

أعد مصفوفة JSON تحتوي على نفس عدد العناصر وبنفس رقم index مع سبب بصري عربي موجز (3 إلى 7 كلمات) في reasonAr.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: {
                  type: Type.INTEGER,
                  description: 'رقم العنصر المطابق لقائمة الإدخال',
                },
                presetKey: {
                  type: Type.STRING,
                  enum: VALID_PRESET_KEYS,
                  description: 'مفتاح الصورة المطابقة من الخيارات المتاحة',
                },
                reasonAr: {
                  type: Type.STRING,
                  description: 'وصف عربي موجز لسبب اختيار الصورة المشابهة',
                },
              },
              required: ['index', 'presetKey', 'reasonAr'],
            },
          },
        },
      });

      const rawText = (response.text ?? '[]').trim();
      let parsed: GeminiMatchItem[] = [];
      try {
        const json = JSON.parse(rawText);
        if (Array.isArray(json)) {
          parsed = json as GeminiMatchItem[];
        }
      } catch {
        res.status(502).json({ error: 'تعذر قراءة استجابة الذكاء الاصطناعي، يرجى المحاولة مرة أخرى.' });
        return;
      }

      const results = sanitizedItems.map((item) => {
        const matched = parsed.find((entry) => entry && Number(entry.index) === item.index);
        const key: PresetKey =
          matched && VALID_PRESET_KEYS.includes(matched.presetKey)
            ? matched.presetKey
            : FALLBACK_PRESET_BY_BUSINESS[businessType];
        const preset = PRESET_MAP[key];
        return {
          index: item.index,
          id: item.id,
          presetKey: key,
          imageUrl: preset.url,
          presetLabel: preset.label,
          reasonAr:
            typeof matched?.reasonAr === 'string' && matched.reasonAr.trim()
              ? matched.reasonAr.trim().slice(0, 120)
              : `صورة مشابهة: ${preset.label}`,
        };
      });

      res.json({ results });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')) {
        res.status(403).json({
          error: 'تعذر التحقق من مفتاح Gemini API. يرجى مراجعة المفتاح في Settings > Secrets.',
        });
        return;
      }
      if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
        res.status(429).json({
          error: 'تم تجاوز حد الطلبات المؤقت لـ Gemini API، يرجى الانتظار قليلاً ثم المحاولة.',
        });
        return;
      }
      res.status(500).json({ error: `تعذر اقتراح الصورة بالذكاء الاصطناعي: ${message}` });
    }
  });

  app.post('/api/ai/voice-order', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const aiIp = getClientIp(req);
    if (isKeyLimited(`aiVoice:${aiIp}`, Date.now())) {
      res.status(429).json({ error: 'طلبات صوتية كثيرة. انتظر قليلاً ثم حاول مرة أخرى.' });
      return;
    }
    bumpKey(`aiVoice:${aiIp}`, Date.now());
    try {
      const licenseStatus = buildStatusResponse(req);
      if (!licenseStatus.license.valid) {
        res.status(403).json({
          error: licenseStatus.license.readOnly
            ? 'انتهى الترخيص، جدد للمتابعة. البرنامج في وضع القراءة فقط.'
            : 'يجب تفعيل الترخيص أولاً.',
        });
        return;
      }

      const body = req.body as {
        audioBase64?: string;
        mimeType?: string;
        mode?: 'order' | 'dictate';
        businessType?: string;
        items?: Array<{
          id?: string;
          name?: string;
          unit?: string;
          sellPrice?: number;
          category?: string;
          sizes?: Array<{ id?: string; name?: string; price?: number }>;
        }>;
        tables?: string[];
      } | undefined;

      const mode = body?.mode === 'dictate' ? 'dictate' : 'order';
      const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      if (!audioBase64 || audioBase64.length < 100) {
        res.status(400).json({ error: 'لم يصل تسجيل صوتي صالح. اضغط المايك وتحدث بوضوح.' });
        return;
      }
      if (audioBase64.length > 5_200_000) {
        res.status(413).json({ error: 'حجم التسجيل كبير جداً. اختصر التسجيل لأقل من 45 ثانية.' });
        return;
      }
      const mimeType = normalizeAudioMime(body?.mimeType);
      if (!mimeType) {
        res.status(400).json({ error: 'صيغة الصوت غير مدعومة.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai || !getAudioGeminiClient()) {
        res.status(503).json({
          error: 'مفتاح GEMINI_API_KEY غير مضبوط. يرجى إضافته في إعدادات Secrets بالمنصة.',
        });
        return;
      }

      const transcript = await transcribeArabicAudio(
        audioBase64,
        mimeType,
        'هذا تسجيل بالعامية المصرية لموظف مطعم أو محل أسماك/مشويات/لحوم/كافيه يملي طلب بيع أو ملاحظة. اكتب النص بدقة تامة كما قيل بالعربية مع الأرقام والكميات والكسور (مثل: نص، ربع، تلات أرباع، كيلو ونص، اتنين) وأسماء الأصناف وطرق التحضير (مشوي، مقلي، سنجاري، بدون شطة، إلخ). أعد النص فقط بدون شرح أو مقدمات.',
      );

      if (!transcript) {
        res.status(422).json({ error: 'لم يُسمع كلام واضح في التسجيل. حاول الاقتراب من المايك والتحدث بوضوح.' });
        return;
      }

      if (mode === 'dictate') {
        res.json({ transcript });
        return;
      }

      const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 250) : [];
      const catalog = rawItems
        .map((it) => ({
          id: typeof it?.id === 'string' ? it.id.trim().slice(0, 128) : '',
          name: typeof it?.name === 'string' ? it.name.trim().slice(0, 100) : '',
          unit: typeof it?.unit === 'string' ? it.unit.trim().slice(0, 20) : '',
          category: typeof it?.category === 'string' ? it.category.trim().slice(0, 40) : '',
          sizes: Array.isArray(it?.sizes)
            ? it.sizes
                .slice(0, 12)
                .map((s) => ({
                  id: typeof s?.id === 'string' ? s.id.trim().slice(0, 80) : '',
                  name: typeof s?.name === 'string' ? s.name.trim().slice(0, 50) : '',
                }))
                .filter((s) => s.name)
            : [],
        }))
        .filter((it) => it.id && it.name);

      const catalogById = new Map(catalog.map((c) => [c.id, c]));
      const tables = Array.isArray(body?.tables)
        ? body.tables
            .slice(0, 60)
            .map((t) => (typeof t === 'string' ? t.trim().slice(0, 60) : ''))
            .filter(Boolean)
        : [];

      const rawBiz = typeof body?.businessType === 'string' ? body.businessType : '';
      const businessType: BusinessTypeKey = isValidBusinessTypeKey(rawBiz) ? rawBiz : 'general';
      const bizLabels: Record<BusinessTypeKey, string> = {
        seafood: 'أسماك ومأكولات بحرية',
        meat: 'لحوم وجزارة',
        poultry: 'دواجن وطيور',
        grills: 'مشويات وكباب',
        general: 'مطعم متنوع',
        cafe: 'كافيه ومشروبات',
      };

      const parseInteraction = await ai.interactions.create({
        model: 'gemini-helium',
        generation_config: { thinking_level: 'low' },
        system_instruction: `أنت محلل طلبات بيع ذكي لنظام نقاط بيع (POS) عربي في مصر (${bizLabels[businessType]}).
مهمتك قراءة كلام الكاشير بالعامية المصرية وتحويله إلى JSON منظم بدقة عالية باستخدام معرفات الأصناف الحقيقية من الكتالوج المرفق فقط.

قواعد مهمة جداً:
1. افهم الأرقام والكسور بالعامية المصرية بدقة:
   - «نص / نصف» = 0.5
   - «ربع» = 0.25
   - «تلت / ثلث» = 0.33
   - «تلات أرباع / تلات تربع / إلا ربع» = 0.75
   - «كيلو ونص» = 1.5
   - «كيلو وربع» = 1.25
   - «اتنين / اثنين / ٢» = 2
   - «تلاتة / ثلاثة» = 3
   - «ربع كيلو جمبري» = 0.25، ولو الصنف وحدته «جم» اضرب × 1000.
2. لو ذكر الكاشير طريقة تحضير أو ملاحظة لصنف محدد (مثل: مشوي، مقلي، سنجاري، ردة، زيت وليمون، بدون شطة، وسط، زيادة ملح)، ضعها في prepNote لنفس السطر.
3. لو ذكر حجماً موجوداً في sizes للصنف، أعد sizeId و sizeName المطابقين فقط.
4. لو طلب الكاشير صنفاً غير موجود في الكتالوج، لا تخترع itemId، بل ضعه في unmatchedItems.
5. استخرج إن ذُكر:
   - orderType: أحد القيم ('صالة' | 'سفري' | 'توصيل' | '')
   - paymentMethod: أحد القيم ('نقدي' | 'بطاقة' | 'تحويل بنكي' | 'آجل' | '') — (فيزا/كارت -> 'بطاقة'، إنستاباي/فودافون كاش/تحويل -> 'تحويل بنكي'، كاش -> 'نقدي'، على الحساب/شكك/آجل -> 'آجل').
   - discountAmount: مبلغ الخصم بالجنيه (رقم >= 0) لو ذكر خصماً بالجنيه فقط.
   - customerName, customerPhone, tableName, notes (ملاحظات عامة على الطلب).
6. أعد JSON مطابق للمخطط المطلوب فقط.`,
        input: JSON.stringify({
          transcript,
          catalog,
          tables,
        }),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              lines: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    itemId: { type: 'string' },
                    qty: { type: 'number' },
                    sizeId: { type: 'string' },
                    sizeName: { type: 'string' },
                    prepNote: { type: 'string' },
                  },
                  required: ['itemId', 'qty'],
                },
              },
              unmatchedItems: {
                type: 'array',
                items: { type: 'string' },
              },
              orderType: { type: 'string' },
              paymentMethod: { type: 'string' },
              discountAmount: { type: 'number' },
              customerName: { type: 'string' },
              customerPhone: { type: 'string' },
              tableName: { type: 'string' },
              notes: { type: 'string' },
            },
            required: ['lines', 'unmatchedItems'],
          },
        },
        store: false,
      });

      const rawJson = (parseInteraction.output_text ?? '{}').trim();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawJson) as Record<string, unknown>;
      } catch {
        res.status(502).json({
          error: 'تعذّر تحليل تفاصيل الطلب. يمكنك مراجعة النص والمحاولة مرة أخرى.',
          transcript,
        });
        return;
      }

      const rawLines = Array.isArray(parsed.lines) ? parsed.lines : [];
      const lines = rawLines
        .map((ln) => {
          const entry = ln as Record<string, unknown>;
          const itemId = typeof entry?.itemId === 'string' ? entry.itemId.trim() : '';
          const catalogItem = catalogById.get(itemId);
          if (!catalogItem) return null;
          const rawQty = Number(entry?.qty);
          if (!Number.isFinite(rawQty) || rawQty <= 0) return null;
          const qty = Math.min(1000, Math.round(rawQty * 1000) / 1000);
          const reqSizeId = typeof entry?.sizeId === 'string' ? entry.sizeId.trim() : '';
          const reqSizeName = typeof entry?.sizeName === 'string' ? entry.sizeName.trim() : '';
          const matchedSize = catalogItem.sizes.find(
            (s) => (reqSizeId && s.id === reqSizeId) || (reqSizeName && s.name === reqSizeName),
          );
          return {
            itemId: catalogItem.id,
            itemName: catalogItem.name,
            qty,
            ...(matchedSize ? { sizeId: matchedSize.id || undefined, sizeName: matchedSize.name } : {}),
            prepNote:
              typeof entry?.prepNote === 'string' ? entry.prepNote.trim().slice(0, 120) : '',
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .slice(0, 30);

      const unmatchedItems = Array.isArray(parsed.unmatchedItems)
        ? parsed.unmatchedItems
            .map((s) => (typeof s === 'string' ? s.trim().slice(0, 100) : ''))
            .filter(Boolean)
            .slice(0, 15)
        : [];

      const validOrderTypes = new Set(['صالة', 'سفري', 'توصيل']);
      const validPayments = new Set(['نقدي', 'بطاقة', 'تحويل بنكي', 'آجل']);
      const orderTypeRaw = typeof parsed.orderType === 'string' ? parsed.orderType.trim() : '';
      const paymentRaw = typeof parsed.paymentMethod === 'string' ? parsed.paymentMethod.trim() : '';
      const discountRaw = Number(parsed.discountAmount);

      res.json({
        transcript,
        lines,
        unmatchedItems,
        orderType: validOrderTypes.has(orderTypeRaw) ? orderTypeRaw : '',
        paymentMethod: validPayments.has(paymentRaw) ? paymentRaw : '',
        discountAmount:
          Number.isFinite(discountRaw) && discountRaw > 0
            ? Math.min(1000000, Math.round(discountRaw * 100) / 100)
            : 0,
        customerName:
          typeof parsed.customerName === 'string' ? parsed.customerName.trim().slice(0, 80) : '',
        customerPhone:
          typeof parsed.customerPhone === 'string' ? parsed.customerPhone.trim().slice(0, 30) : '',
        tableName: typeof parsed.tableName === 'string' ? parsed.tableName.trim().slice(0, 60) : '',
        notes: typeof parsed.notes === 'string' ? parsed.notes.trim().slice(0, 200) : '',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message === 'MISSING_GEMINI_API_KEY') {
        res.status(503).json({
          error: 'مفتاح GEMINI_API_KEY غير مضبوط. يرجى إضافته في إعدادات Secrets بالمنصة.',
        });
        return;
      }
      if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')) {
        res.status(403).json({
          error: 'تعذر التحقق من مفتاح Gemini API. يرجى مراجعة المفتاح في Settings > Secrets.',
        });
        return;
      }
      if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
        res.status(429).json({
          error: 'تم تجاوز حد الطلبات المؤقت لـ Gemini API، يرجى الانتظار قليلاً ثم المحاولة.',
        });
        return;
      }
      res.status(500).json({ error: `تعذر معالجة الأمر الصوتي على السيرفر: ${message}` });
    }
  });

  // ── Transparent, consent-based Push-to-Talk Intercom (Owner / Cashier / Kitchen) ──
  // Strictly NO silent or remote microphone activation: clients only POST clips
  // recorded intentionally on the sender's device with a visible indicator.
  app.get('/api/intercom/messages', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    ensureIntercomLoaded();
    const room = buildIntercomRoomKey(req.query.shopId, req.query.branchId);
    if (!room) {
      res.status(400).json({ error: 'معرّف المنشأة أو الفرع غير صالح.' });
      return;
    }
    const sinceMs = Number(req.query.since || 0);
    const list = pruneIntercomList(intercomRooms.get(room.roomKey) || []);
    intercomRooms.set(room.roomKey, list);
    const filtered =
      Number.isFinite(sinceMs) && sinceMs > 0
        ? list.filter((m) => m.createdAtMs > sinceMs)
        : list;
    res.json({ messages: filtered, serverNowMs: Date.now() });
  });

  app.get('/api/intercom/stream', (req: Request, res: Response) => {
    ensureIntercomLoaded();
    const room = buildIntercomRoomKey(req.query.shopId, req.query.branchId);
    if (!room) {
      res.status(400).json({ error: 'معرّف المنشأة أو الفرع غير صالح.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let set = intercomSseClients.get(room.roomKey);
    if (!set) {
      set = new Set<Response>();
      intercomSseClients.set(room.roomKey, set);
    }
    set.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, serverNowMs: Date.now() })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAlive);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const current = intercomSseClients.get(room.roomKey);
      if (current) {
        current.delete(res);
        if (current.size === 0) intercomSseClients.delete(room.roomKey);
      }
    });
  });

  app.post('/api/intercom/messages', async (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    const ip = getClientIp(req);
    if (isKeyLimited(`intercom:${ip}`, Date.now())) {
      res.status(429).json({ error: 'رسائل كثيرة متتالية. انتظر قليلاً ثم أعد المحاولة.' });
      return;
    }
    bumpKey(`intercom:${ip}`, Date.now());
    ensureIntercomLoaded();

    const licenseStatus = buildStatusResponse(req);
    if (!licenseStatus.license.valid) {
      res.status(403).json({
        error: licenseStatus.license.readOnly
          ? 'انتهى الترخيص، جدد للمتابعة.'
          : 'يجب تفعيل الترخيص أولاً.',
      });
      return;
    }

    const body = req.body as {
      shopId?: string;
      branchId?: string;
      senderId?: string;
      senderName?: string;
      senderRole?: string;
      targetChannel?: string;
      text?: string;
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      transcribe?: boolean;
    } | undefined;

    const room = buildIntercomRoomKey(body?.shopId, body?.branchId);
    if (!room) {
      res.status(400).json({ error: 'معرّف المنشأة أو الفرع غير صالح.' });
      return;
    }

    const rawChannel = String(body?.targetChannel ?? 'الكل').trim();
    const targetChannel: IntercomChannel = (INTERCOM_CHANNELS as readonly string[]).includes(rawChannel)
      ? (rawChannel as IntercomChannel)
      : 'الكل';

    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 300) : '';
    const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType = audioBase64 ? normalizeAudioMime(body?.mimeType) : '';

    if (!text && !audioBase64) {
      res.status(400).json({ error: 'اكتب رسالة أو سجّل صوتاً أولاً قبل الإرسال.' });
      return;
    }
    if (audioBase64 && !mimeType) {
      res.status(400).json({ error: 'صيغة الصوت غير مدعومة.' });
      return;
    }
    if (audioBase64.length > 1_400_000) {
      res.status(413).json({ error: 'حجم الرسالة الصوتية كبير جداً (الحد الأقصى 30 ثانية).' });
      return;
    }

    let transcript = '';
    if (audioBase64 && body?.transcribe === true && getAudioGeminiClient()) {
      try {
        transcript = await transcribeArabicAudio(
          audioBase64,
          mimeType || 'audio/webm',
          'هذا تواصل صوتي قصير بالعامية المصرية بين المالك والكاشير والمطبخ داخل مطعم. اكتب ما قيل بدقة واختصار بالعربية فقط.',
        );
        transcript = transcript.slice(0, 300);
      } catch {
        // Still deliver the voice clip even if transcription is temporarily unavailable
        transcript = '';
      }
    }

    const durNum = Number(body?.durationSec || 0);
    const record: IntercomMessageRecord = {
      id: `icm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      roomKey: room.roomKey,
      shopId: room.shopId,
      branchId: room.branchId,
      senderId: sanitizeRoomToken(body?.senderId, 'staff') || 'staff',
      senderName: (typeof body?.senderName === 'string' ? body.senderName.trim() : '').slice(0, 60) || 'مستخدم',
      senderRole: (typeof body?.senderRole === 'string' ? body.senderRole.trim() : '').slice(0, 30) || 'موظف',
      targetChannel,
      text,
      transcript,
      audioBase64,
      mimeType: mimeType || '',
      durationSec: Number.isFinite(durNum) && durNum > 0 ? Math.min(45, Math.round(durNum)) : 0,
      announcedConsent: true,
      createdAtMs: Date.now(),
    };

    const list = pruneIntercomList([...(intercomRooms.get(room.roomKey) || []), record]);
    intercomRooms.set(room.roomKey, list);
    persistIntercomStore();
    broadcastIntercomEvent(room.roomKey, 'message', record);
    res.status(201).json({ message: record });
  });

  app.delete('/api/intercom/messages/:id', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    ensureIntercomLoaded();
    const room = buildIntercomRoomKey(req.query.shopId, req.query.branchId);
    const id = sanitizeRoomToken(req.params.id, '');
    if (!room || !id) {
      res.status(400).json({ error: 'بيانات الحذف غير صالحة.' });
      return;
    }
    const existing = intercomRooms.get(room.roomKey) || [];
    const next = existing.filter((m) => m.id !== id);
    if (next.length !== existing.length) {
      intercomRooms.set(room.roomKey, next);
      persistIntercomStore();
      broadcastIntercomEvent(room.roomKey, 'deleted', { id });
    }
    res.json({ deleted: true, id });
  });

  app.post('/api/intercom/clear', (req: Request, res: Response) => {
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
    ensureIntercomLoaded();
    const body = req.body as { shopId?: string; branchId?: string } | undefined;
    const room = buildIntercomRoomKey(body?.shopId, body?.branchId);
    if (!room) {
      res.status(400).json({ error: 'معرّف المنشأة أو الفرع غير صالح.' });
      return;
    }
    intercomRooms.delete(room.roomKey);
    persistIntercomStore();
    broadcastIntercomEvent(room.roomKey, 'cleared', { roomKey: room.roomKey });
    res.json({ cleared: true });
  });

  const ETA_ENDPOINTS = {
    preprod: {
      tokenUrl: 'https://id.preprod.eta.gov.eg/connect/token',
      submitUrl: 'https://api.preprod.invoicing.eta.gov.eg/api/v1/documentsubmissions',
    },
    prod: {
      tokenUrl: 'https://id.eta.gov.eg/connect/token',
      submitUrl: 'https://api.invoicing.eta.gov.eg/api/v1/documentsubmissions',
    },
  } as const;

  app.get('/api/eta/status', (req: Request, res: Response) => {
    const status = buildStatusResponse(req);
    res.setHeader('Cache-Control', 'no-store');
    if (!status.license.valid) {
      res.status(403).json({ configured: false, environment: 'preprod', message: 'الجلسة غير مفعّلة.' });
      return;
    }
    const clientId = (process.env.ETA_CLIENT_ID || '').trim();
    const clientSecret = (process.env.ETA_CLIENT_SECRET || '').trim();
    const envName = (process.env.ETA_ENVIRONMENT || '').trim() === 'prod' ? 'prod' : 'preprod';
    res.json({
      configured: Boolean(clientId && clientSecret),
      environment: envName,
    });
  });

  app.post('/api/eta/submit', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!verifyLicensePostOrigin(req)) {
      res.status(403).json({ message: 'طلب غير مصرح به.' });
      return;
    }
    const status = buildStatusResponse(req);
    if (!status.license.valid || !(status.license.isOwner || status.license.codeType === 'full')) {
      res.status(403).json({ message: 'إرسال الفواتير الإلكترونية متاح للترخيص الكامل فقط.' });
      return;
    }
    const etaIp = getClientIp(req);
    if (isKeyLimited(`eta:${etaIp}`, Date.now())) {
      res.status(429).json({ message: 'محاولات إرسال كثيرة. انتظر قليلاً ثم حاول مرة أخرى.' });
      return;
    }
    bumpKey(`eta:${etaIp}`, Date.now());
    const clientId = (process.env.ETA_CLIENT_ID || '').trim();
    const clientSecret = (process.env.ETA_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      res.status(503).json({
        message:
          'بيانات الربط بمنظومة الفاتورة الإلكترونية المصرية (ETA_CLIENT_ID و ETA_CLIENT_SECRET) غير مُعدّة على الخادم بعد. أضفهما في إعدادات الاستضافة (Secrets) ثم أعد المحاولة.',
      });
      return;
    }

    const body = (req.body || {}) as { document?: unknown; environment?: unknown };
    const envKey =
      body.environment === 'prod' ? 'prod' : body.environment === 'preprod' ? 'preprod' : null;
    if (!envKey) {
      res.status(400).json({ message: 'بيئة منظومة ETA غير صالحة (يجب أن تكون preprod أو prod).' });
      return;
    }
    const doc = body.document;
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      res.status(400).json({ message: 'مستند الفاتورة الإلكترونية غير صالح.' });
      return;
    }
    const docObj = doc as Record<string, unknown>;
    const issuer = docObj.issuer as Record<string, unknown> | undefined;
    const issuerId = typeof issuer?.id === 'string' ? issuer.id.trim() : '';
    if (!/^\d{9}$/.test(issuerId)) {
      res.status(400).json({ message: 'رقم التسجيل الضريبي للمُصدِر يجب أن يتكون من 9 أرقام.' });
      return;
    }
    const internalId = typeof docObj.internalID === 'string' ? docObj.internalID.trim() : '';
    if (!internalId || internalId.length > 100) {
      res.status(400).json({ message: 'الرقم الداخلي للفاتورة (internalID) مفقود أو غير صالح.' });
      return;
    }
    if (
      !Array.isArray(docObj.invoiceLines) ||
      docObj.invoiceLines.length === 0 ||
      docObj.invoiceLines.length > 500
    ) {
      res.status(400).json({ message: 'يجب أن تحتوي الفاتورة على صنف واحد على الأقل.' });
      return;
    }
    if (
      typeof docObj.totalAmount !== 'number' ||
      !Number.isFinite(docObj.totalAmount) ||
      docObj.totalAmount < 0
    ) {
      res.status(400).json({ message: 'إجمالي الفاتورة غير صالح.' });
      return;
    }

    const endpoints = ETA_ENDPOINTS[envKey];
    try {
      const formParams = new URLSearchParams();
      formParams.set('grant_type', 'client_credentials');
      formParams.set('client_id', clientId);
      formParams.set('client_secret', clientSecret);
      formParams.set('scope', 'InvoicingAPI');

      const tokenRes = await fetch(endpoints.tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: formParams.toString(),
        signal: AbortSignal.timeout(15000),
      });
      const tokenPayload = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: unknown;
        error?: unknown;
      };
      if (!tokenRes.ok || typeof tokenPayload.access_token !== 'string' || !tokenPayload.access_token) {
        const errCode = typeof tokenPayload.error === 'string' ? tokenPayload.error.slice(0, 60) : '';
        res.status(502).json({
          message: errCode
            ? `تعذرت المصادقة مع منظومة ETA (${errCode}). تحقق من ETA_CLIENT_ID و ETA_CLIENT_SECRET والبيئة المختارة.`
            : 'تعذرت المصادقة مع منظومة ETA. تحقق من بيانات الاعتماد والبيئة المختارة.',
        });
        return;
      }

      const submitRes = await fetch(endpoints.submitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenPayload.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ documents: [docObj] }),
        signal: AbortSignal.timeout(15000),
      });
      const submitPayload = (await submitRes.json().catch(() => ({}))) as {
        submissionId?: unknown;
        acceptedDocuments?: unknown;
        rejectedDocuments?: unknown;
        error?: { message?: unknown; details?: Array<{ message?: unknown }> };
      };
      const submissionId =
        typeof submitPayload.submissionId === 'string' ? submitPayload.submissionId.slice(0, 100) : undefined;
      const accepted = Array.isArray(submitPayload.acceptedDocuments)
        ? (submitPayload.acceptedDocuments as Array<Record<string, unknown>>)
        : [];
      const rejected = Array.isArray(submitPayload.rejectedDocuments)
        ? (submitPayload.rejectedDocuments as Array<Record<string, unknown>>)
        : [];

      if (accepted.length > 0) {
        const first = accepted[0];
        res.json({
          status: 'submitted',
          uuid: typeof first.uuid === 'string' ? first.uuid.slice(0, 100) : undefined,
          longId: typeof first.longId === 'string' ? first.longId.slice(0, 150) : undefined,
          submissionId,
          message: 'تم إرسال الفاتورة بنجاح إلى منظومة الفاتورة الإلكترونية المصرية (ETA).',
        });
        return;
      }

      if (rejected.length > 0) {
        const firstRej = rejected[0];
        const errObj = firstRej.error as { message?: unknown; details?: Array<{ message?: unknown }> } | undefined;
        const firstDetail =
          Array.isArray(errObj?.details) && typeof errObj.details[0]?.message === 'string'
            ? errObj.details[0].message.trim().slice(0, 220)
            : typeof errObj?.message === 'string'
              ? errObj.message.trim().slice(0, 220)
              : '';
        res.json({
          status: 'rejected',
          submissionId,
          message: firstDetail
            ? `رفضت منظومة ETA الفاتورة: ${firstDetail}`
            : 'رفضت منظومة ETA الفاتورة. راجع بيانات الفاتورة وأكواد الأصناف.',
        });
        return;
      }

      if (!submitRes.ok) {
        const topErr =
          typeof submitPayload.error?.message === 'string'
            ? submitPayload.error.message.trim().slice(0, 200)
            : '';
        res.status(502).json({
          message: topErr
            ? `رد غير مقبول من منظومة ETA (${submitRes.status}): ${topErr}`
            : `تعذر إرسال الفاتورة إلى منظومة ETA (رمز الحالة ${submitRes.status}).`,
        });
        return;
      }

      res.json({
        status: 'submitted',
        submissionId,
        message: 'تم استلام طلب الإرسال من منظومة ETA.',
      });
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        res.status(504).json({
          message: 'انتهت مهلة الاتصال بمنظومة الفاتورة الإلكترونية المصرية (ETA). يرجى المحاولة لاحقاً.',
        });
        return;
      }
      res.status(502).json({
        message: 'تعذر الاتصال بخوادم منظومة الفاتورة الإلكترونية المصرية (ETA).',
      });
    }
  });

  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    process.env.DISABLE_HMR = process.env.DISABLE_HMR ?? 'true';
    const hmrDisabled = process.env.DISABLE_HMR === 'true';

    if (hmrDisabled) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.type('application/javascript');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : undefined,
        ws: hmrDisabled ? false : undefined,
        watch: hmrDisabled ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const setNoStoreHeaders = (res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };

    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/registerSW.js') ||
            normalized.endsWith('/manifest.webmanifest') ||
            normalized.endsWith('/version.json')
          ) {
            setNoStoreHeaders(res);
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );

    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        setNoStoreHeaders(res);
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not built');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
