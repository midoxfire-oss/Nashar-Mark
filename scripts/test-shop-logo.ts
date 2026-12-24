// Shop logo on invoice: sanitize, backup round-trip, receipt header/footer.
import { readFileSync } from 'node:fs';
import { DEFAULT_INVOICE_FOOTER_MESSAGE, sanitizeInvoiceFooterMessage, sanitizeShopLogoUrl } from '../src/types/shop';
import { createBackupSnapshot } from '../src/services/shopService';
import { saveShopIdentityOverride, mergeShopIdentityOverride } from '../src/lib/shopIdentityOverride';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };

const logo = 'data:image/png;base64,iVBORw0KGgo=';
ok('valid png logo accepted', sanitizeShopLogoUrl(logo) === logo);
ok('jpeg/webp accepted', sanitizeShopLogoUrl('data:image/jpeg;base64,abcd') !== '' && sanitizeShopLogoUrl('data:image/webp;base64,abcd') !== '');
ok('remote url rejected', sanitizeShopLogoUrl('https://example.com/logo.png') === '');
ok('svg/script rejected', sanitizeShopLogoUrl('data:image/svg+xml;base64,PHNjcmlwdD4=') === '');
ok('oversized rejected', sanitizeShopLogoUrl('data:image/png;base64,' + 'A'.repeat(46000)) === '');
ok('empty stays empty', sanitizeShopLogoUrl('') === '' && sanitizeShopLogoUrl(undefined) === '');

const snap = createBackupSnapshot({
  shop: { ownerId: 'u1', shopName: 'مطعم تجريبي', currency: 'ر.س', phone: '', address: '', nextSaleSeq: 1, nextPurchaseSeq: 1, logoUrl: logo } as never,
  items: [], parties: [], stocktakes: [], sales: [], purchases: [], treasury: [],
});
ok('backup includes logo', snap.shop.logoUrl === logo);
const snap2 = createBackupSnapshot({
  shop: { ownerId: 'u1', shopName: 'x', currency: 'ر.س', phone: '', address: '', nextSaleSeq: 1, nextPurchaseSeq: 1 } as never,
  items: [], parties: [], stocktakes: [], sales: [], purchases: [], treasury: [],
});
ok('backup without logo omits it', snap2.shop.logoUrl === undefined);

const receipt = readFileSync(new URL('../src/components/PrintReceiptModal.tsx', import.meta.url), 'utf8');
ok('receipt header uses shop logo', receipt.includes('shop.logoUrl') && receipt.includes('<img'));
ok('footer credit Nashar Group', receipt.includes('Powered by Nashar Group'));
ok('small Marsaa mark only in footer', receipt.indexOf('<MersaaLogo') > receipt.indexOf('receipt-footer') && (receipt.match(/<MersaaLogo/g) || []).length === 1);
const settings = readFileSync(new URL('../src/components/SettingsModal.tsx', import.meta.url), 'utf8');
ok('settings upload+remove', settings.includes('compressShopLogoFile') && settings.includes('إزالة الشعار'));
const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
ok('rules allow logoUrl capped', rules.includes("'logoUrl'") && rules.includes("data.get('logoUrl', '').size() <= 45000"));

const svc = readFileSync(new URL('../src/services/shopService.ts', import.meta.url), 'utf8');
ok('logo written separately from core settings', svc.includes('const logoPatch') && !svc.includes('patch.logoUrl = sanitizeShopLogoUrl'));
ok('logo failure keeps name saved + explicit error', svc.includes('تم حفظ اسم المحل والإعدادات، لكن تعذّر حفظ الشعار'));
ok('receipt header uses current shop name', receipt.includes('const sellerName = (shop.shopName'));
ok('device-first identity override saved before cloud write', svc.includes('saveShopIdentityOverride(uid'));
ok('profile subscription merges device identity', svc.includes('mergeShopIdentityOverride(uid, lastShop)'));
ok('override cleared only for cloud-accepted fields', svc.includes('clearShopIdentityOverrideFields(uid, acceptedIdentity)') && !svc.includes('clearShopIdentityOverride(uid)'));
// Phone/address: device-first save survives cloud profile with empty fields,
// and receipt header prefers current shop contact over old '' sale snapshot.
const store = new Map<string,string>();
(globalThis as never as {localStorage:unknown}).localStorage = {
  getItem:(k:string)=>store.get(k)??null, setItem:(k:string,v:string)=>{store.set(k,v);}, removeItem:(k:string)=>{store.delete(k);}
};
(globalThis as never as {window:unknown}).window = { dispatchEvent: () => true };
saveShopIdentityOverride('u1', { phone: '0560000000', address: 'الهفوف' });
const merged = mergeShopIdentityOverride('u1', { ownerId:'u1', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1 } as never);
ok('phone/address survive reopen over empty cloud', merged?.phone === '0560000000' && merged?.address === 'الهفوف');
ok('receipt prefers current shop phone/address', receipt.includes("const sellerPhone = (shop.phone") && receipt.includes("const sellerAddress = (shop.address"));
ok('rules allow phone/address capped', rules.includes("data.get('phone', '').size() <= 30") && rules.includes("data.get('address', '').size() <= 150"));
ok('settings save writes phone/address device-first', svc.includes('updates.phone !== undefined') && svc.includes('phone: clampStr(updates.phone'));
// Editable footer thank-you message: default preserved, custom capped,
// device-first save survives empty cloud, backup round-trip, rules capped.
ok('default footer message preserved', DEFAULT_INVOICE_FOOTER_MESSAGE === 'شكراً لتعاملكم معنا');
ok('custom footer trimmed + capped 120', sanitizeInvoiceFooterMessage('  أهلاً بكم  ') === 'أهلاً بكم' && sanitizeInvoiceFooterMessage('x'.repeat(200)).length === 120);
ok('empty footer falls back to default in receipt', receipt.includes('sanitizeInvoiceFooterMessage(shop.invoiceFooterMessage) || DEFAULT_INVOICE_FOOTER_MESSAGE'));
ok('settings editable footer field', settings.includes('رسالة الشكر في آخر الفاتورة') && settings.includes('INVOICE_FOOTER_MESSAGE_MAX'));
saveShopIdentityOverride('u1', { invoiceFooterMessage: 'رسالة المحل الخاصة' });
const mergedFooter = mergeShopIdentityOverride('u1', { ownerId:'u1', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1 } as never);
ok('footer message survives reopen over empty cloud', mergedFooter?.invoiceFooterMessage === 'رسالة المحل الخاصة');
const snapFooter = createBackupSnapshot({ shop: { ownerId:'u1', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, invoiceFooterMessage:'رسالة المحل الخاصة' } as never, items:[], parties:[], stocktakes:[], sales:[], purchases:[], treasury:[] });
ok('backup includes footer message', snapFooter.shop.invoiceFooterMessage === 'رسالة المحل الخاصة');
ok('footer written separately + explicit cloud error', svc.includes('const footerMessagePatch') && svc.includes('تعذّر حفظ الرسالة سحابيًا'));
ok('rules allow footer message capped', rules.includes("'invoiceFooterMessage'") && rules.includes("data.get('invoiceFooterMessage', '').size() <= 120"));
// Newer server footer wins over stale pending local footer.
saveShopIdentityOverride('u2', { invoiceFooterMessage: 'محلية قديمة' });
const baseShop = { ownerId:'u2', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, invoiceFooterMessage:'خادم أول', updatedAt:{ toMillis:()=>Date.now()-1000 } } as never;
ok('pending local footer kept on first sighting', mergeShopIdentityOverride('u2', baseShop)?.invoiceFooterMessage === 'محلية قديمة');
const newerShop = { ...(baseShop as object), invoiceFooterMessage:'خادم أحدث', updatedAt:{ toMillis:()=>Date.now()+60000 } } as never;
ok('newer server footer supersedes stale local', mergeShopIdentityOverride('u2', newerShop)?.invoiceFooterMessage === 'خادم أحدث');
// Footer edge: first server value seen after failed save is newer/different
// (no baseline ever recorded) — local pending must not overwrite it.
saveShopIdentityOverride('u3', { invoiceFooterMessage: 'محلية معلقة' });
const firstNewer = { ownerId:'u3', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, invoiceFooterMessage:'خادم أحدث أول مرة', updatedAt:{ toMillis:()=>Date.now()+60000 } } as never;
ok('first-sighting newer server footer wins over pending local', mergeShopIdentityOverride('u3', firstNewer)?.invoiceFooterMessage === 'خادم أحدث أول مرة');
// With a save-time baseline, an unrelated updatedAt bump keeping the same
// server footer must not drop the pending local footer.
saveShopIdentityOverride('u4', { invoiceFooterMessage: 'محلية معلقة' }, { invoiceFooterMessage: 'خادم قديم' });
const bumpedSame = { ownerId:'u4', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, invoiceFooterMessage:'خادم قديم', updatedAt:{ toMillis:()=>Date.now()+60000 } } as never;
ok('baseline: unrelated bump keeps pending local footer', mergeShopIdentityOverride('u4', bumpedSame)?.invoiceFooterMessage === 'محلية معلقة');
// Explicit empty footer on server (cleared) newer than pending local wins;
// a missing field is not a clear and must keep the pending local value.
saveShopIdentityOverride('u5', { invoiceFooterMessage: 'محلية معلقة' });
const clearedNewer = { ownerId:'u5', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, invoiceFooterMessage:'', updatedAt:{ toMillis:()=>Date.now()+60000 } } as never;
ok('explicit empty newer server footer wins over pending local', mergeShopIdentityOverride('u5', clearedNewer)?.invoiceFooterMessage === '');
saveShopIdentityOverride('u6', { invoiceFooterMessage: 'محلية معلقة' });
const missingNewer = { ownerId:'u6', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, updatedAt:{ toMillis:()=>Date.now()+60000 } } as never;
ok('missing footer field keeps pending local', mergeShopIdentityOverride('u6', missingNewer)?.invoiceFooterMessage === 'محلية معلقة');
saveShopIdentityOverride('u7', { invoiceFooterMessage: 'محلية معلقة' }, { invoiceFooterMessage: 'خادم قديم' });
const clearedAfterBaseline = { ownerId:'u7', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, invoiceFooterMessage:'', updatedAt:{ toMillis:()=>Date.now()+60000 } } as never;
ok('server clear after baseline wins over pending local', mergeShopIdentityOverride('u7', clearedAfterBaseline)?.invoiceFooterMessage === '');
saveShopIdentityOverride('u8', { invoiceFooterMessage: 'محلية معلقة' }, { invoiceFooterMessage: '' });
const bumpedEmpty = { ownerId:'u8', shopName:'x', currency:'ر.س', phone:'', address:'', nextSaleSeq:1, nextPurchaseSeq:1, invoiceFooterMessage:'', updatedAt:{ toMillis:()=>Date.now()+60000 } } as never;
ok('baseline explicit empty: unrelated bump keeps pending local', mergeShopIdentityOverride('u8', bumpedEmpty)?.invoiceFooterMessage === 'محلية معلقة');
saveShopIdentityOverride('u9', { invoiceFooterMessage: 'محلية معلقة' }, { invoiceFooterMessage: null });
ok('missing baseline then explicit empty clear wins', mergeShopIdentityOverride('u9', { ...bumpedEmpty as object, ownerId:'u9' } as never)?.invoiceFooterMessage === '');
ok('cloud backup server-confirmed snapshots', svc.includes('getDocsFromServer(query(collection(db') && svc.includes('getDocFromServer(doc(db') && !svc.includes('fromCache && !isNetworkOnline'));
console.log(`\n${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
