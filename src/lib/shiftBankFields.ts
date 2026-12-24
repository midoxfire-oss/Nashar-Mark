// Bank totals stored on a closed cashier shift at close time
// (computeShiftTotals). They are OPTIONAL on the shift record: shifts
// closed before these fields existed — or restored from an old backup —
// simply do not have them. Absence must stay absence: never invent 0 and
// never recompute historical values. A stored explicit 0 is real data
// and must survive export -> restore -> re-export.
export interface ShiftBankFields {
  bankInOther?: number;
  bankOutOther?: number;
  expectedBank?: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function storedNumber(raw: unknown): number | undefined {
  // Only a real finite number counts as stored. null/undefined/strings/
  // NaN are treated as absent so old backups gain no invented values.
  return typeof raw === 'number' && Number.isFinite(raw) ? round2(raw) : undefined;
}

/** Extract the bank fields exactly as stored, omitting absent ones. */
export function preservedShiftBankFields(raw: unknown): ShiftBankFields {
  if (!raw || typeof raw !== 'object') return {};
  const s = raw as Record<string, unknown>;
  const out: ShiftBankFields = {};
  const bankInOther = storedNumber(s.bankInOther);
  if (bankInOther !== undefined) out.bankInOther = Math.max(0, bankInOther);
  const bankOutOther = storedNumber(s.bankOutOther);
  if (bankOutOther !== undefined) out.bankOutOther = Math.max(0, bankOutOther);
  const expectedBank = storedNumber(s.expectedBank);
  // expectedBank may legitimately be negative (bank out > bank in).
  if (expectedBank !== undefined) out.expectedBank = expectedBank;
  return out;
}
