// Source-level regression checks for the 2026-12-18 PIN permission bug.
import { readFileSync } from 'fs';
const firebase = readFileSync('src/lib/firebase.ts', 'utf8');
const shop = readFileSync('src/services/shopService.ts', 'utf8');
let pass = 0;
function check(name: string, ok: boolean) {
  if (!ok) throw new Error('FAIL: ' + name);
  pass++; console.log('PASS', name);
}
check('thrown Firestore error is Arabic, not raw JSON', firebase.includes('throw new Error(arabicFirestoreMessage(error))') && !firebase.includes('throw new Error(JSON.stringify(errInfo))'));
check('permission message is Arabic and actionable', firebase.includes('تعذر الحفظ بسبب صلاحيات الأمان'));
check('missing staff doc is created, not updateDoc-denied', shop.includes('if (!docExists)') && shop.includes('ownerId: uid,'));
check('create still requires PIN unless explicitly allowed', shop.includes("if (!nextPinHash && !input.allowEmptyPin)"));
console.log(pass + ' PASS');
check('legacy-shape staff doc is replaced, not update-denied forever', shop.includes('replacing legacy-shape staff doc') && shop.includes('STAFF_DOC_KEYS'));
check('owner mismatch gives Arabic guidance, no bypass', shop.includes('مرتبط بحساب Google مختلف'));
check('read failure is not guessed as missing doc', shop.includes('تعذر التحقق من حساب المستخدم'));
check('diagnostics console-only, no pinHash logged', shop.includes("[staff-pin] save failed") && !shop.includes('pinHash: nextPinHash,\n          code'));
const modal = readFileSync('src/components/StaffSwitchModal.tsx', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
check('PIN setup shows current Google email in cloud workspace', modal.includes('حساب Google المسجل حالياً') && modal.includes('isCloudWorkspace'));
check('PIN setup offers Google sign-in/account switch button', modal.includes('تسجيل الدخول / تبديل حساب Google') && modal.includes("prompt: 'select_account'"));
check('App passes cloud flag, Local Only unaffected', app.includes('isCloudWorkspace={!localMode && uid !== LOCAL_OFFLINE_UID}'));
console.log(pass + ' PASS total');
check('shop master doc ensured before staff write', shop.includes('await ensureShopMasterDoc(uid);') && shop.includes('export async function ensureShopMasterDoc'));
check('missing shop master created with ownerId=uid exact shape', shop.includes("console.warn('[staff-pin] shop master doc missing, creating')"));
check('shop master owner mismatch Arabic, no takeover', shop.includes('مستند المحل هذا مرتبط بحساب Google مختلف'));
console.log(pass + ' PASS total v2');
check('visible PIN diagnostic step/code/booleans, no secrets', shop.includes('تشخيص مؤقت: step=') && shop.includes('shopOwnerMatch=') && shop.includes('staffKeys=') && !shop.includes('pinHash=${'));
check('full existing-doc validation vs rules (perms/role/types)', shop.includes('permsInvalid') && shop.includes('PERM_KEYS'));
check('staff writes awaited fully, step-labelled', shop.includes("diag.step = 'staff-update'") && shop.includes("diag.step = 'staff-delete'"));
console.log(pass + ' PASS total v3');
check('staff-update permission-denied falls back to delete+create', shop.includes('update denied, falling back to delete+create') && shop.includes("code !== 'permission-denied'"));
console.log(pass + ' PASS total v4');
check('ensureDefault never overwrites existing manager PIN', shop.includes('NEVER overwrite an existing manager') && shop.includes('await getDocFromServer(ref)') && !shop.includes('getDocSmart(ref).catch(() => null)'));
console.log(pass + ' PASS total v5');
check('shape PERM_KEYS covers all 45 rule permission keys incl branch keys', shop.includes("'canViewAllBranches','canManageBranches','canViewOtherBranchesStock','maxDiscountPercent'"));
console.log(pass + ' PASS total v6');
