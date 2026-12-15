import { Router, Request, Response, NextFunction } from "express";
import * as budgetService from "../services/budgetService";
import { AppError } from "../middleware/errorHandler";
import { parseDateRangeQuery } from "../lib/date-range";
import {
  optionalString,
  parseOptionalTimeZone,
  requireObject,
  requirePositiveNumber,
  requireString,
} from "../lib/validation";

const router = Router();

/**
 * Extracts the authenticated user id from the request headers.
 * Throws 401 when the frontend proxy did not attach an `X-User-Id`.
 */
function uid(req: Request): string {
  const id = req.headers["x-user-id"] as string | undefined;
  if (!id) throw new AppError(401, "Unauthorized");
  return id;
}

/**
 * Returns the current user's saved category budgets with live monthly spending, counted in the
 * `timeZone` given (UTC without one).
 */
router.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(
      await budgetService.listBudgets(uid(req), {
        ...parseDateRangeQuery({ start: req.query["start"], end: req.query["end"] }),
        timeZone: parseOptionalTimeZone(req.query["timeZone"]),
      })
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Returns one budget plus its current month's activity breakdown.
 */
router.get("/:id/activity", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(
      await budgetService.getBudgetActivity(uid(req), req.params["id"] as string, {
        ...parseDateRangeQuery({ start: req.query["start"], end: req.query["end"] }),
        timeZone: parseOptionalTimeZone(req.query["timeZone"]),
      })
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Creates or updates the current user's budget for a category.
 */
router.put("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const category = requireString(body.category, "category", { max: 50 });
    const monthlyLimit = requirePositiveNumber(body.monthlyLimit, "monthlyLimit");
    res.json(await budgetService.upsertBudget(uid(req), { category, monthlyLimit }));
  } catch (err) {
    next(err);
  }
});

/**
 * Toggles carry-forward (rollover) for one budget.
 */
router.patch("/:id/rollover", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    if (typeof body.enabled !== "boolean") {
      throw new AppError(400, "enabled must be a boolean");
    }
    res.json(
      await budgetService.setRolloverEnabled(uid(req), req.params["id"] as string, body.enabled)
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Sets one budget's limit for a single month only (the monthly review's "adjust next month").
 */
router.put("/:id/months/:month", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const limit = requirePositiveNumber(body.limit, "limit");
    res.json(
      await budgetService.setBudgetMonthLimit(
        uid(req),
        req.params["id"] as string,
        req.params["month"] as string,
        limit
      )
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Moves money between two of the user's envelopes for a given month.
 */
router.post("/move", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = requireObject(req.body);
    const fromBudgetId = requireString(body.fromBudgetId, "fromBudgetId");
    const toBudgetId = requireString(body.toBudgetId, "toBudgetId");
    const amount = requirePositiveNumber(body.amount, "amount");
    const month = optionalString(body.month, "month");
    const timeZone = parseOptionalTimeZone(body.timeZone);
    res.json(
      await budgetService.moveBudgetMoney(uid(req), {
        fromBudgetId,
        toBudgetId,
        month,
        amount,
        timeZone,
      })
    );
  } catch (err) {
    next(err);
  }
});

/**
 * Soft-deletes one saved budget by id (recoverable via the restore endpoint).
 */
router.delete("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    await budgetService.deleteBudget(uid(req), req.params["id"] as string);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/**
 * Restores a previously soft-deleted budget (the "Undo" action after a delete).
 */
router.post("/:id/restore", async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await budgetService.restoreBudget(uid(req), req.params["id"] as string));
  } catch (err) {
    next(err);
  }
});

export default router;
