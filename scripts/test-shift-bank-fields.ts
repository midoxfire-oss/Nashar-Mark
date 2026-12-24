import { readFileSync } from 'node:fs';
import { preservedShiftBankFields } from '../src/lib/shiftBankFields';

let pass = 0;
const ok = (n: string, c: boolean) => { console.log(c ? 'PASS' : 'FAIL', n); if (c) pass++; else process.exitCode = 1; };

// Stored values incl. explicit 0 survive; absent stays absent.
const a = preservedShiftBankFields({ bankInOther: 70, bankOutOther: 20, expectedBank: 50 });
ok('nonzero bank fields preserved', a.bankInOther === 70 && a.bankOutOther === 20 && a.expectedBank === 50);
const b = preservedShiftBankFields({ bankInOther: 0, bankOutOther: 0, expectedBank: 0 });
ok('explicit zeros preserved as present keys', 'expectedBank' in b && b.expectedBank === 0 && b.bankInOther === 0);
const old = preservedShiftBankFields({ id: 'shf-old', cashInOther: 5 });
ok('old backup: absent fields stay absent, no invented 0', !('bankInOther' in old) && !('bankOutOther' in old) && !('expectedBank' in old));
ok('null/string/NaN treated as absent', Object.keys(preservedShiftBankFields({ bankInOther: null, bankOutOther: '20', expectedBank: NaN })).length === 0);
ok('negative expectedBank preserved', preservedShiftBankFields({ expectedBank: -20 }).expectedBank === -20);

// Export -> JSON -> restore-mapping -> re-export round trip (export slice
// spreads the shift; both restore whitelists apply the helper).
const closed = [
  { id: 'shf-1', status: 'مغلقة', cashInOther: 10, cashOutOther: 3, expectedCash: 107, bankInOther: 70, bankOutOther: 20, expectedBank: 50 },
  { id: 'shf-2', status: 'مغلقة', cashInOther: 0, cashOutOther: 0, expectedCash: 100, bankInOther: 0, bankOutOther: 0, expectedBank: 0 },
  { id: 'shf-3', status: 'مغلقة', cashInOther: 5, cashOutOther: 0, expectedCash: 105 },
];
const exported = JSON.parse(JSON.stringify(closed));
const restored = exported.map((s: any) => ({ id: s.id, cashInOther: s.cashInOther, cashOutOther: s.cashOutOther, expectedCash: s.expectedCash, ...preservedShiftBankFields(s) }));
const reExported = JSON.parse(JSON.stringify(restored));
ok('round trip shf-1 fields by id/value', reExported[0].bankInOther === 70 && reExported[0].bankOutOther === 20 && reExported[0].expectedBank === 50);
ok('round trip shf-2 explicit 0 present after re-export', 'expectedBank' in reExported[1] && reExported[1].expectedBank === 0);
ok('round trip shf-3 old shift gains nothing', !('expectedBank' in reExported[2]));
ok('cash fields unchanged through round trip', reExported.every((s: any, i: number) => s.cashInOther === closed[i].cashInOther && s.expectedCash === closed[i].expectedCash));

// Both restore paths wired; type carries optional fields; Z shows only when present.
const svc = readFileSync('src/services/restaurantService.ts', 'utf8');
ok('local + firestore restore both preserve bank fields', (svc.match(/\.\.\.preservedShiftBankFields\(s\)/g) || []).length === 2);
ok('close still computes bank totals', svc.includes('bankInOther: roundMoney(bankInOther)') && svc.includes('expectedBank,'));
const types = readFileSync('src/types/shop.ts', 'utf8');
ok('CashierShift type has optional bank fields', types.includes('bankInOther?: number') && types.includes('expectedBank?: number'));
const z = readFileSync('src/components/PrintZReportModal.tsx', 'utf8');
ok('Z report bank lines only when present (absent != 0)', z.includes('shift.expectedBank !== undefined') && z.includes('البنكي المتوقع'));
console.log(`${pass} PASS`);
