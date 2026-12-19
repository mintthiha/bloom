import { describe, expect, it } from "vitest";
import {
  computeRolloverForMonth,
  enumerateMonths,
  monthKey,
  monthKeyInTimeZone,
  movableAmount,
} from "./budget-rollover";

describe("budget-rollover", () => {
  it("formats UTC month keys", () => {
    expect(monthKey(new Date("2026-07-01T00:00:00.000Z"))).toBe("2026-07");
    expect(monthKey(new Date("2026-12-31T23:59:59.000Z"))).toBe("2026-12");
  });

  it("names the month a moment falls in for someone in a given time zone", () => {
    const halloweenEveningInToronto = new Date("2025-11-01T02:00:00.000Z");
    expect(monthKeyInTimeZone(halloweenEveningInToronto, "America/Toronto")).toBe("2025-10");
    expect(monthKeyInTimeZone(halloweenEveningInToronto, "UTC")).toBe("2025-11");
    expect(monthKeyInTimeZone(new Date("2025-12-31T12:00:00.000Z"), "Pacific/Kiritimati")).toBe(
      "2026-01"
    );
  });

  it("enumerates inclusive month ranges across a year boundary", () => {
    expect(enumerateMonths("2026-11", "2027-02")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
    expect(enumerateMonths("2026-05", "2026-05")).toEqual(["2026-05"]);
    expect(enumerateMonths("2026-05", "2026-04")).toEqual([]);
  });

  it("accrues unspent money forward when rollover is enabled", () => {
    const result = computeRolloverForMonth({
      targetMonth: "2026-07",
      rolloverEnabled: true,
      templateLimit: 200,
      spendingByMonth: new Map([
        ["2026-05", 150],
        ["2026-06", 120],
        ["2026-07", 100],
      ]),
      overridesByMonth: new Map(),
    });

    // May carryOut 50 -> Jun available 250, carryOut 130 -> Jul carryIn 130
    expect(result).toMatchObject({ carryIn: 130, available: 330, spent: 100, carryOut: 230 });
  });

  it("carries overspend debt forward as a negative balance", () => {
    const result = computeRolloverForMonth({
      targetMonth: "2026-06",
      rolloverEnabled: true,
      templateLimit: 100,
      spendingByMonth: new Map([
        ["2026-05", 180],
        ["2026-06", 50],
      ]),
      overridesByMonth: new Map(),
    });

    // May carryOut -80 -> Jun available 20, carryOut -30
    expect(result).toMatchObject({ carryIn: -80, available: 20, spent: 50, carryOut: -30 });
  });

  it("collapses the chain to a plain cap when rollover is disabled", () => {
    const result = computeRolloverForMonth({
      targetMonth: "2026-06",
      rolloverEnabled: false,
      templateLimit: 100,
      spendingByMonth: new Map([
        ["2026-05", 180],
        ["2026-06", 50],
      ]),
      overridesByMonth: new Map(),
    });

    expect(result).toMatchObject({ carryIn: 0, available: 100, spent: 50, carryOut: 50 });
  });

  it("applies per-month limit overrides and manual adjustments", () => {
    const result = computeRolloverForMonth({
      targetMonth: "2026-06",
      rolloverEnabled: true,
      templateLimit: 100,
      spendingByMonth: new Map([["2026-06", 40]]),
      overridesByMonth: new Map([["2026-06", { limitOverride: 250, adjustment: -30 }]]),
    });

    expect(result).toMatchObject({ limit: 250, adjustment: -30, available: 220, carryOut: 180 });
  });
});

it("uses the template limit when there is no prior history", () => {
  const result = computeRolloverForMonth({
    targetMonth: "2026-07",
    rolloverEnabled: true,
    templateLimit: 300,
    spendingByMonth: new Map(),
    overridesByMonth: new Map(),
  });

  expect(result).toMatchObject({ limit: 300, carryIn: 0, available: 300 });
});

it("propagates a manual adjustment through the rollover chain into later months", () => {
  // Jun gets a +50 cash injection; Jul should carry that forward
  const result = computeRolloverForMonth({
    targetMonth: "2026-07",
    rolloverEnabled: true,
    templateLimit: 100,
    spendingByMonth: new Map([
      ["2026-06", 100],
      ["2026-07", 0],
    ]),
    overridesByMonth: new Map([["2026-06", { limitOverride: null, adjustment: 50 }]]),
  });

  // Jun: limit 100, adjustment +50 → available 150, spent 100 → carryOut 50
  // Jul: carryIn 50, limit 100 → available 150
  expect(result).toMatchObject({ carryIn: 50, available: 150, adjustment: 0 });
});

describe("movableAmount", () => {
  it("is what is left after spending", () => {
    expect(movableAmount({ carryOut: 50 })).toBe(50);
  });

  it("is zero for an envelope that is used up or overspent", () => {
    expect(movableAmount({ carryOut: 0 })).toBe(0);
    expect(movableAmount({ carryOut: -25 })).toBe(0);
  });

  it("rounds away floating point noise", () => {
    expect(300 - 249.9).not.toBe(50.1);
    expect(movableAmount({ carryOut: 300 - 249.9 })).toBe(50.1);
  });
});
