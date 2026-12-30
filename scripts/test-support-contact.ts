import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  normalizeSupportPhone,
  sanitizeSupportPhone,
  supportTelUrl,
  supportWhatsAppUrl,
  SUPPORT_NOT_SET_MESSAGE,
} from '../src/lib/supportContact';
import { createBackupSnapshot } from '../src/services/shopService';

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed++; console.log('ok -', name); };

// Dummy numbers only — the real central number is typed by Ahmed in the owner panel.
check('international + number with spaces/dashes normalizes', () => {
  assert.equal(normalizeSupportPhone('+20 100-123-4567'), '201001234567');
  assert.equal(normalizeSupportPhone('+966 55 123 4567'), '966551234567');
});

check('00 prefix normalizes like +', () => {
  assert.equal(normalizeSupportPhone('00201001234567'), '201001234567');
  assert.equal(normalizeSupportPhone('00 966-55-123-4567'), '966551234567');
});

check('parentheses/dots/Arabic-Indic digits normalize', () => {
  assert.equal(normalizeSupportPhone('(+20) 100.123.4567'), '201001234567');
  assert.equal(normalizeSupportPhone('+٢٠١٠٠١٢٣٤٥٦٧'), '201001234567');
});

check('local EG/SA mobile completed from shop market', () => {
  assert.equal(normalizeSupportPhone('01001234567', 'EG'), '201001234567');
  assert.equal(normalizeSupportPhone('0551234567', 'SA'), '966551234567');
});

check('empty/invalid rejected (never a dead silent button)', () => {
  for (const bad of ['', '   ', null, undefined, 'abc', '+20', '01001234567', '123', '+201001234567890123']) {
    assert.equal(normalizeSupportPhone(bad as never), null, String(bad));
  }
  assert.equal(SUPPORT_NOT_SET_MESSAGE, 'رقم الدعم لسه ما اتضبطش.');
});

check('whatsapp url is wa.me with prefilled Arabic message naming نشار-مارك', () => {
  const url = supportWhatsAppUrl('201001234567');
  assert.ok(url.startsWith('https://wa.me/201001234567?text='));
  assert.match(decodeURIComponent(url), /نشار-مارك/);
});

check('tel url carries +digits', () => {
  assert.equal(supportTelUrl('966551234567'), 'tel:+966551234567');
});

check('sanitize stores +digits, keeps empty empty, keeps invalid visible', () => {
  assert.equal(sanitizeSupportPhone(' 0100 123 4567 ', 'EG'), '+201001234567');
  assert.equal(sanitizeSupportPhone(''), '');
  assert.equal(sanitizeSupportPhone('غير معروف'), 'غير معروف');
});

check('backup snapshot carries supportPhone', () => {
  const snap = createBackupSnapshot({
    shop: {
      ownerId: 'u1', shopName: 'x', currency: 'ج.م', phone: '', address: '',
      nextSaleSeq: 1, nextPurchaseSeq: 1, market: 'EG', supportPhone: '+201001234567',
    } as never,
    items: [], parties: [], stocktakes: [], sales: [], purchases: [], treasury: [],
  });
  assert.equal(snap.shop.supportPhone, '+201001234567');
});

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

check('shop settings: support number read-only note, no editable field, not saved', () => {
  const s = read('src/components/SettingsModal.tsx');
  assert.ok(s.includes('رقم الدعم مركزي ويضبطه مالك البرنامج'));
  assert.ok(s.includes('لا يمكن تغييره من إعدادات المحل'));
  assert.ok(!s.includes('supportPhone'), 'settings must not carry per-shop supportPhone');
});

check('labelled «تواصل / دعم» entry in header and home grid (not icon-only)', () => {
  const s = read('src/App.tsx');
  assert.ok((s.match(/تواصل \/ دعم/g) || []).length >= 3);
  assert.ok(s.includes('setSupportOpen(true)'));
  assert.ok(s.includes('<SupportContactModal onClose='));
  assert.ok(!s.includes('shop.supportPhone'), 'old per-shop value must not override central');
  assert.ok(s.includes('fetchCentralSupportContact()'), 'central fetched/cached on load');
});

check('modal fetches central on open, cache fallback, واتساب + اتصال, not-set message', () => {
  const s = read('src/components/SupportContactModal.tsx');
  assert.ok(s.includes('fetchCentralSupportContact'));
  assert.ok(s.includes('readCachedCentralSupportContact'));
  assert.ok(s.includes('واتساب') && s.includes('اتصال هاتفي'));
  assert.ok(s.includes('SUPPORT_NOT_SET_MESSAGE'));
  assert.ok(!s.includes('ضبط الرقم من الإعدادات'));
  assert.ok(s.includes('openExternalUrl(supportWhatsAppUrl(digits))'));
  assert.ok(s.includes('supportTelUrl(digits)'));
});

check('owner panel is the only place to change it, with owner password', () => {
  const s = read('src/components/OwnerLicensePanel.tsx');
  assert.ok(s.includes('رقم التواصل / الدعم المركزي'));
  assert.ok(s.includes('saveCentralSupportContact'));
  assert.ok(s.includes('حفظ رقم الدعم المركزي'));
});

check('server: namespaced central store, public GET, owner-only POST, no rules change needed', () => {
  const srv = read('server.ts');
  assert.ok(srv.includes("SUPPORT_CONTACT_PROGRAM_KEY = 'nashar-mark'"));
  assert.ok(srv.includes("app.get('/api/support-contact'"));
  assert.ok(srv.includes("app.post('/api/support-contact'"));
  assert.ok(srv.includes('تغيير رقم الدعم المركزي متاح لحساب المالك'));
  assert.ok(srv.includes('verifyFullPassword(adminPassword, cfg)'));
  assert.ok(srv.includes('normalizeCentralSupportPhone'));
  assert.ok(!read('firestore.rules').includes('supportContact'), 'server-only storage, rules untouched');
});

check('no hard-coded support number in new code', () => {
  for (const p of ['src/lib/supportContact.ts', 'src/components/SupportContactModal.tsx', 'src/components/OwnerLicensePanel.tsx']) {
    assert.ok(!/\d{9,}/.test(read(p).replace(/x+/g, '')), p);
  }
});

console.log(`\n${passed} checks passed`);
