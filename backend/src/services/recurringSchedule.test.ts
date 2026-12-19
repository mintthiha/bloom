import { describe, expect, it } from "vitest";
import { advanceRunDate, planSkipMissedOccurrences } from "./recurringSchedule";

describe("advanceRunDate", () => {
  it("steps weekly, bi-weekly and monthly in UTC", () => {
    const start = new Date("2026-07-29T12:00:00.000Z");
    expect(advanceRunDate(start, "WEEKLY", start).toISOString()).toBe("2026-08-05T12:00:00.000Z");
    expect(advanceRunDate(start, "BIWEEKLY", start).toISOString()).toBe("2026-08-12T12:00:00.000Z");
    expect(advanceRunDate(start, "MONTHLY", start).toISOString()).toBe("2026-08-29T12:00:00.000Z");
  });

  it("does not mutate the date it is given", () => {
    const start = new Date("2026-07-29T12:00:00.000Z");
    advanceRunDate(start, "MONTHLY", start);
    expect(start.toISOString()).toBe("2026-07-29T12:00:00.000Z");
  });
});

describe("advanceRunDate at the end of a month", () => {
  /** Walks a monthly rule forward from its start date and returns the days it runs on. */
  function walkMonthly(start: string, stepCount: number): string[] {
    const startDate = new Date(start);
    const days = [start.slice(0, 10)];
    let date = startDate;
    for (let step = 0; step < stepCount; step += 1) {
      date = advanceRunDate(date, "MONTHLY", startDate);
      days.push(date.toISOString().slice(0, 10));
    }
    return days;
  }

  it("runs a rule on the 31st on the last day of shorter months, then goes back to the 31st", () => {
    expect(walkMonthly("2025-01-31T15:00:00.000Z", 5)).toEqual([
      "2025-01-31",
      "2025-02-28",
      "2025-03-31",
      "2025-04-30",
      "2025-05-31",
      "2025-06-30",
    ]);
  });

  it("uses February 29 in a leap year", () => {
    expect(walkMonthly("2028-01-30T15:00:00.000Z", 2)).toEqual([
      "2028-01-30",
      "2028-02-29",
      "2028-03-30",
    ]);
  });

  it("crosses into the next year", () => {
    expect(walkMonthly("2026-12-31T15:00:00.000Z", 2)).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
    ]);
  });

  it("keeps a rule that starts on the last day of a short month on that day number", () => {
    expect(walkMonthly("2025-02-28T15:00:00.000Z", 1)).toEqual(["2025-02-28", "2025-03-28"]);
  });

  it("keeps the time of day", () => {
    const start = new Date("2025-01-31T15:30:00.000Z");
    expect(advanceRunDate(start, "MONTHLY", start).toISOString()).toBe("2025-02-28T15:30:00.000Z");
  });

  it("leaves the day alone when the start date was edited to a later day", () => {
    const next = advanceRunDate(
      new Date("2026-11-10T12:00:00.000Z"),
      "MONTHLY",
      new Date("2026-04-30T12:00:00.000Z")
    );
    expect(next.toISOString()).toBe("2026-12-10T12:00:00.000Z");
  });
});

describe("planSkipMissedOccurrences", () => {
  it("counts February when skipping a rule on the 31st", () => {
    const plan = planSkipMissedOccurrences(
      {
        startDate: new Date("2025-01-31T15:00:00.000Z"),
        nextRunAt: new Date("2025-01-31T15:00:00.000Z"),
        endDate: null,
        frequency: "MONTHLY",
      },
      new Date("2025-03-15T15:00:00.000Z")
    );

    expect(plan.skippedCount).toBe(2);
    expect(plan.nextRunAt.toISOString()).toBe("2025-03-31T15:00:00.000Z");
  });

  it("skips every missed monthly payment and lands on the next upcoming one", () => {
    // Rent due Jul 29, Aug 29, Sep 29, Oct 29 — all missed by Nov 22.
    const plan = planSkipMissedOccurrences(
      {
        startDate: new Date("2026-07-29T12:00:00.000Z"),
        nextRunAt: new Date("2026-07-29T12:00:00.000Z"),
        endDate: null,
        frequency: "MONTHLY",
      },
      new Date("2026-11-22T12:00:00.000Z")
    );

    expect(plan).toEqual({
      skippedCount: 4,
      nextRunAt: new Date("2026-11-29T12:00:00.000Z"),
      shouldDeactivate: false,
    });
  });

  it("skips an occurrence that falls exactly on now, matching what apply-due would post", () => {
    const plan = planSkipMissedOccurrences(
      {
        startDate: new Date("2026-11-22T12:00:00.000Z"),
        nextRunAt: new Date("2026-11-22T12:00:00.000Z"),
        endDate: null,
        frequency: "WEEKLY",
      },
      new Date("2026-11-22T12:00:00.000Z")
    );

    expect(plan.skippedCount).toBe(1);
    expect(plan.nextRunAt.toISOString()).toBe("2026-11-29T12:00:00.000Z");
  });

  it("skips nothing when the next run is still in the future", () => {
    const plan = planSkipMissedOccurrences(
      {
        startDate: new Date("2026-11-29T12:00:00.000Z"),
        nextRunAt: new Date("2026-11-29T12:00:00.000Z"),
        endDate: null,
        frequency: "MONTHLY",
      },
      new Date("2026-11-22T12:00:00.000Z")
    );

    expect(plan).toEqual({
      skippedCount: 0,
      nextRunAt: new Date("2026-11-29T12:00:00.000Z"),
      shouldDeactivate: false,
    });
  });

  it("stops at the end date and marks the rule to deactivate", () => {
    // Bi-weekly from Sep 1 with an end date of Oct 1: Sep 1 and Sep 15 and Sep 29 count, Oct 13 doesn't.
    const plan = planSkipMissedOccurrences(
      {
        startDate: new Date("2026-09-01T12:00:00.000Z"),
        nextRunAt: new Date("2026-09-01T12:00:00.000Z"),
        endDate: new Date("2026-10-01T12:00:00.000Z"),
        frequency: "BIWEEKLY",
      },
      new Date("2026-11-22T12:00:00.000Z")
    );

    expect(plan.skippedCount).toBe(3);
    expect(plan.nextRunAt.toISOString()).toBe("2026-10-13T12:00:00.000Z");
    expect(plan.shouldDeactivate).toBe(true);
  });

  it("keeps the rule active when the end date is still ahead of the new next run", () => {
    const plan = planSkipMissedOccurrences(
      {
        startDate: new Date("2026-10-29T12:00:00.000Z"),
        nextRunAt: new Date("2026-10-29T12:00:00.000Z"),
        endDate: new Date("2027-06-30T12:00:00.000Z"),
        frequency: "MONTHLY",
      },
      new Date("2026-11-22T12:00:00.000Z")
    );

    expect(plan.skippedCount).toBe(1);
    expect(plan.shouldDeactivate).toBe(false);
  });

  it("skips nothing and deactivates when the next run is already past the end date", () => {
    const plan = planSkipMissedOccurrences(
      {
        startDate: new Date("2026-04-01T12:00:00.000Z"),
        nextRunAt: new Date("2026-04-01T12:00:00.000Z"),
        endDate: new Date("2026-03-31T12:00:00.000Z"),
        frequency: "MONTHLY",
      },
      new Date("2026-11-22T12:00:00.000Z")
    );

    expect(plan.skippedCount).toBe(0);
    expect(plan.shouldDeactivate).toBe(true);
  });
});
