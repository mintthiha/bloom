import React from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, SavingsGoal, Transaction } from "@/lib/api";

const { apiMock } = vi.hoisted(() => ({
  apiMock: { listAccounts: vi.fn(), getTransactions: vi.fn() },
}));

vi.mock("@/lib/api", () => ({ api: apiMock }));

import { FhsaDownPaymentPlan } from "./FhsaDownPaymentPlan";

/** A first-home goal held in an FHSA, due Dec 1, 2028. */
const HOME_GOAL = {
  id: "goal-1",
  accountId: "fhsa-1",
  name: "Down payment",
  targetAmount: 40000,
  targetDate: "2028-12-01",
  currentBalance: 3450,
  accountName: "My FHSA",
  accountType: "FHSA",
} as SavingsGoal;

/** Builds a deposit into the FHSA on the given date. */
function makeDeposit(amount: number, effectiveAt: string): Transaction {
  return {
    id: `deposit-${effectiveAt}`,
    type: "DEPOSIT",
    amount,
    toAccountId: "fhsa-1",
    fromAccountId: null,
    effectiveAt,
  } as Transaction;
}

describe("FhsaDownPaymentPlan", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0));
    apiMock.listAccounts.mockReset();
    apiMock.getTransactions.mockReset();
    apiMock.listAccounts.mockResolvedValue([
      { id: "fhsa-1", accountType: "FHSA" },
      { id: "chequing", accountType: "CHEQUING" },
    ] as Account[]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("splits what's left between the FHSA and the TFSA, year by year", async () => {
    apiMock.getTransactions.mockResolvedValue([makeDeposit(3450, "2026-03-15T12:00:00.000Z")]);

    // $36,550 over 731 days is $50/day. 2026 needs $1,550 of its $4,550 room, so $3,000 carries
    // into 2027 ($11,000 of room against $18,250 needed); 2028 gets a plain $8,000.
    render(<FhsaDownPaymentPlan goal={HOME_GOAL} remainingAmount={36550} />);

    expect(
      await screen.findByText("Your FHSA can take $20,550. Put the other $16,000 in your TFSA.")
    ).toBeInTheDocument();
    expect(screen.getByText("Rest of 2026")).toBeInTheDocument();
    expect(screen.getByText("2027").parentElement).toHaveTextContent("$11,000 FHSA + $7,250 TFSA");
    expect(screen.getByText("2028").parentElement).toHaveTextContent("$8,000 FHSA + $8,750 TFSA");
    // $3,450 already in this year leaves $4,550 of 2026 room and $36,550 lifetime.
    expect(
      screen.getByText(/FHSA room left in 2026: \$4,550 · lifetime: \$36,550/)
    ).toBeInTheDocument();
    expect(screen.getByText(/only tracks My FHSA/)).toBeInTheDocument();
    // Only FHSA accounts are loaded, since the limits are per person across FHSAs.
    expect(apiMock.getTransactions).toHaveBeenCalledTimes(1);
    expect(apiMock.getTransactions).toHaveBeenCalledWith("fhsa-1");
  });

  it("says it all fits when the pace stays under the yearly limit", async () => {
    apiMock.getTransactions.mockResolvedValue([]);

    render(<FhsaDownPaymentPlan goal={HOME_GOAL} remainingAmount={7310} />);

    expect(
      await screen.findByText("All $7,310 fits in your FHSA, so every dollar is tax-deductible.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/only tracks My FHSA/)).not.toBeInTheDocument();
  });

  it("shows a quiet note when contributions can't be loaded", async () => {
    apiMock.getTransactions.mockRejectedValue(new Error("network down"));

    render(<FhsaDownPaymentPlan goal={HOME_GOAL} remainingAmount={7310} />);

    expect(await screen.findByText(/Couldn't load your FHSA contributions/)).toBeInTheDocument();
  });
});
