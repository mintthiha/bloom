import { describe, expect, it } from "vitest";
import {
  buildDownPaymentPlan,
  describeDownPaymentPlan,
  fitsInFhsa,
  type DownPaymentPlanInput,
} from "./down-payment-plan";

const DECEMBER_FIRST_2026 = new Date(2026, 11, 1, 9, 0);

/**
 * Dec 1, 2026 → Dec 1, 2028 is 731 days: 31 left in 2026, 365 in 2027, 335 in 2028. Remaining
 * amounts below are multiples of 731 so each year's share is a whole number.
 */
function makeInput(overrides: Partial<DownPaymentPlanInput> = {}): DownPaymentPlanInput {
  return {
    remainingAmount: 7310,
    targetDate: "2028-12-01",
    contributedThisYear: 0,
    contributedLifetime: 0,
    today: DECEMBER_FIRST_2026,
    ...overrides,
  };
}

/** Formats whole dollars so assertions stay readable. */
function formatWholeDollars(amount: number): string {
  return `$${Math.round(amount).toLocaleString("en-CA")}`;
}

/** Rounds every amount in the plan's rows to cents for exact comparisons. */
function roundedYears(input: DownPaymentPlanInput) {
  return buildDownPaymentPlan(input)!.years.map((row) => ({
    year: row.year,
    plannedAmount: Math.round(row.plannedAmount * 100) / 100,
    fhsaAmount: Math.round(row.fhsaAmount * 100) / 100,
    tfsaAmount: Math.round(row.tfsaAmount * 100) / 100,
  }));
}

describe("buildDownPaymentPlan", () => {
  it("spreads the remainder by calendar year at an even pace, all in the FHSA when it fits", () => {
    // $10/day: 31 days of 2026, all of 2027, 335 days of 2028.
    expect(roundedYears(makeInput())).toEqual([
      { year: 2026, plannedAmount: 310, fhsaAmount: 310, tfsaAmount: 0 },
      { year: 2027, plannedAmount: 3650, fhsaAmount: 3650, tfsaAmount: 0 },
      { year: 2028, plannedAmount: 3350, fhsaAmount: 3350, tfsaAmount: 0 },
    ]);
    expect(fitsInFhsa(buildDownPaymentPlan(makeInput())!)).toBe(true);
  });

  it("carries this year's unused room into next year, then caps at $8,000 and overflows to the TFSA", () => {
    // $50/day. 2026 only needs $1,550, so its other $6,450 of room carries into 2027
    // ($14,450 of room). 2027 uses all of it, so 2028 is back to a plain $8,000.
    const plan = buildDownPaymentPlan(makeInput({ remainingAmount: 36550 }))!;

    expect(roundedYears(makeInput({ remainingAmount: 36550 }))).toEqual([
      { year: 2026, plannedAmount: 1550, fhsaAmount: 1550, tfsaAmount: 0 },
      { year: 2027, plannedAmount: 18250, fhsaAmount: 14450, tfsaAmount: 3800 },
      { year: 2028, plannedAmount: 16750, fhsaAmount: 8000, tfsaAmount: 8750 },
    ]);
    expect(plan.years.map((row) => row.fhsaRoom)).toEqual([8000, 14450, 8000]);
    expect(plan.totalFhsaAmount).toBeCloseTo(24000);
    expect(plan.totalTfsaAmount).toBeCloseTo(12550);
    expect(fitsInFhsa(plan)).toBe(false);
  });

  it("caps carried-forward room at one year's $8,000", () => {
    // $1/day barely touches the room, so each year leaves plenty unused, but only $8,000 carries.
    const plan = buildDownPaymentPlan(makeInput({ remainingAmount: 731 }))!;

    expect(plan.years.map((row) => row.fhsaRoom)).toEqual([8000, 15969, 16000]);
  });

  it("matches a $40,000 goal set on Dec 4, 2026 for Dec 1, 2028", () => {
    // 728 days at ~$54.95/day: $1,538 in 2026, $20,055 in 2027, $18,407 in 2028.
    const plan = buildDownPaymentPlan(
      makeInput({ remainingAmount: 40000, today: new Date(2026, 11, 4, 9, 0) })
    )!;

    expect(plan.years.map((row) => Math.round(row.fhsaAmount))).toEqual([1538, 14462, 8000]);
    expect(Math.round(plan.totalFhsaAmount)).toBe(24000);
    expect(Math.round(plan.totalTfsaAmount)).toBe(16000);
  });

  it("only counts the room left this year after what's already been contributed", () => {
    const plan = buildDownPaymentPlan(
      makeInput({ remainingAmount: 36550, contributedThisYear: 7000, contributedLifetime: 7000 })
    )!;

    expect(plan.fhsaRoomLeftThisYear).toBe(1000);
    expect(plan.years[0]).toMatchObject({ year: 2026, fhsaAmount: 1000 });
    expect(plan.years[0].tfsaAmount).toBeCloseTo(550);
    // Nothing left over this year, so 2027 gets no carry-forward.
    expect(plan.years[1].fhsaRoom).toBe(8000);
  });

  it("treats an over-contributed year as having no room", () => {
    const plan = buildDownPaymentPlan(
      makeInput({ contributedThisYear: 9000, contributedLifetime: 9000 })
    )!;

    expect(plan.fhsaRoomLeftThisYear).toBe(0);
    expect(plan.years[0].fhsaAmount).toBe(0);
  });

  it("stops filling the FHSA once the $40,000 lifetime limit is reached", () => {
    const plan = buildDownPaymentPlan(
      makeInput({ remainingAmount: 36550, contributedLifetime: 35000 })
    )!;

    expect(plan.fhsaLifetimeRoomLeft).toBe(5000);
    expect(plan.years.map((row) => Math.round(row.fhsaAmount))).toEqual([1550, 3450, 0]);
    expect(plan.totalFhsaAmount).toBeCloseTo(5000);
  });

  it("covers a single partial year when the target is later this year", () => {
    const plan = buildDownPaymentPlan(
      makeInput({ remainingAmount: 500, targetDate: "2026-12-21" })
    )!;

    expect(plan.years).toEqual([
      { year: 2026, plannedAmount: 500, fhsaRoom: 8000, fhsaAmount: 500, tfsaAmount: 0 },
    ]);
  });

  it("skips the target year when the target is Jan 1, since no saving happens in it", () => {
    const plan = buildDownPaymentPlan(makeInput({ targetDate: "2028-01-01" }))!;

    expect(plan.years.map((row) => row.year)).toEqual([2026, 2027]);
  });

  it.each([
    ["nothing left to save", { remainingAmount: 0 }],
    ["no target date", { targetDate: null }],
    ["a target date of today", { targetDate: "2026-12-01" }],
    ["a target date in the past", { targetDate: "2026-06-30" }],
  ])("returns null for %s", (_description, overrides) => {
    expect(buildDownPaymentPlan(makeInput(overrides))).toBeNull();
  });
});

describe("describeDownPaymentPlan", () => {
  it("says everything fits and is deductible", () => {
    const plan = buildDownPaymentPlan(makeInput())!;

    expect(describeDownPaymentPlan(plan, formatWholeDollars)).toBe(
      "All $7,310 fits in your FHSA, so every dollar is tax-deductible."
    );
  });

  it("splits the amount between the FHSA and the TFSA", () => {
    const plan = buildDownPaymentPlan(makeInput({ remainingAmount: 36550 }))!;

    expect(describeDownPaymentPlan(plan, formatWholeDollars)).toBe(
      "Your FHSA can take $24,000. Put the other $12,550 in your TFSA."
    );
  });

  it("points everything to the TFSA when the FHSA is full", () => {
    const plan = buildDownPaymentPlan(makeInput({ contributedLifetime: 40000 }))!;

    expect(describeDownPaymentPlan(plan, formatWholeDollars)).toBe(
      "Your FHSA has no room left for this, so put the $7,310 in your TFSA."
    );
  });
});
