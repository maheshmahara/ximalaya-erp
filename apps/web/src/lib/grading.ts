// Mirror of ProcurementEngine.register_cherry_intake (apps/api/src/modules/procurement/service.py).
// The tablet shows this as a preview; the server's result is what gets booked.
// Keep the two in step when the rules change.

export type Grade = 'GRADE_A' | 'GRADE_B' | 'GRADE_C' | 'UNGRADED';

/** Only fresh red cherry goes through the Brix / floaters / hours check at the collection point. */
export const needsCherryQC = (variety: string) => variety === 'RED_CHERRY';

export interface GradeInput {
  hoursSincePicking: number;
  brix: number;
  floatersPct: number;
  defectPct: number;
  baseRate: number;
}

export interface GradeResult {
  grade: Grade;
  ratePerKg: number;
  overdue: boolean;
  reason: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export const GRADE_A_BONUS = 8;
export const PULP_DEADLINE_HOURS = 8;

export function gradeCherry(i: GradeInput): GradeResult {
  const overdue = i.hoursSincePicking > PULP_DEADLINE_HOURS;
  if (!overdue && i.brix >= 18 && i.floatersPct <= 5 && i.defectPct <= 3) {
    return { grade: 'GRADE_A', ratePerKg: round2(i.baseRate + GRADE_A_BONUS), overdue, reason: `Base + रु ${GRADE_A_BONUS} bonus` };
  }
  if (i.brix >= 15 && i.floatersPct <= 12) {
    return {
      grade: 'GRADE_B',
      ratePerKg: round2(i.baseRate * 0.9),
      overdue,
      reason: overdue ? 'Over 8 hours since picking: 90% of base' : '90% of base rate',
    };
  }
  return { grade: 'GRADE_C', ratePerKg: round2(i.baseRate * 0.75), overdue, reason: '75% of base rate' };
}

/** Dry cherry, parchment and green bean: paid at the day's rate for that product, graded later at the store. */
export function priceUngraded(baseRate: number): GradeResult {
  return { grade: 'UNGRADED', ratePerKg: round2(baseRate), overdue: false, reason: 'Day rate for this product' };
}

export const GRADE_LABEL: Record<Grade, string> = {
  GRADE_A: 'Grade A',
  GRADE_B: 'Grade B',
  GRADE_C: 'Grade C',
  UNGRADED: 'Not graded',
};
