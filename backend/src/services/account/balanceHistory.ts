// Pure balance-over-time calculations, shared by the balance replay and its overdraft check.
import { TransactionType, Prisma } from "@prisma/client";
import type { TransactionRecord } from "./accountRecords";

/** Returns how much a transaction raises (or, when negative, lowers) the given account's balance. */
export function getTransactionDelta(
  transaction: TransactionRecord,
  accountId: string
): Prisma.Decimal {
  const amount = new Prisma.Decimal(transaction.amount);
  if (transaction.type === TransactionType.DEPOSIT && transaction.toAccountId === accountId) {
    return amount;
  }
  if (transaction.type === TransactionType.TRANSFER_IN && transaction.toAccountId === accountId) {
    return amount;
  }
  if (transaction.type === TransactionType.WITHDRAWAL && transaction.fromAccountId === accountId) {
    return amount.negated();
  }
  if (
    transaction.type === TransactionType.TRANSFER_OUT &&
    transaction.fromAccountId === accountId
  ) {
    return amount.negated();
  }
  return new Prisma.Decimal(0);
}

/** Orders transactions the way balances are replayed: by date, then when they were recorded. */
function compareReplayOrder(first: TransactionRecord, second: TransactionRecord): number {
  return (
    first.effectiveAt.getTime() - second.effectiveAt.getTime() ||
    first.createdAt.getTime() - second.createdAt.getTime() ||
    (first.id < second.id ? -1 : first.id > second.id ? 1 : 0)
  );
}

/**
 * Tells whether a change to an account's history leaves the balance below zero, and lower than it
 * was, at any point in time. Imports may already have put the balance below zero, so a dip that
 * the change doesn't deepen is allowed; otherwise it would block every later edit.
 */
export function dipsFurtherBelowZero(
  transactionsBefore: TransactionRecord[],
  transactionsAfter: TransactionRecord[],
  accountId: string
): boolean {
  const timeline = [
    ...transactionsBefore.map((transaction) => ({ transaction, isAfterChange: false })),
    ...transactionsAfter.map((transaction) => ({ transaction, isAfterChange: true })),
  ].sort((first, second) => compareReplayOrder(first.transaction, second.transaction));

  let balanceBefore = new Prisma.Decimal(0);
  let balanceAfter = new Prisma.Decimal(0);

  return timeline.some(({ transaction, isAfterChange }, index) => {
    const delta = getTransactionDelta(transaction, accountId);
    if (isAfterChange) balanceAfter = balanceAfter.plus(delta);
    else balanceBefore = balanceBefore.plus(delta);

    // The same transaction in both histories is one moment, so compare only once both are counted.
    const next = timeline[index + 1];
    if (next && compareReplayOrder(transaction, next.transaction) === 0) return false;
    return balanceAfter.lessThan(0) && balanceAfter.lessThan(balanceBefore);
  });
}
