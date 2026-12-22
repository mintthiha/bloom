import { Router, Request, Response, NextFunction } from "express";
import * as accountService from "../services/accountService";
import { AccountType, TransactionType } from "@prisma/client";
import { AppError } from "../middleware/errorHandler";
import { parseDateRangeQuery } from "../lib/date-range";
import { normalizeAccountColor, normalizeAccountIcon } from "../services/accountOptions";
import {
  hasRealCalendarDay,
  MAX_MONEY_AMOUNT,
  optionalString,
  requireObject,
  requirePositiveNumber,
  requireString,
} from "../lib/validation";

const router = Router();

/** Caps how many category splits a single transaction can be replaced with, matching the frontend dialog's row limit. */
const MAX_TRANSACTION_SPLITS = 10;

/** Extracts the route :id param from the request. */
const extractParamId = (req: Request): string => req.params["id"] as string;

/** Extracts the authenticated user id from the internal header, throwing 401 if absent. */
const extractUserId = (req: Request): string => {
  const id = req.headers["x-user-id"] as string;
  if (!id) throw new AppError(401, "Unauthorized");
  return id;
};

/** Validates a request's list of category splits, enforcing the per-transaction cap and each split's shape. */
function parseTransactionSplits(rawSplits: unknown): accountService.TransactionSplitInput[] {
  if (!Array.isArray(rawSplits)) throw new AppError(400, "splits must be an array");
  if (rawSplits.length > MAX_TRANSACTION_SPLITS) {
    throw new AppError(400, `A transaction can have at most ${MAX_TRANSACTION_SPLITS} splits`);
  }
  return (rawSplits as unknown[]).map((split, i) => {
    const s = requireObject(split, `Split ${i + 1} must be an object`);
    return {
      category: requireString(s.category, `Split ${i + 1} category`, { max: 50 }),
      amount: requirePositiveNumber(s.amount, `Split ${i + 1} amount`),
      description: optionalString(s.description, `Split ${i + 1} description`, { max: 240 }),
    };
  });
}

/** Reads an optional ISO date for when a transaction happened; undefined leaves it as now. */
function parseOptionalEffectiveAt(value: unknown): Date | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new AppError(400, "effectiveAt must be an ISO date string");
  const effectiveAt = new Date(value);
  if (Number.isNaN(effectiveAt.getTime())) {
    throw new AppError(400, "effectiveAt must be a valid ISO date");
  }
  return effectiveAt;
}

router.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await accountService.listAccounts(extractUserId(req)));
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const ownerName = requireString(body.ownerName, "ownerName", { max: 100 });
    const nickname = optionalString(body.nickname, "nickname", { max: 60 });
    const rawAccountType = body.accountType;
    if (
      rawAccountType !== "CHEQUING" &&
      rawAccountType !== "SAVINGS" &&
      rawAccountType !== "TFSA" &&
      rawAccountType !== "RRSP" &&
      rawAccountType !== "FHSA" &&
      rawAccountType !== "CREDIT"
    ) {
      throw new AppError(400, "accountType must be CHEQUING, SAVINGS, TFSA, RRSP, FHSA, or CREDIT");
    }
    const account = await accountService.createAccount(
      extractUserId(req),
      ownerName,
      rawAccountType as AccountType,
      nickname
    );
    res.status(201).json(account);
  } catch (err) {
    next(err);
  }
});

/**
 * Returns this month's income, spending, net cash flow, and category totals.
 */
router.get("/summary/monthly", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(
      await accountService.getMonthlySummary(
        extractUserId(req),
        parseDateRangeQuery({
          start: req.query["start"],
          end: req.query["end"],
        })
      )
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Returns spending grouped by (category, account) for the 50/30/20 drilldown view.
 */
router.get(
  "/summary/category-breakdown",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(
        await accountService.getCategoryBreakdown(
          extractUserId(req),
          parseDateRangeQuery({
            start: req.query["start"],
            end: req.query["end"],
          })
        )
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get("/summary/trends", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const months = Math.min(Math.max(parseInt(String(req.query["months"] ?? "6"), 10) || 6, 1), 24);
    res.json(await accountService.getMonthlyTrends(extractUserId(req), months));
  } catch (err) {
    next(err);
  }
});

router.post("/networth/snapshot", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await accountService.recordNetWorthSnapshot(extractUserId(req)));
  } catch (err) {
    next(err);
  }
});

router.get("/networth/history", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const months = Math.min(
      Math.max(parseInt(String(req.query["months"] ?? "12"), 10) || 12, 1),
      36
    );
    res.json(await accountService.getNetWorthHistory(extractUserId(req), months));
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await accountService.getAccount(extractUserId(req), extractParamId(req)));
  } catch (err) {
    next(err);
  }
});

router.post("/:id/deposit", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const amount = requirePositiveNumber(body.amount, "amount");
    const category = optionalString(body.category, "category", { max: 50 });
    const merchant = optionalString(body.merchant, "merchant", { max: 100 });
    const description = optionalString(body.description, "description", { max: 240 });
    const effectiveAt = parseOptionalEffectiveAt(body.effectiveAt);
    const [account] = await accountService.deposit(
      extractUserId(req),
      extractParamId(req),
      amount,
      category,
      description,
      effectiveAt,
      merchant
    );
    res.json(account);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/withdraw", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const amount = requirePositiveNumber(body.amount, "amount");
    const category = optionalString(body.category, "category", { max: 50 });
    const merchant = optionalString(body.merchant, "merchant", { max: 100 });
    const description = optionalString(body.description, "description", { max: 240 });
    const effectiveAt = parseOptionalEffectiveAt(body.effectiveAt);
    const [account] = await accountService.withdraw(
      extractUserId(req),
      extractParamId(req),
      amount,
      category,
      description,
      effectiveAt,
      merchant
    );
    res.json(account);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/transfer", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const toAccountId = requireString(body.toAccountId, "toAccountId", { max: 100 });
    const amount = requirePositiveNumber(body.amount, "amount");
    const description = optionalString(body.description, "description", { max: 240 });
    const category = optionalString(body.category, "category", { max: 50 });
    const [fromAccount] = await accountService.transfer(
      extractUserId(req),
      extractParamId(req),
      toAccountId,
      amount,
      description,
      category
    );
    res.json(fromAccount);
  } catch (err) {
    next(err);
  }
});

/**
 * Records a purchase read from a scanned receipt: a dated charge or withdrawal, optionally
 * divided into category splits, created together so the splits can never be orphaned.
 */
router.post("/:id/receipt-purchases", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const amount = Math.round(requirePositiveNumber(body.amount, "amount") * 100) / 100;
    const merchant = optionalString(body.merchant, "merchant", { max: 100 });
    const category = optionalString(body.category, "category", { max: 50 });
    const effectiveAt = new Date(
      requireString(body.effectiveAt, "effectiveAt", { max: 40, collapseWhitespace: false })
    );
    if (Number.isNaN(effectiveAt.getTime())) {
      throw new AppError(400, "effectiveAt must be a valid ISO date");
    }
    const splits = body.splits === undefined ? undefined : parseTransactionSplits(body.splits);
    const account = await accountService.recordReceiptPurchase(
      extractUserId(req),
      extractParamId(req),
      { amount, effectiveAt, merchant, category, splits }
    );
    res.status(201).json(account);
  } catch (err) {
    next(err);
  }
});

/** Caps how many CSV rows a single import (or duplicate check) can carry. */
const MAX_IMPORT_ROWS = 500;

/** Import batch ids are server-generated UUIDs; anything else can't name a real import. */
const IMPORT_BATCH_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates an import request body's `rows` array — shared by the import and the duplicate
 * check so both see exactly the same rows. Throws 400 naming the first bad row.
 */
function parseImportRows(rawBody: unknown): accountService.ImportRow[] {
  const body = requireObject(rawBody);
  if (!Array.isArray(body.rows)) throw new AppError(400, "rows must be an array");
  if (body.rows.length === 0) throw new AppError(400, "rows must not be empty");
  if (body.rows.length > MAX_IMPORT_ROWS) {
    throw new AppError(400, `Cannot import more than ${MAX_IMPORT_ROWS} rows at once`);
  }

  return (body.rows as unknown[]).map((row, i) => {
    if (typeof row !== "object" || row === null)
      throw new AppError(400, `Row ${i + 1}: must be an object`);
    const r = row as Record<string, unknown>;

    const rawType = String(r.type ?? "").toUpperCase();
    if (rawType !== "DEPOSIT" && rawType !== "WITHDRAWAL") {
      throw new AppError(400, `Row ${i + 1}: type must be "deposit" or "withdrawal"`);
    }

    const amount = Number(r.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError(400, `Row ${i + 1}: amount must be a positive number`);
    }
    // Amounts are stored to the cent, so anything that rounds to $0 would become an empty row.
    const amountInDollars = Math.round(amount * 100) / 100;
    if (amountInDollars < 0.01) {
      throw new AppError(400, `Row ${i + 1}: amount must be at least 0.01`);
    }
    if (amountInDollars > MAX_MONEY_AMOUNT) {
      throw new AppError(
        400,
        `Row ${i + 1}: amount must be at most ${MAX_MONEY_AMOUNT.toLocaleString("en-US")}`
      );
    }

    const rawDate = String(r.date ?? "");
    const effectiveAt = new Date(rawDate);
    if (Number.isNaN(effectiveAt.getTime())) {
      throw new AppError(400, `Row ${i + 1}: date must be a valid date`);
    }
    if (!hasRealCalendarDay(rawDate)) {
      throw new AppError(400, `Row ${i + 1}: date must be a real date`);
    }

    if (r.allowDuplicate !== undefined && typeof r.allowDuplicate !== "boolean") {
      throw new AppError(400, `Row ${i + 1}: allowDuplicate must be a boolean`);
    }

    return {
      type: rawType as "DEPOSIT" | "WITHDRAWAL",
      amount: amountInDollars,
      effectiveAt,
      description: typeof r.description === "string" ? r.description : undefined,
      merchant: typeof r.merchant === "string" ? r.merchant : undefined,
      category: typeof r.category === "string" ? r.category : undefined,
      allowDuplicate: r.allowDuplicate === true ? true : undefined,
    };
  });
}

router.post("/:id/import/duplicates", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rows = parseImportRows(req.body);
    res.json(
      await accountService.findImportDuplicates(extractUserId(req), extractParamId(req), rows)
    );
  } catch (err) {
    next(err);
  }
});

router.post("/:id/import", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rows = parseImportRows(req.body);
    res.json(
      await accountService.importTransactions(extractUserId(req), extractParamId(req), rows)
    );
  } catch (err) {
    next(err);
  }
});

router.get("/:id/imports", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await accountService.listImportBatches(extractUserId(req), extractParamId(req)));
  } catch (err) {
    next(err);
  }
});

router.delete(
  "/:id/imports/:importBatchId",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const importBatchId = req.params["importBatchId"] as string;
      if (!IMPORT_BATCH_ID_PATTERN.test(importBatchId)) {
        throw new AppError(400, "importBatchId must be a valid import id");
      }
      res.json(
        await accountService.undoImportBatch(extractUserId(req), extractParamId(req), importBatchId)
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get("/:id/transactions", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const type = req.query["type"];
    const category = req.query["category"];
    const search = req.query["search"];
    if (
      type !== undefined &&
      type !== "DEPOSIT" &&
      type !== "WITHDRAWAL" &&
      type !== "TRANSFER_OUT" &&
      type !== "TRANSFER_IN"
    ) {
      throw new AppError(400, "type must be DEPOSIT, WITHDRAWAL, TRANSFER_OUT, or TRANSFER_IN");
    }
    if (category !== undefined && typeof category !== "string") {
      throw new AppError(400, "category must be a string");
    }
    if (search !== undefined && typeof search !== "string") {
      throw new AppError(400, "search must be a string");
    }
    res.json(
      await accountService.getTransactions(extractUserId(req), extractParamId(req), {
        type: type as TransactionType | undefined,
        category: typeof category === "string" ? category : undefined,
        search: typeof search === "string" ? search : undefined,
        ...parseDateRangeQuery({
          start: req.query["start"],
          end: req.query["end"],
        }),
      })
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Updates a manual deposit or withdrawal for the selected account.
 */
router.patch(
  "/:id/transactions/:transactionId",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = requireObject(req.body);
      const amount = requirePositiveNumber(body.amount, "amount");
      const category = optionalString(body.category, "category", { max: 50 });
      const merchant = optionalString(body.merchant, "merchant", { max: 100 });
      const description = optionalString(body.description, "description", { max: 240 });
      const effectiveAt = parseOptionalEffectiveAt(body.effectiveAt);
      const account = await accountService.updateTransaction(
        extractUserId(req),
        extractParamId(req),
        req.params["transactionId"] as string,
        {
          amount,
          category,
          merchant,
          description,
          effectiveAt,
        }
      );
      res.json(account);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Soft-deletes a manual deposit or withdrawal for the selected account
 * (recoverable via the restore endpoint).
 */
router.delete(
  "/:id/transactions/:transactionId",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await accountService.deleteTransaction(
        extractUserId(req),
        extractParamId(req),
        req.params["transactionId"] as string
      );
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Restores a previously soft-deleted transaction (the "Undo" action after a delete)
 * and returns the refreshed account.
 */
router.post(
  "/:id/transactions/:transactionId/restore",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const account = await accountService.restoreTransaction(
        extractUserId(req),
        extractParamId(req),
        req.params["transactionId"] as string
      );
      res.json(account);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Replaces the full set of category splits on a manual deposit or withdrawal.
 */
router.put(
  "/:id/transactions/:transactionId/splits",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = requireObject(req.body);
      const splits = parseTransactionSplits(body.splits);
      const account = await accountService.setTransactionSplits(
        extractUserId(req),
        extractParamId(req),
        req.params["transactionId"] as string,
        splits
      );
      res.json(account);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Removes all category splits from a transaction, reverting it to a single category.
 */
router.delete(
  "/:id/transactions/:transactionId/splits",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const account = await accountService.clearTransactionSplits(
        extractUserId(req),
        extractParamId(req),
        req.params["transactionId"] as string
      );
      res.json(account);
    } catch (err) {
      next(err);
    }
  }
);

router.patch("/:id/freeze", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const account = await accountService.freezeAccount(extractUserId(req), extractParamId(req));
    res.json(account);
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/unfreeze", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const account = await accountService.unfreezeAccount(extractUserId(req), extractParamId(req));
    res.json(account);
  } catch (err) {
    next(err);
  }
});

/**
 * Updates or clears the nickname for an existing account.
 */
router.patch("/:id/nickname", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const nickname = optionalString(body.nickname, "nickname", { max: 60 });
    const account = await accountService.updateNickname(
      extractUserId(req),
      extractParamId(req),
      nickname
    );
    res.json(account);
  } catch (err) {
    next(err);
  }
});

/**
 * Updates or clears an account's custom colour and/or icon.
 */
router.patch("/:id/appearance", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const color = normalizeAccountColor(body.color);
    const icon = normalizeAccountIcon(body.icon);
    const account = await accountService.updateAccountAppearance(
      extractUserId(req),
      extractParamId(req),
      { color, icon }
    );
    res.json(account);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    await accountService.deleteAccount(extractUserId(req), extractParamId(req));
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/**
 * Restores a previously soft-deleted account and its transactions (the "Undo" action).
 */
router.post("/:id/restore", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const account = await accountService.restoreAccount(extractUserId(req), extractParamId(req));
    res.json(account);
  } catch (err) {
    next(err);
  }
});

export default router;
