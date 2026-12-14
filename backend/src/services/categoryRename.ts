import { Prisma } from "@prisma/client";
import { AppError } from "../middleware/errorHandler";

/** Limits an update to the user's own transactions, including those of deleted accounts, which can be restored. */
function ownedByUser(userId: string) {
  return Prisma.sql`(
    t."fromAccountId" IN (SELECT "id" FROM "Account" WHERE "userId" = ${userId})
    OR t."toAccountId" IN (SELECT "id" FROM "Account" WHERE "userId" = ${userId})
  )`;
}

/**
 * Carries a category's new name over to everything that stores the old one: transactions, splits,
 * budgets, recurring payments, and auto-categorize rules. Soft-deleted rows are renamed too, so an
 * undo brings them back under the new name. Transfers are left alone, since "Transfer" there is
 * Bloom's own label. Must run inside a database transaction, so a rename is never half-applied.
 * Throws 409 when a budget already uses the new name, because a category can only have one budget.
 */
export async function renameCategoryEverywhere(
  client: Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">,
  userId: string,
  oldName: string,
  newName: string
) {
  const budgetsWithNewName = await client.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "CategoryBudget"
    WHERE "userId" = ${userId} AND "category" = ${newName} AND "deletedAt" IS NULL
    LIMIT 1
  `;
  if (budgetsWithNewName[0]) {
    throw new AppError(
      409,
      `You already have a budget for "${newName}". Delete it before renaming this category`
    );
  }

  await client.$executeRaw`
    UPDATE "Transaction" t
    SET "category" = ${newName}
    WHERE t."category" = ${oldName}
      AND t."type" IN ('DEPOSIT'::"TransactionType", 'WITHDRAWAL'::"TransactionType")
      AND ${ownedByUser(userId)}
  `;
  await client.$executeRaw`
    UPDATE "TransactionSplit" s
    SET "category" = ${newName}
    FROM "Transaction" t
    WHERE s."transactionId" = t."id"
      AND s."category" = ${oldName}
      AND ${ownedByUser(userId)}
  `;
  await client.$executeRaw`
    UPDATE "CategoryBudget"
    SET "category" = ${newName}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId} AND "category" = ${oldName}
  `;
  await client.$executeRaw`
    UPDATE "RecurringTransaction"
    SET "category" = ${newName}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId} AND "category" = ${oldName}
  `;
  await client.$executeRaw`
    UPDATE "AutoCategorizationRule"
    SET "category" = ${newName}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId} AND "category" = ${oldName}
  `;
}
