export type RecurringFrequency = "WEEKLY" | "BIWEEKLY" | "MONTHLY";

/** Upper bound on skipped occurrences, so a corrupt decades-old weekly rule can't spin forever. */
export const MAX_SKIPPED_OCCURRENCES = 10_000;

export type SkipMissedPlan = {
  /** How many due occurrences are passed over without posting a transaction. */
  skippedCount: number;
  /** The rule's next run date once the missed occurrences are skipped. */
  nextRunAt: Date;
  /** True when skipping walks past the rule's end date, so the rule should stop. */
  shouldDeactivate: boolean;
};

/** The number of days in a date's UTC month, shifted by a whole number of months. */
function countDaysInMonth(date: Date, monthShift = 0): number {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + monthShift + 1, 0)
  ).getUTCDate();
}

/**
 * One frequency step forward in UTC, shared by apply-due and skip-missed so both agree on dates.
 * A monthly rule on a day the next month lacks runs on that month's last day instead. The rule's
 * start date says which day to go back to afterwards, so Jan 31 → Feb 28 → Mar 31.
 * The frontend mirrors this in `lib/recurring-schedule.ts`; keep the two in step.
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

/**
 * Works out where a rule's schedule lands after skipping every occurrence due by `now`
 * (the same occurrences "Apply due" would post). Occurrences after the end date aren't
 * counted, and reaching the end date marks the rule for deactivation.
 */
export function planSkipMissedOccurrences(
  rule: {
    startDate: Date;
    nextRunAt: Date;
    endDate: Date | null;
    frequency: RecurringFrequency;
  },
  now: Date
): SkipMissedPlan {
  let nextRunAt = new Date(rule.nextRunAt);
  let skippedCount = 0;

  while (nextRunAt <= now && skippedCount < MAX_SKIPPED_OCCURRENCES) {
    if (rule.endDate && nextRunAt > rule.endDate) break;
    skippedCount += 1;
    nextRunAt = advanceRunDate(nextRunAt, rule.frequency, rule.startDate);
  }

  return {
    skippedCount,
    nextRunAt,
    shouldDeactivate: Boolean(rule.endDate && nextRunAt > rule.endDate),
  };
}
