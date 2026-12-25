import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { readFileSync } from 'fs';
const rules = readFileSync(process.argv[2] || 'firestore.rules', 'utf8');
const env = await initializeTestEnvironment({ projectId: 'marsaa-rules-test', firestore: { rules, host: '127.0.0.1', port: 18080 } });
await env.clearFirestore();
let fails = 0;
async function t(label, fn, expectOk) {
  try { const r = await fn(); const ok = expectOk; console.log(label, '=> OK', r?.exists?.() ?? '', ok ? 'PASS' : 'FAIL(expected deny)'); if (!ok) fails++; }
  catch (e) { console.log(label, '=> DENIED', e.code, expectOk ? 'FAIL(expected ok)' : 'PASS'); if (expectOk) fails++; }
}
const uid = 'NewUserUid1234567890AbCdEfGh';
const db = env.authenticatedContext(uid, { email: 'new@example.com', email_verified: true }).firestore({ experimentalForceLongPolling: true });
const initial = { ownerId: uid, shopName: 'نشار', currency: 'ج.م', businessType: 'general', phone: '', address: '', nextSaleSeq: 1, nextPurchaseSeq: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
await t('new-owner-get-missing-own-shop', () => getDoc(doc(db, 'shops', uid)), true);
await t('new-owner-create-own-shop', () => setDoc(doc(db, 'shops', uid), initial), true);
await t('owner-get-existing-own-shop', () => getDoc(doc(db, 'shops', uid)), true);
const otherUid = 'OtherUid1234567890AbCdEfGhIj';
const other = env.authenticatedContext(otherUid, { email: 'other@example.com', email_verified: true }).firestore({ experimentalForceLongPolling: true });
await t('other-get-shop-denied', () => getDoc(doc(other, 'shops', uid)), false);
await t('other-create-in-owner-path-denied', () => setDoc(doc(other, 'shops', uid), { ...initial, ownerId: otherUid }), false);
await t('other-get-missing-own-shop', () => getDoc(doc(other, 'shops', otherUid)), true);
await t('other-create-own-shop-isolated', () => setDoc(doc(other, 'shops', otherUid), { ...initial, ownerId: otherUid }), true);
const noEmailUid = 'NoEmailUid1234567890AbCdEfGh';
const noEmail = env.authenticatedContext(noEmailUid, {}).firestore({ experimentalForceLongPolling: true });
await t('no-email-owner-get-missing-own-shop', () => getDoc(doc(noEmail, 'shops', noEmailUid)), true);
await t('no-email-owner-create-own-shop', () => setDoc(doc(noEmail, 'shops', noEmailUid), { ...initial, ownerId: noEmailUid }), true);
const anon = env.unauthenticatedContext().firestore({ experimentalForceLongPolling: true });
await t('anon-get-denied', () => getDoc(doc(anon, 'shops', uid)), false);
await env.cleanup();
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
process.exit(fails ? 1 : 0);
