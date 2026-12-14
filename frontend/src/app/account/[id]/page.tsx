"use client";
import { useState, useEffect, useCallback, use, useMemo, useRef } from "react";
import { api, Account, DateRangeQuery, Profile, Transaction } from "@/lib/api";
import { BackToHome } from "@/components/BackToHome";
import { ServiceErrorPage } from "@/components/ServiceErrorPage";
import { BackToAccounts } from "@/components/BackToAccounts";
import { useDashboardView } from "@/components/dashboard-view-provider";
import { AccountCard } from "./_components/_accountCard/AccountCard";
import { NicknameEditor } from "./_components/_accountActions/NicknameEditor";
import { AccountAppearanceEditor } from "./_components/_accountActions/AccountAppearanceEditor";
import { DeleteTransaction } from "./_components/_accountTransactions/DeleteTransaction";
import { TransactionHistory } from "./_components/_accountTransactions/TransactionHistory";
import { SplitTransactionDialog } from "./_components/_accountTransactions/SplitTransactionDialog";
import {
  buildDateRangeQuery,
  DateRangeState,
  getBrowserTimeZone,
  getPresetDateRange,
} from "@/lib/date-range";
import { AccountAnalytics } from "./_components/_accountAnalytics/AccountAnalytics";
import { NewTransactionForm } from "./_components/_newTransaction/NewTransactionForm";
import { LinkedAccountNotice } from "./_components/_newTransaction/LinkedAccountNotice";
import { ContributionRoomPanel } from "./_components/_contributionRoom/ContributionRoomPanel";
import { CreditCardPanels } from "./_components/_creditCardPanels/CreditCardPanels";
import { ACCOUNT_TYPE_META } from "@/lib/constants/account";
import { toast } from "sonner";

const REGISTERED_ACCOUNT_TYPES = new Set(["TFSA", "RRSP", "FHSA"]);

export default function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { effectiveView } = useDashboardView();
  const isDoubleColumn = effectiveView !== "single";
  const pageWidth = isDoubleColumn ? "1200px" : "720px";
  const summaryColumns = isDoubleColumn ? "minmax(0, 1.15fr) minmax(320px, 0.85fr)" : "1fr";
  // minmax(0, …) lets each column shrink below its content's width, so wide content (the CSV
  // import preview table) scrolls inside its own wrapper instead of stretching the whole page.
  const detailColumns = isDoubleColumn ? "minmax(0, 1.1fr) minmax(0, 0.9fr)" : "minmax(0, 1fr)";
  const analyticsColumns = isDoubleColumn ? "1fr 1fr" : "1fr";
  const historyFilterColumns = isDoubleColumn
    ? "minmax(0, 160px) minmax(0, 180px) minmax(0, 1fr)"
    : "1fr";
  const [account, setAccount] = useState<Account | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [sameTypeTransactions, setSameTypeTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const editingTransactionId = editingTransaction?.id ?? null;
  const [editingTransactionAmount, setEditingTransactionAmount] = useState("");
  const [editingTransactionCategory, setEditingTransactionCategory] = useState("");
  const [editingTransactionMerchant, setEditingTransactionMerchant] = useState("");
  const [editingTransactionDateTime, setEditingTransactionDateTime] = useState("");
  const [savingTransaction, setSavingTransaction] = useState(false);
  const [pendingDeleteTransactionId, setPendingDeleteTransactionId] = useState<string | null>(null);
  const [deletingTransactionId, setDeletingTransactionId] = useState<string | null>(null);
  const [splittingTransaction, setSplittingTransaction] = useState<Transaction | null>(null);
  const [filterType, setFilterType] = useState<"ALL" | Transaction["type"]>("ALL");
  const [filterCategory, setFilterCategory] = useState("ALL");
  const [filterSearch, setFilterSearch] = useState("");
  const [filterDateRange, setFilterDateRange] = useState<DateRangeState>(() =>
    getPresetDateRange("this-month")
  );
  const [timeZone, setTimeZone] = useState("UTC");
  /** Increments per refresh so a slow reply for an earlier filter can't overwrite a newer one. */
  const refreshGenerationRef = useRef(0);

  const transactionQuery: DateRangeQuery & {
    type?: Transaction["type"];
    category?: string;
    search?: string;
  } = useMemo(() => {
    const base: DateRangeQuery & {
      type?: Transaction["type"];
      category?: string;
      search?: string;
    } = {
      ...(buildDateRangeQuery(filterDateRange) ?? {}),
    };

    if (filterType !== "ALL") base.type = filterType;
    if (filterCategory !== "ALL") base.category = filterCategory;
    if (filterSearch.trim()) base.search = filterSearch.trim();

    return base;
  }, [filterCategory, filterDateRange, filterSearch, filterType]);

  /** The filters now in use, for reloads that start after the filters have changed, such as after a slow save. */
  const transactionQueryRef = useRef(transactionQuery);

  useEffect(() => {
    if (filterDateRange.preset !== "custom") {
      setFilterDateRange(getPresetDateRange(filterDateRange.preset));
    }
  }, [filterDateRange.preset]);

  useEffect(() => {
    setTimeZone(getBrowserTimeZone());
  }, []);

  /** Reloads the account, its filtered history, and the profile, unless a newer refresh replaces it. */
  const refresh = useCallback(async () => {
    refreshGenerationRef.current += 1;
    const refreshGeneration = refreshGenerationRef.current;
    try {
      const [acc, transactions, allAccounts, userProfile] = await Promise.all([
        api.getAccount(id),
        api.getTransactions(id, transactionQueryRef.current),
        api.listAccounts(),
        api.getProfile(),
      ]);
      if (refreshGenerationRef.current !== refreshGeneration) return;
      setAccount(acc);
      setTxns(transactions);
      setAccounts(allAccounts);
      setProfile(userProfile);

      if (REGISTERED_ACCOUNT_TYPES.has(acc.accountType)) {
        const sameTypeAccounts = allAccounts.filter((a) => a.accountType === acc.accountType);
        const transactionLists = await Promise.all(
          sameTypeAccounts.map((a) => api.getTransactions(a.id))
        );
        if (refreshGenerationRef.current !== refreshGeneration) return;
        setSameTypeTransactions(transactionLists.flat());
      }
    } catch (err) {
      if (refreshGenerationRef.current !== refreshGeneration) return;
      setError(err instanceof Error ? err.message : "Failed to load account");
    } finally {
      if (refreshGenerationRef.current === refreshGeneration) setLoading(false);
    }
  }, [id]);

  /** Loads the page, and reloads it whenever the filters change. */
  useEffect(() => {
    transactionQueryRef.current = transactionQuery;
    refresh();
  }, [refresh, transactionQuery]);

  /** Converts an ISO timestamp to a datetime-local input value in local time. */
  function formatDateTimeLocal(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
    return localDate.toISOString().slice(0, 16);
  }

  /** Populates the inline edit form fields from a transaction's current values. */
  function startEditingTransaction(transaction: Transaction) {
    setEditingTransaction(transaction);
    setEditingTransactionAmount(transaction.amount.toString());
    setEditingTransactionCategory(transaction.category ?? "");
    setEditingTransactionMerchant(transaction.merchant ?? "");
    setEditingTransactionDateTime(formatDateTimeLocal(transaction.effectiveAt));
  }

  /** Clears all inline edit state. */
  function cancelEditingTransaction() {
    setEditingTransaction(null);
    setEditingTransactionAmount("");
    setEditingTransactionCategory("");
    setEditingTransactionMerchant("");
    setEditingTransactionDateTime("");
  }

  /** Persists edits to a transaction via the API and refreshes the list. */
  async function handleSaveTransaction(transactionId: string) {
    const amountValue = parseFloat(editingTransactionAmount);
    if (Number.isNaN(amountValue) || amountValue <= 0) {
      toast.error("Enter a valid positive amount");
      return;
    }

    // The date field has no seconds, so an untouched date keeps its exact time. Rounding it down
    // could move the transaction before the deposit that paid for it.
    const isDateUnchanged =
      editingTransaction !== null &&
      editingTransactionDateTime === formatDateTimeLocal(editingTransaction.effectiveAt);
    const editedEffectiveAt = editingTransactionDateTime
      ? new Date(editingTransactionDateTime).toISOString()
      : undefined;

    setSavingTransaction(true);
    try {
      await api.updateTransaction(id, transactionId, {
        amount: amountValue,
        category: editingTransactionCategory.trim() || undefined,
        merchant: editingTransactionMerchant.trim() || undefined,
        // Not editable here, but the API clears a description that isn't sent.
        description: editingTransaction?.description ?? undefined,
        effectiveAt: isDateUnchanged ? editingTransaction.effectiveAt : editedEffectiveAt,
      });
      cancelEditingTransaction();
      toast.success("Transaction updated");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update transaction");
    } finally {
      setSavingTransaction(false);
    }
  }

  if (loading)
    return (
      <div
        style={{
          maxWidth: pageWidth,
          margin: "0 auto",
          padding: "48px 24px",
          display: "flex",
          flexDirection: "column",
          gap: "16px",
        }}
      >
        <div className="skeleton" style={{ height: "24px", width: "120px" }} />
        <div className="skeleton" style={{ height: "100px" }} />
        <div className="skeleton" style={{ height: "200px" }} />
      </div>
    );

  if (error)
    return (
      <ServiceErrorPage
        title="Couldn't load this account"
        description={error}
        onRetry={() => window.location.reload()}
      />
    );

  if (!account) return null;

  const accentColor = ACCOUNT_TYPE_META[account.accountType].color;
  const transferTargets = accounts.filter((a) => a.id !== id);
  const sameTypeAccountIds = accounts
    .filter((a) => a.accountType === account.accountType)
    .map((a) => a.id);

  return (
    <div style={{ maxWidth: pageWidth, margin: "0 auto", padding: "48px 24px" }}>
      <DeleteTransaction
        accountId={id}
        pendingTransactionId={pendingDeleteTransactionId}
        onPendingChange={setPendingDeleteTransactionId}
        deletingTransactionId={deletingTransactionId}
        onDeletingChange={setDeletingTransactionId}
        editingTransactionId={editingTransactionId}
        onCancelEditing={cancelEditingTransaction}
        onChange={refresh}
      />

      <SplitTransactionDialog
        accountId={id}
        transaction={splittingTransaction}
        onOpenChange={(open) => !open && setSplittingTransaction(null)}
        onChange={refresh}
      />

      <div style={{ display: "flex", alignItems: "center", gap: "18px", flexWrap: "wrap" }}>
        <BackToHome />
        <BackToAccounts />
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: summaryColumns,
          gap: "16px",
          marginBottom: "16px",
          alignItems: "start",
        }}
      >
        <AccountCard account={account} onRefresh={refresh} />

        <div>
          <NicknameEditor
            accountId={id}
            nickname={account.nickname}
            onUpdated={setAccount}
            onError={(msg) => toast.error(msg)}
          />
          <AccountAppearanceEditor
            accountId={id}
            color={account.color}
            icon={account.icon}
            onUpdated={setAccount}
            onError={(msg) => toast.error(msg)}
          />
        </div>
      </div>

      {REGISTERED_ACCOUNT_TYPES.has(account.accountType) && (
        <div style={{ marginBottom: "16px" }}>
          <ContributionRoomPanel
            account={account}
            sameTypeTransactions={sameTypeTransactions}
            sameTypeAccountIds={sameTypeAccountIds}
            profile={profile}
          />
        </div>
      )}

      {account.accountType === "CREDIT" && (
        <div style={{ marginBottom: "16px" }}>
          <CreditCardPanels account={account} txns={txns} />
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: detailColumns,
          gap: "16px",
          alignItems: "start",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {txns.length > 0 && (
            <AccountAnalytics
              txns={txns}
              accountType={account.accountType}
              analyticsColumns={analyticsColumns}
              accentColor={accentColor}
            />
          )}

          {account.isLinked ? (
            <LinkedAccountNotice account={account} onResynced={refresh} />
          ) : (
            <NewTransactionForm
              account={account}
              transferTargets={transferTargets}
              onSuccess={refresh}
              onImportSuccess={() => {
                setFilterDateRange(getPresetDateRange("all-time"));
                refresh();
              }}
              onImportUndone={refresh}
              profile={profile}
              transactionsForType={sameTypeTransactions}
              sameTypeAccountIds={sameTypeAccountIds}
            />
          )}
        </div>

        <TransactionHistory
          txns={txns}
          account={account}
          timeZone={timeZone}
          isDoubleColumn={isDoubleColumn}
          historyFilterColumns={historyFilterColumns}
          filterType={filterType}
          onFilterTypeChange={setFilterType}
          filterCategory={filterCategory}
          onFilterCategoryChange={setFilterCategory}
          filterSearch={filterSearch}
          onFilterSearchChange={setFilterSearch}
          filterDateRange={filterDateRange}
          onFilterDateRangeChange={setFilterDateRange}
          editingTransactionId={editingTransactionId}
          editingTransactionAmount={editingTransactionAmount}
          onEditingTransactionAmountChange={setEditingTransactionAmount}
          editingTransactionCategory={editingTransactionCategory}
          onEditingTransactionCategoryChange={setEditingTransactionCategory}
          editingTransactionMerchant={editingTransactionMerchant}
          onEditingTransactionMerchantChange={setEditingTransactionMerchant}
          editingTransactionDateTime={editingTransactionDateTime}
          onEditingTransactionDateTimeChange={setEditingTransactionDateTime}
          savingTransaction={savingTransaction}
          deletingTransactionId={deletingTransactionId}
          onStartEditing={startEditingTransaction}
          onCancelEditing={cancelEditingTransaction}
          onSaveTransaction={handleSaveTransaction}
          onRequestDelete={setPendingDeleteTransactionId}
          onRequestSplit={setSplittingTransaction}
        />
      </div>
    </div>
  );
}
