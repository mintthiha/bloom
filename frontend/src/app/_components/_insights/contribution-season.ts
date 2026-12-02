import type { Account, Profile } from "@/lib/api";
import { FHSA_ANNUAL_LIMIT, getTfsaAnnualLimit } from "@/lib/contribution-room";
import type { InsightItem } from "./insights";

export type ContributionSeasonInput = {
  accounts: Account[];
  profile: Profile | null;
  now: Date;
};

/** Days before a deadline when its nudge turns from a reminder (info) into a warning. */
export const URGENT_DEADLINE_DAYS = 7;

/** RRSP deadlines get a longer warning window: a lump sum often needs time to arrange. */
export const URGENT_RRSP_DEADLINE_DAYS = 14;

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

type DatedNudge = { item: InsightItem; daysLeft: number };

/** Formats a whole-dollar CAD amount without cents, e.g. 7500 → "$7,500". */
function formatWholeDollars(amount: number): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 0,
  }).format(amount);
}

/** "Mar 1" in the en-CA style the rest of the dashboard uses. */
function formatMonthDay(date: Date): string {
  return date.toLocaleDateString("en-CA", { month: "short", day: "numeric" });
}

/** Whole calendar days from `now`'s local date to `deadline` (0 on the day itself). */
function countDaysUntil(deadline: Date, now: Date): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((deadline.getTime() - today.getTime()) / MILLISECONDS_PER_DAY);
}

/** "1 day left" / "12 days left" / "Last day". */
function describeDaysLeft(daysLeft: number): string {
  if (daysLeft === 0) return "Last day";
  return `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`;
}

/**
 * Last day to contribute to an RRSP and deduct it for the previous tax year: the 60th day of
 * `year` (Mar 1, or Feb 29 in a leap year), moved to the next Monday when it lands on a weekend,
 * as the CRA does (e.g. Mar 1, 2025 was a Saturday, so the deadline was Mar 3).
 */
export function getRrspDeadline(year: number): Date {
  const deadline = new Date(year, 0, 60);
  const dayOfWeek = deadline.getDay();
  if (dayOfWeek === 6) deadline.setDate(deadline.getDate() + 2);
  if (dayOfWeek === 0) deadline.setDate(deadline.getDate() + 1);
  return deadline;
}

/** True when the user has an account of the given type. */
function hasAccountType(accounts: Account[], accountType: Account["accountType"]): boolean {
  return accounts.some((account) => account.accountType === accountType);
}

/**
 * TFSA room arrives every Jan 1. Shown through December (heads-up) and January (it's open),
 * to anyone with a TFSA or a birth year on file, unless they're still too young to have room.
 */
function buildTfsaNewRoomNudge({
  accounts,
  profile,
  now,
}: ContributionSeasonInput): DatedNudge | null {
  const month = now.getMonth();
  const isDecember = month === 11;
  const isJanuary = month === 0;
  if (!isDecember && !isJanuary) return null;

  const birthYear = profile?.tfsaBirthYear ?? null;
  if (!hasAccountType(accounts, "TFSA") && birthYear == null) return null;

  const roomYear = isDecember ? now.getFullYear() + 1 : now.getFullYear();
  if (birthYear != null && birthYear + 18 > roomYear) return null;

  const annualLimit = getTfsaAnnualLimit(roomYear);
  const newRoomLabel =
    annualLimit != null ? `${formatWholeDollars(annualLimit)} of new room` : "new room";

  if (isDecember) {
    const newYearsDay = new Date(roomYear, 0, 1);
    return {
      daysLeft: countDaysUntil(newYearsDay, now),
      item: {
        id: "tfsa-new-room",
        severity: "info",
        message: `Your TFSA gets ${newRoomLabel} on Jan 1`,
        detail:
          "It stacks on top of any room you haven't used, and anything you withdrew this year is added back too.",
      },
    };
  }

  return {
    // Not a deadline, so it sorts after anything that is.
    daysLeft: Number.POSITIVE_INFINITY,
    item: {
      id: "tfsa-new-room",
      severity: "info",
      message: `Your TFSA has ${newRoomLabel} for ${roomYear}`,
      detail: "Contributing early in the year gives that money the whole year to grow tax-free.",
    },
  };
}

/**
 * FHSA contributions only count for the calendar year they're made in (no 60-day window like the
 * RRSP), so December reminds anyone with an FHSA that Dec 31 is the cut-off.
 */
function buildFhsaYearEndNudge({ accounts, now }: ContributionSeasonInput): DatedNudge | null {
  if (now.getMonth() !== 11 || !hasAccountType(accounts, "FHSA")) return null;

  const year = now.getFullYear();
  const daysLeft = countDaysUntil(new Date(year, 11, 31), now);
  return {
    daysLeft,
    item: {
      id: "fhsa-year-end",
      severity: daysLeft <= URGENT_DEADLINE_DAYS ? "warning" : "info",
      message: `FHSA contributions count for ${year} until Dec 31`,
      detail:
        `${describeDaysLeft(daysLeft)}. Unlike an RRSP, there's no grace period into the new year. ` +
        `You can put in up to ${formatWholeDollars(FHSA_ANNUAL_LIMIT)} a year, and up to ` +
        `${formatWholeDollars(FHSA_ANNUAL_LIMIT)} of unused room carries forward.`,
    },
  };
}

/**
 * From Jan 1 to the RRSP deadline, reminds RRSP holders (or anyone with a deduction limit on
 * file) that contributions can still be deducted on last year's return.
 */
function buildRrspDeadlineNudge({
  accounts,
  profile,
  now,
}: ContributionSeasonInput): DatedNudge | null {
  const deductionLimit = profile?.rrspContributionRoom ?? null;
  const hasRrspContext = hasAccountType(accounts, "RRSP") || (deductionLimit ?? 0) > 0;
  if (!hasRrspContext) return null;

  const year = now.getFullYear();
  const deadline = getRrspDeadline(year);
  const daysLeft = countDaysUntil(deadline, now);
  if (daysLeft < 0) return null;

  const taxYear = year - 1;
  const limitSentence =
    deductionLimit != null && deductionLimit > 0
      ? `Your deduction limit on file is ${formatWholeDollars(deductionLimit)}, minus anything you've contributed since last year's deadline.`
      : "Your deduction limit is on your latest CRA Notice of Assessment.";

  return {
    daysLeft,
    item: {
      id: "rrsp-deadline",
      severity: daysLeft <= URGENT_RRSP_DEADLINE_DAYS ? "warning" : "info",
      message: `Contribute to your RRSP by ${formatMonthDay(deadline)} to deduct it on your ${taxYear} taxes`,
      detail: `${describeDaysLeft(daysLeft)}. ${limitSentence}`,
    },
  };
}

/**
 * Time-of-year nudges for registered accounts (TFSA new room, FHSA year-end, RRSP deadline),
 * soonest deadline first. Each only appears to users who hold, or have set up, that account.
 */
export function buildContributionSeasonNudges(input: ContributionSeasonInput): InsightItem[] {
  return [buildRrspDeadlineNudge(input), buildFhsaYearEndNudge(input), buildTfsaNewRoomNudge(input)]
    .filter((nudge): nudge is DatedNudge => nudge !== null)
    .sort((first, second) => first.daysLeft - second.daysLeft)
    .map((nudge) => nudge.item);
}
