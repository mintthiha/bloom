import { AppError } from "../middleware/errorHandler";

type StringOptions = {
  min?: number;
  max?: number;
  pattern?: RegExp;
  patternMessage?: string;
  collapseWhitespace?: boolean;
};

function sanitizeStringValue(value: string, collapseWhitespace = true) {
  const normalized = value
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F]/g, collapseWhitespace ? " " : "")
    .trim();

  return collapseWhitespace ? normalized.replace(/\s+/g, " ") : normalized;
}

/** Catches typos and non-addresses; only a message sent to the address could prove it exists. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function requireObject(value: unknown, message = "Request body must be an object") {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError(400, message);
  }
  return value as Record<string, unknown>;
}

export function requireString(value: unknown, field: string, options?: StringOptions) {
  if (typeof value !== "string") {
    throw new AppError(400, `${field} must be a string`);
  }
  const normalized = sanitizeStringValue(value, options?.collapseWhitespace ?? true);
  if (!normalized) {
    throw new AppError(400, `${field} is required`);
  }
  if (options?.min !== undefined && normalized.length < options.min) {
    throw new AppError(400, `${field} must be at least ${options.min} characters`);
  }
  if (options?.max !== undefined && normalized.length > options.max) {
    throw new AppError(400, `${field} must be at most ${options.max} characters`);
  }
  if (options?.pattern && !options.pattern.test(normalized)) {
    throw new AppError(400, options.patternMessage ?? `${field} is invalid`);
  }
  return normalized;
}

export function optionalString(
  value: unknown,
  field: string,
  options?: Pick<StringOptions, "max" | "collapseWhitespace">
) {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new AppError(400, `${field} must be a string`);
  }
  const normalized = sanitizeStringValue(value, options?.collapseWhitespace ?? true);
  if (!normalized) {
    return undefined;
  }
  if (options?.max !== undefined && normalized.length > options.max) {
    throw new AppError(400, `${field} must be at most ${options.max} characters`);
  }
  return normalized;
}

/** Far above any real amount, and low enough that balances and totals still fit their database columns. */
export const MAX_MONEY_AMOUNT = 1_000_000_000_000;

/** Validates an amount of money: a positive number that isn't too large to store. */
export function requirePositiveNumber(value: unknown, field: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new AppError(400, `${field} must be a number`);
  }
  if (value <= 0) {
    throw new AppError(400, `${field} must be positive`);
  }
  if (value > MAX_MONEY_AMOUNT) {
    throw new AppError(400, `${field} must be at most ${MAX_MONEY_AMOUNT.toLocaleString("en-US")}`);
  }
  return value;
}

/** Reads an optional IANA time zone, such as "America/Toronto". Returns undefined if absent. */
export function parseOptionalTimeZone(value: unknown, field = "timeZone"): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || value.length > 64) {
    throw new AppError(400, `${field} must be a valid IANA time zone`);
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
  } catch {
    throw new AppError(400, `${field} must be a valid IANA time zone`);
  }
  return value;
}

/**
 * False when the value starts with a YYYY-MM-DD day that isn't on the calendar, such as February
 * 31, which `new Date` would quietly roll over into March. Other date formats pass.
 */
export function hasRealCalendarDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return true;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Validates an optional YYYY-MM-DD date that must exist on the calendar. Returns null if absent. */
export function parseOptionalCalendarDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, `${field} must be a YYYY-MM-DD string`);
  }
  // Dates like February 31 roll over to another day, so they don't come back as they went in.
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, `${field} must be a real date`);
  }
  return value;
}
