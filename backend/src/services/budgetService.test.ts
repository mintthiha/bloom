import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));

vi.mock("@prisma/client", () => ({
  PrismaClient: class {
    $queryRaw = prismaMock.$queryRaw;
    $transaction = prismaMock.$transaction;
  },
}));

const { logActivityMock } = vi.hoisted(() => ({ logActivityMock: vi.fn() }));
vi.mock("./activityService", () => ({ logActivity: logActivityMock }));

/** A plain budget record, as the database returns it. */
const groceriesBudget = {
  id: "budget-1",
  userId: "user-1",
  category: "Groceries",
  monthlyLimit: 500,
  rolloverEnabled: false,
  createdAt: new Date("2025-01-01T00:00:00.000Z"),
  updatedAt: new Date("2025-01-01T00:00:00.000Z"),
};

describe("budgetService", () => {
  beforeEach(() => {
    prismaMock.$queryRaw.mockReset();
    prismaMock.$executeRaw.mockReset();
    prismaMock.$transaction.mockReset();
    prismaMock.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
      run({ $queryRaw: prismaMock.$queryRaw, $executeRaw: prismaMock.$executeRaw })
    );
    logActivityMock.mockClear();
  });

  it("lists just the id, category, and numeric limit of each live budget", async () => {
    const { listBudgetLimits } = await import("./budgetService");
    prismaMock.$queryRaw.mockResolvedValueOnce([
      { id: "budget-dining", category: "Dining", monthlyLimit: "150.0000" },
      { id: "budget-groceries", category: "Groceries", monthlyLimit: "400.5000" },
    ]);

    await expect(listBudgetLimits("user-1")).resolves.toEqual([
      { id: "budget-dining", category: "Dining", monthlyLimit: 150 },
      { id: "budget-groceries", category: "Groceries", monthlyLimit: 400.5 },
    ]);

    const [sqlParts, ...parameters] = prismaMock.$queryRaw.mock.calls[0]!;
    expect(parameters).toEqual(["user-1"]);
    expect(String(sqlParts)).toMatch(/"userId" = \s*,?\s*AND "deletedAt" IS NULL/);
  });

  it("rejects when category is missing", async () => {
    const { upsertBudget } = await import("./budgetService");

    await expect(
      upsertBudget("user-1", {
        category: "",
        monthlyLimit: 200,
      })
    ).rejects.toMatchObject({ statusCode: 400, message: "Category is required" });
  });

  it("rejects when monthly limit is invalid", async () => {
    const { upsertBudget } = await import("./budgetService");

    await expect(
      upsertBudget("user-1", {
        category: "Dining",
        monthlyLimit: 0,
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Monthly limit must be a positive number",
    });
  });

  it("normalizes category names when saving budgets", async () => {
    const { upsertBudget } = await import("./budgetService");
    prismaMock.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: "budget-1",
        userId: "user-1",
        category: "Dining Out",
        monthlyLimit: 250,
        createdAt: new Date("2026-04-08T00:00:00.000Z"),
        updatedAt: new Date("2026-04-08T00:00:00.000Z"),
      },
    ]);

    const result = await upsertBudget("user-1", {
      category: "  dining   out ",
      monthlyLimit: 250,
    });

    expect(result).toMatchObject({
      userId: "user-1",
      category: "Dining Out",
      monthlyLimit: 250,
    });
  });

  it("computes budget progress values from monthly spending", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Groceries",
          monthlyLimit: 500,
          rolloverEnabled: false,
          createdAt: new Date("2026-04-08T00:00:00.000Z"),
          updatedAt: new Date("2026-04-08T00:00:00.000Z"),
        },
      ])
      .mockResolvedValueOnce([{ budgetId: "budget-1", month: "2026-04", total: 620 }])
      .mockResolvedValueOnce([]);

    const result = await listBudgets("user-1", { now: new Date("2026-04-08T00:00:00.000Z") });

    expect(result).toEqual([
      expect.objectContaining({
        category: "Groceries",
        monthlyLimit: 500,
        rolloverEnabled: false,
        carryIn: 0,
        available: 500,
        currentSpending: 620,
        remaining: -120,
        carryOut: -120,
        percentageUsed: 124,
        isOverBudget: true,
      }),
    ]);
  });

  it("works out what rollover would carry, counting earlier months, while it is off", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Groceries",
          monthlyLimit: 200,
          rolloverEnabled: false,
          createdAt: new Date("2026-04-08T00:00:00.000Z"),
          updatedAt: new Date("2026-04-08T00:00:00.000Z"),
        },
      ])
      .mockResolvedValueOnce([
        { budgetId: "budget-1", month: "2026-03", total: 400 },
        { budgetId: "budget-1", month: "2026-04", total: 150 },
      ])
      .mockResolvedValueOnce([]);

    const [budget] = await listBudgets("user-1", { now: new Date("2026-04-08T00:00:00.000Z") });

    expect(budget).toMatchObject({ carryOut: 50, carryOutWithRollover: -150 });
  });

  it("accrues carry-in across months for a rollover-enabled budget", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Groceries",
          monthlyLimit: 200,
          rolloverEnabled: true,
          createdAt: new Date("2026-05-01T00:00:00.000Z"),
          updatedAt: new Date("2026-05-01T00:00:00.000Z"),
        },
      ])
      .mockResolvedValueOnce([
        { budgetId: "budget-1", month: "2026-05", total: 150 },
        { budgetId: "budget-1", month: "2026-06", total: 120 },
        { budgetId: "budget-1", month: "2026-07", total: 100 },
      ])
      .mockResolvedValueOnce([]);

    const result = await listBudgets("user-1", { now: new Date("2026-07-15T00:00:00.000Z") });

    expect(result[0]).toMatchObject({
      rolloverEnabled: true,
      carryIn: 130,
      available: 330,
      currentSpending: 100,
      carryOut: 230,
      remaining: 230,
      isOverBudget: false,
    });
  });

  it("carries overspend debt into the next month when rollover is enabled", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Dining",
          monthlyLimit: 100,
          rolloverEnabled: true,
          createdAt: new Date("2026-05-01T00:00:00.000Z"),
          updatedAt: new Date("2026-05-01T00:00:00.000Z"),
        },
      ])
      .mockResolvedValueOnce([
        { budgetId: "budget-1", month: "2026-05", total: 180 },
        { budgetId: "budget-1", month: "2026-06", total: 50 },
      ])
      .mockResolvedValueOnce([]);

    const result = await listBudgets("user-1", { now: new Date("2026-06-10T00:00:00.000Z") });

    expect(result[0]).toMatchObject({
      carryIn: -80,
      available: 20,
      carryOut: -30,
      remaining: -30,
      isOverBudget: true,
    });
  });

  it("returns monthly budget activity with transactions, daily totals, and account totals", async () => {
    const { getBudgetActivity } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Entertainment",
          monthlyLimit: 300,
          rolloverEnabled: false,
          createdAt: new Date("2026-04-08T00:00:00.000Z"),
          updatedAt: new Date("2026-04-08T00:00:00.000Z"),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "txn-2",
          amount: 49,
          category: "Entertainment",
          description: "Movie tickets",
          createdAt: new Date("2026-04-08T00:00:00.000Z"),
          accountId: "account-1",
          accountNickname: "Main",
          accountOwnerName: "Jane Doe",
        },
        {
          id: "txn-1",
          amount: "20",
          category: "Entertainment",
          description: null,
          createdAt: new Date("2026-04-02T00:00:00.000Z"),
          accountId: "account-2",
          accountNickname: null,
          accountOwnerName: "Spending Account",
        },
      ])
      .mockResolvedValueOnce([
        { day: "2026-04-02", total: "20" },
        { day: "2026-04-08", total: 49 },
      ])
      .mockResolvedValueOnce([
        {
          accountId: "account-1",
          accountNickname: "Main",
          accountOwnerName: "Jane Doe",
          total: "49",
        },
        {
          accountId: "account-2",
          accountNickname: null,
          accountOwnerName: "Spending Account",
          total: 20,
        },
      ])
      // loadBudgetRolloverInputs: monthly spending history, then stored overrides
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await getBudgetActivity("user-1", "budget-1", {
      now: new Date("2026-04-08T00:00:00.000Z"),
    });

    expect(result).toMatchObject({
      id: "budget-1",
      category: "Entertainment",
      month: "2026-04",
      monthlyLimit: 300,
      currentSpending: 69,
      remaining: 231,
      percentageUsed: 23,
      isOverBudget: false,
    });
    expect(result.activity).toEqual([
      expect.objectContaining({ id: "txn-2", amount: 49, accountName: "Main" }),
      expect.objectContaining({ id: "txn-1", amount: 20, accountName: "Spending Account" }),
    ]);
    expect(result.dailySpending).toEqual([
      { day: "2026-04-02", total: 20 },
      { day: "2026-04-08", total: 49 },
    ]);
    expect(result.accountTotals).toEqual([
      expect.objectContaining({ accountId: "account-1", accountName: "Main", total: 49 }),
      expect.objectContaining({
        accountId: "account-2",
        accountName: "Spending Account",
        total: 20,
      }),
    ]);
  });

  it("counts spending by the user's own months when given their time zone", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([groceriesBudget])
      .mockResolvedValueOnce([{ budgetId: "budget-1", month: "2025-10", total: 350 }])
      .mockResolvedValueOnce([]);

    // 02:00 UTC on November 1 is still the evening of October 31 in Toronto.
    const [budget] = await listBudgets("user-1", {
      now: new Date("2025-11-01T02:00:00.000Z"),
      timeZone: "America/Toronto",
    });

    expect(budget).toMatchObject({ month: "2025-10", currentSpending: 350 });
    const spendingQueryValues = prismaMock.$queryRaw.mock.calls[1]!.slice(1);
    expect(spendingQueryValues).toContain("America/Toronto");
    expect(spendingQueryValues).toContain("2025-10");
  });

  it("stays on UTC months when no time zone is given", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([groceriesBudget])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const [budget] = await listBudgets("user-1", { now: new Date("2025-11-01T02:00:00.000Z") });

    expect(budget!.month).toBe("2025-11");
    expect(prismaMock.$queryRaw.mock.calls[1]!.slice(1)).toContain("UTC");
  });

  it("reads a month asked for by name", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([groceriesBudget])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const [budget] = await listBudgets("user-1", { month: "2025-10", timeZone: "Asia/Tokyo" });

    expect(budget!.month).toBe("2025-10");
  });

  it("shows a budget's current month in the user's time zone, from their own midnight", async () => {
    const { getBudgetActivity } = await import("./budgetService");
    const torontoOctober = {
      start: new Date("2025-10-01T04:00:00.000Z"),
      end: new Date("2025-11-01T04:00:00.000Z"),
    };
    prismaMock.$queryRaw
      .mockResolvedValueOnce([groceriesBudget]) // the budget
      .mockResolvedValueOnce([torontoOctober]) // the month's local boundaries
      .mockResolvedValueOnce([]) // transactions
      .mockResolvedValueOnce([]) // daily totals
      .mockResolvedValueOnce([]) // account totals
      .mockResolvedValueOnce([]) // rollover history
      .mockResolvedValueOnce([]); // overrides

    const result = await getBudgetActivity("user-1", "budget-1", {
      now: new Date("2025-11-01T02:00:00.000Z"),
      timeZone: "America/Toronto",
    });

    expect(result.month).toBe("2025-10");
    const transactionQueryValues = prismaMock.$queryRaw.mock.calls[2]!.slice(1);
    expect(transactionQueryValues).toContainEqual(torontoOctober.start);
    expect(transactionQueryValues).toContainEqual(torontoOctober.end);
    expect(prismaMock.$queryRaw.mock.calls[3]!.slice(1)).toContain("America/Toronto");
  });

  it("toggles rollover and returns 404 for an unknown budget", async () => {
    const { setRolloverEnabled } = await import("./budgetService");
    prismaMock.$queryRaw.mockResolvedValueOnce([]);

    await expect(setRolloverEnabled("user-1", "missing", true)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("moves money between envelopes with offsetting adjustments", async () => {
    const { moveBudgetMoney } = await import("./budgetService");
    const source = {
      id: "from",
      userId: "user-1",
      category: "Dining",
      monthlyLimit: 200,
      rolloverEnabled: true,
      createdAt: new Date("2026-07-01T00:00:00.000Z"),
      updatedAt: new Date("2026-07-01T00:00:00.000Z"),
    };
    const destination = { ...source, id: "to", category: "Groceries" };
    prismaMock.$queryRaw
      .mockResolvedValueOnce([source]) // getBudgetRecord(from)
      .mockResolvedValueOnce([destination]) // getBudgetRecord(to)
      .mockResolvedValueOnce([{ budgetId: "from", month: "2026-07", total: 50 }]) // history
      .mockResolvedValueOnce([]) // overrides
      .mockResolvedValueOnce([]) // upsert source adjustment
      .mockResolvedValueOnce([]); // upsert destination adjustment

    const result = await moveBudgetMoney("user-1", {
      fromBudgetId: "from",
      toBudgetId: "to",
      month: "2026-07",
      amount: 120,
    });

    expect(result).toEqual({
      fromBudgetId: "from",
      toBudgetId: "to",
      month: "2026-07",
      amount: 120,
    });
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(6);
    // The lock has to come before the first read, or two moves could both see the same money.
    expect(String(prismaMock.$executeRaw.mock.calls[0]![0])).toContain("pg_advisory_xact_lock");
    expect(prismaMock.$executeRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      prismaMock.$queryRaw.mock.invocationCallOrder[0]!
    );

    expect(logActivityMock).toHaveBeenCalledWith(
      "user-1",
      "BUDGET_UPDATED",
      expect.stringContaining("Moved $120.00 from Dining to Groceries for 2026-07"),
      expect.objectContaining({
        fromBudgetId: "from",
        toBudgetId: "to",
        fromCategory: "Dining",
        toCategory: "Groceries",
        month: "2026-07",
        amount: 120,
      })
    );
  });

  it("rejects moving money the source envelope has already spent", async () => {
    const { moveBudgetMoney } = await import("./budgetService");
    const source = {
      id: "from",
      userId: "user-1",
      category: "Dining",
      monthlyLimit: 200,
      rolloverEnabled: true,
      createdAt: new Date("2026-07-01T00:00:00.000Z"),
      updatedAt: new Date("2026-07-01T00:00:00.000Z"),
    };
    prismaMock.$queryRaw
      .mockResolvedValueOnce([source]) // getBudgetRecord(from)
      .mockResolvedValueOnce([{ ...source, id: "to", category: "Groceries" }]) // getBudgetRecord(to)
      .mockResolvedValueOnce([{ budgetId: "from", month: "2026-07", total: 50 }]) // history
      .mockResolvedValueOnce([]); // overrides

    await expect(
      moveBudgetMoney("user-1", {
        fromBudgetId: "from",
        toBudgetId: "to",
        month: "2026-07",
        amount: 150.01, // under the 200 limit, but 50 of that is spent
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Only $150.00 is left to move in Dining",
    });
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(4); // no adjustment was written
  });

  it("rejects any move from an overspent envelope", async () => {
    const { moveBudgetMoney } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ ...groceriesBudget, id: "from" }])
      .mockResolvedValueOnce([{ ...groceriesBudget, id: "to", category: "Dining" }])
      .mockResolvedValueOnce([{ budgetId: "from", month: "2026-07", total: 520 }]) // history
      .mockResolvedValueOnce([]); // overrides

    await expect(
      moveBudgetMoney("user-1", {
        fromBudgetId: "from",
        toBudgetId: "to",
        month: "2026-07",
        amount: 1,
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Nothing is left to move in Groceries",
    });
  });

  it("rejects moving money to the same envelope", async () => {
    const { moveBudgetMoney } = await import("./budgetService");

    await expect(
      moveBudgetMoney("user-1", {
        fromBudgetId: "same",
        toBudgetId: "same",
        month: "2026-07",
        amount: 10,
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects when category name exceeds 50 characters", async () => {
    const { upsertBudget } = await import("./budgetService");

    await expect(
      upsertBudget("user-1", { category: "A".repeat(51), monthlyLimit: 100 })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Category must be at most 50 characters",
    });
  });

  it("returns an empty array when the user has no budgets", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([]) // budgets
      .mockResolvedValueOnce([]) // spending rows
      .mockResolvedValueOnce([]); // period rows

    const result = await listBudgets("user-1", { now: new Date("2026-04-08T00:00:00.000Z") });

    expect(result).toEqual([]);
  });

  it("returns 0 percentageUsed when the envelope has zero available", async () => {
    const { listBudgets } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Misc",
          monthlyLimit: 0,
          rolloverEnabled: false,
          createdAt: new Date("2026-04-01T00:00:00.000Z"),
          updatedAt: new Date("2026-04-01T00:00:00.000Z"),
        },
      ])
      .mockResolvedValueOnce([{ budgetId: "budget-1", month: "2026-04", total: 50 }])
      .mockResolvedValueOnce([]);

    const result = await listBudgets("user-1", { now: new Date("2026-04-08T00:00:00.000Z") });

    expect(result[0].percentageUsed).toBe(0);
  });

  it("deletes a budget and resolves without error", async () => {
    const { deleteBudget } = await import("./budgetService");
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: "budget-1" }]);

    await expect(deleteBudget("user-1", "budget-1")).resolves.toBeUndefined();
  });

  it("throws 404 when deleting a budget that does not exist", async () => {
    const { deleteBudget } = await import("./budgetService");
    prismaMock.$queryRaw.mockResolvedValueOnce([]);

    await expect(deleteBudget("user-1", "missing")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("restores a soft-deleted budget when no live budget for the category exists", async () => {
    const { restoreBudget } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ id: "budget-1", category: "Groceries" }]) // the soft-deleted row
      .mockResolvedValueOnce([]) // no live clash
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Groceries",
          monthlyLimit: "300",
          rolloverEnabled: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

    await expect(restoreBudget("user-1", "budget-1")).resolves.toMatchObject({
      id: "budget-1",
      monthlyLimit: 300,
    });
  });

  it("throws 409 when a live budget for the category was re-created during the undo window", async () => {
    const { restoreBudget } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ id: "budget-1", category: "Groceries" }])
      .mockResolvedValueOnce([{ id: "budget-2" }]);

    await expect(restoreBudget("user-1", "budget-1")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("throws 404 when restoring a budget that is not soft-deleted", async () => {
    const { restoreBudget } = await import("./budgetService");
    prismaMock.$queryRaw.mockResolvedValueOnce([]);

    await expect(restoreBudget("user-1", "missing")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("toggles rollover and returns the updated budget record", async () => {
    const { setRolloverEnabled } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Groceries",
          monthlyLimit: "300",
          rolloverEnabled: false,
          createdAt: new Date("2026-04-01T00:00:00.000Z"),
          updatedAt: new Date("2026-04-01T00:00:00.000Z"),
        },
      ]) // getBudgetRecord (before-state for the diff)
      .mockResolvedValueOnce([
        {
          id: "budget-1",
          userId: "user-1",
          category: "Groceries",
          monthlyLimit: "300",
          rolloverEnabled: true,
          createdAt: new Date("2026-04-01T00:00:00.000Z"),
          updatedAt: new Date("2026-04-08T00:00:00.000Z"),
        },
      ]); // UPDATE ... RETURNING

    const result = await setRolloverEnabled("user-1", "budget-1", true);

    expect(result.rolloverEnabled).toBe(true);
    expect(result.monthlyLimit).toBe(300);
    expect(logActivityMock).toHaveBeenCalledWith(
      "user-1",
      "BUDGET_UPDATED",
      expect.stringContaining("Rollover Off → On"),
      expect.objectContaining({ budgetId: "budget-1", category: "Groceries" })
    );
  });

  it("rejects moveBudgetMoney with a non-positive amount", async () => {
    const { moveBudgetMoney } = await import("./budgetService");

    await expect(
      moveBudgetMoney("user-1", {
        fromBudgetId: "from",
        toBudgetId: "to",
        month: "2026-07",
        amount: 0,
      })
    ).rejects.toMatchObject({ statusCode: 400, message: "Amount must be a positive number" });

    await expect(
      moveBudgetMoney("user-1", {
        fromBudgetId: "from",
        toBudgetId: "to",
        month: "2026-07",
        amount: -50,
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects moveBudgetMoney with an invalid month format", async () => {
    const { moveBudgetMoney } = await import("./budgetService");

    await expect(
      moveBudgetMoney("user-1", {
        fromBudgetId: "from",
        toBudgetId: "to",
        month: "2026-4",
        amount: 10,
      })
    ).rejects.toMatchObject({ statusCode: 400, message: "month must be in YYYY-MM format" });
  });

  it.each(["2026-00", "2026-13", "0000-01"])(
    "rejects moveBudgetMoney in %s, which is not a real month, before touching the database",
    async (month) => {
      const { moveBudgetMoney } = await import("./budgetService");

      await expect(
        moveBudgetMoney("user-1", { fromBudgetId: "from", toBudgetId: "to", month, amount: 10 })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    }
  );

  it("does not log a move that failed halfway", async () => {
    const { moveBudgetMoney } = await import("./budgetService");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ ...groceriesBudget, id: "from" }])
      .mockResolvedValueOnce([{ ...groceriesBudget, id: "to", category: "Dining" }])
      .mockResolvedValueOnce([]) // history
      .mockResolvedValueOnce([]) // overrides
      .mockResolvedValueOnce([]) // upsert source adjustment
      .mockRejectedValueOnce(new Error("connection lost")); // upsert destination adjustment

    await expect(
      moveBudgetMoney("user-1", {
        fromBudgetId: "from",
        toBudgetId: "to",
        month: "2026-07",
        amount: 10,
      })
    ).rejects.toThrow("connection lost");
    expect(logActivityMock).not.toHaveBeenCalled();
  });

  describe("setBudgetMonthLimit", () => {
    const groceries = {
      id: "budget-groceries",
      userId: "user-1",
      category: "Groceries",
      monthlyLimit: "400.0000",
      rolloverEnabled: false,
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    };

    it("writes a limit override for that month only, leaving the template alone", async () => {
      const { setBudgetMonthLimit } = await import("./budgetService");
      prismaMock.$queryRaw.mockResolvedValueOnce([groceries]).mockResolvedValueOnce([]);

      const result = await setBudgetMonthLimit("user-1", "budget-groceries", "2026-11", 450);

      expect(result).toEqual({
        budgetId: "budget-groceries",
        category: "Groceries",
        month: "2026-11",
        limit: 450,
      });
      const [sql, ...values] = prismaMock.$queryRaw.mock.calls[1]!;
      const text = String(sql);
      expect(text).toContain('INSERT INTO "BudgetPeriod"');
      expect(text).toContain('"limitOverride" = EXCLUDED."limitOverride"');
      expect(text).not.toContain('"CategoryBudget"');
      expect(values).toEqual(
        expect.arrayContaining(["budget-groceries", "user-1", "2026-11-01", 450])
      );
      expect(logActivityMock).toHaveBeenCalledWith(
        "user-1",
        "BUDGET_UPDATED",
        "Set Groceries budget to $450.00 for 2026-11",
        expect.objectContaining({ month: "2026-11", limit: 450 })
      );
    });

    it("throws 404 for a budget that is not the user's", async () => {
      const { setBudgetMonthLimit } = await import("./budgetService");
      prismaMock.$queryRaw.mockResolvedValueOnce([]);
      await expect(setBudgetMonthLimit("user-1", "nope", "2026-11", 450)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it("rejects a malformed month or non-positive limit before touching the database", async () => {
      const { setBudgetMonthLimit } = await import("./budgetService");
      await expect(setBudgetMonthLimit("user-1", "b", "2026-13", 450)).rejects.toMatchObject({
        statusCode: 400,
      });
      await expect(setBudgetMonthLimit("user-1", "b", "2026-11", 0)).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    });
  });
});
