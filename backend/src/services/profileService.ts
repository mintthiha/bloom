import { EMAIL_PATTERN } from "../lib/validation";
import { AppError } from "../middleware/errorHandler";
import prisma from "../lib/prisma";
import type {
  AccentColor,
  AvatarColor,
  BudgetHighlightRanking,
  CurrencyCode,
  PayFrequency,
  PrimaryFinancialGoal,
  ProvinceCode,
} from "./profileOptions";
import { logActivity } from "./activityService";
import {
  ActivityFieldChange,
  describeActivityFieldChanges,
  pushActivityFieldChange,
} from "./activityChanges";
import {
  MAX_GOAL_MILESTONES,
  MAX_LOW_BALANCE_THRESHOLD,
  MAX_REMINDER_LEAD_DAYS,
  normalizeGoalMilestonePercentages,
} from "./notificationPreferences";

type ProfileInput = {
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  province?: ProvinceCode | null;
  tfsaBirthYear?: number | null;
  tfsaRoomUsedElsewhere?: number | null;
  rrspContributionRoom?: number | null;
  avatarColor?: AvatarColor | null;
  accentColor?: AccentColor | null;
  currency?: CurrencyCode | null;
};

type ReminderPreferenceInput = {
  billRemindersEnabled?: boolean;
  billReminderLeadDays?: number;
  budgetOverspendAlertsEnabled?: boolean;
  lowBalanceAlertsEnabled?: boolean;
  lowBalanceThreshold?: number;
  goalMilestoneAlertsEnabled?: boolean;
  goalMilestonePercentages?: number[];
  subscriptionPriceAlertsEnabled?: boolean;
};

type FinancialProfileInput = {
  monthlyTakeHomeIncome?: number | null;
  payFrequency?: PayFrequency | null;
  nextPayday?: Date | null;
  primaryFinancialGoal?: PrimaryFinancialGoal | null;
  budgetHighlightRanking?: BudgetHighlightRanking | null;
};

type ProfileRecord = {
  userId: string;
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  province: string | null;
  tfsaBirthYear: number | null;
  tfsaRoomUsedElsewhere: string | null;
  rrspContributionRoom: string | null;
  monthlyTakeHomeIncome: string | null;
  payFrequency: string | null;
  nextPayday: Date | null;
  primaryFinancialGoal: string | null;
  budgetHighlightRanking: string | null;
  avatarColor: string | null;
  accentColor: string | null;
  currency: string | null;
  billRemindersEnabled: boolean;
  billReminderLeadDays: number;
  budgetOverspendAlertsEnabled: boolean;
  lowBalanceAlertsEnabled: boolean;
  lowBalanceThreshold: string | null;
  goalMilestoneAlertsEnabled: boolean;
  goalMilestonePercentages: number[];
  subscriptionPriceAlertsEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Converts a raw profile row to API-safe values: Decimal strings become numbers
 * and the date-only payday becomes a `YYYY-MM-DD` string.
 */
function normalizeProfile(row: ProfileRecord) {
  return {
    ...row,
    tfsaRoomUsedElsewhere:
      row.tfsaRoomUsedElsewhere != null ? Number(row.tfsaRoomUsedElsewhere) : null,
    rrspContributionRoom:
      row.rrspContributionRoom != null ? Number(row.rrspContributionRoom) : null,
    monthlyTakeHomeIncome:
      row.monthlyTakeHomeIncome != null ? Number(row.monthlyTakeHomeIncome) : null,
    lowBalanceThreshold: Number(row.lowBalanceThreshold ?? 0),
    nextPayday: row.nextPayday != null ? row.nextPayday.toISOString().slice(0, 10) : null,
  };
}

/**
 * Retrieves the profile row for a user id.
 * Returns `null` when the user has not created a profile yet.
 */
export async function getProfile(userId: string) {
  const rows = await prisma.$queryRaw<ProfileRecord[]>`
    SELECT "userId", "firstName", "lastName", "username", "email",
           "province",
           "tfsaBirthYear",
           "tfsaRoomUsedElsewhere",
           "rrspContributionRoom",
           "monthlyTakeHomeIncome",
           "payFrequency",
           "nextPayday",
           "primaryFinancialGoal",
           "budgetHighlightRanking",
           "avatarColor",
           "accentColor",
           "currency",
           "billRemindersEnabled",
           "billReminderLeadDays",
           "budgetOverspendAlertsEnabled",
           "lowBalanceAlertsEnabled",
           "lowBalanceThreshold",
           "goalMilestoneAlertsEnabled",
           "goalMilestonePercentages",
           "subscriptionPriceAlertsEnabled",
           "createdAt", "updatedAt"
    FROM "Profile"
    WHERE "userId" = ${userId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  return normalizeProfile(row);
}

/**
 * Creates a new profile when the user has no existing row, or updates the
 * existing row when one already exists.
 * Validates required fields, normalizes username/email casing, and rejects
 * usernames already used by another user.
 */
export async function upsertProfile(userId: string, input: ProfileInput) {
  const firstName = input.firstName?.trim();
  const lastName = input.lastName?.trim();
  const username = input.username?.trim().toLowerCase();
  const email = input.email?.trim().toLowerCase();

  if (!firstName) {
    throw new AppError(400, "First name is required");
  }
  if (!lastName) {
    throw new AppError(400, "Last name is required");
  }
  if (firstName.length > 50) {
    throw new AppError(400, "First name must be at most 50 characters");
  }
  if (lastName.length > 50) {
    throw new AppError(400, "Last name must be at most 50 characters");
  }
  if (!username) {
    throw new AppError(400, "Username is required");
  }
  if (!/^[a-z0-9_]+$/.test(username)) {
    throw new AppError(
      400,
      "Username must contain only lowercase letters, numbers, or underscores"
    );
  }
  if (username.length < 3 || username.length > 20) {
    throw new AppError(400, "Username must be between 3 and 20 characters");
  }
  if (!email) {
    throw new AppError(400, "Email is required");
  }
  if (email.length > 254) {
    throw new AppError(400, "Email must be at most 254 characters");
  }
  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError(400, "Email is invalid");
  }

  if (input.tfsaBirthYear !== undefined && input.tfsaBirthYear !== null) {
    const currentYear = new Date().getFullYear();
    if (
      !Number.isInteger(input.tfsaBirthYear) ||
      input.tfsaBirthYear < 1900 ||
      input.tfsaBirthYear > currentYear
    ) {
      throw new AppError(400, `tfsaBirthYear must be between 1900 and ${currentYear}`);
    }
  }
  if (input.tfsaRoomUsedElsewhere !== undefined && input.tfsaRoomUsedElsewhere !== null) {
    if (input.tfsaRoomUsedElsewhere < 0) {
      throw new AppError(400, "tfsaRoomUsedElsewhere must be at least 0");
    }
  }
  if (input.rrspContributionRoom !== undefined && input.rrspContributionRoom !== null) {
    if (input.rrspContributionRoom < 0) {
      throw new AppError(400, "rrspContributionRoom must be at least 0");
    }
  }

  const existingProfile = await getProfile(userId);

  const existingUsername = await prisma.$queryRaw<Pick<ProfileRecord, "userId">[]>`
    SELECT "userId"
    FROM "Profile"
    WHERE "username" = ${username}
    LIMIT 1
  `;
  if (existingUsername[0] && existingUsername[0].userId !== userId) {
    throw new AppError(409, "Username is already taken");
  }

  const province = input.province ?? null;
  const tfsaBirthYear = input.tfsaBirthYear ?? null;
  const tfsaRoomUsedElsewhere = input.tfsaRoomUsedElsewhere ?? null;
  const rrspContributionRoom = input.rrspContributionRoom ?? null;
  const avatarColor = input.avatarColor ?? null;
  const accentColor = input.accentColor ?? null;
  const currency = input.currency ?? null;

  const rows = await prisma.$queryRaw<ProfileRecord[]>`
    INSERT INTO "Profile" ("userId", "firstName", "lastName", "username", "email",
                           "province", "tfsaBirthYear", "tfsaRoomUsedElsewhere",
                           "rrspContributionRoom", "avatarColor", "accentColor", "currency",
                           "createdAt", "updatedAt")
    VALUES (${userId}, ${firstName}, ${lastName}, ${username}, ${email},
            ${province}, ${tfsaBirthYear}, ${tfsaRoomUsedElsewhere}, ${rrspContributionRoom},
            ${avatarColor}, ${accentColor}, ${currency},
            CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT ("userId")
    DO UPDATE SET
      "firstName" = EXCLUDED."firstName",
      "lastName" = EXCLUDED."lastName",
      "username" = EXCLUDED."username",
      "email" = EXCLUDED."email",
      "province" = EXCLUDED."province",
      "tfsaBirthYear" = EXCLUDED."tfsaBirthYear",
      "tfsaRoomUsedElsewhere" = EXCLUDED."tfsaRoomUsedElsewhere",
      "rrspContributionRoom" = EXCLUDED."rrspContributionRoom",
      "avatarColor" = EXCLUDED."avatarColor",
      "accentColor" = EXCLUDED."accentColor",
      "currency" = EXCLUDED."currency",
      "updatedAt" = CURRENT_TIMESTAMP
    RETURNING "userId", "firstName", "lastName", "username", "email",
              "province",
              "tfsaBirthYear",
              "tfsaRoomUsedElsewhere",
              "rrspContributionRoom",
              "monthlyTakeHomeIncome",
              "payFrequency",
              "nextPayday",
              "primaryFinancialGoal",
              "budgetHighlightRanking",
              "avatarColor",
              "accentColor",
              "currency",
              "billRemindersEnabled",
              "billReminderLeadDays",
              "budgetOverspendAlertsEnabled",
              "lowBalanceAlertsEnabled",
              "lowBalanceThreshold",
              "goalMilestoneAlertsEnabled",
              "goalMilestonePercentages",
              "subscriptionPriceAlertsEnabled",
              "createdAt", "updatedAt"
  `;

  const updatedProfile = normalizeProfile(rows[0]);

  const changes: ActivityFieldChange[] = [];
  pushActivityFieldChange(
    changes,
    "firstName",
    "First name",
    "text",
    existingProfile?.firstName ?? null,
    updatedProfile.firstName
  );
  pushActivityFieldChange(
    changes,
    "lastName",
    "Last name",
    "text",
    existingProfile?.lastName ?? null,
    updatedProfile.lastName
  );
  pushActivityFieldChange(
    changes,
    "username",
    "Username",
    "text",
    existingProfile?.username ?? null,
    updatedProfile.username
  );
  pushActivityFieldChange(
    changes,
    "email",
    "Email",
    "text",
    existingProfile?.email ?? null,
    updatedProfile.email
  );
  pushActivityFieldChange(
    changes,
    "province",
    "Province",
    "text",
    existingProfile?.province ?? null,
    updatedProfile.province
  );
  pushActivityFieldChange(
    changes,
    "tfsaBirthYear",
    "TFSA birth year",
    "text",
    existingProfile?.tfsaBirthYear ?? null,
    updatedProfile.tfsaBirthYear
  );
  pushActivityFieldChange(
    changes,
    "tfsaRoomUsedElsewhere",
    "TFSA room used elsewhere",
    "currency",
    existingProfile?.tfsaRoomUsedElsewhere ?? null,
    updatedProfile.tfsaRoomUsedElsewhere
  );
  pushActivityFieldChange(
    changes,
    "rrspContributionRoom",
    "RRSP contribution room",
    "currency",
    existingProfile?.rrspContributionRoom ?? null,
    updatedProfile.rrspContributionRoom
  );
  pushActivityFieldChange(
    changes,
    "avatarColor",
    "Avatar colour",
    "text",
    existingProfile?.avatarColor ?? null,
    updatedProfile.avatarColor
  );
  pushActivityFieldChange(
    changes,
    "accentColor",
    "App accent colour",
    "text",
    existingProfile?.accentColor ?? null,
    updatedProfile.accentColor
  );
  pushActivityFieldChange(
    changes,
    "currency",
    "Display currency",
    "text",
    existingProfile?.currency ?? null,
    updatedProfile.currency
  );

  if (changes.length > 0) {
    logActivity(
      userId,
      "PROFILE_UPDATED",
      `Updated profile: ${describeActivityFieldChanges(changes, "no changes")}`,
      { changes }
    );
  }

  return updatedProfile;
}

/**
 * Updates the current user's notification preferences. Omitted fields are left
 * unchanged. Requires an existing profile.
 */
export async function updateReminderPreferences(userId: string, input: ReminderPreferenceInput) {
  if (input.billReminderLeadDays !== undefined) {
    if (
      !Number.isInteger(input.billReminderLeadDays) ||
      input.billReminderLeadDays < 0 ||
      input.billReminderLeadDays > MAX_REMINDER_LEAD_DAYS
    ) {
      throw new AppError(
        400,
        `billReminderLeadDays must be an integer between 0 and ${MAX_REMINDER_LEAD_DAYS}`
      );
    }
  }
  if (input.lowBalanceThreshold !== undefined) {
    if (
      !Number.isFinite(input.lowBalanceThreshold) ||
      input.lowBalanceThreshold < 0 ||
      input.lowBalanceThreshold > MAX_LOW_BALANCE_THRESHOLD
    ) {
      throw new AppError(
        400,
        `lowBalanceThreshold must be a number between 0 and ${MAX_LOW_BALANCE_THRESHOLD}`
      );
    }
  }
  if (input.goalMilestonePercentages !== undefined) {
    const percentages = input.goalMilestonePercentages;
    if (percentages.length === 0) {
      throw new AppError(400, "goalMilestonePercentages must contain at least one milestone");
    }
    if (percentages.length > MAX_GOAL_MILESTONES) {
      throw new AppError(
        400,
        `goalMilestonePercentages must contain at most ${MAX_GOAL_MILESTONES} milestones`
      );
    }
    if (
      percentages.some(
        (percentage) => !Number.isInteger(percentage) || percentage < 1 || percentage > 100
      )
    ) {
      throw new AppError(400, "goalMilestonePercentages must contain integers between 1 and 100");
    }
  }

  const existingProfile = await getProfile(userId);
  if (!existingProfile) {
    throw new AppError(404, "Profile not found");
  }

  const enabled = input.billRemindersEnabled ?? null;
  const leadDays = input.billReminderLeadDays ?? null;
  const budgetOverspendEnabled = input.budgetOverspendAlertsEnabled ?? null;
  const lowBalanceEnabled = input.lowBalanceAlertsEnabled ?? null;
  const lowBalanceThreshold = input.lowBalanceThreshold ?? null;
  const goalMilestoneEnabled = input.goalMilestoneAlertsEnabled ?? null;
  const goalMilestones = input.goalMilestonePercentages
    ? normalizeGoalMilestonePercentages(input.goalMilestonePercentages)
    : null;
  const subscriptionPriceEnabled = input.subscriptionPriceAlertsEnabled ?? null;

  const rows = await prisma.$queryRaw<ProfileRecord[]>`
    UPDATE "Profile"
    SET "billRemindersEnabled" = COALESCE(${enabled}::boolean, "billRemindersEnabled"),
        "billReminderLeadDays" = COALESCE(${leadDays}::int, "billReminderLeadDays"),
        "budgetOverspendAlertsEnabled" = COALESCE(
          ${budgetOverspendEnabled}::boolean, "budgetOverspendAlertsEnabled"
        ),
        "lowBalanceAlertsEnabled" = COALESCE(
          ${lowBalanceEnabled}::boolean, "lowBalanceAlertsEnabled"
        ),
        "lowBalanceThreshold" = COALESCE(${lowBalanceThreshold}::decimal, "lowBalanceThreshold"),
        "goalMilestoneAlertsEnabled" = COALESCE(
          ${goalMilestoneEnabled}::boolean, "goalMilestoneAlertsEnabled"
        ),
        "goalMilestonePercentages" = COALESCE(
          ${goalMilestones}::int[], "goalMilestonePercentages"
        ),
        "subscriptionPriceAlertsEnabled" = COALESCE(
          ${subscriptionPriceEnabled}::boolean, "subscriptionPriceAlertsEnabled"
        ),
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId}
    RETURNING "userId", "firstName", "lastName", "username", "email",
              "province",
              "tfsaBirthYear",
              "tfsaRoomUsedElsewhere",
              "rrspContributionRoom",
              "monthlyTakeHomeIncome",
              "payFrequency",
              "nextPayday",
              "primaryFinancialGoal",
              "budgetHighlightRanking",
              "avatarColor",
              "accentColor",
              "currency",
              "billRemindersEnabled",
              "billReminderLeadDays",
              "budgetOverspendAlertsEnabled",
              "lowBalanceAlertsEnabled",
              "lowBalanceThreshold",
              "goalMilestoneAlertsEnabled",
              "goalMilestonePercentages",
              "subscriptionPriceAlertsEnabled",
              "createdAt", "updatedAt"
  `;

  if (!rows[0]) {
    throw new AppError(404, "Profile not found");
  }

  const updatedProfile = normalizeProfile(rows[0]);

  const changes: ActivityFieldChange[] = [];
  pushActivityFieldChange(
    changes,
    "billRemindersEnabled",
    "Bill reminders",
    "text",
    existingProfile.billRemindersEnabled ? "On" : "Off",
    updatedProfile.billRemindersEnabled ? "On" : "Off"
  );
  pushActivityFieldChange(
    changes,
    "billReminderLeadDays",
    "Reminder lead days",
    "text",
    existingProfile.billReminderLeadDays,
    updatedProfile.billReminderLeadDays
  );
  pushActivityFieldChange(
    changes,
    "budgetOverspendAlertsEnabled",
    "Budget overspend alerts",
    "text",
    existingProfile.budgetOverspendAlertsEnabled ? "On" : "Off",
    updatedProfile.budgetOverspendAlertsEnabled ? "On" : "Off"
  );
  pushActivityFieldChange(
    changes,
    "lowBalanceAlertsEnabled",
    "Low balance alerts",
    "text",
    existingProfile.lowBalanceAlertsEnabled ? "On" : "Off",
    updatedProfile.lowBalanceAlertsEnabled ? "On" : "Off"
  );
  pushActivityFieldChange(
    changes,
    "lowBalanceThreshold",
    "Low balance threshold",
    "currency",
    existingProfile.lowBalanceThreshold,
    updatedProfile.lowBalanceThreshold
  );
  pushActivityFieldChange(
    changes,
    "goalMilestoneAlertsEnabled",
    "Savings goal milestone alerts",
    "text",
    existingProfile.goalMilestoneAlertsEnabled ? "On" : "Off",
    updatedProfile.goalMilestoneAlertsEnabled ? "On" : "Off"
  );
  pushActivityFieldChange(
    changes,
    "goalMilestonePercentages",
    "Savings goal milestones",
    "text",
    existingProfile.goalMilestonePercentages.join(", "),
    updatedProfile.goalMilestonePercentages.join(", ")
  );
  pushActivityFieldChange(
    changes,
    "subscriptionPriceAlertsEnabled",
    "Subscription price alerts",
    "text",
    existingProfile.subscriptionPriceAlertsEnabled ? "On" : "Off",
    updatedProfile.subscriptionPriceAlertsEnabled ? "On" : "Off"
  );

  if (changes.length > 0) {
    logActivity(
      userId,
      "PROFILE_REMINDERS_UPDATED",
      `Updated notification preferences: ${describeActivityFieldChanges(changes, "no changes")}`,
      { changes }
    );
  }

  return updatedProfile;
}

const MAX_MONTHLY_TAKE_HOME_INCOME = 10_000_000;

/**
 * Replaces the current user's cashflow details (income, pay cycle, goal).
 * Every field is nullable: passing null clears it, so the card can save a
 * partially filled form. Requires an existing profile.
 */
export async function updateFinancialProfile(userId: string, input: FinancialProfileInput) {
  const monthlyTakeHomeIncome = input.monthlyTakeHomeIncome ?? null;
  if (monthlyTakeHomeIncome !== null) {
    if (!Number.isFinite(monthlyTakeHomeIncome) || monthlyTakeHomeIncome < 0) {
      throw new AppError(400, "monthlyTakeHomeIncome must be at least 0");
    }
    if (monthlyTakeHomeIncome > MAX_MONTHLY_TAKE_HOME_INCOME) {
      throw new AppError(
        400,
        `monthlyTakeHomeIncome must be at most ${MAX_MONTHLY_TAKE_HOME_INCOME}`
      );
    }
  }

  const existingProfile = await getProfile(userId);
  if (!existingProfile) {
    throw new AppError(404, "Profile not found");
  }

  const payFrequency = input.payFrequency ?? null;
  const nextPayday = input.nextPayday ?? null;
  const primaryFinancialGoal = input.primaryFinancialGoal ?? null;
  const budgetHighlightRanking = input.budgetHighlightRanking ?? null;

  const rows = await prisma.$queryRaw<ProfileRecord[]>`
    UPDATE "Profile"
    SET "monthlyTakeHomeIncome" = ${monthlyTakeHomeIncome},
        "payFrequency" = ${payFrequency},
        "nextPayday" = ${nextPayday}::date,
        "primaryFinancialGoal" = ${primaryFinancialGoal},
        "budgetHighlightRanking" = ${budgetHighlightRanking},
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId}
    RETURNING "userId", "firstName", "lastName", "username", "email",
              "province",
              "tfsaBirthYear",
              "tfsaRoomUsedElsewhere",
              "rrspContributionRoom",
              "monthlyTakeHomeIncome",
              "payFrequency",
              "nextPayday",
              "primaryFinancialGoal",
              "budgetHighlightRanking",
              "avatarColor",
              "accentColor",
              "currency",
              "billRemindersEnabled",
              "billReminderLeadDays",
              "budgetOverspendAlertsEnabled",
              "lowBalanceAlertsEnabled",
              "lowBalanceThreshold",
              "goalMilestoneAlertsEnabled",
              "goalMilestonePercentages",
              "subscriptionPriceAlertsEnabled",
              "createdAt", "updatedAt"
  `;

  if (!rows[0]) {
    throw new AppError(404, "Profile not found");
  }

  const updatedProfile = normalizeProfile(rows[0]);

  const changes: ActivityFieldChange[] = [];
  pushActivityFieldChange(
    changes,
    "monthlyTakeHomeIncome",
    "Monthly take-home income",
    "currency",
    existingProfile.monthlyTakeHomeIncome,
    updatedProfile.monthlyTakeHomeIncome
  );
  pushActivityFieldChange(
    changes,
    "payFrequency",
    "Pay frequency",
    "text",
    existingProfile.payFrequency,
    updatedProfile.payFrequency
  );
  pushActivityFieldChange(
    changes,
    "nextPayday",
    "Next payday",
    "text",
    existingProfile.nextPayday,
    updatedProfile.nextPayday
  );
  pushActivityFieldChange(
    changes,
    "primaryFinancialGoal",
    "Primary goal",
    "text",
    existingProfile.primaryFinancialGoal,
    updatedProfile.primaryFinancialGoal
  );
  pushActivityFieldChange(
    changes,
    "budgetHighlightRanking",
    "Budget highlight ranking",
    "text",
    existingProfile.budgetHighlightRanking,
    updatedProfile.budgetHighlightRanking
  );

  if (changes.length > 0) {
    logActivity(
      userId,
      "PROFILE_FINANCIAL_UPDATED",
      `Updated financial profile: ${describeActivityFieldChanges(changes, "no changes")}`,
      { changes }
    );
  }

  return updatedProfile;
}
