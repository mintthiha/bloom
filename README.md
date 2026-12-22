# Bloom

[![CI](https://github.com/mintthiha/bloom/actions/workflows/ci.yml/badge.svg)](https://github.com/mintthiha/bloom/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/mintthiha/bloom/branch/main/graph/badge.svg)](https://codecov.io/gh/mintthiha/bloom)

**Live demo:** [mintbloom.duckdns.org](https://mintbloom.duckdns.org/)

Bloom is a full-stack personal finance demo app built for Canadians that are learning to manage their money. It includes Google sign-in, profile onboarding, a guided onboarding checklist, multi-account tracking, external bank linking via Plaid, merchant-aware transactions, recurring transaction scheduling, an upcoming payment calendar, subscription auto-detection, bill-reminder notifications, AI-assisted transaction auto-categorization, monthly budgeting, net worth tracking, savings goals, a 50/30/20 budget rule visualizer, a financial health score, a safe-to-spend allowance, actionable financial insights, a credit card rewards estimator, savings rate tracking, TFSA/RRSP/FHSA contribution room tracking, proactive over-contribution warnings, a customizable dashboard, and a locally-hosted AI Canadian financial education assistant.

## Home page

![Dashboard Top](docs/screenshots/dashboard.png)

![Dashboard Bottom](docs/screenshots/dashboard2.png)

## Tech Stack

### Frontend

- Next.js 15
- React 19
- TypeScript
- Tailwind CSS 4
- shadcn/ui
- Base UI (`@base-ui/react`)
- Recharts
- Sonner
- Lucide React
- NextAuth v5 beta
- Plaid Link (`react-plaid-link`)
- tesseract.js (in-browser OCR for receipt scanning)
- Vitest
- Testing Library
- jsdom

### Backend

- Node.js
- Express 5
- TypeScript
- Prisma ORM
- PostgreSQL
- Plaid Node SDK (`plaid`)
- Pino / pino-http logging
- Vitest
- Supertest

### Authentication

- Google OAuth via NextAuth
- Email/password via a NextAuth Credentials provider, with a bcrypt-backed `credentials-auth` service on the Express side
- Remember-me tokens and a demo/guest account, both issued through the same Credentials provider

### AI

- Self-hosted [Ollama](https://ollama.com/) running the `qwen2.5:7b` model, called over its REST API (`/api/chat`) — no third-party AI provider or API key
- Streaming responses for the Learn assistant; structured JSON output (`format: "json"`) for merchant auto-categorization

## Project Structure

- `frontend/` — Next.js app, auth integration, dashboard UI, profile onboarding, and account pages
- `backend/` — Express API, Prisma schema, account/profile/budget/recurring/plaid services, and backend tests

The browser never calls the backend directly. The client API layer (`src/lib/api.ts`) targets same-origin `/api/bloom/*` routes, which are served by a Next.js **Route Handler** (`app/api/bloom/[...path]/route.ts`). That handler authenticates the NextAuth session server-side, then forwards the request to the Express API, injecting an `X-User-Id` (derived from the session — never from the client) and a shared `X-Internal-Secret` header. The backend's `requireInternalSecret` middleware rejects any request missing that secret, so the API is only ever reachable server-to-server (no CORS layer) and a client cannot spoof `X-User-Id` by hitting the backend directly. Backend routes under `/api/internal/*` trust their caller's input (the AI chat endpoint takes a system prompt), so the proxy refuses to forward to them — only the frontend's own server code calls them. `/api/auth/*` is handled by NextAuth in the frontend, and the backend exposes an unauthenticated `GET /health` endpoint that checks Postgres connectivity.

```mermaid
flowchart LR
    User(("User"))

    subgraph browser["Browser"]
        UI["React 19 client<br/>lib/api.ts"]
    end

    subgraph frontend["Next.js — frontend service"]
        NA["NextAuth<br/>/api/auth/*"]
        PROXY["Route Handler<br/>/api/bloom/[...path]"]
    end

    subgraph backend["Express — backend service"]
        SEC["requireInternalSecret"]
        API["routes → services → SQL"]
    end

    DB[("PostgreSQL")]
    GOOG["Google OAuth"]
    PLAID["Plaid"]
    AI["Ollama (qwen2.5:7b)<br/>local LLM"]

    User --> UI
    UI -->|"fetch /api/bloom/*"| PROXY
    UI -->|"sign in"| NA
    NA <-->|"OAuth"| GOOG
    PROXY -->|"adds X-User-Id +<br/>X-Internal-Secret (server-side)"| SEC
    SEC -->|"verifies secret"| API
    API --> DB
    API -.->|"bank linking"| PLAID
    API -.->|"chat + categorization<br/>(lib/ollama-client.ts)"| AI
```

## Core Features

### Authentication And Onboarding

![Login](docs/screenshots/login.png)

![Create Account](docs/screenshots/createAccount.png)

![First-Time Profile Setup](docs/screenshots/firstTimeSetup.png)

- Google login integration
- Email/password sign-in via a NextAuth Credentials provider, backed by the Express `credentials-auth` service (bcrypt-hashed passwords, verified server-side)
- Registration page (`/register`) for creating an email/password account
- **Remember me for 30 days**: Gives a long-lived remember-me token stored in the browser, letting a returning visitor sign back in with one click without re-entering a password
- **"Try Bloom without signing in"**: Bloom gives a throwaway demo account pre-populated with six months of sample transactions, and no sign-up required
- Protected application routes via NextAuth
- First-time user onboarding flow
- Prisma-backed user profile
- Unique Bloom username validation

### Onboarding Checklist

![Onboarding Checklist](docs/screenshots/onboardingChecklist.png)

- Guided getting-started checklist shown on the dashboard for new users.
- Six steps: set up profile, add first account, add first transaction, set up a budget, create a savings goal, and explore the Learn page
- Completion state derived live from real dashboard data (accounts, budgets, goals, monthly summary) plus localStorage flags
- Each incomplete step links to the relevant section or page (same-page anchor scroll or route navigation)
- Dismissible, and auto-hides once all steps are complete; derivation logic lives in `onboarding-steps.ts` and is unit-tested

### Profile Management

![Profile](docs/screenshots/profile.png)

![Navbar Profile Dropdown](docs/screenshots/navbarProfile.png)

![Home Page Greeting](docs/screenshots/homeGreeting.png)

- Separate first name, last name, username, and email
- Navbar identity uses Bloom profile data
- Home page greeting uses the saved first name
- Profile page for updating user information

### Account Management

- Multiple account creation per user
- Supported account types:
  - Chequing
  - Savings
  - TFSA
  - RRSP
  - FHSA
  - Credit
- Optional account nicknames
- Freeze and unfreeze controls
- Account deletion
- Dashboard grouping by account type

### External Bank Linking (Plaid)

- "Link Bank Account" dashboard card connects an external institution through Plaid Link
- Fetches a link token on mount so the Plaid modal opens instantly
- On success, exchanges the public token, syncs the linked accounts and recent transactions into Bloom, and refreshes the dashboard
- Confirms with a toast reporting how many accounts were linked and from which institution
- Runs against the Plaid **sandbox** by default (`PLAID_ENV`)
- Gracefully degrades: the card disables itself with an explanatory message when `PLAID_CLIENT_ID` / `PLAID_SECRET` are not configured, and the backend Plaid client is lazily initialized so the API still boots without credentials
- CSV/manual import remains the primary path for entering transactions; Plaid linking is complementary

### Transactions

- Deposits
- Withdrawals
- Transfers between accounts
- Transaction categories
- Optional merchant names on deposits, withdrawals, and recurring-generated entries
- Dedicated all-accounts transactions page (`/transactions`) in addition to per-account history
- Transaction history filtering by:
  - type
  - category (including an explicit "Uncategorized" option for transactions with no category)
  - description or merchant search
  - preset date range
  - custom date range
- Transaction editing
- Transaction deletion with confirmation dialog
- Linked transfer edit/delete support for newly created transfer pairs
- CSV import on any account:
  - Client-side parsing with row-level validation and preview table
  - Supports `deposit`, `withdrawal`, `credit`, and `debit` type values
  - Columns: `date`, `type`, `amount`, `description`, `merchant`, `category`
  - Downloadable template from the import tab
  - Automatically resets transaction history filter to all-time after import
  - Backfills net worth snapshots for each imported month using month-end balances

### AI Auto-Categorization

A dedicated `/auto-categorize` page pairs an AI suggester with a persistent rule store:

- **AI Suggest panel** — paste or newline/comma-separate up to 20 merchant names and the app asks the local Ollama model to assign each one a category from Bloom's approved list. The backend forces structured JSON output (`format: "json"`) and validates every suggestion against the allowed categories server-side, dropping anything off-list.
- **Categorization rules** — accept a suggestion (individually or all at once) to save it as a merchant → category rule. Rules are unique per user + merchant (upsert), manageable in a paginated list with inline edit and confirm-to-delete.
- **Rules are applied automatically** during CSV import and manual transaction entry: a matching merchant pre-fills its saved category, so categorization only has to happen once per merchant.
- Merchant input is trimmed, deduplicated, and length-capped; the endpoint returns a clean 503 when the AI service is unavailable.

### Receipt Scanning

**Scan receipt** in an account's New Transaction card turns a photo of a receipt into one transaction, split by category:

- **Text is read on the device.** The photo is downscaled and run through `tesseract.js` (WASM, English + French) in the browser, so the image never leaves it. The engine is lazy-loaded on first use; it and its language data are fetched from the jsDelivr CDN and then cached.
- **The numbers are parsed, not generated.** A deterministic parser (`receipt-text-parser.ts`) pulls out the store, date, total, taxes (GST/HST/PST/QST), discounts, and priced line items — the AI model never produces an amount.
- **The local model only categorizes.** Item names stream to the same Ollama model, which answers with an item number and one of the user's expense categories per line. That short output format keeps it practical on a CPU-only server, and every suggestion is validated server-side.
- **Nothing is saved until it is reviewed.** The review form shows the store, date, total, and a category per item, usable as soon as the text is read while suggestions fill in. Tax, tips, and discounts are spread across categories in proportion, in whole cents, so the split always equals the total.
- **One atomic write.** The transaction (a charge on a credit card, a withdrawal elsewhere), its date, and its splits are created in a single database transaction, followed by a balance replay because a receipt may be backdated.

### Registered Account Contribution Room

Each TFSA, RRSP, and FHSA account detail page shows a contribution room panel below the account card:

- **TFSA panel** — estimates lifetime room from birth year (set on profile) using CRA annual limits from 2009 to present. Tracks Bloom deposits and lets users record contributions made outside the app (`tfsaRoomUsedElsewhere`). A withdrawal gives its room back on January 1 of the next year, as the CRA does. Shows remaining room, a progress bar, and a breakdown of tracked vs external contributions.
- **RRSP panel** — reads the user's CRA deduction limit from their profile (`rrspContributionRoom`). Tracks Bloom deposits and displays used vs available room as a percentage. Withdrawals don't give room back. Links to the profile to update the deduction limit.
- **FHSA panel** — tracks both the $8,000 annual limit and the $40,000 lifetime limit. Shows two labeled progress bars, one per limit, for the current calendar year and all time. Withdrawals don't give room back.
- All three panels link to the `/learn` page for background on what contribution room means.
- All calculation logic lives in `frontend/src/lib/contribution-room.ts` and is fully unit-tested.

### Over-Contribution Warnings

Proactive, non-blocking warnings that surface before and after a potentially problematic deposit on TFSA, RRSP, and FHSA accounts:

- **Inline warning under the deposit amount input** — updates live as the user types. Evaluates whether the typed amount would breach the account's estimated room:
  - Amber warning when less than 10% of total room would remain
  - Red warning when the deposit would exceed the estimated limit
  - FHSA checks both the $8,000 annual and $40,000 lifetime limits; the message names whichever would be breached first
  - RRSP warning only appears when the user has set their deduction limit on the profile; TFSA warning only appears when birth year is set
  - Copy uses "may" and "estimated" throughout — Bloom is an estimate, not a CRA-authoritative source
- **Post-submission persistent toast** — fires after a successful deposit if the new total puts the user at or over their estimated room. Uses a 10-second duration so it outlasts the success toast. Prompts the user to verify on the CRA's My Account portal.
- **Panel over-contribution banners** — all three contribution room panels show a red banner when the current tracked total already exceeds the estimated limit. All banners use the same palette (`#ef4444` border, `#ef444408` background).
- Warning logic lives in `frontend/src/lib/over-contribution.ts` — pure functions with no side effects, fully unit-tested.

### Recurring Transactions

- Create named recurring deposit and withdrawal rules
- Supported schedules:
  - Weekly
  - Biweekly
  - Monthly
- Required rule names make edit and delete flows easier to understand
- Optional categories, merchants, and descriptions
- Optional end dates
- Pause and resume recurring rules
- Edit recurring rules without changing previously generated transactions
- Delete recurring rules with confirmation dialog and success toast
- Manual `Apply due` action creates due recurring entries as normal transactions
- Generated recurring transactions update balances, budgets, analytics, and transaction history

### Upcoming Payment Calendar

- Timeline view of upcoming recurring transaction occurrences for the next 90 days
- Occurrences generated from active recurring rules using each rule's next scheduled date
- Supports weekly, biweekly, and monthly frequencies
- Groups occurrences by calendar month
- Visually distinguishes three urgency states:
  - **Overdue** — past due, not yet applied (red)
  - **Due soon** — within 7 days (amber)
  - **Upcoming** — more than 7 days away (muted)
- Shows merchant or rule name, signed amount (deposits in green), relative date label ("Tomorrow", "In 3 days"), and frequency
- Overdue and due-soon entries show status badges
- Empty state when no active recurring rules exist
- Respects optional end dates on recurring rules

### Subscription Detection

A dedicated `/subscriptions` page surfaces recurring charges without the user having to tag anything:

- Scans the last 12 months of withdrawal history, groups charges by merchant, and infers a billing **cadence** (weekly, biweekly, monthly, quarterly, or annual) from the spacing between charges
- Requires a minimum number of occurrences and a stable price band before flagging a merchant as a subscription, so variable spend (e.g. groceries) is not mistaken for one
- Merges detected subscriptions with the user's active withdrawal recurring rules; each surfaced item is tagged by source — `detected`, `rule`, or `both` (agreeing)
- **Price-change detection** — reports a percentage step change between a subscription's two most recent distinct amounts, so silent price hikes are visible
- Headline totals: normalized **monthly** and projected **annual** cost across all subscriptions
- All detection logic is pure and unit-tested (`backend/src/lib/subscription-detection.ts`) with no database access

### Notifications And Bill Reminders

A notification bell in the app header (with an unread badge) opens a side panel of proactive alerts:

- **Generated on read** — hitting the notifications endpoint regenerates due alerts, so reminders stay fresh without a background scheduler; the badge also polls periodically and refreshes when the tab regains focus
- Alert sources:
  - **Bill reminders** — upcoming withdrawal recurring rules whose next occurrence falls within the user's configurable lead window (or is already overdue)
  - **Low balance** — a chequing/savings balance at or below the threshold
  - **Over-budget** — a category budget over its limit for the current month
  - **Goal reached** — fires once when a savings goal hits 100%
  - **Subscription price increase** — a detected subscription's price stepped up
- Per-notification **dedupe keys** prevent the same alert from being recreated; dismissed notifications are not regenerated
- Mark a single notification read, mark all read, or dismiss; unread count drives the badge
- User-controlled preferences on the profile: **enable/disable bill reminders** (`billRemindersEnabled`) and set the **reminder lead time** (`billReminderLeadDays`)

### Budgeting And Analytics

- Monthly category budgets
- Optional per-budget rollover (envelope-style carry-forward): unspent room carries into the next month, and an overspent envelope carries its deficit forward; toggleable per budget, with per-month limit overrides and manual adjustments
- Budget usage, remaining amount, and over-budget state
- Budget detail pages with:
  - daily spending chart
  - account totals
  - transaction activity
- Account analytics and balance history charts
- Monthly cash-flow summary (income, spending, net cash flow, top expense category)
- Savings rate tile — fourth stat in the monthly snapshot showing `net cash flow / income` as a percentage:
  - Green ≥ 20%, amber 10–19%, red < 10%, "N/A" when income is zero
- Snapshot/Trends toggle on the monthly summary card:
  - Snapshot view: income, spending, net cash flow, and savings rate for the selected period
  - Trends view: grouped bar chart showing income and spending over the last 6 months
- Spending forecast strip: projects end-of-month spending based on daily pace (shown for current month only)

### 50/30/20 Budget Rule Visualizer

- Maps actual spending to the 50/30/20 rule:
  - **Needs** — Groceries, Rent, Utilities, Transport, Healthcare
  - **Wants** — all other spending categories
  - **Savings** — net cash flow for the period
- Each bucket shows actual vs target percentage with a progress bar and a target marker
- Per-account category drilldown: expand any bucket to see spending broken down by category and account
- Drilldown capped at a max height with a fade-scrollbar (hides after 1 second of inactivity)
- Date range follows the dashboard's active range selector

### Financial Insights

- "Your Next Moves" card — rule-based engine that evaluates up to 7 rules in priority order and surfaces the top 2–3 actionable items:
  1. Over-budget categories — calls out the most overspent budget by dollar amount
  2. Overdue recurring transactions — flags rules with pending apply actions
  3. Emergency fund coverage — warns when chequing + savings covers fewer than 3 months of spending
  4. Idle chequing balance — suggests moving excess cash to a TFSA when balance is high relative to spending
  5. Low savings rate — flags when the savings rate falls below 10%
  6. No budgets set — prompts first-time budget creation
  7. Strong savings rate — positive reinforcement when savings rate exceeds 20%
- Each insight has a severity (warning / info / success), a one-line message, and a supporting detail
- Warning count badge in the card header
- Empty state when no action items exist

### Financial Health Score

- Single 0–100 score with an A–F letter grade and descriptive label (Excellent / Good / Fair / Needs Work / Critical)
- Computed from five weighted sub-scores, each worth up to 20 points:
  - **Savings Rate** — percentage of income saved this period
  - **Budget Adherence** — share of monthly budgets kept within their limits
  - **Debt Ratio** — credit card balance relative to total cash assets
  - **Emergency Coverage** — months of expenses covered by liquid savings (chequing + savings)
  - **Net Worth Trend** — month-over-month direction of net worth
- Each sub-score carries a plain-language status line and, when relevant, an actionable tip
- Derived synchronously from existing dashboard data (accounts, budgets, monthly summary, net worth history) — no extra API calls
- All scoring logic lives in `frontend/src/lib/financial-health-score.ts` and is fully unit-tested

### Safe to Spend

- Shows how much a user can freely spend for the rest of the current month
- Formula: liquid cash on hand (chequing + savings), plus recurring income still expected before month-end, minus recurring bills still due before month-end
- Per-day allowance across the remaining days of the month (today included)
- Transparent breakdown: available cash, expected income, upcoming bills, and an itemized list of the individual bill occurrences behind the total
- Expands active recurring rules forward across weekly, biweekly, and monthly frequencies, ignoring lapsed/overdue occurrences so the figure only reflects money still scheduled to move
- Pure logic in `frontend/src/lib/safe-to-spend.ts` with an injectable reference date for deterministic tests; fully unit-tested

### Net Worth Tracking

- Monthly net worth snapshots recorded automatically on each dashboard load
- Tracks total assets (non-credit accounts), total debt (credit accounts), and net worth
- Net worth history line chart with Assets, Debt, and Net Worth lines
- Month-over-month delta badge showing net worth change from the prior month
- Zero reference line for at-a-glance breakeven visibility

### Savings Goals

- Create savings goals linked to any non-credit account
- Track progress as a live percentage of account balance vs target
- Progress bar with completion colour (amber in progress, green when complete)
- Compact GoalWidget on the home dashboard showing one goal at a time
- Persistent goal selection across page reloads via localStorage
- Full goals management page: create, edit, and delete goals
- "Goal reached!" indicator when balance meets or exceeds target

### Credit Card Rewards Estimator

Credit account detail pages include a rewards estimator that projects points or cashback from actual spending:

- Maps categorized charges in the current date range to a card program's per-category earn rates and renders the result as a horizontal bar chart
- Ships with built-in card programs and supports **custom programs** — define your own per-category rates and reward type (points or cashback), persisted in localStorage
- Handles both `points` and `cashback` reward types, formatting axis ticks and totals accordingly
- Shows a total and an empty state prompting the user to add transactions when there are no charges in view
- Estimation math is isolated and unit-tested (`credit-rewards-math.ts`)

### Learn

- Static Canadian financial content cards covering TFSA, RRSP, FHSA, credit card basics, budgeting, and net worth
- Expandable card layout — each card is collapsed by default and expands inline
- AI chat assistant powered by a self-hosted Ollama model (`qwen2.5:7b`) with streaming responses; low temperature and an enlarged context window (`num_ctx`) keep answers factual and prevent the prepended context from being truncated
- **Grounded, not guessing** — the system prompt injects Bloom's authoritative Canadian contribution limits and tax figures (`canadian-tax-facts.ts`) and instructs the model never to state a limit from memory
- **Personalized** — when available, the user's own Bloom financial snapshot (`financial-snapshot.ts` / `financial-context.ts`) is added to the prompt so answers reflect their accounts and situation; the chat degrades gracefully to a generic (but still grounded) assistant if the snapshot can't be loaded
- The Next.js route (`/api/learn/chat`) builds the prompt and relays the reply; the model call itself goes through the backend's shared Ollama client (`backend/src/lib/ollama-client.ts`), the single place that holds the model settings and timeouts for every AI feature
- Resilient upstream handling: a connect timeout plus a mid-stream idle watchdog abort a stalled generation, and the endpoint returns a clean 503 (surfaced in the chat) when Ollama is unreachable
- Per-user, per-feature AI rate limits enforced in the backend (`middleware/aiRateLimit.ts`): 30 chat messages an hour and 30 categorization requests per 15 minutes, each with its own budget so one feature never locks a user out of another. Counts are held in memory and reset when the backend restarts
- Conversation is stored server-side (`ChatMessage` table), so it follows the user across devices; each question and its reply are saved together once the reply finishes, and only the most recent turns are replayed to the model. Clearing it asks for confirmation and deletes it permanently; it is included in the data export and removed with the account
- Supports stopping an in-progress generation while keeping (and storing) the partial text
- Single/double layout toggle applies to the Learn page — double view shows cards and chat side by side

### Dashboard UX

- Configurable dashboard layout — stacked single-column, two-column, or three-column (see Dashboard Customization)
- Shared layout toggle across dashboard, account pages, and the Learn page
- Click-through navigation from dashboard summary cards and account cards
- Time-based greeting — "Good morning / afternoon / evening, [name]" — with first name cached in localStorage to eliminate the flash between page load and profile fetch
- Full-page skeleton loading screens: all dashboard sections render animated placeholder shapes while data is fetching, preventing layout shift
- Every major dashboard section is independently collapsible:
  - Onboarding Checklist
  - Financial Health Score
  - Safe to Spend
  - Monthly Snapshot
  - Budgets
  - 50/30/20 Budget Rule
  - Financial Insights
  - Recurring Transactions
  - Upcoming Schedule
  - Net Worth History
  - Account Balances
  - Open New Account
  - Link Bank Account
  - Savings Goals widget
- Collapse state is local to each card — collapsing one card never affects siblings
- Smooth height animation using the CSS `grid-template-rows: 0fr / 1fr` technique
- Card headers and action buttons (e.g. "Apply due") remain visible when collapsed
- Chevron indicator rotates to reflect expanded/collapsed state
- Account list drag-to-reorder within each account type group, persisted to localStorage

### Dashboard Customization

- Customize panel (slide-out sheet) for tailoring the home dashboard
- Layout options: two-column, three-column, and stacked single-column views, shared across the dashboard, account pages, and the Learn page
- Show/hide toggles for individual dashboard cards, so users can hide sections they don't use
- Drag-to-reorder the dashboard card grid, with order persisted per user
- Reset control to restore the default layout, visibility, and onboarding state
- Per-card explainer callouts describe what each section does

### Date And Time Handling

- Transaction editing supports date and time changes
- Frontend date-range queries use local calendar boundaries
- UI shows the detected browser timezone
- Backend timestamps now use timezone-aware storage

## Frontend Architecture

The homepage is structured around a component-per-section pattern, keeping `page.tsx` as a thin data-orchestration layer:

| Component | Location |
|-----------|----------|
| `MonthlySnapshot` | `app/_components/_monthlySnapshot/` |
| `BudgetsCard` | `app/_components/_budgets/` |
| `RecurringTransactionsCard` | `app/_components/_recurringTransactions/` |
| `RecurringCalendar` | `app/_components/_recurringCalendar/` |
| `NetWorthHistory` | `app/_components/_netWorthHistory/` |
| `AccountBalancesCard` | `app/_components/_accountBalances/` |
| `OpenAccountCard` | `app/_components/_openAccount/` |
| `GoalWidget` | `app/_components/_goalWidget/` |
| `DraggableAccountList` | `app/_components/_accountList/` |
| `InsightsCard` | `app/_components/_insights/` |
| `BudgetRuleCard` | `app/_components/_budgetRule/` |
| `FinancialHealthScoreCard` | `app/_components/_financialHealth/` |
| `SafeToSpendCard` | `app/_components/_safeToSpend/` |
| `OnboardingChecklist` | `app/_components/_onboardingChecklist/` |
| `LinkBankAccountCard` | `app/_components/_linkAccount/` |
| `DashboardCustomizePanel` | `app/_components/_dashboardCustomize/` |
| `DraggableCardGrid` | `app/_components/_dashboardCards/` |
| `DashboardSkeleton` | `app/_components/_dashboardSkeleton/` |
| `CollapsibleCard` | `src/components/collapsible-card.tsx` |

`CollapsibleCard` is a shared UI primitive used by all dashboard sections. It accepts `eyebrow`, `title`, `description`, and `headerRight` slots and handles the collapse toggle and animation internally.

`InsightsCard` consumes a rule engine (`_insights/insights.ts`) that evaluates all dashboard data synchronously — no extra API calls.

`BudgetRuleCard` fetches a category-breakdown endpoint (`GET /api/accounts/summary/category-breakdown`) that groups spending by `(category, account)` for the selected date range.

## Accessibility

Bloom targets **WCAG 2.1 AA**. Concrete measures in place:

- **Accessible names on every control.** Each form field is programmatically labelled — either an associated `<label htmlFor>` or an `aria-label` for inline/repeating and search inputs — so screen readers announce a name, not just a placeholder. Icon-only buttons (theme toggle, search, row actions) carry `aria-label`s, and decorative icons are marked `aria-hidden`.
- **Keyboard navigable.** The UI is built on native semantic elements and Radix-backed shadcn/ui primitives (`AlertDialog`, `Tooltip`), so focus management, `Esc`-to-close, and tab order come from the platform rather than custom handlers.
- **Reduced motion respected.** Every transform/scale interaction (`.press`, `.lift`, `.balance-row`, spinners, entrance animations) is gated behind `@media (prefers-reduced-motion: reduce)`.
- **Contrast.** Theme tokens are chosen for AA contrast (body text ≥ 4.5:1, large/bold ≥ 3:1) in both the default dark theme and light mode.
- **Live regions.** Route-transition loading state exposes `role="status"`; create/delete actions surface `sonner` toasts.

### Automated enforcement

The claims above are not aspirational — a **Playwright + [`axe-core`](https://github.com/dequelabs/axe-core)** suite (`frontend/e2e/a11y.spec.ts`) scans the login page and the main authenticated pages (dashboard, transactions, budgets, goals, profile) against the WCAG 2.0/2.1 A and AA rule sets and fails CI on any serious or critical violation. It reaches authenticated pages by minting a NextAuth session cookie in `global-setup.ts` (no change to production auth) and stubbing `/api/bloom/*` at the browser layer, so it needs no backend or database. Run it locally with:

```bash
cd frontend
npx playwright install chromium   # first time only
npm run test:e2e
```

> This gate paid for itself on day one: it caught the muted-text token failing AA (4.35:1) on the darkest surface, which was then fixed to 4.8:1.

## Testing

### Frontend Coverage

- Vitest + Testing Library + jsdom
- Dashboard and onboarding rendering coverage
- Account grouping coverage
- Contribution room calculation coverage (`contribution-room.test.ts`) — TFSA lifetime room, when withdrawals give room back, same-type transfer exclusion, year filtering, FHSA constants
- Over-contribution warning logic coverage (`over-contribution.test.ts`) — red/amber/none severity for TFSA, RRSP, and FHSA; boundary cases; FHSA dual-limit tie-breaking; overage amounts in messages
- Financial health score coverage (`financial-health-score.test.ts`) — all five sub-scores, their thresholds, and letter-grade boundaries
- Safe-to-spend coverage (`safe-to-spend.test.ts`) — recurring occurrence expansion, month-end window, and per-day allowance with an injected reference date
- Onboarding step derivation coverage (`onboarding-steps.test.ts`) — completion state and links per step
- Credit rewards math coverage (`credit-rewards-math.test.ts`) — per-category points/cashback and program totals
- Categorization rules manager and notification grouping/utility coverage

### Backend Coverage

- Service tests for account, profile, and budget logic
- Budget rollover carry-forward math coverage (`budget-rollover.test.ts`) — month-chain walking, disabled-rollover collapse, and negative carry-out
- Route tests for account and budget endpoints
- Service and route tests for recurring transaction rules
- Subscription-detection coverage (`subscription-detection.test.ts`) — cadence inference, occurrence/price-stability thresholds, rule merging, and price-change reporting
- Route and service coverage for notifications/reminders, subscriptions, categorization rules, and AI auto-categorize (including allowed-category validation and AI-unavailable handling)
- Shared Ollama client coverage (`ollama-client.test.ts`) — request settings and env overrides, streamed-line reassembly, connect/idle/completion timeouts, and caller-driven cancellation — plus the internal AI chat route
- Validation coverage for profile updates plus transaction and merchant input sanitization

## Deployment

The app is currently self-hosted and live at **[mintbloom.duckdns.org](https://mintbloom.duckdns.org/)**.

- `docker-compose.yml` builds and runs the three services — Postgres, the Express backend, and the Next.js frontend.
- The AI features call an Ollama server running on the host; the compose file wires the backend to it via `host.docker.internal` and sets `OLLAMA_MODEL`.
- Provide the required secrets (`INTERNAL_API_SECRET`, `AUTH_*`, and optional `PLAID_*`) via a root `.env` file; the production Google OAuth client must whitelist the deployed callback URL and `AUTH_URL` must match the deployed origin exactly.
- Database migrations are applied with `prisma migrate deploy` (never `migrate dev`) in deployed environments.

## Development Notes

- Prisma migrations should be applied after pulling schema changes:

```bash
cd backend
npx prisma migrate dev
```

- The app now depends on timezone-aware database timestamps for correct local-time display and filtering.
- The frontend proxy expects the backend API to be running on `http://localhost:3001` unless `NEXT_PUBLIC_API_URL` is set.
- The frontend and backend must share the same `INTERNAL_API_SECRET`; the Next.js proxy injects it and the backend's internal-auth middleware verifies it on every `/api/*` request.
- The AI features (Learn chat and auto-categorization) call a self-hosted [Ollama](https://ollama.com/) server. Only the backend talks to it, so configure it in `backend/.env`: `OLLAMA_URL` (defaults to `http://localhost:11434`), `OLLAMA_MODEL` (defaults to `qwen2.5:7b`), and `OLLAMA_KEEP_ALIVE` (defaults to `30m`) to keep the model resident between requests. Pull the model first with `ollama pull qwen2.5:7b`. When Ollama is unreachable the AI endpoints fail cleanly (503) and the rest of the app is unaffected. No third-party AI API key is required.
  - Under Docker Compose, the backend reaches the host's Ollama via `http://host.docker.internal:11434` (already wired in `docker-compose.yml`).
- Plaid bank linking is optional. Set `PLAID_CLIENT_ID`, `PLAID_SECRET`, and `PLAID_ENV` (defaults to `sandbox`) in `backend/.env`; the Plaid client initializes lazily, so the API runs fine when they are absent and the Link card disables itself.
- See `.env.example` (frontend) and `backend/.env.example` for the full list of required and optional environment variables.
