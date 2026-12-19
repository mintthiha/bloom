import type { RecurringFrequency } from "@/lib/api";

/** The number of days in a date's UTC month, shifted by a whole number of months. */
function countDaysInMonth(date: Date, monthShift = 0): number {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + monthShift + 1, 0)
  ).getUTCDate();
}

/**
 * One frequency step forward in UTC, mirroring the backend's `recurringSchedule.ts` so the dates
 * shown are the dates payments are posted on. A monthly rule on a day the next month lacks runs on
 * that month's last day, then goes back to its start date's day: Jan 31 → Feb 28 → Mar 31.
 */
export function advanceRunDate(date: Date, frequency: RecurringFrequency, startDate: Date): Date {
  const next = new Date(date);
  if (frequency === "WEEKLY") {
    next.setUTCDate(next.getUTCDate() + 7);
    return next;
  }
  if (frequency === "BIWEEKLY") {
    next.setUTCDate(next.getUTCDate() + 14);
    return next;
  }

  const isLastDayOfMonth = date.getUTCDate() === countDaysInMonth(date);
  const dayOfMonth = isLastDayOfMonth
    ? Math.max(date.getUTCDate(), startDate.getUTCDate())
    : date.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + 1, Math.min(dayOfMonth, countDaysInMonth(date, 1)));
  return next;
}

/** The same step for a plain `YYYY-MM-DD` day, for views that show days rather than times. */
export function advanceRunDay(
  day: string,
  frequency: RecurringFrequency,
  startDate: string
): string {
  return advanceRunDate(new Date(`${day}T00:00:00.000Z`), frequency, new Date(startDate))
    .toISOString()
    .slice(0, 10);
}
