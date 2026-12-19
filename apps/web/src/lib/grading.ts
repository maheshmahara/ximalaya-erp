// Mirror of ProcurementEngine.register_cherry_intake (apps/api/src/modules/procurement/service.py).
// The tablet shows this as a preview; the server's result is what gets booked.
// Keep the two in step when the rules change.

export type Grade = 'GRADE_A' | 'GRADE_B' | 'GRADE_C' | 'UNGRADED';

/** Fresh red cherry is checked by Brix / floaters / hours; the dry products by moisture and defects. */
export const needsCherryQC = (variety: string) => variety === 'RED_CHERRY';

// Moisture (M1 meter) and defect limits for the dry products.
// Mirror of DRY_RULES in apps/api/src/modules/procurement/service.py: change both together.
export interface DryRule {
  moistA: [number, number]; // % moisture range for Grade A
  moistB: [number, number]; // % moisture range for Grade B
  defectA: number; // max defects/foreign matter % for Grade A
  defectB: number; // max for Grade B
}
export const DRY_RULES: Record<string, DryRule> = {
  DRY_CHERRY: { moistA: [9, 12.5], moistB: [8, 14], defectA: 5, defectB: 10 },
  PARCHMENT: { moistA: [9.5, 12.5], moistB: [9, 13.5], defectA: 3, defectB: 6 },
  GREEN_BEANS: { moistA: [9.5, 12.5], moistB: [9, 13], defectA: 3, defectB: 8 },
};
export const MIN_MOISTURE_READINGS = 3;

export interface DryGradeInput {
  variety: string;
  moisturePct: number; // average of the meter readings
  defectPct: number;
  baseRate: number;
}

const inRange = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;

export function gradeDry(i: DryGradeInput): GradeResult {
  const rule = DRY_RULES[i.variety];
  if (!rule) return priceUngraded(i.baseRate);
  if (inRange(i.moisturePct, rule.moistA) && i.defectPct <= rule.defectA) {
    return { grade: 'GRADE_A', ratePerKg: round2(i.baseRate), overdue: false, reason: 'Moisture and defects within Grade A limits' };
  }
  if (inRange(i.moisturePct, rule.moistB) && i.defectPct <= rule.defectB) {
    return { grade: 'GRADE_B', ratePerKg: round2(i.baseRate * 0.9), overdue: false, reason: 'Within Grade B limits' };
  }
  const wet = i.moisturePct > rule.moistB[1];
  return {
    grade: 'GRADE_C',
    ratePerKg: round2(i.baseRate * 0.75),
    overdue: false,
    reason: wet ? 'Too wet, needs re-drying' : 'Below Grade B limits',
  };
}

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
    return { grade: 'GRADE_A', ratePerKg: round2(i.baseRate + GRADE_A_BONUS), overdue, reason: 'Top quality, delivered in time' };
  }
  if (i.brix >= 15 && i.floatersPct <= 12) {
    return {
      grade: 'GRADE_B',
      ratePerKg: round2(i.baseRate * 0.9),
      overdue,
      reason: overdue ? 'Over 8 hours since picking' : 'Within Grade B limits',
    };
  }
  return { grade: 'GRADE_C', ratePerKg: round2(i.baseRate * 0.75), overdue, reason: 'Below Grade B limits' };
}

/** Dry cherry, parchment and green bean: paid at the day's rate for that product, graded later at the store. */
export function priceUngraded(baseRate: number): GradeResult {
  return { grade: 'UNGRADED', ratePerKg: round2(baseRate), overdue: false, reason: 'Not graded' };
}

export const GRADE_LABEL: Record<Grade, string> = {
  GRADE_A: 'Grade A',
  GRADE_B: 'Grade B',
  GRADE_C: 'Grade C',
  UNGRADED: 'Not graded',
};
