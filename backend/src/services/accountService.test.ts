import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountType, TransactionType } from "@prisma/client";
import {
  listAccounts,
  createAccount,
  getAccount,
  updateNickname,
  updateAccountAppearance,
  getMonthlySummary,
  getCategoryBreakdown,
  getMonthlyTrends,
  getNetWorthHistory,
  recordNetWorthSnapshot,
  deposit,
  withdraw,
  transfer,
  getTransactions,
  updateTransaction,
  deleteTransaction,
  restoreTransaction,
  freezeAccount,
  unfreezeAccount,
  deleteAccount,
  restoreAccount,
  importTransactions,
  findImportDuplicates,
  listImportBatches,
  undoImportBatch,
  setTransactionSplits,
  clearTransactionSplits,
  recordReceiptPurchase,
} from "./accountService";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    account: { update: vi.fn(), delete: vi.fn(), findMany: vi.fn() },
    transaction: { deleteMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    transactionSplit: { deleteMany: vi.fn(), createMany: vi.fn() },
  },
}));

vi.mock("./activityService", () => ({ logActivity: vi.fn() }));

// Keep the real Prisma namespace (Prisma.Decimal) and enums; only swap PrismaClient for the mock.
vi.mock("@prisma/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@prisma/client")>();
  return {
    ...actual,
    PrismaClient: class {
      $queryRaw = prismaMock.$queryRaw;
      $transaction = prismaMock.$transaction;
      account = prismaMock.account;
      transaction = prismaMock.transaction;
      transactionSplit = prismaMock.transactionSplit;
    },
  };
});

type AccountRow = {
  id: string;
  userId: string;
  ownerName: string;
  nickname: string | null;
  color: string | null;
  icon: string | null;
  accountType: AccountType;
  balance: string;
  frozen: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/** Builds a raw account row as Postgres returns it (balance is a Decimal string). */
function makeAccountRow(overrides?: Partial<AccountRow>): AccountRow {
  return {
    id: "a-1",
    userId: "u-1",
    ownerName: "Test User",
    nickname: null,
    color: null,
    icon: null,
    accountType: AccountType.CHEQUING,
    balance: "100.00",
    frozen: false,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ...overrides,
  };
}

/** Minimal raw transaction row returned by the INSERT ... RETURNING in createTransaction. */
function makeTxnRow(overrides?: Record<string, unknown>) {
  return {
    id: "t-1",
    type: "DEPOSIT",
    amount: "50.00",
    balanceAfter: "150.00",
    transferGroupId: null,
    category: null,
    merchant: null,
    description: null,
    effectiveAt: new Date("2026-02-01"),
    createdAt: new Date("2026-02-01"),
    fromAccountId: null,
    toAccountId: "a-1",
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  // Default every $queryRaw call to an empty result; tests override the calls they care about
  // with mockResolvedValueOnce, so any call beyond those (e.g. the splits lookup in
  // getTransactions) safely resolves to "no splits" instead of undefined.
  prismaMock.$queryRaw.mockResolvedValue([]);
  // Default: run the callback form of $transaction with a fake tx that shares the query mock;
  // resolve the array form (used by deleteAccount) via Promise.all.
  prismaMock.$transaction.mockImplementation((arg: unknown) => {
    if (typeof arg === "function") {
      return (arg as (tx: unknown) => unknown)({
        account: { update: vi.fn().mockResolvedValue({}) },
        transaction: {
          delete: vi.fn().mockResolvedValue({}),
          update: vi.fn().mockResolvedValue({}),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        transactionSplit: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        $queryRaw: prismaMock.$queryRaw,
      });
    }
    return Promise.all(arg as Promise<unknown>[]);
  });
});

describe("listAccounts", () => {
  it("coerces the Decimal balance to a number", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ balance: "250.75" })]);
    const [account] = await listAccounts("u-1");
    expect(account.balance).toBe(250.75);
    expect(typeof account.balance).toBe("number");
  });
});

describe("createAccount", () => {
  it("throws 400 when ownerName is blank", async () => {
    await expect(createAccount("u-1", "   ")).rejects.toMatchObject({ statusCode: 400 });
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("throws 400 for an invalid account type", async () => {
    await expect(
      createAccount("u-1", "Test User", "BROKERAGE" as AccountType)
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("inserts and returns the normalized account on success", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ balance: "0" })]);
    const account = await createAccount("u-1", "Test User", AccountType.SAVINGS);
    expect(account.balance).toBe(0);
  });
});

describe("getAccount", () => {
  it("throws 404 when the account does not belong to the user", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(getAccount("u-1", "a-99")).rejects.toMatchObject({
      statusCode: 404,
      message: "Account a-99 not found",
    });
  });

  it("returns the normalized account when found", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);
    const account = await getAccount("u-1", "a-1");
    expect(account.id).toBe("a-1");
  });
});

describe("updateNickname", () => {
  it("propagates the 404 from the ownership check", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(updateNickname("u-1", "a-1", "Everyday")).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("updates and returns the account when it exists", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()]) // getAccount
      .mockResolvedValueOnce([makeAccountRow({ nickname: "Everyday" })]); // UPDATE RETURNING
    const account = await updateNickname("u-1", "a-1", "Everyday");
    expect(account.nickname).toBe("Everyday");
  });
});

describe("updateAccountAppearance", () => {
  it("propagates the 404 from the ownership check", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      updateAccountAppearance("u-1", "a-1", { color: "BLUE", icon: null })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("updates and returns the account's colour and icon when it exists", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()]) // getAccount
      .mockResolvedValueOnce([makeAccountRow({ color: "BLUE", icon: "🏦" })]); // UPDATE RETURNING
    const account = await updateAccountAppearance("u-1", "a-1", { color: "BLUE", icon: "🏦" });
    expect(account.color).toBe("BLUE");
    expect(account.icon).toBe("🏦");
  });

  it("clears the colour and icon when both are null", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ color: "BLUE", icon: "🏦" })]) // getAccount
      .mockResolvedValueOnce([makeAccountRow({ color: null, icon: null })]); // UPDATE RETURNING
    const account = await updateAccountAppearance("u-1", "a-1", { color: null, icon: null });
    expect(account.color).toBeNull();
    expect(account.icon).toBeNull();
  });
});

describe("getMonthlySummary", () => {
  it("builds the monthly summary from income and spending categories", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([
      { category: "Groceries", income: 0, spending: 120.5 },
      { category: "Salary", income: "2500", spending: "0" },
      { category: "Dining", income: 0, spending: "75.25" },
    ]);

    const result = await getMonthlySummary("u-1", { now: new Date("2026-04-08T12:00:00.000Z") });

    expect(result).toEqual({
      month: "2026-04",
      income: 2500,
      spending: 195.75,
      netCashFlow: 2304.25,
      topExpenseCategory: "Groceries",
      categories: [
        { category: "Groceries", income: 0, spending: 120.5 },
        { category: "Salary", income: 2500, spending: 0 },
        { category: "Dining", income: 0, spending: 75.25 },
      ],
    });
  });

  it("returns an empty summary when there are no matching transactions", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);

    const result = await getMonthlySummary("u-1", { now: new Date("2026-04-08T12:00:00.000Z") });

    expect(result).toMatchObject({
      month: "2026-04",
      income: 0,
      spending: 0,
      netCashFlow: 0,
      topExpenseCategory: null,
      categories: [],
    });
  });
});

describe("deposit", () => {
  it("throws 400 for a non-positive amount", async () => {
    await expect(deposit("u-1", "a-1", 0)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("throws 404 when the account is missing", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(deposit("u-1", "a-1", 50)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("throws 403 when the account is frozen", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ frozen: true })]);
    await expect(deposit("u-1", "a-1", 50)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("records the transaction and returns the updated account on success", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ balance: "100.00" })]) // select
      .mockResolvedValueOnce([makeTxnRow({ amount: "50.00", balanceAfter: "150.00" })]) // insert
      .mockResolvedValueOnce([makeAccountRow({ balance: "150.00" })]); // final getAccount
    const [account, txn] = await deposit("u-1", "a-1", 50);
    expect(account.balance).toBe(150);
    expect(txn.amount).toBe(50);
  });
});

describe("withdraw", () => {
  it("throws 400 for a non-positive amount", async () => {
    await expect(withdraw("u-1", "a-1", -5)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("throws 403 when the account is frozen", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ frozen: true })]);
    await expect(withdraw("u-1", "a-1", 10)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("throws 400 on insufficient funds", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ balance: "5.00" })]);
    await expect(withdraw("u-1", "a-1", 10)).rejects.toMatchObject({
      statusCode: 400,
      message: "Insufficient funds",
    });
  });

  it("records the withdrawal and returns the updated account on success", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ balance: "100.00" })])
      .mockResolvedValueOnce([
        makeTxnRow({ type: "WITHDRAWAL", amount: "30.00", balanceAfter: "70.00" }),
      ])
      .mockResolvedValueOnce([makeAccountRow({ balance: "70.00" })]);
    const [account, txn] = await withdraw("u-1", "a-1", 30);
    expect(account.balance).toBe(70);
    expect(txn.amount).toBe(30);
  });

  it("throws 404 when the account does not exist", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(withdraw("u-1", "a-1", 10)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("transfer", () => {
  it("throws 400 for a non-positive amount", async () => {
    await expect(transfer("u-1", "a-1", "a-2", 0)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("throws 400 when source and destination are the same", async () => {
    await expect(transfer("u-1", "a-1", "a-1", 10)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("throws 404 when the source account is missing", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(transfer("u-1", "a-1", "a-2", 10)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("throws 403 when the source account is frozen", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ id: "a-1", frozen: true })]);
    await expect(transfer("u-1", "a-1", "a-2", 10)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("throws 400 when the source has insufficient funds", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ id: "a-1", balance: "5.00" })]);
    await expect(transfer("u-1", "a-1", "a-2", 10)).rejects.toMatchObject({
      statusCode: 400,
      message: "Insufficient funds",
    });
  });

  it("throws 404 when the destination account is missing", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ id: "a-1", balance: "100.00" })]) // source
      .mockResolvedValueOnce([]); // destination
    await expect(transfer("u-1", "a-1", "a-2", 10)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("throws 403 when the destination account is frozen", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ id: "a-1", balance: "100.00" })])
      .mockResolvedValueOnce([makeAccountRow({ id: "a-2", frozen: true })]);
    await expect(transfer("u-1", "a-1", "a-2", 10)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("transfers funds and returns the updated source account with both transaction legs", async () => {
    const outgoing = makeTxnRow({
      id: "t-out",
      type: "TRANSFER_OUT",
      amount: "25.00",
      balanceAfter: "75.00",
      fromAccountId: "a-1",
      toAccountId: "a-2",
    });
    const incoming = makeTxnRow({
      id: "t-in",
      type: "TRANSFER_IN",
      amount: "25.00",
      balanceAfter: "125.00",
      fromAccountId: "a-1",
      toAccountId: "a-2",
    });
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ id: "a-1", balance: "100.00" })]) // source
      .mockResolvedValueOnce([makeAccountRow({ id: "a-2", balance: "100.00" })]) // destination
      .mockResolvedValueOnce([outgoing]) // TRANSFER_OUT insert
      .mockResolvedValueOnce([incoming]) // TRANSFER_IN insert
      .mockResolvedValueOnce([makeAccountRow({ id: "a-1", balance: "75.00" })]); // final getAccount
    const [account, outTxn, inTxn] = await transfer("u-1", "a-1", "a-2", 25);
    expect(account.balance).toBe(75);
    expect(outTxn.type).toBe("TRANSFER_OUT");
    expect(inTxn.type).toBe("TRANSFER_IN");
    expect(outTxn.amount).toBe(25);
  });
});

describe("freezeAccount / unfreezeAccount", () => {
  it("freezes an existing account", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ frozen: false })]) // getAccount (guard)
      .mockResolvedValueOnce([makeAccountRow({ frozen: true })]); // getAccount (return)
    prismaMock.account.update.mockResolvedValueOnce({});
    const account = await freezeAccount("u-1", "a-1");
    expect(account.frozen).toBe(true);
    expect(prismaMock.account.update).toHaveBeenCalledWith({
      where: { id: "a-1" },
      data: { frozen: true },
    });
  });

  it("throws 404 when unfreezing a missing account", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(unfreezeAccount("u-1", "a-9")).rejects.toMatchObject({ statusCode: 404 });
    expect(prismaMock.account.update).not.toHaveBeenCalled();
  });
});

describe("deleteAccount", () => {
  it("throws 404 when the account is missing", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(deleteAccount("u-1", "a-9")).rejects.toMatchObject({ statusCode: 404 });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("soft-deletes the account and its transactions atomically with a shared timestamp", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);
    prismaMock.transaction.updateMany.mockResolvedValueOnce({ count: 3 });
    prismaMock.account.update.mockResolvedValueOnce({});
    await expect(deleteAccount("u-1", "a-1")).resolves.toBeUndefined();
    expect(prismaMock.transaction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { deletedAt: expect.any(Date) } })
    );
    expect(prismaMock.account.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "a-1" },
        data: { deletedAt: expect.any(Date) },
      })
    );
  });

  it("leaves the other account's side of a transfer in place", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);
    prismaMock.transaction.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.account.update.mockResolvedValueOnce({});

    await deleteAccount("u-1", "a-1");

    // Both sides of a transfer name both accounts, so only the type says whose side a row is.
    expect(prismaMock.transaction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          OR: [
            { fromAccountId: "a-1", type: { in: ["WITHDRAWAL", "TRANSFER_OUT"] } },
            { toAccountId: "a-1", type: { in: ["DEPOSIT", "TRANSFER_IN"] } },
          ],
        },
      })
    );
  });
});

describe("restoreAccount", () => {
  it("throws 404 when there is no soft-deleted account to restore", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(restoreAccount("u-1", "a-9")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("clears deletedAt on the account and its co-deleted transactions", async () => {
    const deletedAt = new Date("2026-09-09T00:00:00Z");
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ deletedAt, ownerName: "Test User", nickname: null }])
      .mockResolvedValueOnce([makeAccountRow()]);
    prismaMock.transaction.updateMany.mockResolvedValueOnce({ count: 2 });
    prismaMock.account.update.mockResolvedValueOnce({});
    await restoreAccount("u-1", "a-1");
    expect(prismaMock.transaction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ deletedAt }),
        data: { deletedAt: null },
      })
    );
    expect(prismaMock.account.update).toHaveBeenCalledWith({
      where: { id: "a-1" },
      data: { deletedAt: null },
    });
  });
});

describe("getTransactions", () => {
  it("throws 404 when the account does not exist", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(getTransactions("u-1", "a-1")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("returns all transactions normalized when no filters are applied", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ amount: "75.00", balanceAfter: "175.00" })]);
    const txns = await getTransactions("u-1", "a-1");
    expect(txns).toHaveLength(1);
    expect(txns[0].amount).toBe(75);
    expect(txns[0].balanceAfter).toBe(175);
  });

  it("attaches split line items to their matching transaction", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ id: "t-1", amount: "120.00" })])
      .mockResolvedValueOnce([
        {
          id: "s-1",
          transactionId: "t-1",
          category: "Groceries",
          amount: "80.00",
          description: null,
        },
        {
          id: "s-2",
          transactionId: "t-1",
          category: "Household",
          amount: "40.00",
          description: null,
        },
      ]);
    const txns = await getTransactions("u-1", "a-1");
    expect(txns[0].splits).toEqual([
      { id: "s-1", category: "Groceries", amount: 80, description: null },
      { id: "s-2", category: "Household", amount: 40, description: null },
    ]);
  });

  it("filters by transaction type", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([
        makeTxnRow({ id: "t-1", type: "DEPOSIT" }),
        makeTxnRow({ id: "t-2", type: "WITHDRAWAL" }),
      ]);
    const txns = await getTransactions("u-1", "a-1", { type: TransactionType.WITHDRAWAL });
    expect(txns).toHaveLength(1);
    expect(txns[0].id).toBe("t-2");
  });

  it("filters by a specific category", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([
        makeTxnRow({ id: "t-1", category: "Groceries" }),
        makeTxnRow({ id: "t-2", category: "Dining" }),
      ]);
    const txns = await getTransactions("u-1", "a-1", { category: "Groceries" });
    expect(txns).toHaveLength(1);
    expect(txns[0].id).toBe("t-1");
  });

  it("filters 'Uncategorized' to transactions with a null category", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([
        makeTxnRow({ id: "t-1", category: null }),
        makeTxnRow({ id: "t-2", category: "Groceries" }),
      ]);
    const txns = await getTransactions("u-1", "a-1", { category: "Uncategorized" });
    expect(txns).toHaveLength(1);
    expect(txns[0].id).toBe("t-1");
  });

  it("filters by search text case-insensitively against description", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([
        makeTxnRow({ id: "t-1", description: "Coffee Shop Run", merchant: null }),
        makeTxnRow({ id: "t-2", description: "Grocery Store", merchant: null }),
      ]);
    const txns = await getTransactions("u-1", "a-1", { search: "coffee" });
    expect(txns).toHaveLength(1);
    expect(txns[0].id).toBe("t-1");
  });

  it("filters by search text against merchant name", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([
        makeTxnRow({ id: "t-1", description: null, merchant: "Starbucks" }),
        makeTxnRow({ id: "t-2", description: null, merchant: "Walmart" }),
      ]);
    const txns = await getTransactions("u-1", "a-1", { search: "starbucks" });
    expect(txns).toHaveLength(1);
    expect(txns[0].id).toBe("t-1");
  });

  it("excludes transactions outside the requested date range", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([
        makeTxnRow({ id: "t-1", effectiveAt: new Date("2026-03-15T00:00:00.000Z") }),
        makeTxnRow({ id: "t-2", effectiveAt: new Date("2026-04-15T00:00:00.000Z") }),
      ]);
    const txns = await getTransactions("u-1", "a-1", {
      start: new Date("2026-03-01T00:00:00.000Z"),
      end: new Date("2026-04-01T00:00:00.000Z"),
    });
    expect(txns).toHaveLength(1);
    expect(txns[0].id).toBe("t-1");
  });
});

describe("updateTransaction", () => {
  it("throws 400 when the amount is zero or negative", async () => {
    await expect(updateTransaction("u-1", "a-1", "t-1", { amount: 0 })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(updateTransaction("u-1", "a-1", "t-1", { amount: -10 })).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("throws 404 when the transaction does not belong to the account", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([]);
    await expect(updateTransaction("u-1", "a-1", "t-99", { amount: 50 })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("updates a deposit and returns the refreshed account", async () => {
    prismaMock.$transaction.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: prismaMock.$queryRaw,
        account: { update: vi.fn().mockResolvedValue({}) },
        transaction: { update: vi.fn().mockResolvedValue({}) },
      })
    );
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "DEPOSIT" })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeAccountRow({ balance: "75.00" })]);
    const account = await updateTransaction("u-1", "a-1", "t-1", { amount: 75 });
    expect(account.balance).toBe(75);
    expect(prismaMock.$transaction).toHaveBeenCalled();
  });

  it("refuses a new amount for a split transaction, whose splits would no longer add up", async () => {
    const split = { transactionId: "t-1", description: null };
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "WITHDRAWAL", amount: "50.00" })])
      .mockResolvedValueOnce([
        { ...split, id: "s-1", category: "Groceries", amount: "30.00" },
        { ...split, id: "s-2", category: "Shopping", amount: "20.00" },
      ]);
    await expect(updateTransaction("u-1", "a-1", "t-1", { amount: 75 })).rejects.toMatchObject({
      statusCode: 400,
      message: "Remove this transaction's split before changing its amount",
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe("deleteTransaction", () => {
  it("throws 404 when the transaction does not belong to the account", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([]);
    await expect(deleteTransaction("u-1", "a-1", "t-99")).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("soft-deletes a non-transfer transaction and replays balances", async () => {
    const txUpdate = vi.fn().mockResolvedValue({});
    prismaMock.$transaction.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: prismaMock.$queryRaw,
        account: { update: vi.fn().mockResolvedValue({}) },
        transaction: { update: txUpdate },
      })
    );
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "DEPOSIT" })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeAccountRow({ balance: "50.00" })]);
    const account = await deleteTransaction("u-1", "a-1", "t-1");
    expect(account.balance).toBe(50);
    expect(txUpdate).toHaveBeenCalledWith({
      where: { id: "t-1" },
      data: { deletedAt: expect.any(Date) },
    });
  });
});

describe("a transfer whose other account was deleted", () => {
  const otherAccountDeletedError = {
    statusCode: 400,
    message: "This transfer can't be changed because its other account was deleted",
  };

  beforeEach(() => {
    const remainingSide = makeTxnRow({ type: "TRANSFER_OUT", transferGroupId: "g-1" });
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([remainingSide])
      .mockResolvedValueOnce([remainingSide]);
  });

  it("cannot be edited, and the error says why", async () => {
    await expect(updateTransaction("u-1", "a-1", "t-1", { amount: 75 })).rejects.toMatchObject(
      otherAccountDeletedError
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("cannot be deleted, and the error says why", async () => {
    await expect(deleteTransaction("u-1", "a-1", "t-1")).rejects.toMatchObject(
      otherAccountDeletedError
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe("restoreTransaction", () => {
  it("throws 404 when the transaction is not visible from the account", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([]);
    await expect(restoreTransaction("u-1", "a-1", "t-99")).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("clears deletedAt on a non-transfer transaction and replays balances", async () => {
    const txUpdate = vi.fn().mockResolvedValue({});
    prismaMock.$transaction.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: prismaMock.$queryRaw,
        account: { update: vi.fn().mockResolvedValue({}) },
        transaction: { update: txUpdate },
      })
    );
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "DEPOSIT" })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeAccountRow({ balance: "50.00" })]);
    const account = await restoreTransaction("u-1", "a-1", "t-1");
    expect(account.balance).toBe(50);
    expect(txUpdate).toHaveBeenCalledWith({
      where: { id: "t-1" },
      data: { deletedAt: null },
    });
  });
});

describe("setTransactionSplits", () => {
  it("throws 404 when the transaction does not belong to the account", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([]);
    await expect(
      setTransactionSplits("u-1", "a-1", "t-99", [
        { category: "Groceries", amount: 60 },
        { category: "Household", amount: 60 },
      ])
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("throws 400 for a transfer", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "TRANSFER_OUT", amount: "120.00" })]);
    await expect(
      setTransactionSplits("u-1", "a-1", "t-1", [
        { category: "Groceries", amount: 60 },
        { category: "Household", amount: 60 },
      ])
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("throws 400 for fewer than two splits", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "WITHDRAWAL", amount: "120.00" })]);
    await expect(
      setTransactionSplits("u-1", "a-1", "t-1", [{ category: "Groceries", amount: 120 }])
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("throws 400 when split amounts don't add up to the transaction total", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "WITHDRAWAL", amount: "120.00" })]);
    await expect(
      setTransactionSplits("u-1", "a-1", "t-1", [
        { category: "Groceries", amount: 80 },
        { category: "Household", amount: 30 },
      ])
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("throws 400 for a non-positive split amount", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "WITHDRAWAL", amount: "120.00" })]);
    await expect(
      setTransactionSplits("u-1", "a-1", "t-1", [
        { category: "Groceries", amount: 120 },
        { category: "Household", amount: 0 },
      ])
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("replaces the splits and returns the refreshed account when amounts add up", async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    const createMany = vi.fn().mockResolvedValue({ count: 2 });
    prismaMock.$transaction.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: prismaMock.$queryRaw,
        transactionSplit: { deleteMany, createMany },
      })
    );
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "WITHDRAWAL", amount: "120.00" })])
      .mockResolvedValueOnce([makeAccountRow()]);
    const account = await setTransactionSplits("u-1", "a-1", "t-1", [
      { category: "Groceries", amount: 80 },
      { category: "Household", amount: 40 },
    ]);
    expect(account.id).toBe("a-1");
    expect(deleteMany).toHaveBeenCalledWith({ where: { transactionId: "t-1" } });
    expect(createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ category: "Groceries", amount: 80 }),
        expect.objectContaining({ category: "Household", amount: 40 }),
      ],
    });
  });
});

describe("clearTransactionSplits", () => {
  it("throws 404 when the transaction does not belong to the account", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([]);
    await expect(clearTransactionSplits("u-1", "a-1", "t-99")).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("deletes all splits and returns the refreshed account", async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ type: "WITHDRAWAL", amount: "120.00" })])
      .mockResolvedValueOnce([makeAccountRow()]);
    const account = await clearTransactionSplits("u-1", "a-1", "t-1");
    expect(account.id).toBe("a-1");
    expect(prismaMock.transactionSplit.deleteMany).toHaveBeenCalledWith({
      where: { transactionId: "t-1" },
    });
  });
});

describe("recordReceiptPurchase", () => {
  const RECEIPT_DATE = new Date("2026-10-09T16:00:00.000Z");

  /** Runs the next $transaction callback against a fake tx and returns its spies for assertions. */
  function captureTransactionClient() {
    const transactionClient = {
      $queryRaw: prismaMock.$queryRaw,
      account: { update: vi.fn().mockResolvedValue({}) },
      transaction: { update: vi.fn().mockResolvedValue({}) },
      transactionSplit: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    };
    prismaMock.$transaction.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
      fn(transactionClient)
    );
    return transactionClient;
  }

  it("throws 400 for a non-positive amount", async () => {
    await expect(
      recordReceiptPurchase("u-1", "a-1", { amount: 0, effectiveAt: RECEIPT_DATE })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("throws 404 when the account does not exist", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      recordReceiptPurchase("u-1", "a-1", { amount: 10, effectiveAt: RECEIPT_DATE })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("throws 403 when the account is frozen", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ frozen: true })]);
    await expect(
      recordReceiptPurchase("u-1", "a-1", { amount: 10, effectiveAt: RECEIPT_DATE })
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("throws 400 on insufficient funds for a non-credit account", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ balance: "5.00" })]);
    await expect(
      recordReceiptPurchase("u-1", "a-1", { amount: 10, effectiveAt: RECEIPT_DATE })
    ).rejects.toMatchObject({ statusCode: 400, message: "Insufficient funds" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("allows a purchase that spends the balance exactly", async () => {
    captureTransactionClient();
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ balance: "10.00" })])
      .mockResolvedValueOnce([makeTxnRow({ id: "t-new", type: "WITHDRAWAL", amount: "10.00" })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeAccountRow({ balance: "0.00" })]);

    const account = await recordReceiptPurchase("u-1", "a-1", {
      amount: 10,
      effectiveAt: RECEIPT_DATE,
    });

    expect(account.balance).toBe(0);
  });

  it("throws 400 before writing anything when the splits don't add up to the amount", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);
    await expect(
      recordReceiptPurchase("u-1", "a-1", {
        amount: 57.43,
        effectiveAt: RECEIPT_DATE,
        splits: [
          { category: "Groceries", amount: 45.2 },
          { category: "Household", amount: 12 },
        ],
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Split amounts must add up to the transaction total",
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("throws 400 for a single split, which is not a split at all", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);
    await expect(
      recordReceiptPurchase("u-1", "a-1", {
        amount: 20,
        effectiveAt: RECEIPT_DATE,
        splits: [{ category: "Groceries", amount: 20 }],
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("creates a dated withdrawal with its splits and replays the balance", async () => {
    const transactionClient = captureTransactionClient();
    const insertedRow = makeTxnRow({
      id: "t-new",
      type: "WITHDRAWAL",
      amount: "57.43",
      fromAccountId: "a-1",
      toAccountId: null,
    });
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ balance: "100.00" })])
      .mockResolvedValueOnce([insertedRow])
      .mockResolvedValueOnce([insertedRow])
      .mockResolvedValueOnce([makeAccountRow({ balance: "42.57" })]);

    const account = await recordReceiptPurchase("u-1", "a-1", {
      amount: 57.43,
      effectiveAt: RECEIPT_DATE,
      merchant: "Walmart",
      category: "Groceries",
      splits: [
        { category: "Groceries", amount: 45.2 },
        { category: " Household ", amount: 12.23 },
      ],
    });

    expect(account.balance).toBe(42.57);
    // The INSERT is a tagged template: its interpolated values follow the SQL strings.
    const insertValues = prismaMock.$queryRaw.mock.calls[1]!.slice(1);
    expect(insertValues).toEqual(
      expect.arrayContaining(["WITHDRAWAL", 57.43, "Groceries", "Walmart", RECEIPT_DATE, "a-1"])
    );
    expect(transactionClient.transactionSplit.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ transactionId: "t-new", category: "Groceries", amount: 45.2 }),
        expect.objectContaining({ transactionId: "t-new", category: "Household", amount: 12.23 }),
      ],
    });
    // Replaying from zero, the lone $57.43 withdrawal leaves the running balance at -57.43.
    expect(transactionClient.transaction.update).toHaveBeenCalledWith({
      where: { id: "t-new" },
      data: { balanceAfter: expect.objectContaining({}) },
    });
    const replayedBalance = transactionClient.account.update.mock.calls[0]![0].data.balance;
    expect(replayedBalance.toString()).toBe("-57.43");
  });

  it("creates no splits for a single-category purchase", async () => {
    const transactionClient = captureTransactionClient();
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([makeTxnRow({ id: "t-new", type: "WITHDRAWAL", amount: "20.00" })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeAccountRow({ balance: "80.00" })]);

    await recordReceiptPurchase("u-1", "a-1", {
      amount: 20,
      effectiveAt: RECEIPT_DATE,
      category: "Dining",
    });

    expect(transactionClient.transactionSplit.createMany).not.toHaveBeenCalled();
  });

  it("records the purchase as a charge on a credit card, even above the current balance", async () => {
    captureTransactionClient();
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow({ accountType: AccountType.CREDIT, balance: "0.00" })])
      .mockResolvedValueOnce([makeTxnRow({ id: "t-new", type: "DEPOSIT", amount: "30.00" })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        makeAccountRow({ accountType: AccountType.CREDIT, balance: "30.00" }),
      ]);

    const account = await recordReceiptPurchase("u-1", "a-1", {
      amount: 30,
      effectiveAt: RECEIPT_DATE,
    });

    expect(account.balance).toBe(30);
    const insertValues = prismaMock.$queryRaw.mock.calls[1]!.slice(1);
    expect(insertValues).toContain(TransactionType.DEPOSIT);
    expect(insertValues).not.toContain(TransactionType.WITHDRAWAL);
  });
});

describe("getCategoryBreakdown", () => {
  it("coerces spending to numbers and returns category rows", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([
      {
        category: "Groceries",
        accountId: "a-1",
        accountOwnerName: "Test User",
        accountNickname: null,
        spending: "120.50",
      },
    ]);
    const rows = await getCategoryBreakdown("u-1");
    expect(rows).toHaveLength(1);
    expect(rows[0].spending).toBe(120.5);
    expect(typeof rows[0].spending).toBe("number");
  });

  it("returns an empty array when there are no spending rows", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    expect(await getCategoryBreakdown("u-1")).toEqual([]);
  });
});

describe("getMonthlyTrends", () => {
  it("formats months as YYYY-MM and computes net cash flow", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([
      { month: new Date("2026-03-01T00:00:00.000Z"), income: "1000", spending: "400" },
      { month: new Date("2026-04-01T00:00:00.000Z"), income: "1200", spending: "350" },
    ]);
    const rows = await getMonthlyTrends("u-1", 6);
    expect(rows).toHaveLength(2);
    expect(rows[0].month).toBe("2026-03");
    expect(rows[0].net).toBe(600);
    expect(rows[1].month).toBe("2026-04");
    expect(rows[1].net).toBe(850);
  });

  it("returns an empty array when there are no rows", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    expect(await getMonthlyTrends("u-1")).toEqual([]);
  });
});

describe("getNetWorthHistory", () => {
  it("returns rows oldest-first (reversed from DESC DB order)", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([
      { id: "s-2", month: "2026-02", netWorth: "8000", totalAssets: "8000", totalDebt: "0" },
      { id: "s-1", month: "2026-01", netWorth: "7000", totalAssets: "7000", totalDebt: "0" },
    ]);
    const rows = await getNetWorthHistory("u-1", 12);
    expect(rows[0].month).toBe("2026-01");
    expect(rows[1].month).toBe("2026-02");
  });

  it("coerces monetary values to numbers", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([
      {
        id: "s-1",
        month: "2026-01",
        netWorth: "5000.50",
        totalAssets: "6000",
        totalDebt: "999.50",
      },
    ]);
    const [row] = await getNetWorthHistory("u-1");
    expect(row.netWorth).toBe(5000.5);
    expect(row.totalAssets).toBe(6000);
    expect(row.totalDebt).toBe(999.5);
  });
});

describe("recordNetWorthSnapshot", () => {
  it("calculates net worth from non-credit assets minus credit debt, including zero manual entries", async () => {
    prismaMock.account.findMany.mockResolvedValueOnce([
      { accountType: "CHEQUING", balance: { toNumber: () => 3000 } },
      { accountType: "SAVINGS", balance: { toNumber: () => 2000 } },
      { accountType: "CREDIT", balance: { toNumber: () => 500 } },
    ]);
    // 1: current-month manual totals
    prismaMock.$queryRaw.mockResolvedValueOnce([{ manualAssets: "0", manualLiabilities: "0" }]);
    // 2: INSERT … RETURNING snapshot id
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: "snap-1" }]);
    // 3: historical months query (none)
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    const snap = await recordNetWorthSnapshot("u-1");
    expect(snap.totalAssets).toBe(5000);
    expect(snap.totalDebt).toBe(500);
    expect(snap.netWorth).toBe(4500);
    expect(snap.id).toBe("snap-1");
  });
});

describe("importTransactions", () => {
  it("throws 403 when the account is frozen", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow({ frozen: true })]);
    await expect(
      importTransactions("u-1", "a-1", [{ type: "DEPOSIT", amount: 100, effectiveAt: new Date() }])
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("returns imported: 0 without touching the DB when rows is empty", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);
    const result = await importTransactions("u-1", "a-1", []);
    expect(result.imported).toBe(0);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("runs the transaction and returns the correct row count", async () => {
    prismaMock.$transaction.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: prismaMock.$queryRaw,
        account: { update: vi.fn().mockResolvedValue({}) },
        transaction: { update: vi.fn().mockResolvedValue({}) },
      })
    );
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()]) // getAccount
      .mockResolvedValueOnce([]) // overlapping history for the duplicate check
      .mockResolvedValueOnce([]) // INSERT
      .mockResolvedValueOnce([]) // balance replay
      .mockResolvedValueOnce([]) // net-worth backfill month rows
      .mockResolvedValueOnce([makeAccountRow({ balance: "100.00" })]);
    const result = await importTransactions("u-1", "a-1", [
      { type: "DEPOSIT", amount: 100, effectiveAt: new Date() },
    ]);
    expect(result.imported).toBe(1);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.account.balance).toBe(100);
  });

  /**
   * Routes $transaction through the shared $queryRaw mock and answers each query by its SQL:
   * the account lookup returns the account, the duplicate check returns `overlappingHistory`,
   * and everything else (inserts, replay, backfill) returns no rows.
   */
  function runImportAgainst(overlappingHistory: unknown[]) {
    prismaMock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: prismaMock.$queryRaw,
        account: { update: vi.fn().mockResolvedValue({}) },
        transaction: { update: vi.fn().mockResolvedValue({}) },
      })
    );
    prismaMock.$queryRaw.mockImplementation((sql: unknown) => {
      const text = String(sql);
      if (text.includes('"isLinked"')) return Promise.resolve([makeAccountRow()]);
      if (text.includes('"effectiveAt" >=')) return Promise.resolve(overlappingHistory);
      return Promise.resolve([]);
    });
  }

  /** Returns the interpolated values of every INSERT INTO "Transaction" the import issued. */
  function insertedTransactionValues() {
    return prismaMock.$queryRaw.mock.calls
      .filter(([sql]) => String(sql).includes('INSERT INTO "Transaction"'))
      .map(([, ...values]) => values);
  }

  const januaryFifteenth = new Date("2026-01-15T00:00:00.000Z");
  const existingCoffee = {
    type: "WITHDRAWAL",
    amount: "4.5000",
    effectiveAt: januaryFifteenth,
    description: "Tim Hortons",
    merchant: null,
  };

  it("skips a row that is already on the account and reports it", async () => {
    runImportAgainst([existingCoffee]);

    const result = await importTransactions("u-1", "a-1", [
      {
        type: "WITHDRAWAL",
        amount: 4.5,
        effectiveAt: januaryFifteenth,
        description: "Tim Hortons",
      },
      { type: "DEPOSIT", amount: 1500, effectiveAt: januaryFifteenth, description: "Payroll" },
    ]);

    expect(result.imported).toBe(1);
    expect(result.skippedDuplicates).toBe(1);
    const inserts = insertedTransactionValues();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toContain("Payroll");
  });

  it("keeps a flagged duplicate when the user allowed it", async () => {
    runImportAgainst([existingCoffee]);

    const result = await importTransactions("u-1", "a-1", [
      {
        type: "WITHDRAWAL",
        amount: 4.5,
        effectiveAt: januaryFifteenth,
        description: "Tim Hortons",
        allowDuplicate: true,
      },
    ]);

    expect(result.imported).toBe(1);
    expect(result.skippedDuplicates).toBe(0);
    expect(insertedTransactionValues()).toHaveLength(1);
  });

  it("tags every inserted row with one shared import batch id and returns it", async () => {
    runImportAgainst([]);

    const result = await importTransactions("u-1", "a-1", [
      { type: "DEPOSIT", amount: 10, effectiveAt: januaryFifteenth, description: "A" },
      { type: "DEPOSIT", amount: 20, effectiveAt: januaryFifteenth, description: "B" },
    ]);

    const inserts = insertedTransactionValues();
    expect(inserts).toHaveLength(2);
    expect(result.importBatchId).toEqual(expect.any(String));
    for (const values of inserts) {
      expect(values[values.length - 1]).toBe(result.importBatchId);
    }
  });

  it("writes nothing when every row was already imported", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([
      {
        type: "DEPOSIT",
        amount: "1500.0000",
        effectiveAt: januaryFifteenth,
        description: "Payroll",
        merchant: null,
      },
    ]);

    const result = await importTransactions("u-1", "a-1", [
      { type: "DEPOSIT", amount: 1500, effectiveAt: januaryFifteenth, description: "Payroll" },
    ]);

    expect(result).toMatchObject({ imported: 0, skippedDuplicates: 1, importBatchId: null });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe("findImportDuplicates", () => {
  it("returns the indexes of rows already on the account", async () => {
    const day = new Date("2026-03-02T00:00:00.000Z");
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([
      {
        type: "WITHDRAWAL",
        amount: "85.5000",
        effectiveAt: day,
        description: "LOBLAWS",
        merchant: null,
      },
    ]);

    const result = await findImportDuplicates("u-1", "a-1", [
      { type: "DEPOSIT", amount: 85.5, effectiveAt: day, description: "LOBLAWS" },
      { type: "WITHDRAWAL", amount: 85.5, effectiveAt: day, description: "Loblaws" },
    ]);

    expect(result.duplicateRowIndexes).toEqual([1]);
  });

  it("only looks up history within the days the rows span", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);

    await findImportDuplicates("u-1", "a-1", [
      { type: "DEPOSIT", amount: 1, effectiveAt: new Date("2026-03-10T12:00:00.000Z") },
      { type: "DEPOSIT", amount: 1, effectiveAt: new Date("2026-03-02T00:00:00.000Z") },
    ]);

    const [, ...values] = prismaMock.$queryRaw.mock.calls[1];
    expect(values).toContainEqual(new Date("2026-03-02T00:00:00.000Z"));
    expect(values).toContainEqual(new Date("2026-03-11T00:00:00.000Z"));
  });

  it("throws 404 when the account is not the user's", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      findImportDuplicates("u-1", "a-1", [{ type: "DEPOSIT", amount: 1, effectiveAt: new Date() }])
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

/**
 * Answers the net-worth queries an import or undo makes by their SQL: the account's month-end
 * balances, its manual entries, whether anything was tracked by a month's end, and the months an
 * undone import covered. Everything else (inserts, replay, other accounts) returns no rows.
 */
function answerNetWorthQueries(answers: {
  monthEndBalances?: { month: string; balanceAfter: string }[];
  manualAssets?: string;
  hasTransactionsByMonthEnd?: boolean;
  undoneMonths?: string[];
}) {
  const transactionClient = {
    $queryRaw: prismaMock.$queryRaw,
    account: { update: vi.fn().mockResolvedValue({}) },
    transaction: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prismaMock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(transactionClient)
  );
  prismaMock.$queryRaw.mockImplementation((sql: unknown) => {
    const text = String(sql);
    if (text.includes('"isLinked"')) return Promise.resolve([makeAccountRow()]);
    if (text.includes("SELECT DISTINCT"))
      return Promise.resolve((answers.undoneMonths ?? []).map((month) => ({ month })));
    if (text.includes('"ManualEntry"'))
      return Promise.resolve([
        { manualAssets: answers.manualAssets ?? "0", manualLiabilities: "0" },
      ]);
    if (text.includes("EXISTS"))
      return Promise.resolve([{ exists: answers.hasTransactionsByMonthEnd ?? false }]);
    if (text.includes('"balanceAfter"') && text.includes("DATE_TRUNC"))
      return Promise.resolve(answers.monthEndBalances ?? []);
    return Promise.resolve([]);
  });
}

/** The values of every snapshot written, as { month, netWorth, totalAssets, manualAssets }. */
function writtenSnapshots() {
  return prismaMock.$queryRaw.mock.calls
    .filter(([sql]) => String(sql).includes('INSERT INTO "NetWorthSnapshot"'))
    .map(([, , , month, netWorth, totalAssets, , manualAssets]) => ({
      month,
      netWorth,
      totalAssets,
      manualAssets,
    }));
}

/** The months whose snapshot was deleted. */
function deletedSnapshotMonths() {
  return prismaMock.$queryRaw.mock.calls
    .filter(([sql]) => String(sql).includes('DELETE FROM "NetWorthSnapshot"'))
    .map(([, , month]) => month);
}

describe("net-worth history after an import", () => {
  it("includes manual entries in the months an import rewrites", async () => {
    answerNetWorthQueries({
      monthEndBalances: [{ month: "2024-01", balanceAfter: "101" }],
      manualAssets: "5000",
    });

    await importTransactions("u-1", "a-1", [
      { type: "DEPOSIT", amount: 1, effectiveAt: new Date("2024-01-11T00:00:00.000Z") },
    ]);

    expect(writtenSnapshots()).toEqual([
      { month: "2024-01", netWorth: 5101, totalAssets: 5101, manualAssets: 5000 },
    ]);
  });

  it("deletes a month's snapshot when the undone import was all that was tracked by then", async () => {
    answerNetWorthQueries({ undoneMonths: ["2024-01"], hasTransactionsByMonthEnd: false });

    await undoImportBatch("u-1", "a-1", "b-1");

    expect(deletedSnapshotMonths()).toEqual(["2024-01"]);
    expect(writtenSnapshots()).toEqual([]);
  });

  it("recomputes a month the undo emptied from the balance carried into it", async () => {
    answerNetWorthQueries({
      undoneMonths: ["2024-03"],
      hasTransactionsByMonthEnd: true,
      monthEndBalances: [
        { month: "2024-04", balanceAfter: "900" },
        { month: "2024-02", balanceAfter: "250" },
        { month: "2023-12", balanceAfter: "100" },
      ],
    });

    await undoImportBatch("u-1", "a-1", "b-1");

    expect(deletedSnapshotMonths()).toEqual([]);
    expect(writtenSnapshots()).toContainEqual({
      month: "2024-03",
      netWorth: 250,
      totalAssets: 250,
      manualAssets: 0,
    });
  });
});

describe("listImportBatches", () => {
  it("returns the recent import summaries for the account", async () => {
    const batch = {
      importBatchId: "b-1",
      transactionCount: 12,
      importedAt: new Date("2026-11-01"),
      earliestEffectiveAt: new Date("2026-10-01"),
      latestEffectiveAt: new Date("2026-10-31"),
    };
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]).mockResolvedValueOnce([batch]);

    const result = await listImportBatches("u-1", "a-1");

    expect(result).toEqual([batch]);
    const sql = String(prismaMock.$queryRaw.mock.calls[1][0]);
    expect(sql).toContain('"deletedAt" IS NULL');
    expect(sql).toContain('"importBatchId" IS NOT NULL');
  });

  it("throws 404 when the account is not the user's", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(listImportBatches("u-1", "a-1")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("undoImportBatch", () => {
  /** Runs $transaction against a tx whose updateMany reports `count` soft-deleted rows. */
  function runUndoTransaction(count: number) {
    const updateMany = vi.fn().mockResolvedValue({ count });
    prismaMock.$transaction.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: prismaMock.$queryRaw,
        account: { update: vi.fn().mockResolvedValue({}) },
        transaction: { update: vi.fn().mockResolvedValue({}), updateMany },
      })
    );
    return updateMany;
  }

  it("soft-deletes only this account's live rows from the import and returns the count", async () => {
    const updateMany = runUndoTransaction(3);
    prismaMock.$queryRaw
      .mockResolvedValueOnce([makeAccountRow()])
      .mockResolvedValueOnce([]) // months the import covered
      .mockResolvedValueOnce([]) // balance replay
      .mockResolvedValueOnce([]) // net-worth backfill month rows
      .mockResolvedValueOnce([makeAccountRow({ balance: "0.00" })]);

    const result = await undoImportBatch("u-1", "a-1", "b-1");

    expect(result.removed).toBe(3);
    expect(result.account.balance).toBe(0);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        importBatchId: "b-1",
        deletedAt: null,
        OR: [{ toAccountId: "a-1" }, { fromAccountId: "a-1" }],
      },
      data: { deletedAt: expect.any(Date) },
    });
  });

  it("throws 404 when the import has nothing left to undo", async () => {
    runUndoTransaction(0);
    prismaMock.$queryRaw.mockResolvedValueOnce([makeAccountRow()]);

    await expect(undoImportBatch("u-1", "a-1", "b-1")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("throws 404 without touching transactions when the account is not the user's", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(undoImportBatch("u-1", "a-1", "b-1")).rejects.toMatchObject({ statusCode: 404 });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
