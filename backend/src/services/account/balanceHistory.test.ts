import { describe, expect, it } from "vitest";
import type { TransactionRecord } from "./accountRecords";
import { dipsFurtherBelowZero } from "./balanceHistory";

const ACCOUNT_ID = "a-1";

/** Builds a deposit (positive change) or withdrawal (negative change) on a January 2026 day. */
function makeTransaction(id: string, day: number, change: number): TransactionRecord {
  const isDeposit = change > 0;
  return {
    id,
    type: isDeposit ? "DEPOSIT" : "WITHDRAWAL",
    amount: Math.abs(change).toFixed(2),
    balanceAfter: "0",
    transferGroupId: null,
    category: null,
    merchant: null,
    description: null,
    effectiveAt: new Date(Date.UTC(2026, 0, day)),
    createdAt: new Date(Date.UTC(2026, 1, 1)),
    fromAccountId: isDeposit ? null : ACCOUNT_ID,
    toAccountId: isDeposit ? ACCOUNT_ID : null,
  };
}

describe("dipsFurtherBelowZero", () => {
  const fee = makeTransaction("fee", 5, -25);
  const pay = makeTransaction("pay", 10, 100);
  const tip = makeTransaction("tip", 15, 5);

  it("allows a change that leaves an existing dip as it was", () => {
    expect(dipsFurtherBelowZero([fee, pay, tip], [fee, pay, tip], ACCOUNT_ID)).toBe(false);
    expect(dipsFurtherBelowZero([fee, pay, tip], [fee, pay], ACCOUNT_ID)).toBe(false);
  });

  it("allows a change that makes an existing dip smaller", () => {
    const smallerFee = makeTransaction("fee", 5, -20);
    expect(dipsFurtherBelowZero([fee, pay], [smallerFee, pay], ACCOUNT_ID)).toBe(false);
  });

  it("refuses a change that makes an existing dip deeper", () => {
    const biggerFee = makeTransaction("fee", 5, -30);
    expect(dipsFurtherBelowZero([fee, pay], [biggerFee, pay], ACCOUNT_ID)).toBe(true);
  });

  it("refuses a change that leaves the final balance below zero, even if no deeper than before", () => {
    expect(dipsFurtherBelowZero([fee, pay], [fee], ACCOUNT_ID)).toBe(true);
  });

  it("refuses moving a withdrawal to before the deposit that paid for it", () => {
    const shop = makeTransaction("shop", 12, -80);
    const earlierShop = makeTransaction("shop", 8, -80);
    expect(dipsFurtherBelowZero([pay, shop], [pay, shop], ACCOUNT_ID)).toBe(false);
    expect(dipsFurtherBelowZero([pay, shop], [earlierShop, pay], ACCOUNT_ID)).toBe(true);
  });

  it("allows lowering the balance as long as it stays at or above zero", () => {
    const shop = makeTransaction("shop", 12, -100);
    expect(dipsFurtherBelowZero([pay], [pay, shop], ACCOUNT_ID)).toBe(false);
  });
});
