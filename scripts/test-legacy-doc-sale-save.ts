// Run: npx tsx scripts/test-legacy-doc-sale-save.ts
// Bug (2026-12-21, after PR #49 sync, cloud 237): owner saving a sale in
// main branch got permission-denied on his own Google account. The sale
// batch touches item stock, branchStock and the shop counter; legacy
// cloud docs carrying fields/values today's rules validators reject made
// the whole batch fail. Fix: rules allow counter-only / stock-only writes
// on legacy docs, client full-replaces branchStock with a valid unit,
// integer counters, and upload sanitizes items/branchStock.
import { readFileSync } from 'node:fs';
import { Timestamp } from 'firebase/firestore';
import { prepareUploadDoc } from '../src/services/localToCloudSync';
import { sanitizedItemDoc, sanitizedShopDoc, validUnitOrDefault } from '../src/services/shopService';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };
const TS = { __serverTs: true };

const item = prepareUploadDoc('items', {
  id: 'i1', ownerId: 'local_offline_shop', name: 'سمك', category: 'أسماك', unit: 'حبة',
  buyPrice: -5, sellPrice: 99999999, stockQty: 10, minStock: 999999, active: true,
  legacyJunk: 'x', itemKind: 'غريب', businessType: 'nope',
}, 'uid1', TS);
ok('legacy item unit mapped to valid unit', item.data.unit === 'قطعة');
ok('legacy item prices/stock clamped', item.data.buyPrice === 0 && item.data.sellPrice === 1000000 && item.data.minStock === 100000);
ok('legacy item unknown keys/kind/business dropped',
  !('legacyJunk' in item.data) && !('itemKind' in item.data) && !('businessType' in item.data));

const bs = prepareUploadDoc('branchStock', {
  id: 'main__i1', branchId: 'main', itemId: 'i1', itemName: 'سمك', unit: 'كيلو',
  stockQty: 9, minStock: 1, extra: 1,
}, 'uid1', TS);
ok('legacy branchStock sanitized', bs.data.unit === 'قطعة' && !('extra' in bs.data) && bs.data.updatedAt === TS);

const rules = readFileSync('firestore.rules', 'utf8');
ok('rules: counter-only legacy shop update allowed',
  rules.includes('Legacy shop docs') && rules.includes("affectedKeys().hasAny(['nextSaleSeq'])"));
ok('rules: stock-only legacy item update allowed', rules.includes('Legacy item with fields/values'));
ok('rules: legacy branchStock stock fields allowed', rules.includes('Legacy entry with extra/invalid unchanged fields'));

const svc = readFileSync('src/services/shopService.ts', 'utf8');
ok('branchStock full-replaced, no merge keeping legacy fields', !svc.includes('merge: true'));
ok('branchStock unit sanitized on save', svc.includes('unit: validUnitOrDefault(item.unit)'));
ok('sale counter integer-floored in reservation transaction',
  svc.includes('const current = Math.max(1, Math.floor(Number((snap.data() as ShopProfile)[key]) || 1));'));

// PR #51: all items still failed after PR #50, so the blocker is a shared
// doc (shop counter / item / branchStock), not one item. Sale/purchase
// batches now full-replace sanitized item + shop docs (self-healing), and
// rules let the owner replace his own doc with a fully valid one.
ok('unit alias كيلو -> كجم (shrimp weighed, not قطعة)', validUnitOrDefault('كيلو') === 'كجم');
ok('unit alias حبة -> قطعة', validUnitOrDefault('حبة') === 'قطعة');

const created = Timestamp.fromMillis(1700000000000);
const shrimp = sanitizedItemDoc({
  id: 'i9', ownerId: 'local_offline_shop', name: 'جمبري', category: 'أسماك', unit: 'كيلو' as never,
  buyPrice: 15, sellPrice: 20, stockQty: 10.15, minStock: 1, active: true,
  createdAt: created, legacyJunk: 'x',
} as never, 'uid1', 5.15);
ok('sanitized shrimp doc valid shape', !!shrimp && shrimp.unit === 'كجم' && shrimp.stockQty === 5.15
  && shrimp.ownerId === 'uid1' && shrimp.createdAt === created && !('legacyJunk' in shrimp));
ok('item without Timestamp createdAt falls back', sanitizedItemDoc({
  id: 'i9', ownerId: 'uid1', name: 'جمبري', category: 'أسماك', unit: 'كجم',
  buyPrice: 15, sellPrice: 20, stockQty: 10.15, minStock: 1, active: true,
} as never, 'uid1', 5.15) === null);

const shopDoc = sanitizedShopDoc({
  ownerId: 'uid1', shopName: 'محل', currency: 'ر.س', phone: '', address: '',
  nextSaleSeq: 238.7, nextPurchaseSeq: 'x' as never, createdAt: created, legacyJunk: 1,
} as never, 'uid1', { nextSaleSeq: 239 });
ok('sanitized shop doc counters int, junk dropped', !!shopDoc && shopDoc.nextSaleSeq === 239
  && shopDoc.nextPurchaseSeq === 1 && !('legacyJunk' in shopDoc) && shopDoc.createdAt === created);

ok('rules: owner full-valid shop replace allowed', rules.includes('Owner replacing his own profile'));
ok('rules: counter validates changed counter only', rules.includes('Only\n          // the counter actually changed'));
ok('rules: owner full-valid item replace allowed', rules.includes('Owner replacing his own item'));
ok('rules: branchStock owner repair allowed', rules.includes('repairs legacy'));
// Counter moved out of the sale batch into an atomic reservation
// transaction (duplicate-number fix): a legacy shop doc can no longer fail
// the whole sale batch, and two devices cannot reserve the same seq.
ok('sale batch full-replaces item; counter reserved by transaction',
  svc.includes('sanitizedItemDoc(item, uid, nextQty)')
  && svc.includes('runTransaction(db')
  && !svc.includes('sanitizedShopDoc(shop, uid, { nextSaleSeq:'));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
