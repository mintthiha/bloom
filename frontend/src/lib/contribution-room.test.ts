import { describe, expect, it } from "vitest";
import {
  calculateTfsaLifetimeRoom,
  calculateContributions,
  calculateContributionsForYear,
  calculateTfsaRoomUsed,
  FHSA_ANNUAL_LIMIT,
  FHSA_LIFETIME_LIMIT,
} from "./contribution-room";
import type { Transaction } from "./api";

/** Builds a minimal Transaction fixture with the given overrides. */
function txn(overrides: Partial<Transaction> & Pick<Transaction, "type" | "amount">): Transaction {
  return {
    id: "tx-default",
    balanceAfter: 0,
    transferGroupId: null,
    category: null,
    merchant: null,
    description: null,
    effectiveAt: "2026-06-01T00:00:00.000Z",
    createdAt: "2026-06-01T00:00:00.000Z",
    fromAccountId: null,
    toAccountId: null,
    splits: [],
    ...overrides,
  };
}

describe("calculateTfsaLifetimeRoom", () => {
  it("returns full table total for a birth year before 1991 (turned 18 before 2009)", () => {
    // birthYear=1980 turns 18 in 1998, so accumulates from 2009 to 2026
    expect(calculateTfsaLifetimeRoom(1980, 2026)).toBe(109000);
  });

  it("returns only the current year's room when the person turns 18 this year", () => {
    // birthYear=2008 turns 18 in 2026
    expect(calculateTfsaLifetimeRoom(2008, 2026)).toBe(7000);
  });

  it("returns 0 when the person has not yet turned 18 by the current year", () => {
    // birthYear=2009 turns 18 in 2027
    expect(calculateTfsaLifetimeRoom(2009, 2026)).toBe(0);
  });

  it("returns full table total when turning 18 exactly in 2009 (boundary year)", () => {
    // birthYear=1991 turns 18 in 2009, accumulates all years from 2009 to 2026
    expect(calculateTfsaLifetimeRoom(1991, 2026)).toBe(109000);
  });

  it("adds the $7,500 2027 limit once the new year starts", () => {
    expect(calculateTfsaLifetimeRoom(1980, 2027)).toBe(116500);
  });

  it("accumulates correctly for a mid-table birth year", () => {
    // birthYear=2000 turns 18 in 2018, accumulates 2018 through 2026
    // 5500 + 6000 + 6000 + 6000 + 6000 + 6500 + 7000 + 7000 + 7000 = 57000
    expect(calculateTfsaLifetimeRoom(2000, 2026)).toBe(57000);
  });
});

describe("calculateContributions", () => {
  it("returns 0 for an empty transaction list", () => {
    expect(calculateContributions([], ["acc1"])).toBe(0);
  });

  it("sums DEPOSIT positively for accounts in accountIds", () => {
    const transactions = [
      txn({ type: "DEPOSIT", amount: 1000, toAccountId: "acc1" }),
      txn({ type: "DEPOSIT", amount: 500, toAccountId: "acc1" }),
    ];
    expect(calculateContributions(transactions, ["acc1"])).toBe(1500);
  });

  it("doesn't subtract withdrawals, since RRSP and FHSA withdrawals never restore room", () => {
    const transactions = [
      txn({ type: "DEPOSIT", amount: 5000, toAccountId: "acc1" }),
      txn({ type: "WITHDRAWAL", amount: 1000, fromAccountId: "acc1" }),
    ];
    expect(calculateContributions(transactions, ["acc1"])).toBe(5000);
  });

  it("ignores TRANSFER_IN from a same-type account (both in accountIds)", () => {
    const transactions = [
      txn({ type: "TRANSFER_IN", amount: 2000, fromAccountId: "acc1", toAccountId: "acc2" }),
    ];
    expect(calculateContributions(transactions, ["acc1", "acc2"])).toBe(0);
  });

  it("ignores TRANSFER_OUT to a same-type account (both in accountIds)", () => {
    const transactions = [
      txn({ type: "TRANSFER_OUT", amount: 2000, fromAccountId: "acc1", toAccountId: "acc2" }),
    ];
    expect(calculateContributions(transactions, ["acc1", "acc2"])).toBe(0);
  });

  it("counts TRANSFER_IN from a different-type account as a contribution", () => {
    // chequing → TFSA cross-type inflow
    const transactions = [
      txn({ type: "TRANSFER_IN", amount: 3000, fromAccountId: "chq-1", toAccountId: "acc1" }),
    ];
    expect(calculateContributions(transactions, ["acc1"])).toBe(3000);
  });

  it("doesn't subtract TRANSFER_OUT to a different-type account", () => {
    // RRSP → chequing cross-type outflow
    const transactions = [
      txn({ type: "TRANSFER_OUT", amount: 500, fromAccountId: "acc1", toAccountId: "chq-1" }),
    ];
    expect(calculateContributions(transactions, ["acc1"])).toBe(0);
  });

  it("only counts transactions whose account is in accountIds", () => {
    // DEPOSIT to acc2 should not count when accountIds = ["acc1"]
    const transactions = [txn({ type: "DEPOSIT", amount: 999, toAccountId: "acc2" })];
    expect(calculateContributions(transactions, ["acc1"])).toBe(0);
  });

  it("handles multiple accounts in accountIds correctly", () => {
    const transactions = [
      txn({ type: "DEPOSIT", amount: 3000, toAccountId: "acc1" }),
      txn({ type: "DEPOSIT", amount: 2000, toAccountId: "acc2" }),
      txn({ type: "WITHDRAWAL", amount: 500, fromAccountId: "acc2" }),
    ];
    expect(calculateContributions(transactions, ["acc1", "acc2"])).toBe(5000);
  });
});

describe("calculateContributionsForYear", () => {
  it("only counts transactions that occurred in the specified year", () => {
    const transactions = [
      txn({
        type: "DEPOSIT",
        amount: 1000,
        toAccountId: "acc1",
        effectiveAt: "2025-03-01T00:00:00.000Z",
      }),
      txn({
        type: "DEPOSIT",
        amount: 2000,
        toAccountId: "acc1",
        effectiveAt: "2026-01-15T00:00:00.000Z",
      }),
    ];
    expect(calculateContributionsForYear(transactions, ["acc1"], 2026)).toBe(2000);
  });

  it("returns 0 when no transactions fall in the specified year", () => {
    const transactions = [
      txn({
        type: "DEPOSIT",
        amount: 5000,
        toAccountId: "acc1",
        effectiveAt: "2025-12-31T00:00:00.000Z",
      }),
    ];
    expect(calculateContributionsForYear(transactions, ["acc1"], 2026)).toBe(0);
  });

  it("applies the same same-type transfer exclusion within the year", () => {
    const transactions = [
      txn({
        type: "TRANSFER_IN",
        amount: 1000,
        fromAccountId: "acc1",
        toAccountId: "acc2",
        effectiveAt: "2026-04-01T00:00:00.000Z",
      }),
      txn({
        type: "DEPOSIT",
        amount: 500,
        toAccountId: "acc1",
        effectiveAt: "2026-04-01T00:00:00.000Z",
      }),
    ];
    expect(calculateContributionsForYear(transactions, ["acc1", "acc2"], 2026)).toBe(500);
  });
});

describe("calculateTfsaRoomUsed", () => {
  const deposit = txn({
    type: "DEPOSIT",
    amount: 5000,
    toAccountId: "acc1",
    effectiveAt: "2026-02-10T17:00:00.000Z",
  });
  const withdrawal = txn({
    type: "WITHDRAWAL",
    amount: 2000,
    fromAccountId: "acc1",
    effectiveAt: "2026-06-10T17:00:00.000Z",
  });

  it("keeps the room used by a withdrawal made this year", () => {
    expect(calculateTfsaRoomUsed([deposit, withdrawal], ["acc1"], 2026)).toBe(5000);
  });

  it("gives the room back from January 1 of the next year", () => {
    expect(calculateTfsaRoomUsed([deposit, withdrawal], ["acc1"], 2027)).toBe(3000);
  });

  it("treats the last and first moments of a year as different years", () => {
    const onNewYearsEve = {
      ...withdrawal,
      effectiveAt: new Date(2025, 11, 31, 23, 59).toISOString(),
    };
    const onNewYearsDay = { ...withdrawal, effectiveAt: new Date(2026, 0, 1, 0, 0).toISOString() };
    expect(calculateTfsaRoomUsed([deposit, onNewYearsEve], ["acc1"], 2026)).toBe(3000);
    expect(calculateTfsaRoomUsed([deposit, onNewYearsDay], ["acc1"], 2026)).toBe(5000);
  });

  it("treats a transfer to a different-type account as a withdrawal", () => {
    const transferOut = txn({
      type: "TRANSFER_OUT",
      amount: 2000,
      fromAccountId: "acc1",
      toAccountId: "chq-1",
      effectiveAt: "2026-06-10T17:00:00.000Z",
    });
    expect(calculateTfsaRoomUsed([deposit, transferOut], ["acc1"], 2026)).toBe(5000);
    expect(calculateTfsaRoomUsed([deposit, transferOut], ["acc1"], 2027)).toBe(3000);
  });

  it("ignores a past year's transfer between two TFSAs", () => {
    const transfer = { amount: 2000, fromAccountId: "acc1", toAccountId: "acc2" };
    const transactions = [
      deposit,
      txn({ type: "TRANSFER_OUT", ...transfer }),
      txn({ type: "TRANSFER_IN", ...transfer }),
    ];
    expect(calculateTfsaRoomUsed(transactions, ["acc1", "acc2"], 2027)).toBe(5000);
  });

  it("ignores withdrawals from other accounts", () => {
    const transactions = [deposit, { ...withdrawal, fromAccountId: "chq-1" }];
    expect(calculateTfsaRoomUsed(transactions, ["acc1"], 2027)).toBe(5000);
  });
});

describe("FHSA constants", () => {
  it("exports the correct FHSA annual limit", () => {
    expect(FHSA_ANNUAL_LIMIT).toBe(8000);
  });

  it("exports the correct FHSA lifetime limit", () => {
    expect(FHSA_LIFETIME_LIMIT).toBe(40000);
  });
});
