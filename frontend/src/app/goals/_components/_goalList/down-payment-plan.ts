import { FHSA_ANNUAL_LIMIT, FHSA_LIFETIME_LIMIT } from "@/lib/contribution-room";
import { parseDateOnly } from "@/lib/financial-profile";

/**
 * Splits what's left to save for a down payment between the FHSA and the TFSA, calendar year by
 * calendar year. Saving at an even monthly pace, each year needs its share of the remainder; the
 * FHSA takes as much of that as its $8,000-a-year and $40,000-lifetime limits allow (plus up to
 * $8,000 of room carried forward from a year the plan didn't fill), and the rest spills into the
 * TFSA (still tax-free for a home purchase, just not deductible).
 */

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export type DownPaymentYear = {
  year: number;
  /** This year's share of the remaining savings at an even monthly pace. */
  plannedAmount: number;
  /**
   * FHSA room available this year: $8,000 plus whatever the plan left unused last year (up to
   * $8,000 more). For the current year it's the $8,000 minus what's already been contributed.
   */
  fhsaRoom: number;
  /** The part of it the FHSA can take this year. */
  fhsaAmount: number;
  /** The part that doesn't fit in the FHSA, to put in the TFSA instead. */
  tfsaAmount: number;
};

export type DownPaymentPlan = {
  years: DownPaymentYear[];
  totalFhsaAmount: number;
  totalTfsaAmount: number;
  /** FHSA room left this calendar year after what's already been contributed. */
  fhsaRoomLeftThisYear: number;
  /** FHSA lifetime room left after everything contributed so far. */
  fhsaLifetimeRoomLeft: number;
};

export type DownPaymentPlanInput = {
  /** Money still needed to hit the goal. */
  remainingAmount: number;
  /** The goal's `YYYY-MM-DD` target date. */
  targetDate: string | null;
  /** Net FHSA contributions made so far this calendar year (across all of the user's FHSAs). */
  contributedThisYear: number;
  /** Net FHSA contributions made so far, ever. */
  contributedLifetime: number;
  today: Date;
};

/** UTC midnight of a year/month/day, so day counts never drift across daylight-saving changes. */
function utcDay(year: number, monthIndex: number, day: number): number {
  return Date.UTC(year, monthIndex, day);
}

/**
 * Builds the year-by-year FHSA/TFSA split, or null when there's no plan to make: nothing left to
 * save, no target date, or a target date that has already arrived.
 */
export function buildDownPaymentPlan(input: DownPaymentPlanInput): DownPaymentPlan | null {
  const target = parseDateOnly(input.targetDate);
  if (!target || input.remainingAmount <= 0) return null;

  const start = utcDay(input.today.getFullYear(), input.today.getMonth(), input.today.getDate());
  const end = target.getTime();
  const totalDays = (end - start) / MILLISECONDS_PER_DAY;
  if (totalDays <= 0) return null;

  const currentYear = input.today.getFullYear();
  const fhsaRoomLeftThisYear = Math.max(FHSA_ANNUAL_LIMIT - input.contributedThisYear, 0);
  const fhsaLifetimeRoomLeft = Math.max(FHSA_LIFETIME_LIMIT - input.contributedLifetime, 0);

  let lifetimeRoomRemaining = fhsaLifetimeRoomLeft;
  // Room the plan leaves unused in one year carries into the next, capped at one year's limit.
  let carriedForwardRoom = 0;
  const years: DownPaymentYear[] = [];

  for (let year = currentYear; year <= target.getUTCFullYear(); year++) {
    const segmentStart = Math.max(start, utcDay(year, 0, 1));
    const segmentEnd = Math.min(end, utcDay(year + 1, 0, 1));
    const segmentDays = (segmentEnd - segmentStart) / MILLISECONDS_PER_DAY;
    if (segmentDays <= 0) continue;

    const plannedAmount = (input.remainingAmount * segmentDays) / totalDays;
    const fhsaRoom =
      year === currentYear ? fhsaRoomLeftThisYear : FHSA_ANNUAL_LIMIT + carriedForwardRoom;
    const fhsaAmount = Math.min(plannedAmount, fhsaRoom, lifetimeRoomRemaining);
    lifetimeRoomRemaining -= fhsaAmount;
    carriedForwardRoom = Math.min(fhsaRoom - fhsaAmount, FHSA_ANNUAL_LIMIT);

    years.push({
      year,
      plannedAmount,
      fhsaRoom,
      fhsaAmount,
      tfsaAmount: plannedAmount - fhsaAmount,
    });
  }

  return {
    years,
    totalFhsaAmount: years.reduce((sum, row) => sum + row.fhsaAmount, 0),
    totalTfsaAmount: years.reduce((sum, row) => sum + row.tfsaAmount, 0),
    fhsaRoomLeftThisYear,
    fhsaLifetimeRoomLeft,
  };
}

/** Whole dollars below this count as rounding noise, so a $0.40 overflow doesn't trigger the TFSA advice. */
export const OVERFLOW_TOLERANCE = 1;

/** True when the whole plan fits inside the FHSA's limits. */
export function fitsInFhsa(plan: DownPaymentPlan): boolean {
  return plan.totalTfsaAmount < OVERFLOW_TOLERANCE;
}

/** One-line headline for the plan, e.g. "All $12,000 fits in your FHSA". */
export function describeDownPaymentPlan(
  plan: DownPaymentPlan,
  formatAmount: (amount: number) => string
): string {
  if (fitsInFhsa(plan)) {
    return `All ${formatAmount(plan.totalFhsaAmount)} fits in your FHSA, so every dollar is tax-deductible.`;
  }
  if (plan.totalFhsaAmount < OVERFLOW_TOLERANCE) {
    return `Your FHSA has no room left for this, so put the ${formatAmount(plan.totalTfsaAmount)} in your TFSA.`;
  }
  return `Your FHSA can take ${formatAmount(plan.totalFhsaAmount)}. Put the other ${formatAmount(
    plan.totalTfsaAmount
  )} in your TFSA.`;
}
