import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import app from "../app";
import { INTERNAL_SECRET } from "../test-setup";

const { serviceMock } = vi.hoisted(() => ({
  serviceMock: {
    getMonthlySummary: vi.fn(),
    createAccount: vi.fn(),
    getAccount: vi.fn(),
    deposit: vi.fn(),
    withdraw: vi.fn(),
    getTransactions: vi.fn(),
    updateTransaction: vi.fn(),
    deleteTransaction: vi.fn(),
    restoreTransaction: vi.fn(),
    deleteAccount: vi.fn(),
    restoreAccount: vi.fn(),
    setTransactionSplits: vi.fn(),
    recordReceiptPurchase: vi.fn(),
    updateAccountAppearance: vi.fn(),
    importTransactions: vi.fn(),
    findImportDuplicates: vi.fn(),
    listImportBatches: vi.fn(),
    undoImportBatch: vi.fn(),
  },
}));

vi.mock("../services/accountService", () => serviceMock);

describe("account routes", () => {
  beforeEach(() => {
    serviceMock.getMonthlySummary.mockReset();
    serviceMock.createAccount.mockReset();
    serviceMock.getAccount.mockReset();
    serviceMock.deposit.mockReset();
    serviceMock.withdraw.mockReset();
    serviceMock.getTransactions.mockReset();
    serviceMock.updateTransaction.mockReset();
    serviceMock.deleteTransaction.mockReset();
    serviceMock.restoreTransaction.mockReset();
    serviceMock.deleteAccount.mockReset();
    serviceMock.restoreAccount.mockReset();
    serviceMock.setTransactionSplits.mockReset();
    serviceMock.recordReceiptPurchase.mockReset();
    serviceMock.updateAccountAppearance.mockReset();
    serviceMock.importTransactions.mockReset();
    serviceMock.findImportDuplicates.mockReset();
    serviceMock.listImportBatches.mockReset();
    serviceMock.undoImportBatch.mockReset();
  });

  it("returns 401 for monthly summary when x-user-id is missing", async () => {
    const response = await request(app)
      .get("/api/accounts/summary/monthly")
      .set("X-Internal-Secret", INTERNAL_SECRET);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Unauthorized" });
  });

  it("returns the monthly summary for the current user", async () => {
    serviceMock.getMonthlySummary.mockResolvedValue({
      month: "2026-04",
      income: 2500,
      spending: 400,
      netCashFlow: 2100,
      topExpenseCategory: "Groceries",
      categories: [{ category: "Groceries", income: 0, spending: 400 }],
    });

    const response = await request(app)
      .get("/api/accounts/summary/monthly")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1");

    expect(response.status).toBe(200);
    expect(serviceMock.getMonthlySummary).toHaveBeenCalledWith("user-1", undefined);
    expect(response.body).toMatchObject({
      month: "2026-04",
      topExpenseCategory: "Groceries",
    });
  });

  it("passes user ownership context into account lookups", async () => {
    serviceMock.getAccount.mockResolvedValue({
      id: "account-1",
      userId: "user-1",
      ownerName: "Jane Doe",
      nickname: null,
      accountType: "CHEQUING",
      balance: 0,
      frozen: false,
    });

    const response = await request(app)
      .get("/api/accounts/account-1")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1");

    expect(response.status).toBe(200);
    expect(serviceMock.getAccount).toHaveBeenCalledWith("user-1", "account-1");
  });

  it("rejects invalid account creation payloads before hitting the service", async () => {
    const response = await request(app)
      .post("/api/accounts")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ ownerName: "", accountType: "CHEQUING" });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "ownerName is required" });
    expect(serviceMock.createAccount).not.toHaveBeenCalled();
  });

  it("rejects invalid deposit payloads before hitting the service", async () => {
    const response = await request(app)
      .post("/api/accounts/account-1/deposit")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ amount: "20" });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "amount must be a number" });
    expect(serviceMock.deposit).not.toHaveBeenCalled();
  });

  it("sanitizes account creation input before calling the service", async () => {
    serviceMock.createAccount.mockResolvedValue({
      id: "account-1",
      userId: "user-1",
      ownerName: "Jane Doe",
      nickname: "Main Account",
      accountType: "CHEQUING",
      balance: 0,
      frozen: false,
    });

    const response = await request(app)
      .post("/api/accounts")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({
        ownerName: "  Jane\t\nDoe  ",
        nickname: "  Main\u0000 \n Account ",
        accountType: "CHEQUING",
      });

    expect(response.status).toBe(201);
    expect(serviceMock.createAccount).toHaveBeenCalledWith(
      "user-1",
      "Jane Doe",
      "CHEQUING",
      "Main Account"
    );
  });

  it("passes transaction filters through to the service", async () => {
    serviceMock.getTransactions.mockResolvedValue([]);

    const response = await request(app)
      .get(
        "/api/accounts/account-1/transactions?type=WITHDRAWAL&category=Dining&search=coffee&start=2026-04-01T00:00:00.000Z&end=2026-05-01T00:00:00.000Z"
      )
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1");

    expect(response.status).toBe(200);
    expect(serviceMock.getTransactions).toHaveBeenCalledWith("user-1", "account-1", {
      type: "WITHDRAWAL",
      category: "Dining",
      search: "coffee",
      start: new Date("2026-04-01T00:00:00.000Z"),
      end: new Date("2026-05-01T00:00:00.000Z"),
    });
  });

  it("rejects invalid transaction type filters", async () => {
    const response = await request(app)
      .get("/api/accounts/account-1/transactions?type=BAD_TYPE")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1");

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "type must be DEPOSIT, WITHDRAWAL, TRANSFER_OUT, or TRANSFER_IN",
    });
    expect(serviceMock.getTransactions).not.toHaveBeenCalled();
  });

  it("sanitizes transaction edit input before calling the service", async () => {
    serviceMock.updateTransaction.mockResolvedValue({
      id: "account-1",
      userId: "user-1",
      ownerName: "Jane Doe",
      nickname: null,
      accountType: "CHEQUING",
      balance: 180,
      frozen: false,
    });

    const response = await request(app)
      .patch("/api/accounts/account-1/transactions/txn-1")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({
        amount: 20,
        category: "  Dining \n",
        merchant: "  Tim\tHortons ",
        description: "  Coffee\tshop ",
        effectiveAt: "2026-04-08T12:00:00.000Z",
      });

    expect(response.status).toBe(200);
    expect(serviceMock.updateTransaction).toHaveBeenCalledWith("user-1", "account-1", "txn-1", {
      amount: 20,
      category: "Dining",
      merchant: "Tim Hortons",
      description: "Coffee shop",
      effectiveAt: new Date("2026-04-08T12:00:00.000Z"),
    });
  });

  it("normalizes and forwards a valid colour/icon to the service", async () => {
    serviceMock.updateAccountAppearance.mockResolvedValue({ id: "account-1", color: "BLUE" });

    const response = await request(app)
      .patch("/api/accounts/account-1/appearance")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ color: "blue", icon: "🏦" });

    expect(response.status).toBe(200);
    expect(serviceMock.updateAccountAppearance).toHaveBeenCalledWith("user-1", "account-1", {
      color: "BLUE",
      icon: "🏦",
    });
  });

  it("rejects an appearance update with an unknown colour", async () => {
    const response = await request(app)
      .patch("/api/accounts/account-1/appearance")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ color: "ORANGE" });

    expect(response.status).toBe(400);
    expect(serviceMock.updateAccountAppearance).not.toHaveBeenCalled();
  });

  it("sanitizes merchant input on deposits before calling the service", async () => {
    serviceMock.deposit.mockResolvedValue([{ id: "account-1" }]);

    const response = await request(app)
      .post("/api/accounts/account-1/deposit")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ amount: 20, category: "  Dining ", merchant: "  Metro \n" });

    expect(response.status).toBe(200);
    expect(serviceMock.deposit).toHaveBeenCalledWith(
      "user-1",
      "account-1",
      20,
      "Dining",
      undefined,
      undefined,
      "Metro"
    );
  });

  it.each(["deposit", "withdraw"] as const)(
    "passes the date a %s happened on to the service",
    async (operation) => {
      serviceMock[operation].mockResolvedValue([{ id: "account-1" }]);

      const response = await request(app)
        .post(`/api/accounts/account-1/${operation}`)
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ amount: 4.5, merchant: "Tim Hortons", effectiveAt: "2026-10-16T16:00:00.000Z" });

      expect(response.status).toBe(200);
      expect(serviceMock[operation]).toHaveBeenCalledWith(
        "user-1",
        "account-1",
        4.5,
        undefined,
        undefined,
        new Date("2026-10-16T16:00:00.000Z"),
        "Tim Hortons"
      );
    }
  );

  it.each([
    ["deposit", 20260916, "effectiveAt must be an ISO date string"],
    ["withdraw", "yesterday", "effectiveAt must be a valid ISO date"],
  ] as const)(
    "rejects a %s dated %j before hitting the service",
    async (operation, effectiveAt, error) => {
      const response = await request(app)
        .post(`/api/accounts/account-1/${operation}`)
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ amount: 4.5, effectiveAt });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error });
      expect(serviceMock[operation]).not.toHaveBeenCalled();
    }
  );

  it("rejects invalid transaction edit payloads before hitting the service", async () => {
    const response = await request(app)
      .patch("/api/accounts/account-1/transactions/txn-1")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ amount: 0 });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "amount must be positive" });
    expect(serviceMock.updateTransaction).not.toHaveBeenCalled();
  });

  it("passes transaction deletes through to the service", async () => {
    const response = await request(app)
      .delete("/api/accounts/account-1/transactions/txn-1")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1");

    expect(response.status).toBe(204);
    expect(serviceMock.deleteTransaction).toHaveBeenCalledWith("user-1", "account-1", "txn-1");
  });

  it("passes transaction restores through to the service and returns the account", async () => {
    serviceMock.restoreTransaction.mockResolvedValue({ id: "account-1", balance: 100 });

    const response = await request(app)
      .post("/api/accounts/account-1/transactions/txn-1/restore")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1");

    expect(response.status).toBe(200);
    expect(serviceMock.restoreTransaction).toHaveBeenCalledWith("user-1", "account-1", "txn-1");
  });

  it("rejects a split payload that exceeds the maximum number of splits", async () => {
    const splits = Array.from({ length: 11 }, (_, i) => ({
      category: `Category ${i}`,
      amount: 10,
    }));

    const response = await request(app)
      .put("/api/accounts/account-1/transactions/txn-1/splits")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ splits });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "A transaction can have at most 10 splits" });
    expect(serviceMock.setTransactionSplits).not.toHaveBeenCalled();
  });

  it("passes a valid split payload through to the service", async () => {
    serviceMock.setTransactionSplits.mockResolvedValue({ id: "account-1", balance: 100 });

    const response = await request(app)
      .put("/api/accounts/account-1/transactions/txn-1/splits")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({
        splits: [
          { category: "Groceries", amount: 60 },
          { category: "Dining", amount: 40 },
        ],
      });

    expect(response.status).toBe(200);
    expect(serviceMock.setTransactionSplits).toHaveBeenCalledWith("user-1", "account-1", "txn-1", [
      { category: "Groceries", amount: 60, description: undefined },
      { category: "Dining", amount: 40, description: undefined },
    ]);
  });

  it("records a receipt purchase with its date and splits", async () => {
    serviceMock.recordReceiptPurchase.mockResolvedValue({ id: "account-1", balance: 42.57 });

    const response = await request(app)
      .post("/api/accounts/account-1/receipt-purchases")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({
        amount: 57.43,
        effectiveAt: "2026-10-09T16:00:00.000Z",
        merchant: "  Walmart  ",
        category: "Groceries",
        splits: [
          { category: "Groceries", amount: 45.2 },
          { category: "Household", amount: 12.23 },
        ],
      });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ id: "account-1", balance: 42.57 });
    expect(serviceMock.recordReceiptPurchase).toHaveBeenCalledWith("user-1", "account-1", {
      amount: 57.43,
      effectiveAt: new Date("2026-10-09T16:00:00.000Z"),
      merchant: "Walmart",
      category: "Groceries",
      splits: [
        { category: "Groceries", amount: 45.2, description: undefined },
        { category: "Household", amount: 12.23, description: undefined },
      ],
    });
  });

  it("records a single-category receipt purchase without splits, rounding the amount to cents", async () => {
    serviceMock.recordReceiptPurchase.mockResolvedValue({ id: "account-1", balance: 0 });

    const response = await request(app)
      .post("/api/accounts/account-1/receipt-purchases")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send({ amount: 12.345, effectiveAt: "2026-10-09T16:00:00.000Z", category: "Dining" });

    expect(response.status).toBe(201);
    expect(serviceMock.recordReceiptPurchase).toHaveBeenCalledWith("user-1", "account-1", {
      amount: 12.35,
      effectiveAt: new Date("2026-10-09T16:00:00.000Z"),
      merchant: undefined,
      category: "Dining",
      splits: undefined,
    });
  });

  it.each([
    ["the amount is missing", { effectiveAt: "2026-10-09T16:00:00.000Z" }],
    ["the amount is not positive", { amount: 0, effectiveAt: "2026-10-09T16:00:00.000Z" }],
    ["the date is missing", { amount: 10 }],
    ["the date is not a real date", { amount: 10, effectiveAt: "last tuesday" }],
    ["splits is not an array", { amount: 10, effectiveAt: "2026-10-09", splits: "Groceries" }],
    [
      "a split has no category",
      { amount: 10, effectiveAt: "2026-10-09", splits: [{ amount: 5 }, { amount: 5 }] },
    ],
    [
      "there are more than 10 splits",
      {
        amount: 110,
        effectiveAt: "2026-10-09",
        splits: Array.from({ length: 11 }, (_, i) => ({ category: `Category ${i}`, amount: 10 })),
      },
    ],
  ])("rejects a receipt purchase when %s", async (_description, body) => {
    const response = await request(app)
      .post("/api/accounts/account-1/receipt-purchases")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1")
      .send(body);

    expect(response.status).toBe(400);
    expect(serviceMock.recordReceiptPurchase).not.toHaveBeenCalled();
  });

  it("returns 401 for a receipt purchase when x-user-id is missing", async () => {
    const response = await request(app)
      .post("/api/accounts/account-1/receipt-purchases")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .send({ amount: 10, effectiveAt: "2026-10-09T16:00:00.000Z" });

    expect(response.status).toBe(401);
    expect(serviceMock.recordReceiptPurchase).not.toHaveBeenCalled();
  });

  it("passes account restores through to the service", async () => {
    serviceMock.restoreAccount.mockResolvedValue({ id: "account-1", balance: 0 });

    const response = await request(app)
      .post("/api/accounts/account-1/restore")
      .set("X-Internal-Secret", INTERNAL_SECRET)
      .set("X-User-Id", "user-1");

    expect(response.status).toBe(200);
    expect(serviceMock.restoreAccount).toHaveBeenCalledWith("user-1", "account-1");
  });
  describe("CSV import", () => {
    const validRow = { type: "withdrawal", amount: 4.5, date: "2026-01-15", description: "Coffee" };
    const importBatchId = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";

    it("checks rows for duplicates and returns the flagged indexes", async () => {
      serviceMock.findImportDuplicates.mockResolvedValue({ duplicateRowIndexes: [0] });

      const response = await request(app)
        .post("/api/accounts/account-1/import/duplicates")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ rows: [validRow] });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ duplicateRowIndexes: [0] });
      expect(serviceMock.findImportDuplicates).toHaveBeenCalledWith("user-1", "account-1", [
        expect.objectContaining({
          type: "WITHDRAWAL",
          amount: 4.5,
          effectiveAt: new Date("2026-01-15"),
          description: "Coffee",
        }),
      ]);
    });

    it("rejects a duplicate check with an invalid row before calling the service", async () => {
      const response = await request(app)
        .post("/api/accounts/account-1/import/duplicates")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ rows: [{ ...validRow, amount: -1 }] });

      expect(response.status).toBe(400);
      expect(serviceMock.findImportDuplicates).not.toHaveBeenCalled();
    });

    it("passes allowDuplicate through to the import only when it is true", async () => {
      serviceMock.importTransactions.mockResolvedValue({
        imported: 2,
        skippedDuplicates: 0,
        importBatchId,
        account: { id: "account-1" },
      });

      const response = await request(app)
        .post("/api/accounts/account-1/import")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ rows: [{ ...validRow, allowDuplicate: true }, validRow] });

      expect(response.status).toBe(200);
      expect(response.body.importBatchId).toBe(importBatchId);
      const [, , rows] = serviceMock.importTransactions.mock.calls[0];
      expect(rows[0].allowDuplicate).toBe(true);
      expect(rows[1].allowDuplicate).toBeUndefined();
    });

    it("rejects a non-boolean allowDuplicate before calling the service", async () => {
      const response = await request(app)
        .post("/api/accounts/account-1/import")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ rows: [{ ...validRow, allowDuplicate: "yes" }] });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("Row 1: allowDuplicate must be a boolean");
      expect(serviceMock.importTransactions).not.toHaveBeenCalled();
    });

    it.each([
      [
        "a date that is not on the calendar",
        { date: "2026-02-31" },
        "Row 1: date must be a real date",
      ],
      ["less than a cent", { amount: 0.001 }, "Row 1: amount must be at least 0.01"],
      [
        "an amount too large to store",
        { amount: 1_000_000_000_000_000 },
        "Row 1: amount must be at most 1,000,000,000,000",
      ],
    ])("rejects a row with %s before calling the service", async (_problem, change, error) => {
      const response = await request(app)
        .post("/api/accounts/account-1/import")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ rows: [{ ...validRow, ...change }] });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe(error);
      expect(serviceMock.importTransactions).not.toHaveBeenCalled();
    });

    it("accepts February 29 in a leap year", async () => {
      serviceMock.importTransactions.mockResolvedValue({ imported: 1, account: { id: "a-1" } });

      const response = await request(app)
        .post("/api/accounts/account-1/import")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ rows: [{ ...validRow, date: "2028-02-29" }] });

      expect(response.status).toBe(200);
    });

    it("rejects more than 500 rows before calling the service", async () => {
      const response = await request(app)
        .post("/api/accounts/account-1/import")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1")
        .send({ rows: Array.from({ length: 501 }, () => validRow) });

      expect(response.status).toBe(400);
      expect(serviceMock.importTransactions).not.toHaveBeenCalled();
    });

    it("lists the account's recent imports", async () => {
      serviceMock.listImportBatches.mockResolvedValue([{ importBatchId, transactionCount: 3 }]);

      const response = await request(app)
        .get("/api/accounts/account-1/imports")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1");

      expect(response.status).toBe(200);
      expect(response.body).toEqual([{ importBatchId, transactionCount: 3 }]);
      expect(serviceMock.listImportBatches).toHaveBeenCalledWith("user-1", "account-1");
    });

    it("undoes an import by its batch id", async () => {
      serviceMock.undoImportBatch.mockResolvedValue({ removed: 3, account: { id: "account-1" } });

      const response = await request(app)
        .delete(`/api/accounts/account-1/imports/${importBatchId}`)
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1");

      expect(response.status).toBe(200);
      expect(response.body.removed).toBe(3);
      expect(serviceMock.undoImportBatch).toHaveBeenCalledWith(
        "user-1",
        "account-1",
        importBatchId
      );
    });

    it("rejects an undo with a malformed batch id before calling the service", async () => {
      const response = await request(app)
        .delete("/api/accounts/account-1/imports/not-a-uuid")
        .set("X-Internal-Secret", INTERNAL_SECRET)
        .set("X-User-Id", "user-1");

      expect(response.status).toBe(400);
      expect(serviceMock.undoImportBatch).not.toHaveBeenCalled();
    });
  });
});
