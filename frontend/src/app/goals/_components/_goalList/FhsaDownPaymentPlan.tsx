"use client";

import { useEffect, useState } from "react";
import { House } from "lucide-react";
import { api, SavingsGoal } from "@/lib/api";
import {
  calculateNetContributions,
  calculateNetContributionsForYear,
} from "@/lib/contribution-room";
import { formatCurrency } from "@/lib/format";
import { buildDownPaymentPlan, describeDownPaymentPlan, fitsInFhsa } from "./down-payment-plan";

type FhsaContributions = { thisYear: number; lifetime: number };

type LoadState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "loaded"; contributions: FhsaContributions };

type FhsaDownPaymentPlanProps = {
  goal: SavingsGoal;
  /** Money still needed, from the goal's pace calculation. */
  remainingAmount: number;
};

/** Whole-dollar amounts read better in a plan than cents. */
function formatPlanAmount(amount: number): string {
  return formatCurrency(Math.round(amount), { hideCents: true });
}

/**
 * Loads net contributions across every FHSA the user has (the limits are per person, not per
 * account), this calendar year and all-time.
 */
async function loadFhsaContributions(currentYear: number): Promise<FhsaContributions> {
  const accounts = await api.listAccounts();
  const fhsaAccountIds = accounts
    .filter((account) => account.accountType === "FHSA")
    .map((account) => account.id);
  const transactionLists = await Promise.all(fhsaAccountIds.map((id) => api.getTransactions(id)));
  const transactions = transactionLists.flat();
  return {
    thisYear: calculateNetContributionsForYear(transactions, fhsaAccountIds, currentYear),
    lifetime: calculateNetContributions(transactions, fhsaAccountIds),
  };
}

/**
 * Down-payment plan under an FHSA goal: how much of what's left fits in the FHSA each year
 * (tax-deductible) and how much should go to the TFSA once the FHSA limits are reached.
 */
export function FhsaDownPaymentPlan({ goal, remainingAmount }: FhsaDownPaymentPlanProps) {
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const currentYear = new Date().getFullYear();

  /** Reloads contributions when the goal's account or balance changes (e.g. after a deposit). */
  useEffect(() => {
    let cancelled = false;
    setLoadState({ status: "loading" });
    loadFhsaContributions(currentYear)
      .then((contributions) => {
        if (!cancelled) setLoadState({ status: "loaded", contributions });
      })
      .catch(() => {
        if (!cancelled) setLoadState({ status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [goal.accountId, goal.currentBalance, currentYear]);

  if (loadState.status === "loading") return null;

  if (loadState.status === "failed") {
    return (
      <p style={{ fontSize: "11.5px", color: "var(--text-muted)", marginTop: "12px" }}>
        Couldn&apos;t load your FHSA contributions to build a down-payment plan.
      </p>
    );
  }

  const plan = buildDownPaymentPlan({
    remainingAmount,
    targetDate: goal.targetDate,
    contributedThisYear: loadState.contributions.thisYear,
    contributedLifetime: loadState.contributions.lifetime,
    today: new Date(),
  });
  if (!plan) return null;

  const hasOverflow = !fitsInFhsa(plan);

  return (
    <section
      aria-label="Down-payment plan"
      style={{
        marginTop: "14px",
        padding: "12px 14px",
        borderRadius: "10px",
        background: "var(--surface-2)",
        border: "1px solid var(--border)",
      }}
    >
      <p
        style={{
          display: "flex",
          alignItems: "center",
          gap: "6px",
          fontSize: "10.5px",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.08em",
          color: "var(--text-secondary)",
          marginBottom: "6px",
        }}
      >
        <House size={12} aria-hidden="true" />
        Down-payment plan
      </p>
      <p style={{ fontSize: "12.5px", fontWeight: 600, lineHeight: 1.45 }}>
        {describeDownPaymentPlan(plan, formatPlanAmount)}
      </p>

      <ul
        style={{
          listStyle: "none",
          display: "grid",
          gap: "4px",
          marginTop: "10px",
        }}
      >
        {plan.years.map((row) => (
          <li
            key={row.year}
            className="num"
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: "12px",
              fontSize: "12px",
              color: "var(--text-secondary)",
            }}
          >
            <span>{row.year === currentYear ? `Rest of ${row.year}` : row.year}</span>
            <span>
              <span className="balance-value">{formatPlanAmount(row.fhsaAmount)}</span> FHSA
              {row.tfsaAmount >= 1 && (
                <>
                  {" + "}
                  <span className="balance-value" style={{ color: "var(--text-primary)" }}>
                    {formatPlanAmount(row.tfsaAmount)}
                  </span>{" "}
                  TFSA
                </>
              )}
            </span>
          </li>
        ))}
      </ul>

      <p
        style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "10px", lineHeight: 1.5 }}
      >
        FHSA room left in {currentYear}: {formatPlanAmount(plan.fhsaRoomLeftThisYear)} · lifetime:{" "}
        {formatPlanAmount(plan.fhsaLifetimeRoomLeft)}.
        {hasOverflow &&
          ` The TFSA part won't show on this goal's progress bar, which only tracks ${goal.accountName}.`}{" "}
        Room this plan leaves unused carries into the next year (up to $8,000). Assumes none carried
        into {currentYear} and counts only contributions tracked in Bloom.
      </p>
    </section>
  );
}
