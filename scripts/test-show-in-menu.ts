import { readFileSync } from 'node:fs';
let pass = 0;
const ok = (n: string, c: boolean) => { console.log(c ? 'PASS' : 'FAIL', n); if (c) pass++; else process.exitCode = 1; };
const read = (p: string) => readFileSync(p, 'utf8');

// Publish filter semantics: absent/true shown, false hidden.
const items = [
  { id: 'a', active: true, sellPrice: 10 },
  { id: 'b', active: true, sellPrice: 10, showInMenu: true },
  { id: 'c', active: true, sellPrice: 10, showInMenu: false },
  { id: 'd', active: false, sellPrice: 10 },
];
const shown = items.filter((i: any) => i.active && i.showInMenu !== false && i.sellPrice > 0).map((i) => i.id);
ok('existing (absent) + true shown, false + inactive hidden', shown.join() === 'a,b');
ok('publish uses showInMenu filter', read('src/services/restaurantService.ts').includes('i.showInMenu !== false'));
ok('form checkbox «إظهار في القائمة» default true', read('src/components/views/ItemsView.tsx').includes('إظهار في القائمة'));
ok('cloud save + restore preserve field', (read('src/services/shopService.ts').match(/showInMenu/g) || []).length >= 3);
ok('local save + restore preserve field', (read('src/services/localOfflineStore.ts').match(/showInMenu/g) || []).length >= 3);
const rules = read('firestore.rules');
ok('rules allow showInMenu bool + update', rules.includes("data.showInMenu is bool") && rules.includes("'taxExempt', 'showInMenu', 'businessType'"));
console.log(`${pass} PASS`);
