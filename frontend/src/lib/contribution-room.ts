import type { Transaction } from "./api";

/** CRA annual TFSA contribution limits by year. */
const TFSA_ANNUAL_LIMITS: Record<number, number> = {
  2009: 5000,
  2010: 5000,
  2011: 5000,
  2012: 5000,
  2013: 5500,
  2014: 5500,
  2015: 10000,
  2016: 5500,
  2017: 5500,
  2018: 5500,
  2019: 6000,
  2020: 6000,
  2021: 6000,
  2022: 6000,
  2023: 6500,
  2024: 7000,
  2025: 7000,
  2026: 7000,
  // Indexed amount announced by the CRA in late November 2026.
  2027: 7500,
};

/** The CRA TFSA annual contribution dollar limit for a given year, or null if not on record. */
export function getTfsaAnnualLimit(year: number): number | null {
  return TFSA_ANNUAL_LIMITS[year] ?? null;
}

/** CRA fixed annual FHSA contribution limit. */
export const FHSA_ANNUAL_LIMIT = 8000;

/** CRA fixed lifetime FHSA contribution limit. */
export const FHSA_LIFETIME_LIMIT = 40000;

/**
 * TFSA lifetime room a person has accumulated by the given year, given their birth year.
 * Accumulation starts in the year they turn 18, or 2009 (TFSA introduction), whichever is later.
 * Returns 0 if they have not yet turned 18 by currentYear.
 */
export function calculateTfsaLifetimeRoom(birthYear: number, currentYear: number): number {
  const yearTurning18 = birthYear + 18;
  if (yearTurning18 > currentYear) return 0;
  const startYear = Math.max(yearTurning18, 2009);
  let total = 0;
  for (let year = startYear; year <= currentYear; year++) {
    total += TFSA_ANNUAL_LIMITS[year] ?? 0;
  }
  return total;
}

/**
 * Total contributed to a list of same-type accounts: deposits plus transfers in from other account
 * types. Transfers between the listed accounts don't count. Withdrawals aren't subtracted, because
 * the CRA never gives RRSP or FHSA room back; for a TFSA, use calculateTfsaRoomUsed.
 */
export function calculateContributions(transactions: Transaction[], accountIds: string[]): number {
  const accountIdSet = new Set(accountIds);
  let total = 0;
  for (const txn of transactions) {
    if (txn.type !== "DEPOSIT" && txn.type !== "TRANSFER_IN") continue;
    if (!txn.toAccountId || !accountIdSet.has(txn.toAccountId)) continue;
    const isSameTypeTransfer =
      txn.type === "TRANSFER_IN" && !!txn.fromAccountId && accountIdSet.has(txn.fromAccountId);
    if (!isSameTypeTransfer) total += txn.amount;
  }
  return total;
}

/** Same as calculateContributions, but only for transactions in one calendar year. */
export function calculateContributionsForYear(
  transactions: Transaction[],
  accountIds: string[],
  year: number
): number {
  const yearTransactions = transactions.filter(
    (txn) => new Date(txn.effectiveAt).getFullYear() === year
  );
  return calculateContributions(yearTransactions, accountIds);
}

/** Total taken out of a list of same-type accounts before the given year, by withdrawal or transfer. */
function calculateWithdrawalsBeforeYear(
  transactions: Transaction[],
  accountIds: string[],
  year: number
): number {
  const accountIdSet = new Set(accountIds);
  let total = 0;
  for (const txn of transactions) {
    if (txn.type !== "WITHDRAWAL" && txn.type !== "TRANSFER_OUT") continue;
    if (!txn.fromAccountId || !accountIdSet.has(txn.fromAccountId)) continue;
    if (new Date(txn.effectiveAt).getFullYear() >= year) continue;
    const isSameTypeTransfer =
      txn.type === "TRANSFER_OUT" && !!txn.toAccountId && accountIdSet.has(txn.toAccountId);
    if (!isSameTypeTransfer) total += txn.amount;
  }
  return total;
}

/**
 * TFSA room used by a person's TFSAs in Bloom: contributions minus withdrawals from past years. The
 * CRA gives a withdrawal's room back on January 1 of the next year, so this year's still count.
 */
export function calculateTfsaRoomUsed(
  transactions: Transaction[],
  accountIds: string[],
  currentYear: number
): number {
  return (
    calculateContributions(transactions, accountIds) -
    calculateWithdrawalsBeforeYear(transactions, accountIds, currentYear)
  );
}
