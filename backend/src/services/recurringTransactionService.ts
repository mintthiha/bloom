import { randomUUID } from "crypto";
import { AppError } from "../middleware/errorHandler";
import { deposit, getAccount, RecurringActivitySource, withdraw } from "./accountService";
import prisma from "../lib/prisma";
import { logActivity } from "./activityService";
import {
  ActivityFieldChange,
  describeActivityFieldChanges,
  pushActivityFieldChange,
} from "./activityChanges";
import { advanceRunDate, planSkipMissedOccurrences } from "./recurringSchedule";

export type RecurringTransactionType = "DEPOSIT" | "WITHDRAWAL";
export type RecurringFrequency = "WEEKLY" | "BIWEEKLY" | "MONTHLY";

type RecurringTransactionRecord = {
  id: string;
  userId: string;
  accountId: string;
  name: string;
  type: RecurringTransactionType;
  amount: string;
  category: string | null;
  merchant: string | null;
  description: string | null;
  frequency: RecurringFrequency;
  startDate: Date;
  endDate: Date | null;
  nextRunAt: Date;
  lastRunAt: Date | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  accountOwnerName: string;
  accountNickname: string | null;
  accountType: string;
};

type CreateRecurringTransactionInput = {
  accountId: string;
  name: string;
  type: RecurringTransactionType;
  amount: number;
  category?: string;
  merchant?: string;
  description?: string;
  frequency: RecurringFrequency;
  startDate: Date;
  endDate?: Date;
};

type UpdateRecurringTransactionInput = CreateRecurringTransactionInput;

type ApplyDueResult = {
  appliedCount: number;
  failedCount: number;
  applied: Array<{
    recurringTransactionId: string;
    occurrenceAt: Date;
    type: RecurringTransactionType;
    amount: number;
    accountId: string;
  }>;
  failures: Array<{
    recurringTransactionId: string;
    accountId: string;
    occurrenceAt: Date;
    message: string;
  }>;
};

/** Converts a raw DB RecurringTransactionRecord (Decimal amount string) to API-safe format with numeric amount. */
function normalizeRecurringTransaction(row: RecurringTransactionRecord) {
  return { ...row, amount: Number(row.amount) };
}

function normalizeOptionalString(value?: string) {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function calculateNextRunAt(input: {
  startDate: Date;
  frequency: RecurringFrequency;
  lastRunAt?: Date | null;
}) {
  if (!input.lastRunAt || input.lastRunAt < input.startDate) {
    return new Date(input.startDate);
  }

  return advanceRunDate(input.lastRunAt, input.frequency, input.startDate);
}

/** Loads one live rule with its account labels; `client` lets a transaction reuse it. */
async function selectRecurringTransactionById(
  userId: string,
  id: string,
  client: Pick<typeof prisma, "$queryRaw"> = prisma
) {
  const rows = await client.$queryRaw<RecurringTransactionRecord[]>`
    SELECT
      r."id",
      r."userId",
      r."accountId",
      r."name",
      r."type",
      r."amount",
      r."category",
      r."merchant",
      r."description",
      r."frequency",
      r."startDate",
      r."endDate",
      r."nextRunAt",
      r."lastRunAt",
      r."active",
      r."createdAt",
      r."updatedAt",
      a."ownerName" AS "accountOwnerName",
      a."nickname" AS "accountNickname",
      a."accountType" AS "accountType"
    FROM "RecurringTransaction" r
    JOIN "Account" a ON a."id" = r."accountId"
    WHERE r."userId" = ${userId} AND r."id" = ${id} AND r."deletedAt" IS NULL
    LIMIT 1
  `;

  return rows[0] ?? null;
}

/**
 * Lists recurring transaction rules for the current user.
 */
export async function listRecurringTransactions(userId: string) {
  const rows = await prisma.$queryRaw<RecurringTransactionRecord[]>`
    SELECT
      r."id",
      r."userId",
      r."accountId",
      r."name",
      r."type",
      r."amount",
      r."category",
      r."merchant",
      r."description",
      r."frequency",
      r."startDate",
      r."endDate",
      r."nextRunAt",
      r."lastRunAt",
      r."active",
      r."createdAt",
      r."updatedAt",
      a."ownerName" AS "accountOwnerName",
      a."nickname" AS "accountNickname",
      a."accountType" AS "accountType"
    FROM "RecurringTransaction" r
    JOIN "Account" a ON a."id" = r."accountId"
    WHERE r."userId" = ${userId} AND r."deletedAt" IS NULL AND a."deletedAt" IS NULL
    ORDER BY r."active" DESC, r."nextRunAt" ASC, r."createdAt" DESC
  `;
  return rows.map(normalizeRecurringTransaction);
}

/**
 * Creates a new recurring deposit or withdrawal rule.
 */
export async function createRecurringTransaction(
  userId: string,
  input: CreateRecurringTransactionInput
) {
  if (input.amount <= 0) {
    throw new AppError(400, "amount must be positive");
  }
  if (!input.name.trim()) {
    throw new AppError(400, "name is required");
  }
  if (input.endDate && input.endDate < input.startDate) {
    throw new AppError(400, "endDate must be on or after startDate");
  }

  const account = await getAccount(userId, input.accountId);
  if (!account) {
    throw new AppError(404, `Account ${input.accountId} not found`);
  }

  const id = randomUUID();
  const name = input.name.trim();
  const category = normalizeOptionalString(input.category);
  const merchant = normalizeOptionalString(input.merchant);
  const description = normalizeOptionalString(input.description);
  const rows = await prisma.$queryRaw<RecurringTransactionRecord[]>`
    INSERT INTO "RecurringTransaction" (
      "id",
      "userId",
      "accountId",
      "name",
      "type",
      "amount",
      "category",
      "merchant",
      "description",
      "frequency",
      "startDate",
      "endDate",
      "nextRunAt",
      "lastRunAt",
      "active",
      "createdAt",
      "updatedAt"
    )
    VALUES (
      ${id},
      ${userId},
      ${input.accountId},
      ${name},
      ${input.type}::"RecurringTransactionType",
      ${input.amount},
      ${category},
      ${merchant},
      ${description},
      ${input.frequency}::"RecurringFrequency",
      ${input.startDate},
      ${input.endDate ?? null},
      ${input.startDate},
      ${null},
      true,
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    )
    RETURNING
      "id",
      "userId",
      "accountId",
      "name",
      "type",
      "amount",
      "category",
      "merchant",
      "description",
      "frequency",
      "startDate",
      "endDate",
      "nextRunAt",
      "lastRunAt",
      "active",
      "createdAt",
      "updatedAt",
      ${account.ownerName} AS "accountOwnerName",
      ${account.nickname} AS "accountNickname",
      ${account.accountType} AS "accountType"
  `;

  const recurring = normalizeRecurringTransaction(rows[0]);
  logActivity(
    userId,
    "RECURRING_CREATED",
    `Created recurring ${input.type.toLowerCase()} "${recurring.name}"`,
    { recurringId: recurring.id, amount: input.amount, frequency: input.frequency }
  );
  return recurring;
}

/**
 * Updates a recurring rule. Previous generated transactions remain unchanged.
 */
export async function updateRecurringTransaction(
  userId: string,
  id: string,
  input: UpdateRecurringTransactionInput
) {
  if (input.amount <= 0) {
    throw new AppError(400, "amount must be positive");
  }
  if (!input.name.trim()) {
    throw new AppError(400, "name is required");
  }
  if (input.endDate && input.endDate < input.startDate) {
    throw new AppError(400, "endDate must be on or after startDate");
  }

  const existing = await selectRecurringTransactionById(userId, id);
  if (!existing) {
    throw new AppError(404, `Recurring transaction ${id} not found`);
  }

  const account = await getAccount(userId, input.accountId);
  if (!account) {
    throw new AppError(404, `Account ${input.accountId} not found`);
  }

  const name = input.name.trim();
  const category = normalizeOptionalString(input.category);
  const merchant = normalizeOptionalString(input.merchant);
  const description = normalizeOptionalString(input.description);
  const nextRunAt = calculateNextRunAt({
    startDate: input.startDate,
    frequency: input.frequency,
    lastRunAt: existing.lastRunAt,
  });

  const rows = await prisma.$queryRaw<RecurringTransactionRecord[]>`
    UPDATE "RecurringTransaction"
    SET "accountId" = ${input.accountId},
        "name" = ${name},
        "type" = ${input.type}::"RecurringTransactionType",
        "amount" = ${input.amount},
        "category" = ${category},
        "merchant" = ${merchant},
        "description" = ${description},
        "frequency" = ${input.frequency}::"RecurringFrequency",
        "startDate" = ${input.startDate},
        "endDate" = ${input.endDate ?? null},
        "nextRunAt" = ${nextRunAt},
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "userId" = ${userId}
    RETURNING
      "id",
      "userId",
      "accountId",
      "name",
      "type",
      "amount",
      "category",
      "merchant",
      "description",
      "frequency",
      "startDate",
      "endDate",
      "nextRunAt",
      "lastRunAt",
      "active",
      "createdAt",
      "updatedAt",
      ${account.ownerName} AS "accountOwnerName",
      ${account.nickname} AS "accountNickname",
      ${account.accountType} AS "accountType"
  `;

  const recurring = normalizeRecurringTransaction(rows[0]);

  const changes: ActivityFieldChange[] = [];
  pushActivityFieldChange(changes, "name", "Name", "text", existing.name, recurring.name);
  pushActivityFieldChange(
    changes,
    "amount",
    "Amount",
    "currency",
    Number(existing.amount),
    recurring.amount
  );
  pushActivityFieldChange(
    changes,
    "frequency",
    "Frequency",
    "text",
    existing.frequency,
    recurring.frequency
  );
  pushActivityFieldChange(
    changes,
    "category",
    "Category",
    "text",
    existing.category,
    recurring.category
  );
  pushActivityFieldChange(
    changes,
    "merchant",
    "Merchant",
    "text",
    existing.merchant,
    recurring.merchant
  );
  pushActivityFieldChange(
    changes,
    "startDate",
    "Start date",
    "date",
    existing.startDate.toISOString().slice(0, 10),
    recurring.startDate.toISOString().slice(0, 10)
  );
  pushActivityFieldChange(
    changes,
    "endDate",
    "End date",
    "date",
    existing.endDate ? existing.endDate.toISOString().slice(0, 10) : null,
    recurring.endDate ? recurring.endDate.toISOString().slice(0, 10) : null
  );

  logActivity(
    userId,
    "RECURRING_UPDATED",
    `Updated recurring ${recurring.type.toLowerCase()} "${recurring.name}": ${describeActivityFieldChanges(changes, "no changes")}`,
    { recurringId: recurring.id, changes }
  );
  return recurring;
}

/**
 * Updates whether a recurring rule is active.
 */
export async function setRecurringTransactionActive(userId: string, id: string, active: boolean) {
  const existing = await selectRecurringTransactionById(userId, id);
  if (!existing) {
    throw new AppError(404, `Recurring transaction ${id} not found`);
  }

  const rows = await prisma.$queryRaw<RecurringTransactionRecord[]>`
    UPDATE "RecurringTransaction"
    SET "active" = ${active},
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "userId" = ${userId}
    RETURNING
      "id",
      "userId",
      "accountId",
      "name",
      "type",
      "amount",
      "category",
      "merchant",
      "description",
      "frequency",
      "startDate",
      "endDate",
      "nextRunAt",
      "lastRunAt",
      "active",
      "createdAt",
      "updatedAt",
      ${existing.accountOwnerName} AS "accountOwnerName",
      ${existing.accountNickname} AS "accountNickname",
      ${existing.accountType} AS "accountType"
  `;

  const recurring = normalizeRecurringTransaction(rows[0]);
  logActivity(
    userId,
    active ? "RECURRING_RESUMED" : "RECURRING_PAUSED",
    `${active ? "Resumed" : "Paused"} recurring ${recurring.type.toLowerCase()} "${recurring.name}"`,
    { recurringId: recurring.id }
  );
  return recurring;
}

/**
 * Soft-deletes a recurring rule (recoverable via restoreRecurringTransaction)
 * without removing previously generated transactions.
 */
export async function deleteRecurringTransaction(userId: string, id: string) {
  const existing = await selectRecurringTransactionById(userId, id);
  if (!existing) {
    throw new AppError(404, `Recurring transaction ${id} not found`);
  }

  await prisma.$queryRaw`
    UPDATE "RecurringTransaction"
    SET "deletedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "userId" = ${userId} AND "deletedAt" IS NULL
  `;
  logActivity(userId, "RECURRING_DELETED", `Deleted recurring transaction "${existing.name}"`, {
    recurringId: id,
  });
}

/**
 * Restores a soft-deleted recurring rule (the "Undo" action after a delete).
 * Throws 404 if the rule does not exist or is not currently deleted.
 */
export async function restoreRecurringTransaction(userId: string, id: string) {
  const rows = await prisma.$queryRaw<{ id: string; name: string }[]>`
    UPDATE "RecurringTransaction"
    SET "deletedAt" = NULL
    WHERE "id" = ${id} AND "userId" = ${userId} AND "deletedAt" IS NOT NULL
    RETURNING "id", "name"
  `;
  if (!rows[0]) {
    throw new AppError(404, `Recurring transaction ${id} not found`);
  }
  logActivity(userId, "RECURRING_RESTORED", `Restored recurring transaction "${rows[0].name}"`, {
    recurringId: id,
  });
  return selectRecurringTransactionById(userId, id);
}

/**
 * Moves a rule past every occurrence that is due right now without posting any of them, for
 * payments the user already handled elsewhere (or never wants recorded). Balances are untouched
 * and lastRunAt stays as-is, since nothing was applied. Throws 400 when nothing is due.
 */
export async function skipMissedRecurringOccurrences(userId: string, id: string, now = new Date()) {
  // Same per-user lock as apply-due, so a skip can't interleave with an apply of the same rule.
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;

      const existing = await selectRecurringTransactionById(userId, id, tx);
      if (!existing) {
        throw new AppError(404, `Recurring transaction ${id} not found`);
      }

      const plan = planSkipMissedOccurrences(existing, now);
      if (plan.skippedCount === 0) {
        throw new AppError(400, `"${existing.name}" has no missed payments to skip`);
      }

      const rows = await tx.$queryRaw<RecurringTransactionRecord[]>`
        UPDATE "RecurringTransaction"
        SET "nextRunAt" = ${plan.nextRunAt},
            "active" = ${plan.shouldDeactivate ? false : existing.active},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${id} AND "userId" = ${userId}
        RETURNING
          "id",
          "userId",
          "accountId",
          "name",
          "type",
          "amount",
          "category",
          "merchant",
          "description",
          "frequency",
          "startDate",
          "endDate",
          "nextRunAt",
          "lastRunAt",
          "active",
          "createdAt",
          "updatedAt",
          ${existing.accountOwnerName} AS "accountOwnerName",
          ${existing.accountNickname} AS "accountNickname",
          ${existing.accountType} AS "accountType"
      `;

      return {
        recurring: normalizeRecurringTransaction(rows[0]),
        skippedCount: plan.skippedCount,
        skippedFrom: existing.nextRunAt,
      };
    },
    { timeout: 30000 }
  );

  // Logged after commit so a rolled-back skip never shows up in the activity history.
  const { recurring, skippedCount, skippedFrom } = result;
  const paymentLabel = skippedCount === 1 ? "payment" : "payments";
  logActivity(
    userId,
    "RECURRING_SKIPPED",
    `Skipped ${skippedCount} missed ${paymentLabel} for recurring ${recurring.type.toLowerCase()} "${recurring.name}"`,
    {
      recurringId: recurring.id,
      skippedCount,
      skippedTotal: skippedCount * recurring.amount,
      skippedFrom: skippedFrom.toISOString(),
      nextRunAt: recurring.nextRunAt.toISOString(),
    }
  );

  return { recurring, skippedCount };
}

/**
 * Applies all due recurring rules for the current user.
 * Each successful occurrence creates a normal deposit or withdrawal entry.
 */
export async function applyDueRecurringTransactions(
  userId: string,
  now = new Date()
): Promise<ApplyDueResult> {
  // Serializes concurrent callers (e.g. two open tabs, or the login auto-apply racing the
  // manual button) so the same due occurrence can't be read and applied twice. The advisory
  // lock is scoped to this transaction and releases automatically when it commits.
  return prisma.$transaction((tx) => applyDueRecurringTransactionsLocked(tx, userId, now), {
    timeout: 30000,
  });
}

async function applyDueRecurringTransactionsLocked(
  tx: Pick<typeof prisma, "$queryRaw" | "$executeRaw">,
  userId: string,
  now: Date
): Promise<ApplyDueResult> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;

  const rules = await tx.$queryRaw<RecurringTransactionRecord[]>`
    SELECT
      r."id",
      r."userId",
      r."accountId",
      r."name",
      r."type",
      r."amount",
      r."category",
      r."merchant",
      r."description",
      r."frequency",
      r."startDate",
      r."endDate",
      r."nextRunAt",
      r."lastRunAt",
      r."active",
      r."createdAt",
      r."updatedAt",
      a."ownerName" AS "accountOwnerName",
      a."nickname" AS "accountNickname",
      a."accountType" AS "accountType"
    FROM "RecurringTransaction" r
    JOIN "Account" a ON a."id" = r."accountId"
    WHERE r."userId" = ${userId}
      AND r."deletedAt" IS NULL
      AND a."deletedAt" IS NULL
      AND r."active" = true
      AND r."nextRunAt" <= ${now}
    ORDER BY r."nextRunAt" ASC, r."createdAt" ASC
  `;

  const result: ApplyDueResult = {
    appliedCount: 0,
    failedCount: 0,
    applied: [],
    failures: [],
  };

  for (const rule of rules) {
    let nextRunAt = new Date(rule.nextRunAt);
    let lastRunAt = rule.lastRunAt ? new Date(rule.lastRunAt) : null;
    let shouldDeactivate = false;

    while (nextRunAt <= now) {
      if (rule.endDate && nextRunAt > rule.endDate) {
        shouldDeactivate = true;
        break;
      }

      try {
        const ruleAmount = Number(rule.amount);
        const recurringSource: RecurringActivitySource = {
          recurringTransactionId: rule.id,
          recurringName: rule.name,
        };
        if (rule.type === "DEPOSIT") {
          await deposit(
            userId,
            rule.accountId,
            ruleAmount,
            rule.category ?? undefined,
            rule.description ?? undefined,
            nextRunAt,
            rule.merchant ?? undefined,
            recurringSource
          );
        } else {
          await withdraw(
            userId,
            rule.accountId,
            ruleAmount,
            rule.category ?? undefined,
            rule.description ?? undefined,
            nextRunAt,
            rule.merchant ?? undefined,
            recurringSource
          );
        }

        result.appliedCount += 1;
        result.applied.push({
          recurringTransactionId: rule.id,
          occurrenceAt: new Date(nextRunAt),
          type: rule.type,
          amount: ruleAmount,
          accountId: rule.accountId,
        });

        lastRunAt = new Date(nextRunAt);
        nextRunAt = advanceRunDate(nextRunAt, rule.frequency, rule.startDate);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to apply recurring transaction";
        result.failedCount += 1;
        result.failures.push({
          recurringTransactionId: rule.id,
          accountId: rule.accountId,
          occurrenceAt: new Date(nextRunAt),
          message,
        });
        break;
      }
    }

    if (rule.endDate && nextRunAt > rule.endDate) {
      shouldDeactivate = true;
    }

    await tx.$queryRaw`
      UPDATE "RecurringTransaction"
      SET "nextRunAt" = ${nextRunAt},
          "lastRunAt" = ${lastRunAt},
          "active" = ${shouldDeactivate ? false : rule.active},
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${rule.id}
    `;
  }

  return result;
}
