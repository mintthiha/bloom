import { describe, expect, it } from "vitest";
import { advanceRunDate, advanceRunDay } from "./recurring-schedule";

describe("advanceRunDay", () => {
  it("steps weekly, biweekly and monthly", () => {
    expect(advanceRunDay("2026-07-29", "WEEKLY", "2026-07-29")).toBe("2026-08-05");
    expect(advanceRunDay("2026-07-29", "BIWEEKLY", "2026-07-29")).toBe("2026-08-12");
    expect(advanceRunDay("2026-07-29", "MONTHLY", "2026-07-29")).toBe("2026-08-29");
  });

  it("runs a rule on the 31st on the last day of shorter months, then goes back to the 31st", () => {
    const startDate = "2025-01-31T17:00:00.000Z";
    expect(advanceRunDay("2025-01-31", "MONTHLY", startDate)).toBe("2025-02-28");
    expect(advanceRunDay("2025-02-28", "MONTHLY", startDate)).toBe("2025-03-31");
    expect(advanceRunDay("2025-03-31", "MONTHLY", startDate)).toBe("2025-04-30");
  });

  it("uses February 29 in a leap year", () => {
    expect(advanceRunDay("2028-01-30", "MONTHLY", "2028-01-30")).toBe("2028-02-29");
  });

  it("leaves the day alone when the start date was edited to a later day", () => {
    expect(advanceRunDay("2026-11-10", "MONTHLY", "2026-04-30")).toBe("2026-12-10");
  });
});

describe("advanceRunDate", () => {
  it("keeps the time of day and does not mutate the date it is given", () => {
    const start = new Date("2025-01-31T17:30:00.000Z");
    expect(advanceRunDate(start, "MONTHLY", start).toISOString()).toBe("2025-02-28T17:30:00.000Z");
    expect(start.toISOString()).toBe("2025-01-31T17:30:00.000Z");
  });
});
