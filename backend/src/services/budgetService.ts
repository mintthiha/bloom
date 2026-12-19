import { randomUUID } from "crypto";
import { AppError } from "../middleware/errorHandler";
import { defaultMonthRange, resolveDateRange } from "../lib/date-range";
import { resolveLocalBoundary } from "../lib/local-month";
import { logActivity } from "./activityService";
import {
  ActivityFieldChange,
  describeActivityFieldChanges,
  pushActivityFieldChange,
} from "./activityChanges";
import {
  computeRolloverForMonth,
  monthKeyInTimeZone,
  movableAmount,
  type MonthOverride,
  type RolloverMonth,
} from "../lib/budget-rollover";
import prisma from "../lib/prisma";
import { findMonthKeyProblem } from "./reviewCalculations";

/** The database, or a transaction on it, so a helper can take part in its caller's transaction. */
type QueryClient = Pick<typeof prisma, "$queryRaw">;

type BudgetRecord = {
  id: string;
  userId: string;
  category: string;
  monthlyLimit: string;
  rolloverEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type MonthlySpendingRow = {
  budgetId: string;
  month: string;
  total: number | string;
};

type PeriodRow = {
  budgetId: string;
  month: string;
  limitOverride: number | string | null;
  adjustment: number | string;
};

/**
 * Which month a budget request is about, and whose months to count by. Without a time zone,
 * months are UTC months, as they were before budgets knew the user's time zone.
 */
type BudgetMonthInput = {
  start?: Date;
  end?: Date;
  now?: Date;
  /** A `YYYY-MM` month asked for by name, which wins over `start` and `now`. */
  month?: string;
  timeZone?: string;
};

/** Works out the `YYYY-MM` month and the time zone a budget request is about. */
function resolveBudgetMonth(input?: BudgetMonthInput) {
  const timeZone = input?.timeZone ?? "UTC";
  if (input?.start || input?.end) {
    resolveDateRange({ start: input.start, end: input.end }); // rejects half or backward ranges
  }
  const month =
    input?.month ?? monthKeyInTimeZone(input?.start ?? input?.now ?? new Date(), timeZone);
  return { month, timeZone };
}

type BudgetInput = {
  category?: string;
  monthlyLimit?: number;
};

/** Groups per-month spending rows into a lookup of budgetId -> (month -> amount). */
function groupSpendingByBudget(rows: MonthlySpendingRow[]) {
  const byBudget = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const months = byBudget.get(row.budgetId) ?? new Map<string, number>();
    months.set(row.month, Number(row.total ?? 0));
    byBudget.set(row.budgetId, months);
  }
  return byBudget;
}

/** Groups stored per-month overrides into a lookup of budgetId -> (month -> override). */
function groupOverridesByBudget(rows: PeriodRow[]) {
  const byBudget = new Map<string, Map<string, MonthOverride>>();
  for (const row of rows) {
    const months = byBudget.get(row.budgetId) ?? new Map<string, MonthOverride>();
    months.set(row.month, {
      limitOverride: row.limitOverride === null ? null : Number(row.limitOverride),
      adjustment: Number(row.adjustment ?? 0),
    });
    byBudget.set(row.budgetId, months);
  }
  return byBudget;
}

/** Shapes a budget record plus its computed envelope figures into the API response object. */
function toBudgetResponse(budget: BudgetRecord, rollover: RolloverMonth) {
  const { limit, carryIn, adjustment, available, spent, carryOut } = rollover;
  return {
    id: budget.id,
    userId: budget.userId,
    category: budget.category,
    monthlyLimit: Number(budget.monthlyLimit),
    rolloverEnabled: budget.rolloverEnabled,
    month: rollover.month,
    limit,
    carryIn,
    adjustment,
    available,
    currentSpending: spent,
    remaining: carryOut,
    carryOut,
    percentageUsed: available > 0 ? (spent / available) * 100 : 0,
    isOverBudget: carryOut < 0,
    createdAt: budget.createdAt,
    updatedAt: budget.updatedAt,
  };
}

type BudgetActivityRecord = {
  id: string;
  amount: number | string;
  category: string | null;
  description: string | null;
  effectiveAt: Date;
  createdAt: Date;
  accountId: string;
  accountNickname: string | null;
  accountOwnerName: string;
};

type DailySpendingRow = {
  /** The user's own day, as `YYYY-MM-DD`. */
  day: string;
  total: number | string;
};

type AccountSpendingRow = {
  accountId: string;
  accountNickname: string | null;
  accountOwnerName: string;
  total: number | string;
};

function normalizeCategory(value?: string) {
  return value
    ?.trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

/** Loads one live budget of the user's, or throws 404. */
async function getBudgetRecord(userId: string, budgetId: string, client: QueryClient = prisma) {
  const rows = await client.$queryRaw<BudgetRecord[]>`
    SELECT "id", "userId", "category", "monthlyLimit", "rolloverEnabled", "createdAt", "updatedAt"
    FROM "CategoryBudget"
    WHERE "id" = ${budgetId} AND "userId" = ${userId} AND "deletedAt" IS NULL
    LIMIT 1
  `;

  const budget = rows[0];
  if (!budget) {
    throw new AppError(404, `Budget ${budgetId} not found`);
  }

  return budget;
}

/**
 * Loads the per-month spending history and stored overrides for a single budget, up to and
 * including `targetMonth`, so the rollover chain can be walked. Spending is counted in the user's
 * own months.
 */
async function loadBudgetRolloverInputs(
  userId: string,
  budgetId: string,
  category: string,
  targetMonth: string,
  timeZone: string,
  client: QueryClient = prisma
) {
  // Grouped by column position: the same expression written twice would get two separate
  // parameters, and Postgres would not see them as the same grouping.
  const spendingRows = await client.$queryRaw<MonthlySpendingRow[]>`
    SELECT
      ${budgetId} AS "budgetId",
      TO_CHAR(t."effectiveAt" AT TIME ZONE ${timeZone}, 'YYYY-MM') AS "month",
      COALESCE(SUM(t."amount"), 0) AS "total"
    FROM "TransactionLineItem" t
    JOIN "Account" a ON (
      (t."fromAccountId" = a."id" AND t."type" = 'WITHDRAWAL'::"TransactionType" AND a."accountType" != 'CREDIT'::"AccountType")
      OR
      (t."toAccountId" = a."id" AND t."type" = 'DEPOSIT'::"TransactionType" AND a."accountType" = 'CREDIT'::"AccountType")
    )
    WHERE a."userId" = ${userId}
      AND a."deletedAt" IS NULL
      AND t."deletedAt" IS NULL
      AND COALESCE(t."category", 'Uncategorized') = ${category}
      AND TO_CHAR(t."effectiveAt" AT TIME ZONE ${timeZone}, 'YYYY-MM') <= ${targetMonth}
    GROUP BY 1, 2
  `;
  const periodRows = await client.$queryRaw<PeriodRow[]>`
    SELECT "budgetId", TO_CHAR("month", 'YYYY-MM') AS "month", "limitOverride", "adjustment"
    FROM "BudgetPeriod"
    WHERE "budgetId" = ${budgetId} AND TO_CHAR("month", 'YYYY-MM') <= ${targetMonth}
  `;

  return {
    spendingByMonth: groupSpendingByBudget(spendingRows).get(budgetId) ?? new Map<string, number>(),
    overridesByMonth:
      groupOverridesByBudget(periodRows).get(budgetId) ?? new Map<string, MonthOverride>(),
  };
}

/**
 * Returns all saved budgets for the current user with a month's spending progress, and what each
 * would carry into next month with rollover on. Spending is counted in the user's own months.
 */
export async function listBudgets(userId: string, input?: BudgetMonthInput) {
  const { month: targetMonth, timeZone } = resolveBudgetMonth(input);

  const budgets = await prisma.$queryRaw<BudgetRecord[]>`
    SELECT "id", "userId", "category", "monthlyLimit", "rolloverEnabled", "createdAt", "updatedAt"
    FROM "CategoryBudget"
    WHERE "userId" = ${userId} AND "deletedAt" IS NULL
    ORDER BY "category" ASC
  `;
  const spendingRows = await prisma.$queryRaw<MonthlySpendingRow[]>`
    SELECT
      b."id" AS "budgetId",
      TO_CHAR(t."effectiveAt" AT TIME ZONE ${timeZone}, 'YYYY-MM') AS "month",
      COALESCE(SUM(t."amount"), 0) AS "total"
    FROM "CategoryBudget" b
    JOIN "Account" a ON a."userId" = b."userId"
    JOIN "TransactionLineItem" t
      ON (
        (t."fromAccountId" = a."id" AND t."type" = 'WITHDRAWAL'::"TransactionType" AND a."accountType" != 'CREDIT'::"AccountType")
        OR
        (t."toAccountId" = a."id" AND t."type" = 'DEPOSIT'::"TransactionType" AND a."accountType" = 'CREDIT'::"AccountType")
      )
      AND COALESCE(t."category", 'Uncategorized') = b."category"
      AND TO_CHAR(t."effectiveAt" AT TIME ZONE ${timeZone}, 'YYYY-MM') <= ${targetMonth}
    WHERE b."userId" = ${userId}
      AND b."deletedAt" IS NULL
      AND a."deletedAt" IS NULL
      AND t."deletedAt" IS NULL
    GROUP BY 1, 2
  `;
  const periodRows = await prisma.$queryRaw<PeriodRow[]>`
    SELECT "budgetId", TO_CHAR("month", 'YYYY-MM') AS "month", "limitOverride", "adjustment"
    FROM "BudgetPeriod"
    WHERE "userId" = ${userId} AND TO_CHAR("month", 'YYYY-MM') <= ${targetMonth}
  `;

  const spendingByBudget = groupSpendingByBudget(spendingRows);
  const overridesByBudget = groupOverridesByBudget(periodRows);

  return budgets.map((budget) => {
    const history = {
      targetMonth,
      templateLimit: Number(budget.monthlyLimit),
      spendingByMonth: spendingByBudget.get(budget.id) ?? new Map(),
      overridesByMonth: overridesByBudget.get(budget.id) ?? new Map(),
    };
    const rollover = computeRolloverForMonth({
      ...history,
      rolloverEnabled: budget.rolloverEnabled,
    });
    // What turning rollover on would carry. It counts earlier months too, so it can be less than
    // what is left this month, which is why the monthly review can't simply promise to keep that.
    const withRollover = computeRolloverForMonth({ ...history, rolloverEnabled: true });
    return { ...toBudgetResponse(budget, rollover), carryOutWithRollover: withRollover.carryOut };
  });
}

/**
 * Returns a single budget plus a month's matching withdrawals, daily totals, and account totals
 * for drill-down views. Without a date range it shows the current month, from the user's own
 * midnight, and daily totals are the user's own days.
 */
export async function getBudgetActivity(
  userId: string,
  budgetId: string,
  input?: BudgetMonthInput
) {
  const budget = await getBudgetRecord(userId, budgetId);
  const { month: targetMonth, timeZone } = resolveBudgetMonth(input);
  const { start, end } =
    input?.start && input?.end
      ? { start: input.start, end: input.end }
      : timeZone === "UTC"
        ? defaultMonthRange(input?.now)
        : await resolveLocalBoundary(targetMonth, 1, timeZone);
  const transactions = await prisma.$queryRaw<BudgetActivityRecord[]>`
    SELECT
      t."id",
      t."amount",
      t."category",
      t."description",
      t."effectiveAt",
      t."createdAt",
      a."id" AS "accountId",
      a."nickname" AS "accountNickname",
      a."ownerName" AS "accountOwnerName"
    FROM "TransactionLineItem" t
    JOIN "Account" a ON (
      (t."fromAccountId" = a."id" AND t."type" = 'WITHDRAWAL'::"TransactionType" AND a."accountType" != 'CREDIT'::"AccountType")
      OR
      (t."toAccountId" = a."id" AND t."type" = 'DEPOSIT'::"TransactionType" AND a."accountType" = 'CREDIT'::"AccountType")
    )
    WHERE a."userId" = ${userId}
      AND a."deletedAt" IS NULL
      AND t."deletedAt" IS NULL
      AND COALESCE(t."category", 'Uncategorized') = ${budget.category}
      AND t."effectiveAt" >= ${start}
      AND t."effectiveAt" < ${end}
    ORDER BY t."effectiveAt" DESC, t."createdAt" DESC
  `;
  const dailySpending = await prisma.$queryRaw<DailySpendingRow[]>`
    SELECT
      TO_CHAR(t."effectiveAt" AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS "day",
      COALESCE(SUM(t."amount"), 0) AS "total"
    FROM "TransactionLineItem" t
    JOIN "Account" a ON (
      (t."fromAccountId" = a."id" AND t."type" = 'WITHDRAWAL'::"TransactionType" AND a."accountType" != 'CREDIT'::"AccountType")
      OR
      (t."toAccountId" = a."id" AND t."type" = 'DEPOSIT'::"TransactionType" AND a."accountType" = 'CREDIT'::"AccountType")
    )
    WHERE a."userId" = ${userId}
      AND a."deletedAt" IS NULL
      AND t."deletedAt" IS NULL
      AND COALESCE(t."category", 'Uncategorized') = ${budget.category}
      AND t."effectiveAt" >= ${start}
      AND t."effectiveAt" < ${end}
    GROUP BY 1
    ORDER BY 1 ASC
  `;
  const accountTotals = await prisma.$queryRaw<AccountSpendingRow[]>`
    SELECT
      a."id" AS "accountId",
      a."nickname" AS "accountNickname",
      a."ownerName" AS "accountOwnerName",
      COALESCE(SUM(t."amount"), 0) AS "total"
    FROM "TransactionLineItem" t
    JOIN "Account" a ON (
      (t."fromAccountId" = a."id" AND t."type" = 'WITHDRAWAL'::"TransactionType" AND a."accountType" != 'CREDIT'::"AccountType")
      OR
      (t."toAccountId" = a."id" AND t."type" = 'DEPOSIT'::"TransactionType" AND a."accountType" = 'CREDIT'::"AccountType")
    )
    WHERE a."userId" = ${userId}
      AND a."deletedAt" IS NULL
      AND t."deletedAt" IS NULL
      AND COALESCE(t."category", 'Uncategorized') = ${budget.category}
      AND t."effectiveAt" >= ${start}
      AND t."effectiveAt" < ${end}
    GROUP BY a."id", a."nickname", a."ownerName"
    ORDER BY "total" DESC, a."ownerName" ASC
  `;

  const normalizedTransactions = transactions.map((transaction) => ({
    id: transaction.id,
    amount: Number(transaction.amount),
    category: transaction.category,
    description: transaction.description,
    effectiveAt: transaction.effectiveAt,
    createdAt: transaction.createdAt,
    accountId: transaction.accountId,
    accountName: transaction.accountNickname ?? transaction.accountOwnerName,
    accountNickname: transaction.accountNickname,
    accountOwnerName: transaction.accountOwnerName,
  }));
  const currentSpending = normalizedTransactions.reduce(
    (sum, transaction) => sum + transaction.amount,
    0
  );

  const { spendingByMonth, overridesByMonth } = await loadBudgetRolloverInputs(
    userId,
    budget.id,
    budget.category,
    targetMonth,
    timeZone
  );
  // Keep the headline spent in step with the transactions actually listed above.
  spendingByMonth.set(targetMonth, currentSpending);
  const rollover = computeRolloverForMonth({
    targetMonth,
    rolloverEnabled: budget.rolloverEnabled,
    templateLimit: Number(budget.monthlyLimit),
    spendingByMonth,
    overridesByMonth,
  });

  return {
    ...toBudgetResponse(budget, rollover),
    activity: normalizedTransactions,
    dailySpending: dailySpending.map((row) => ({
      day: row.day,
      total: Number(row.total),
    })),
    accountTotals: accountTotals.map((row) => ({
      accountId: row.accountId,
      accountName: row.accountNickname ?? row.accountOwnerName,
      accountNickname: row.accountNickname,
      accountOwnerName: row.accountOwnerName,
      total: Number(row.total),
    })),
  };
}

/**
 * Returns just the id, category, and monthly limit of each live budget — a cheap lookup for
 * callers that need to know what budgets exist without computing spending or rollover.
 */
export async function listBudgetLimits(userId: string) {
  const rows = await prisma.$queryRaw<{ id: string; category: string; monthlyLimit: string }[]>`
    SELECT "id", "category", "monthlyLimit" FROM "CategoryBudget"
    WHERE "userId" = ${userId} AND "deletedAt" IS NULL
  `;
  return rows.map((row) => ({
    id: row.id,
    category: row.category,
    monthlyLimit: Number(row.monthlyLimit),
  }));
}

/**
 * Creates or updates a monthly budget for a category.
 * Budgets are unique per user and category.
 */
export async function upsertBudget(userId: string, input: BudgetInput) {
  const category = normalizeCategory(input.category);
  const monthlyLimit = Number(input.monthlyLimit);

  if (!category) {
    throw new AppError(400, "Category is required");
  }
  if (category.length > 50) {
    throw new AppError(400, "Category must be at most 50 characters");
  }
  if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
    throw new AppError(400, "Monthly limit must be a positive number");
  }

  const existingRows = await prisma.$queryRaw<{ monthlyLimit: string }[]>`
    SELECT "monthlyLimit" FROM "CategoryBudget"
    WHERE "userId" = ${userId} AND "category" = ${category} AND "deletedAt" IS NULL
    LIMIT 1
  `;
  const previousMonthlyLimit = existingRows[0] ? Number(existingRows[0].monthlyLimit) : null;

  const id = randomUUID();
  const rows = await prisma.$queryRaw<BudgetRecord[]>`
    INSERT INTO "CategoryBudget" ("id", "userId", "category", "monthlyLimit", "createdAt", "updatedAt")
    VALUES (${id}, ${userId}, ${category}, ${monthlyLimit}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT ("userId", "category") WHERE "deletedAt" IS NULL
    DO UPDATE SET
      "monthlyLimit" = EXCLUDED."monthlyLimit",
      "updatedAt" = CURRENT_TIMESTAMP
    RETURNING "id", "userId", "category", "monthlyLimit", "rolloverEnabled", "createdAt", "updatedAt"
  `;

  const row = rows[0]!;
  const budget = { ...row, monthlyLimit: Number(row.monthlyLimit) };
  const isNew = budget.createdAt.getTime() === budget.updatedAt.getTime();
  if (isNew) {
    logActivity(
      userId,
      "BUDGET_CREATED",
      `Created $${budget.monthlyLimit.toFixed(0)}/mo budget for ${budget.category}`,
      { budgetId: budget.id, category: budget.category, monthlyLimit: budget.monthlyLimit }
    );
  } else {
    const changes: ActivityFieldChange[] = [];
    pushActivityFieldChange(
      changes,
      "monthlyLimit",
      "Monthly limit",
      "currency",
      previousMonthlyLimit,
      budget.monthlyLimit
    );
    logActivity(
      userId,
      "BUDGET_UPDATED",
      `Updated budget for ${budget.category}: ${describeActivityFieldChanges(changes, "no changes")}`,
      { budgetId: budget.id, category: budget.category, monthlyLimit: budget.monthlyLimit, changes }
    );
  }
  return budget;
}

/**
 * Turns carry-forward on or off for a single budget. Enabling makes unspent
 * money roll into the next month; disabling reverts to a plain monthly cap.
 */
export async function setRolloverEnabled(userId: string, budgetId: string, enabled: boolean) {
  const existing = await getBudgetRecord(userId, budgetId);

  const rows = await prisma.$queryRaw<BudgetRecord[]>`
    UPDATE "CategoryBudget"
    SET "rolloverEnabled" = ${enabled}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${budgetId} AND "userId" = ${userId} AND "deletedAt" IS NULL
    RETURNING "id", "userId", "category", "monthlyLimit", "rolloverEnabled", "createdAt", "updatedAt"
  `;

  const row = rows[0];
  if (!row) {
    throw new AppError(404, `Budget ${budgetId} not found`);
  }
  const budget = { ...row, monthlyLimit: Number(row.monthlyLimit) };

  const changes: ActivityFieldChange[] = [];
  pushActivityFieldChange(
    changes,
    "rolloverEnabled",
    "Rollover",
    "text",
    existing.rolloverEnabled ? "On" : "Off",
    budget.rolloverEnabled ? "On" : "Off"
  );
  logActivity(
    userId,
    "BUDGET_UPDATED",
    `Updated budget for ${budget.category}: ${describeActivityFieldChanges(changes, "no changes")}`,
    { budgetId: budget.id, category: budget.category, changes }
  );

  return budget;
}

/**
 * Moves money between two envelopes for a given month by recording offsetting
 * per-month adjustments. Rejects a move larger than what the source has left
 * after spending, so an envelope can't be pushed over budget by hand.
 */
export async function moveBudgetMoney(
  userId: string,
  input: {
    fromBudgetId: string;
    toBudgetId: string;
    month?: string;
    amount: number;
    timeZone?: string;
  }
) {
  const { fromBudgetId, toBudgetId, amount } = input;

  if (fromBudgetId === toBudgetId) {
    throw new AppError(400, "Choose two different envelopes");
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, "Amount must be a positive number");
  }

  const timeZone = input.timeZone ?? "UTC";
  const targetMonth = input.month ?? monthKeyInTimeZone(new Date(), timeZone);
  const monthProblem = findMonthKeyProblem(targetMonth);
  if (monthProblem) {
    throw new AppError(400, monthProblem);
  }

  // One transaction, so a move can't stop halfway and lose the money. The per-user lock makes
  // simultaneous moves wait their turn, so each one checks what the previous one left available.
  const { source, destination } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;

    const source = await getBudgetRecord(userId, fromBudgetId, tx);
    const destination = await getBudgetRecord(userId, toBudgetId, tx);

    const sourceInputs = await loadBudgetRolloverInputs(
      userId,
      source.id,
      source.category,
      targetMonth,
      timeZone,
      tx
    );
    const sourceRollover = computeRolloverForMonth({
      targetMonth,
      rolloverEnabled: source.rolloverEnabled,
      templateLimit: Number(source.monthlyLimit),
      ...sourceInputs,
    });
    const leftToMove = movableAmount(sourceRollover);
    if (leftToMove === 0) {
      throw new AppError(400, `Nothing is left to move in ${source.category}`);
    }
    if (amount > leftToMove) {
      throw new AppError(
        400,
        `Only $${leftToMove.toFixed(2)} is left to move in ${source.category}`
      );
    }

    const monthStart = `${targetMonth}-01`;
    await applyBudgetAdjustment(tx, userId, source.id, monthStart, -amount);
    await applyBudgetAdjustment(tx, userId, destination.id, monthStart, amount);
    return { source, destination };
  });

  // Logged after commit so a rolled-back move never shows up in the activity history.
  logActivity(
    userId,
    "BUDGET_UPDATED",
    `Moved $${amount.toFixed(2)} from ${source.category} to ${destination.category} for ${targetMonth}`,
    {
      fromBudgetId: source.id,
      toBudgetId: destination.id,
      fromCategory: source.category,
      toCategory: destination.category,
      month: targetMonth,
      amount,
    }
  );

  return { fromBudgetId: source.id, toBudgetId: destination.id, month: targetMonth, amount };
}

/**
 * Sets one envelope's limit for a single month (e.g. next month, from the monthly review) by
 * writing that month's limit override. The template `monthlyLimit` is left alone, because every
 * month without an override falls back to it — changing it would silently rewrite past months.
 * Throws 400 for a malformed month or non-positive limit, 404 when the budget isn't the user's.
 */
export async function setBudgetMonthLimit(
  userId: string,
  budgetId: string,
  month: string,
  limit: number
) {
  const monthProblem = findMonthKeyProblem(month);
  if (monthProblem) {
    throw new AppError(400, monthProblem);
  }
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new AppError(400, "Limit must be a positive number");
  }
  const budget = await getBudgetRecord(userId, budgetId);

  await prisma.$queryRaw`
    INSERT INTO "BudgetPeriod" ("id", "budgetId", "userId", "month", "limitOverride", "adjustment", "createdAt", "updatedAt")
    VALUES (${randomUUID()}, ${budget.id}, ${userId}, ${`${month}-01`}::date, ${limit}, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT ("budgetId", "month")
    DO UPDATE SET
      "limitOverride" = EXCLUDED."limitOverride",
      "updatedAt" = CURRENT_TIMESTAMP
  `;

  logActivity(
    userId,
    "BUDGET_UPDATED",
    `Set ${budget.category} budget to $${limit.toFixed(2)} for ${month}`,
    { budgetId: budget.id, category: budget.category, month, limit }
  );
  return { budgetId: budget.id, category: budget.category, month, limit };
}

/** Adds `delta` to a budget's adjustment for a month, creating the period row on first move. */
async function applyBudgetAdjustment(
  client: QueryClient,
  userId: string,
  budgetId: string,
  monthStart: string,
  delta: number
) {
  await client.$queryRaw`
    INSERT INTO "BudgetPeriod" ("id", "budgetId", "userId", "month", "adjustment", "createdAt", "updatedAt")
    VALUES (${randomUUID()}, ${budgetId}, ${userId}, ${monthStart}::date, ${delta}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT ("budgetId", "month")
    DO UPDATE SET
      "adjustment" = "BudgetPeriod"."adjustment" + EXCLUDED."adjustment",
      "updatedAt" = CURRENT_TIMESTAMP
  `;
}

/**
 * Soft-deletes a saved budget for the current user (recoverable via restoreBudget).
 * Its BudgetPeriod rows are left intact and simply become unreachable while the
 * parent is hidden. Throws 404 when the budget does not exist or is already deleted.
 */
export async function deleteBudget(userId: string, budgetId: string) {
  const rows = await prisma.$queryRaw<Pick<BudgetRecord, "id" | "category">[]>`
    UPDATE "CategoryBudget"
    SET "deletedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${budgetId} AND "userId" = ${userId} AND "deletedAt" IS NULL
    RETURNING "id", "category"
  `;

  if (!rows[0]) {
    throw new AppError(404, `Budget ${budgetId} not found`);
  }
  logActivity(userId, "BUDGET_DELETED", `Deleted budget for ${rows[0].category}`, {
    budgetId,
    category: rows[0].category,
  });
}

/**
 * Restores a soft-deleted budget (the "Undo" action after a delete).
 * Throws 404 if the budget does not exist or is not currently deleted, or 409 if a
 * live budget for the same category was created during the undo window.
 */
export async function restoreBudget(userId: string, budgetId: string) {
  const deleted = await prisma.$queryRaw<Pick<BudgetRecord, "id" | "category">[]>`
    SELECT "id", "category" FROM "CategoryBudget"
    WHERE "id" = ${budgetId} AND "userId" = ${userId} AND "deletedAt" IS NOT NULL
    LIMIT 1
  `;
  if (!deleted[0]) {
    throw new AppError(404, `Budget ${budgetId} not found`);
  }

  const clash = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "CategoryBudget"
    WHERE "userId" = ${userId} AND "category" = ${deleted[0].category} AND "deletedAt" IS NULL
    LIMIT 1
  `;
  if (clash[0]) {
    throw new AppError(409, `A budget for ${deleted[0].category} already exists`);
  }

  const rows = await prisma.$queryRaw<BudgetRecord[]>`
    UPDATE "CategoryBudget"
    SET "deletedAt" = NULL
    WHERE "id" = ${budgetId} AND "userId" = ${userId}
    RETURNING "id", "userId", "category", "monthlyLimit", "rolloverEnabled", "createdAt", "updatedAt"
  `;
  logActivity(userId, "BUDGET_RESTORED", `Restored budget for ${deleted[0].category}`, {
    budgetId,
    category: deleted[0].category,
  });
  return { ...rows[0]!, monthlyLimit: Number(rows[0]!.monthlyLimit) };
}
