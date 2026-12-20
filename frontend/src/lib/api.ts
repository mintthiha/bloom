import type { AvatarColor } from "./initials-avatar";
import { getBrowserTimeZone } from "./date-range";
import type { AccentColor } from "./app-accent";
import type { Currency } from "./currency";
import {
  GENERIC_FAILURE_MESSAGE,
  NETWORK_ERROR_MESSAGE,
  getFailedRequestMessage,
  parseJsonOrNull,
} from "./backend-errors";

const BASE = "/api/bloom";

export type DateRangeQuery = {
  start?: string;
  end?: string;
};

export type RecurringTransactionType = "DEPOSIT" | "WITHDRAWAL";
export type RecurringFrequency = "WEEKLY" | "BIWEEKLY" | "MONTHLY";
export type ManualEntryType = "ASSET" | "LIABILITY";

export type ManualEntry = {
  id: string;
  userId: string;
  name: string;
  type: ManualEntryType;
  amount: number;
  date: string | null;
  createdAt: string;
  updatedAt: string;
};

function withQuery(path: string, query?: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value) params.set(key, value);
  }
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

/**
 * Calls the backend through the proxy and returns the parsed JSON. Every failure — offline, a
 * non-OK status, or a non-JSON body such as an HTML 502 page — throws an Error whose message is
 * safe to show the user in a toast.
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
  } catch {
    throw new Error(NETWORK_ERROR_MESSAGE);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const body = parseJsonOrNull(text);
  if (!res.ok) throw new Error(getFailedRequestMessage(res.status, body));
  // A literal JSON null is a real answer (e.g. a user with no profile yet), not an unparseable body.
  const isUnparseableBody = body === null && text.trim() !== "" && text.trim() !== "null";
  if (isUnparseableBody) throw new Error(GENERIC_FAILURE_MESSAGE);
  return body as T;
}

/**
 * A transaction read from a quick-add note. Anything the note didn't make clear is null, so the
 * form leaves it for the user; the date is YYYY-MM-DD and defaults to today.
 */
export type QuickAddDraft = {
  direction: "EXPENSE" | "INCOME";
  amount: number | null;
  merchant: string | null;
  category: string | null;
  date: string;
};

export type AccountType = "CHEQUING" | "SAVINGS" | "TFSA" | "RRSP" | "FHSA" | "CREDIT";

export type Account = {
  id: string;
  ownerName: string;
  nickname: string | null;
  color: string | null;
  icon: string | null;
  accountType: AccountType;
  balance: number;
  frozen: boolean;
  isLinked: boolean;
  plaidAccountId: string | null;
  plaidItemId: string | null;
  institutionName: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One category line item within a split transaction. */
export type TransactionSplit = {
  id: string;
  category: string;
  amount: number;
  description: string | null;
};

export type Transaction = {
  id: string;
  type: "DEPOSIT" | "WITHDRAWAL" | "TRANSFER_OUT" | "TRANSFER_IN";
  amount: number;
  balanceAfter: number;
  transferGroupId?: string | null;
  category: string | null;
  merchant: string | null;
  description: string | null;
  effectiveAt: string;
  createdAt: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  splits: TransactionSplit[];
};

export type ProvinceCode =
  | "AB"
  | "BC"
  | "MB"
  | "NB"
  | "NL"
  | "NS"
  | "NT"
  | "NU"
  | "ON"
  | "PE"
  | "QC"
  | "SK"
  | "YT";

export type PayFrequency = "WEEKLY" | "BIWEEKLY" | "SEMIMONTHLY" | "MONTHLY";

export type PrimaryFinancialGoal =
  | "EMERGENCY_FUND"
  | "PAY_OFF_DEBT"
  | "BIG_PURCHASE"
  | "FIRST_HOME"
  | "TRACK_SPENDING";

/**
 * How the dashboard greeting breaks a tie between several under-budget categories: the biggest
 * dollar cushion, the biggest share of the limit left, or the category closest to its limit.
 */
export type BudgetHighlightRanking = "LARGEST_AMOUNT" | "LARGEST_PERCENTAGE" | "CLOSEST_TO_LIMIT";

export type Profile = {
  userId: string;
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  province: ProvinceCode | null;
  tfsaBirthYear: number | null;
  tfsaRoomUsedElsewhere: number | null;
  rrspContributionRoom: number | null;
  monthlyTakeHomeIncome: number | null;
  payFrequency: PayFrequency | null;
  nextPayday: string | null;
  primaryFinancialGoal: PrimaryFinancialGoal | null;
  budgetHighlightRanking: BudgetHighlightRanking | null;
  avatarColor: AvatarColor | null;
  accentColor: AccentColor | null;
  currency: Currency | null;
  billRemindersEnabled: boolean;
  billReminderLeadDays: number;
  budgetOverspendAlertsEnabled: boolean;
  lowBalanceAlertsEnabled: boolean;
  lowBalanceThreshold: number;
  goalMilestoneAlertsEnabled: boolean;
  goalMilestonePercentages: number[];
  subscriptionPriceAlertsEnabled: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Cached CAD-to-USD/EUR rates used to display amounts in a non-CAD currency. */
export type ExchangeRates = {
  cadToUsd: number;
  cadToEur: number;
  fetchedAt: string;
};

/** The Profile fields the notification-settings card owns. */
export type NotificationPreferences = Pick<
  Profile,
  | "billRemindersEnabled"
  | "billReminderLeadDays"
  | "budgetOverspendAlertsEnabled"
  | "lowBalanceAlertsEnabled"
  | "lowBalanceThreshold"
  | "goalMilestoneAlertsEnabled"
  | "goalMilestonePercentages"
  | "subscriptionPriceAlertsEnabled"
>;

export type NotificationKind =
  | "BILL_REMINDER"
  | "LOW_BALANCE"
  | "BUDGET_OVERSPEND"
  | "GOAL_REACHED"
  | "GOAL_MILESTONE"
  | "SUBSCRIPTION_PRICE"
  | "MONTHLY_REVIEW";
export type NotificationStatus = "UNREAD" | "READ" | "DISMISSED";

/** A single in-app notification (bill reminders and account alerts). */
export type AppNotification = {
  id: string;
  kind: NotificationKind;
  recurringTransactionId: string | null;
  title: string;
  body: string;
  dueDate: string | null;
  linkHref: string | null;
  status: NotificationStatus;
  createdAt: string;
  readAt: string | null;
};

/** Notification list envelope returned by the notifications endpoint. */
export type NotificationListResult = {
  notifications: AppNotification[];
  unreadCount: number;
};

export type NetWorthSnapshot = {
  id: string;
  month: string;
  netWorth: number;
  totalAssets: number;
  totalDebt: number;
};

export type MonthlyTrend = {
  month: string;
  income: number;
  spending: number;
  net: number;
};

export type MonthlySummary = {
  month: string;
  income: number;
  spending: number;
  netCashFlow: number;
  topExpenseCategory: string | null;
  categories: Array<{
    category: string;
    income: number;
    spending: number;
  }>;
};

export type CategoryBreakdownItem = {
  category: string;
  accountId: string;
  accountOwnerName: string;
  accountNickname: string | null;
  spending: number;
};

export type Budget = {
  id: string;
  userId: string;
  category: string;
  monthlyLimit: number;
  rolloverEnabled: boolean;
  month: string;
  limit: number;
  carryIn: number;
  adjustment: number;
  available: number;
  currentSpending: number;
  remaining: number;
  carryOut: number;
  percentageUsed: number;
  isOverBudget: boolean;
  createdAt: string;
  updatedAt: string;
};

export type BudgetActivity = Budget & {
  month: string;
  activity: Array<{
    id: string;
    amount: number;
    category: string | null;
    description: string | null;
    effectiveAt: string;
    createdAt: string;
    accountId: string;
    accountName: string;
    accountNickname: string | null;
    accountOwnerName: string;
  }>;
  dailySpending: Array<{
    day: string;
    total: number;
  }>;
  accountTotals: Array<{
    accountId: string;
    accountName: string;
    accountNickname: string | null;
    accountOwnerName: string;
    total: number;
  }>;
};

export type TransactionSearchResult = {
  id: string;
  type: string;
  amount: number;
  effectiveAt: string;
  description: string | null;
  merchant: string | null;
  category: string | null;
  accountId: string;
  accountName: string;
  accountNickname: string | null;
  accountType: AccountType;
};

/** One CSV row as sent to the import and duplicate-check endpoints. */
export type ImportCsvRow = {
  type: "DEPOSIT" | "WITHDRAWAL";
  amount: number;
  date: string;
  description?: string;
  merchant?: string;
  category?: string;
  /** Keeps a row the duplicate check flagged as already imported. */
  allowDuplicate?: boolean;
};

/** What a CSV import wrote; `importBatchId` is null when every row was skipped as a duplicate. */
export type ImportCsvResult = {
  imported: number;
  skippedDuplicates: number;
  importBatchId: string | null;
  account: Account;
};

/** A past CSV import on an account that still has live transactions and can be undone. */
export type ImportBatchSummary = {
  importBatchId: string;
  transactionCount: number;
  importedAt: string;
  earliestEffectiveAt: string;
  latestEffectiveAt: string;
};

/** One spending category in a review, with the comparison month's amount. */
export type ReviewCategory = {
  category: string;
  spending: number;
  previousSpending: number;
  changePercent: number | null;
  shareOfSpending: number;
};

/** The largest single purchase in a review period. */
export type ReviewBiggestExpense = {
  label: string;
  amount: number;
  category: string | null;
  effectiveAt: string;
};

/** One budget envelope's result for the reviewed month, plus what's set for next month. */
export type ReviewBudget = {
  id: string;
  category: string;
  limit: number;
  available: number;
  spent: number;
  remaining: number;
  isOverBudget: boolean;
  rolloverEnabled: boolean;
  carryOut: number;
  /** What rollover would carry into next month; earlier months count too. */
  carryOutWithRollover: number;
  nextMonthLimit: number;
  templateLimit: number;
};

/** A savings goal's movement across the reviewed month. */
export type ReviewGoal = {
  id: string;
  name: string;
  targetAmount: number;
  balanceAtStart: number;
  balanceAtEnd: number;
  contributed: number;
  percentAtEnd: number;
  isReached: boolean;
  wasReachedThisMonth: boolean;
};

/** The guided monthly review for one month. */
export type MonthlyReview = {
  month: string;
  previousMonth: string;
  nextMonth: string;
  hasActivity: boolean;
  completedAt: string | null;
  reviewStreak: number;
  cashFlow: {
    income: number;
    spending: number;
    netCashFlow: number;
    savingsRate: number | null;
    transactionCount: number;
    previousIncome: number;
    previousSpending: number;
    spendingChangePercent: number | null;
  };
  topCategories: ReviewCategory[];
  biggestExpense: ReviewBiggestExpense | null;
  budgetResults: { total: number; keptCount: number; overCount: number };
  budgets: ReviewBudget[];
  goals: ReviewGoal[];
};

/** The "<year> in Bloom" recap. */
export type YearInReview = {
  year: number;
  isYearComplete: boolean;
  hasActivity: boolean;
  totals: {
    income: number;
    spending: number;
    netSaved: number;
    savingsRate: number | null;
    transactionCount: number;
  };
  months: { month: string; income: number; spending: number }[];
  bestSavingMonth: { month: string; netSaved: number } | null;
  highestSpendingMonth: { month: string; spending: number } | null;
  activeMonthCount: number;
  topCategories: { category: string; spending: number; shareOfSpending: number }[];
  biggestExpense: ReviewBiggestExpense | null;
  topMerchant: { label: string; visitCount: number; spending: number } | null;
  reviewsCompleted: number;
  goalsReached: string[];
};

export type SavingsGoal = {
  id: string;
  userId: string;
  accountId: string;
  name: string;
  targetAmount: number;
  /** `YYYY-MM-DD` deadline the user wants to hit the target by, or null when the goal is open-ended. */
  targetDate: string | null;
  /** Emoji from the curated goal icon set, or null when the user kept the default target icon. */
  icon: string | null;
  /** Named accent colour from the shared palette, or null when the goal uses the app accent. */
  color: string | null;
  /** The user's short "why this matters" reminder, or null when they left it blank. */
  note: string | null;
  currentBalance: number;
  accountName: string;
  accountNickname: string | null;
  accountOwnerName: string;
  accountType: AccountType;
  percentageReached: number;
  createdAt: string;
  updatedAt: string;
};

/** The user-editable fields sent when creating or updating a savings goal. */
export type SavingsGoalInput = {
  accountId: string;
  name: string;
  targetAmount: number;
  targetDate: string | null;
  icon: string | null;
  color: string | null;
  note: string | null;
};

export type RecurringTransaction = {
  id: string;
  userId: string;
  accountId: string;
  name: string;
  type: RecurringTransactionType;
  amount: number;
  category: string | null;
  merchant: string | null;
  description: string | null;
  frequency: RecurringFrequency;
  startDate: string;
  endDate: string | null;
  nextRunAt: string;
  lastRunAt: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  accountOwnerName: string;
  accountNickname: string | null;
  accountType: AccountType;
};

export type ApplyRecurringResult = {
  appliedCount: number;
  failedCount: number;
  applied: Array<{
    recurringTransactionId: string;
    occurrenceAt: string;
    type: RecurringTransactionType;
    amount: number;
    accountId: string;
  }>;
  failures: Array<{
    recurringTransactionId: string;
    accountId: string;
    occurrenceAt: string;
    message: string;
  }>;
};

export type SkipMissedRecurringResult = {
  recurring: RecurringTransaction;
  skippedCount: number;
};

export type SubscriptionCadence = "WEEKLY" | "BIWEEKLY" | "MONTHLY" | "QUARTERLY" | "ANNUAL";

/** Where a surfaced subscription came from: detected history, a known rule, or both agreeing. */
export type SubscriptionSource = "detected" | "rule" | "both";

export type SubscriptionPriceChange = {
  from: number;
  to: number;
  pct: number;
};

export type Subscription = {
  merchant: string;
  cadence: SubscriptionCadence;
  currentPrice: number;
  monthlyCost: number;
  occurrences: number;
  lastChargedAt: string | null;
  nextExpectedAt: string | null;
  source: SubscriptionSource;
  priceChange: SubscriptionPriceChange | null;
};

export type SubscriptionSummary = {
  monthlyTotal: number;
  annualTotal: number;
  count: number;
  subscriptions: Subscription[];
};

export type AutoCategorizationRule = {
  id: string;
  userId: string;
  merchant: string;
  category: string;
  createdAt: string;
  updatedAt: string;
};

export type CategoryType = "INCOME" | "EXPENSE";

/** A user's custom category: the name/color/icon shown in every category picker. */
export type Category = {
  id: string;
  userId: string;
  name: string;
  type: CategoryType;
  color: string;
  icon: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TransactionQuery = DateRangeQuery & {
  type?: Transaction["type"];
  category?: string;
  search?: string;
};

/** A single row from the cross-account transactions list (shares the search-result shape). */
export type TransactionListItem = TransactionSearchResult;

/** Sort orders accepted by the cross-account transactions list endpoint. */
export type TransactionSortKey = "date_desc" | "date_asc" | "amount_desc" | "amount_asc";

export type TransactionListQuery = DateRangeQuery & {
  account?: string;
  type?: Transaction["type"];
  category?: string;
  search?: string;
  sort?: TransactionSortKey;
  page?: number;
  limit?: number;
};

/** Paginated envelope returned by the cross-account transactions list endpoint. */
export type TransactionListResult = {
  rows: TransactionListItem[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
};

export type ActivityLogEntry = {
  id: string;
  type: string;
  description: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

/** Coarse groupings the activity list can filter by. */
export type ActivityGroupKey =
  | "ACCOUNT"
  | "TRANSACTION"
  | "GOAL"
  | "BUDGET"
  | "RECURRING"
  | "MANUAL_ENTRY"
  | "CATEGORIZATION_RULE"
  | "CATEGORY"
  | "PROFILE";

/** Lifecycle action the activity list can filter by; matches a `_ACTION` type suffix. */
export type ActivityActionKey =
  | "CREATED"
  | "UPDATED"
  | "DELETED"
  | "RESTORED"
  | "RESYNCED"
  | "PAUSED"
  | "RESUMED"
  | "DEPOSIT"
  | "IMPORTED";

/** Sort orders the activity list accepts. */
export type ActivitySortKey = "date_desc" | "date_asc";

export type ActivityLogResult = {
  logs: ActivityLogEntry[];
  total: number;
};

/** Filters, sort, and paging accepted by {@link api.listActivityLogs}. */
export type ActivityLogQuery = {
  limit?: number;
  offset?: number;
  search?: string;
  group?: ActivityGroupKey;
  action?: ActivityActionKey;
  sort?: ActivitySortKey;
  start?: string;
  end?: string;
};

/**
 * A write Bloom AI drafted for the user — a budget, a new or changed savings goal, a
 * categorization rule, or deleting one of the user's budgets, goals, or rules.
 * Nothing is saved until the user confirms it.
 */
export type ProposedChatAction =
  | {
      kind: "BUDGET";
      category: string;
      monthlyLimit: number;
      /** The limit this draft would replace, or null when the category has no budget yet. */
      currentMonthlyLimit: number | null;
    }
  | {
      kind: "SAVINGS_GOAL";
      name: string;
      targetAmount: number;
      /** `YYYY-MM-DD` deadline, or null when the goal is open-ended. */
      targetDate: string | null;
      accountId: string;
      /** The account the goal would track, e.g. "Rainy day (Savings)". */
      accountLabel: string;
    }
  | {
      /**
       * Changes to an existing savings goal. Each changeable field holds its new value, or null
       * when the draft leaves it as it is; the matching `current…` field is what it replaces.
       */
      kind: "SAVINGS_GOAL_CHANGE";
      goalId: string;
      /** The goal's name when the draft was made, which is how the user recognizes it. */
      currentName: string;
      name: string | null;
      targetAmount: number | null;
      currentTargetAmount: number;
      /** New `YYYY-MM-DD` deadline, or null to keep the current one. */
      targetDate: string | null;
      /** The deadline it replaces, or null when the goal is open-ended. */
      currentTargetDate: string | null;
      accountId: string | null;
      /** The account the goal would move to, e.g. "Rainy day (Savings)". */
      accountLabel: string | null;
      currentAccountLabel: string;
    }
  | {
      kind: "CATEGORIZATION_RULE";
      merchant: string;
      category: string;
      /** The category this merchant's existing rule points at, or null when it has none. */
      currentCategory: string | null;
    }
  | { kind: "BUDGET_DELETION"; budgetId: string; category: string; monthlyLimit: number }
  | {
      kind: "SAVINGS_GOAL_DELETION";
      goalId: string;
      name: string;
      targetAmount: number;
      /** `YYYY-MM-DD` deadline, or null when the goal is open-ended. */
      targetDate: string | null;
      /** The account the goal tracks, e.g. "Rainy day (Savings)". */
      accountLabel: string;
    }
  | { kind: "CATEGORIZATION_RULE_DELETION"; ruleId: string; merchant: string; category: string };

export type ProposedChatActionStatus = "PENDING" | "CONFIRMED" | "DISMISSED";

/** A draft as the chat window tracks it: what it is, where it stands, and the reply it belongs to. */
export type ChatActionProposal = {
  messageId: string;
  proposedAction: ProposedChatAction;
  status: ProposedChatActionStatus;
};

/** A single turn of the Bloom AI conversation, as the chat window renders it. */
export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  /** Set on an assistant reply that drafted something for the user to confirm. */
  proposal?: ChatActionProposal;
};

/** Longest question the chat accepts; mirrors the limit the backend enforces. */
export const MAX_CHAT_MESSAGE_LENGTH = 4000;

/** A conversation turn as the server stores it. */
export type StoredChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  proposedAction: ProposedChatAction | null;
  proposedActionStatus: ProposedChatActionStatus | null;
  createdAt: string;
};

/** Where a draft stands after the user confirmed or dismissed it. */
export type ProposedChatActionOutcome = {
  id: string;
  proposedActionStatus: ProposedChatActionStatus;
};

/** Everything Bloom stores for the signed-in user, as returned by the whole-account export. */
export type UserDataExport = {
  exportVersion: number;
  exportedAt: string;
  profile: Omit<Profile, "userId" | "avatarColor" | "accentColor" | "updatedAt"> | null;
  accounts: Array<{
    id: string;
    ownerName: string;
    nickname: string | null;
    accountType: AccountType;
    balance: number;
    frozen: boolean;
    isLinked: boolean;
    institutionName: string | null;
    createdAt: string;
  }>;
  transactions: TransactionListItem[];
  budgets: Array<{
    category: string;
    monthlyLimit: number;
    rolloverEnabled: boolean;
    createdAt: string;
  }>;
  savingsGoals: Array<{
    name: string;
    targetAmount: number;
    accountId: string;
    createdAt: string;
  }>;
  recurringTransactions: Array<{
    name: string;
    type: RecurringTransactionType;
    amount: number;
    category: string | null;
    merchant: string | null;
    description: string | null;
    frequency: RecurringFrequency;
    startDate: string;
    endDate: string | null;
    active: boolean;
    accountId: string;
  }>;
  manualEntries: Array<{
    name: string;
    type: ManualEntryType;
    amount: number;
    date: string | null;
    createdAt: string;
  }>;
  categorizationRules: Array<{ merchant: string; category: string; createdAt: string }>;
  customCategories: Array<{
    name: string;
    type: CategoryType;
    color: string;
    icon: string | null;
    createdAt: string;
  }>;
  netWorthSnapshots: Array<{
    month: string;
    netWorth: number;
    totalAssets: number;
    totalDebt: number;
    manualAssets: number;
    manualLiabilities: number;
  }>;
  chatMessages: Array<{ role: "user" | "assistant"; content: string; createdAt: string }>;
};

export const api = {
  listAccounts: () => request<Account[]>("/accounts"),
  getMonthlySummary: (query?: DateRangeQuery) =>
    request<MonthlySummary>(withQuery("/accounts/summary/monthly", query)),
  getMonthlyTrends: (months = 6) =>
    request<MonthlyTrend[]>(`/accounts/summary/trends?months=${months}`),
  recordNetWorthSnapshot: () =>
    request<NetWorthSnapshot>("/accounts/networth/snapshot", { method: "POST" }),
  getNetWorthHistory: (months = 12) =>
    request<NetWorthSnapshot[]>(`/accounts/networth/history?months=${months}`),
  getCategoryBreakdown: (query?: DateRangeQuery) =>
    request<CategoryBreakdownItem[]>(withQuery("/accounts/summary/category-breakdown", query)),
  // Budgets count spending in the viewer's own months, so their requests carry the time zone.
  getBudgets: (query?: DateRangeQuery) =>
    request<Budget[]>(withQuery("/budgets", { ...query, timeZone: getBrowserTimeZone() })),
  getBudgetActivity: (id: string, query?: DateRangeQuery) =>
    request<BudgetActivity>(
      withQuery(`/budgets/${id}/activity`, { ...query, timeZone: getBrowserTimeZone() })
    ),
  listRecurringTransactions: () => request<RecurringTransaction[]>("/recurring"),
  createRecurringTransaction: (input: {
    accountId: string;
    name: string;
    type: RecurringTransactionType;
    amount: number;
    category?: string;
    merchant?: string;
    description?: string;
    frequency: RecurringFrequency;
    startDate: string;
    endDate?: string;
  }) =>
    request<RecurringTransaction>("/recurring", { method: "POST", body: JSON.stringify(input) }),
  updateRecurringTransaction: (
    id: string,
    input: {
      accountId: string;
      name: string;
      type: RecurringTransactionType;
      amount: number;
      category?: string;
      merchant?: string;
      description?: string;
      frequency: RecurringFrequency;
      startDate: string;
      endDate?: string;
    }
  ) =>
    request<RecurringTransaction>(`/recurring/${id}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  applyDueRecurringTransactions: () =>
    request<ApplyRecurringResult>("/recurring/apply-due", { method: "POST" }),
  skipMissedRecurringTransaction: (id: string) =>
    request<SkipMissedRecurringResult>(`/recurring/${id}/skip-missed`, { method: "POST" }),
  setRecurringTransactionActive: (id: string, active: boolean) =>
    request<RecurringTransaction>(`/recurring/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ active }),
    }),
  deleteRecurringTransaction: (id: string) =>
    request<void>(`/recurring/${id}`, { method: "DELETE" }),
  restoreRecurringTransaction: (id: string) =>
    request<RecurringTransaction>(`/recurring/${id}/restore`, { method: "POST" }),
  saveBudget: (category: string, monthlyLimit: number) =>
    request<Budget>("/budgets", {
      method: "PUT",
      body: JSON.stringify({ category, monthlyLimit }),
    }),
  setBudgetRollover: (id: string, enabled: boolean) =>
    request<Budget>(`/budgets/${id}/rollover`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
  moveBudgetMoney: (input: {
    fromBudgetId: string;
    toBudgetId: string;
    amount: number;
    month?: string;
  }) =>
    request<{ fromBudgetId: string; toBudgetId: string; month: string; amount: number }>(
      "/budgets/move",
      { method: "POST", body: JSON.stringify({ ...input, timeZone: getBrowserTimeZone() }) }
    ),
  setBudgetMonthLimit: (id: string, month: string, limit: number) =>
    request<{ budgetId: string; category: string; month: string; limit: number }>(
      `/budgets/${id}/months/${month}`,
      { method: "PUT", body: JSON.stringify({ limit }) }
    ),
  getMonthlyReview: (month: string, timeZone: string) =>
    request<MonthlyReview>(withQuery("/reviews/monthly", { month, timeZone })),
  completeMonthlyReview: (month: string) =>
    request<{ month: string; completedAt: string; reviewStreak: number }>(
      `/reviews/monthly/${month}/complete`,
      { method: "POST" }
    ),
  getYearInReview: (year: number, timeZone: string) =>
    request<YearInReview>(withQuery("/reviews/year", { year: String(year), timeZone })),
  deleteBudget: (id: string) => request<void>(`/budgets/${id}`, { method: "DELETE" }),
  restoreBudget: (id: string) => request<Budget>(`/budgets/${id}/restore`, { method: "POST" }),
  getSubscriptions: () => request<SubscriptionSummary>("/subscriptions"),
  listSavingsGoals: () => request<SavingsGoal[]>("/savings-goals"),
  createSavingsGoal: (input: SavingsGoalInput) =>
    request<SavingsGoal>("/savings-goals", { method: "POST", body: JSON.stringify(input) }),
  updateSavingsGoal: (id: string, input: SavingsGoalInput) =>
    request<SavingsGoal>(`/savings-goals/${id}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteSavingsGoal: (id: string) => request<void>(`/savings-goals/${id}`, { method: "DELETE" }),
  restoreSavingsGoal: (id: string) =>
    request<SavingsGoal>(`/savings-goals/${id}/restore`, { method: "POST" }),
  createAccount: (ownerName: string, accountType: AccountType, nickname?: string) =>
    request<Account>("/accounts", {
      method: "POST",
      body: JSON.stringify({ ownerName, accountType, nickname }),
    }),
  getAccount: (id: string) => request<Account>(`/accounts/${id}`),
  deposit: (
    id: string,
    amount: number,
    input?: { category?: string; merchant?: string; description?: string; effectiveAt?: string }
  ) =>
    request<Account>(`/accounts/${id}/deposit`, {
      method: "POST",
      body: JSON.stringify({ amount, ...input }),
    }),
  withdraw: (
    id: string,
    amount: number,
    input?: { category?: string; merchant?: string; description?: string; effectiveAt?: string }
  ) =>
    request<Account>(`/accounts/${id}/withdraw`, {
      method: "POST",
      body: JSON.stringify({ amount, ...input }),
    }),
  transfer: (id: string, toAccountId: string, amount: number, description?: string) =>
    request<Account>(`/accounts/${id}/transfer`, {
      method: "POST",
      body: JSON.stringify({ toAccountId, amount, description }),
    }),
  getTransactions: (id: string, query?: TransactionQuery) =>
    request<Transaction[]>(withQuery(`/accounts/${id}/transactions`, query)),
  listTransactions: (query?: TransactionListQuery) =>
    request<TransactionListResult>(
      withQuery("/transactions", {
        account: query?.account,
        type: query?.type,
        category: query?.category,
        search: query?.search,
        start: query?.start,
        end: query?.end,
        sort: query?.sort,
        page: query?.page !== undefined ? String(query.page) : undefined,
        limit: query?.limit !== undefined ? String(query.limit) : undefined,
      })
    ),
  updateTransaction: (
    id: string,
    transactionId: string,
    input: {
      amount: number;
      category?: string;
      merchant?: string;
      description?: string;
      effectiveAt?: string;
    }
  ) =>
    request<Account>(`/accounts/${id}/transactions/${transactionId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteTransaction: (id: string, transactionId: string) =>
    request<void>(`/accounts/${id}/transactions/${transactionId}`, { method: "DELETE" }),
  restoreTransaction: (id: string, transactionId: string) =>
    request<Account>(`/accounts/${id}/transactions/${transactionId}/restore`, { method: "POST" }),
  setTransactionSplits: (
    id: string,
    transactionId: string,
    splits: Array<{ category: string; amount: number; description?: string }>
  ) =>
    request<Account>(`/accounts/${id}/transactions/${transactionId}/splits`, {
      method: "PUT",
      body: JSON.stringify({ splits }),
    }),
  clearTransactionSplits: (id: string, transactionId: string) =>
    request<Account>(`/accounts/${id}/transactions/${transactionId}/splits`, { method: "DELETE" }),
  recordReceiptPurchase: (
    id: string,
    input: {
      amount: number;
      effectiveAt: string;
      merchant?: string;
      category?: string;
      splits?: Array<{ category: string; amount: number }>;
    }
  ) =>
    request<Account>(`/accounts/${id}/receipt-purchases`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  freeze: (id: string) => request<Account>(`/accounts/${id}/freeze`, { method: "PATCH" }),
  unfreeze: (id: string) => request<Account>(`/accounts/${id}/unfreeze`, { method: "PATCH" }),
  updateNickname: (id: string, nickname?: string) =>
    request<Account>(`/accounts/${id}/nickname`, {
      method: "PATCH",
      body: JSON.stringify({ nickname }),
    }),
  updateAccountAppearance: (
    id: string,
    appearance: { color: string | null; icon: string | null }
  ) =>
    request<Account>(`/accounts/${id}/appearance`, {
      method: "PATCH",
      body: JSON.stringify(appearance),
    }),
  deleteAccount: (id: string) => request<void>(`/accounts/${id}`, { method: "DELETE" }),
  restoreAccount: (id: string) => request<Account>(`/accounts/${id}/restore`, { method: "POST" }),
  importCsv: (id: string, rows: ImportCsvRow[]) =>
    request<ImportCsvResult>(`/accounts/${id}/import`, {
      method: "POST",
      body: JSON.stringify({ rows }),
    }),
  findImportDuplicates: (id: string, rows: ImportCsvRow[]) =>
    request<{ duplicateRowIndexes: number[] }>(`/accounts/${id}/import/duplicates`, {
      method: "POST",
      body: JSON.stringify({ rows }),
    }),
  listImportBatches: (id: string) => request<ImportBatchSummary[]>(`/accounts/${id}/imports`),
  undoImportBatch: (id: string, importBatchId: string) =>
    request<{ removed: number; account: Account }>(
      `/accounts/${id}/imports/${encodeURIComponent(importBatchId)}`,
      { method: "DELETE" }
    ),
  searchTransactions: (q: string, limit = 20) =>
    request<TransactionSearchResult[]>(
      withQuery("/transactions/search", { q, limit: String(limit) })
    ),
  createLinkToken: () => request<{ linkToken: string }>("/plaid/link-token", { method: "POST" }),
  exchangePublicToken: (publicToken: string, institutionName: string) =>
    request<{ itemId: string; accountsLinked: number }>("/plaid/exchange-token", {
      method: "POST",
      body: JSON.stringify({ publicToken, institutionName }),
    }),
  resyncPlaidItem: (itemId: string) =>
    request<{ accountsLinked: number }>(`/plaid/sync/${itemId}`, { method: "POST" }),
  getExchangeRates: () => request<ExchangeRates>("/exchange-rates"),
  getProfile: () => request<Profile | null>("/profile"),
  saveProfile: (input: {
    firstName: string;
    lastName: string;
    username: string;
    email: string;
    province?: ProvinceCode | null;
    tfsaBirthYear?: number | null;
    tfsaRoomUsedElsewhere?: number | null;
    rrspContributionRoom?: number | null;
    avatarColor?: AvatarColor | null;
    accentColor?: AccentColor | null;
    currency?: Currency | null;
  }) => request<Profile>("/profile", { method: "PUT", body: JSON.stringify(input) }),
  updateFinancialProfile: (input: {
    monthlyTakeHomeIncome: number | null;
    payFrequency: PayFrequency | null;
    nextPayday: string | null;
    primaryFinancialGoal: PrimaryFinancialGoal | null;
    budgetHighlightRanking: BudgetHighlightRanking | null;
  }) =>
    request<Profile>("/profile/financial-profile", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  updateReminderPreferences: (input: Partial<NotificationPreferences>) =>
    request<Profile>("/profile/reminder-preferences", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  listCategories: () => request<Category[]>("/categories"),
  createCategory: (input: {
    name: string;
    type: CategoryType;
    color: string;
    icon?: string | null;
  }) => request<Category>("/categories", { method: "POST", body: JSON.stringify(input) }),
  updateCategory: (id: string, input: { name: string; color: string; icon?: string | null }) =>
    request<Category>(`/categories/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteCategory: (id: string) => request<void>(`/categories/${id}`, { method: "DELETE" }),
  listCategorizationRules: () => request<AutoCategorizationRule[]>("/categorization-rules"),
  upsertCategorizationRule: (merchant: string, category: string, source?: "manual" | "ai") =>
    request<AutoCategorizationRule>("/categorization-rules", {
      method: "PUT",
      body: JSON.stringify({ merchant, category, source }),
    }),
  updateCategorizationRule: (id: string, merchant: string, category: string) =>
    request<AutoCategorizationRule>(`/categorization-rules/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ merchant, category }),
    }),
  deleteCategorizationRule: (id: string) =>
    request<void>(`/categorization-rules/${id}`, { method: "DELETE" }),
  restoreCategorizationRule: (id: string) =>
    request<AutoCategorizationRule>(`/categorization-rules/${id}/restore`, { method: "POST" }),
  /** Reads a one-line note such as "Coffee 4.50 at Tim's yesterday" into a draft for the form. */
  draftQuickAddTransaction: (note: string, today: string) =>
    request<{ draft: QuickAddDraft }>("/quick-add/draft", {
      method: "POST",
      body: JSON.stringify({ note, today }),
    }),
  suggestCategories: (merchants: string[]) =>
    request<{ suggestions: { merchant: string; category: string }[] }>("/auto-categorize/suggest", {
      method: "POST",
      body: JSON.stringify({ merchants }),
    }),
  listNotifications: () => request<NotificationListResult>("/notifications"),
  markNotificationRead: (id: string) =>
    request<AppNotification>(`/notifications/${id}/read`, { method: "PATCH" }),
  markAllNotificationsRead: () =>
    request<{ updated: number }>("/notifications/read-all", { method: "POST" }),
  dismissNotification: (id: string) => request<void>(`/notifications/${id}`, { method: "DELETE" }),
  listActivityLogs: (query: ActivityLogQuery = {}) =>
    request<ActivityLogResult>(
      withQuery("/activity", {
        limit: query.limit != null ? String(query.limit) : undefined,
        offset: query.offset != null ? String(query.offset) : undefined,
        search: query.search || undefined,
        group: query.group || undefined,
        action: query.action || undefined,
        sort: query.sort || undefined,
        start: query.start || undefined,
        end: query.end || undefined,
      })
    ),
  listManualEntries: () => request<ManualEntry[]>("/manual-entries"),
  createManualEntry: (input: {
    name: string;
    type: ManualEntryType;
    amount: number;
    date: string | null;
  }) => request<ManualEntry>("/manual-entries", { method: "POST", body: JSON.stringify(input) }),
  updateManualEntry: (id: string, input: { name: string; amount: number; date: string | null }) =>
    request<ManualEntry>(`/manual-entries/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteManualEntry: (id: string) => request<void>(`/manual-entries/${id}`, { method: "DELETE" }),
  restoreManualEntry: (id: string) =>
    request<void>(`/manual-entries/${id}/restore`, { method: "POST" }),
  listChatMessages: () => request<{ messages: StoredChatMessage[] }>("/chat-messages"),
  clearChatMessages: () => request<void>("/chat-messages", { method: "DELETE" }),
  confirmProposedChatAction: (messageId: string) =>
    request<ProposedChatActionOutcome>(`/chat-messages/${messageId}/proposed-action/confirm`, {
      method: "POST",
    }),
  dismissProposedChatAction: (messageId: string) =>
    request<ProposedChatActionOutcome>(`/chat-messages/${messageId}/proposed-action/dismiss`, {
      method: "POST",
    }),
  exportUserData: () => request<UserDataExport>("/user-data/export"),
  deleteUserAccount: () => request<void>("/user-data", { method: "DELETE" }),
};
