import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { api, type Budget } from "@/lib/api";
import { MoveBudgetMoneyDialog } from "./MoveBudgetMoneyDialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api", () => ({ api: { moveBudgetMoney: vi.fn() } }));

/** Builds a $300 Dining budget with $250 of it spent. */
function makeBudget(overrides: Partial<Budget> = {}): Budget {
  return {
    id: "dining",
    category: "Dining",
    month: "2026-12",
    available: 300,
    currentSpending: 250,
    remaining: 50,
    ...overrides,
  } as Budget;
}

/** Opens the move window for a budget, with Groceries as the only place to move money to. */
function openDialog(sourceBudget: Budget) {
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const groceries = makeBudget({ id: "groceries", category: "Groceries" });
  render(
    <MoveBudgetMoneyDialog
      sourceBudget={sourceBudget}
      budgets={[sourceBudget, groceries]}
      onChanged={onChanged}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Move money" }));
  return { onChanged };
}

/** Types an amount and presses Move. */
function moveAmount(amount: string) {
  fireEvent.change(screen.getByLabelText("Amount to move"), { target: { value: amount } });
  fireEvent.click(screen.getByRole("button", { name: "Move" }));
}

describe("MoveBudgetMoneyDialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("offers what is left after spending, not the whole budget", () => {
    openDialog(makeBudget());
    expect(screen.getByText(/\$50\.00 left to move this month/)).toBeInTheDocument();
    expect(screen.queryByText(/300/)).not.toBeInTheDocument();
  });

  it("refuses more than is left without calling the API", () => {
    openDialog(makeBudget());
    moveAmount("50.01");
    expect(toast.error).toHaveBeenCalledWith("Only $50.00 left to move");
    expect(api.moveBudgetMoney).not.toHaveBeenCalled();
  });

  it("moves everything that is left, even when it carries floating point noise", async () => {
    vi.mocked(api.moveBudgetMoney).mockResolvedValue({} as never);
    const { onChanged } = openDialog(makeBudget({ remaining: 300 - 249.9 }));
    moveAmount("50.10");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.moveBudgetMoney).toHaveBeenCalledWith({
      fromBudgetId: "dining",
      toBudgetId: "groceries",
      amount: 50.1,
      month: "2026-12",
    });
  });

  it("moves to the budget shown when it was added after the card was on screen", async () => {
    vi.mocked(api.moveBudgetMoney).mockResolvedValue({} as never);
    const dining = makeBudget();
    const groceries = makeBudget({ id: "groceries", category: "Groceries" });
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <MoveBudgetMoneyDialog sourceBudget={dining} budgets={[dining]} onChanged={onChanged} />
    );
    rerender(
      <MoveBudgetMoneyDialog
        sourceBudget={dining}
        budgets={[dining, groceries]}
        onChanged={onChanged}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Move money" }));
    expect(screen.getByLabelText("Destination envelope")).toHaveDisplayValue("Groceries");
    moveAmount("10");
    await waitFor(() =>
      expect(api.moveBudgetMoney).toHaveBeenCalledWith(
        expect.objectContaining({ toBudgetId: "groceries", amount: 10 })
      )
    );
  });

  it("says so when the budget is overspent, and turns the form off", () => {
    openDialog(makeBudget({ remaining: -20 }));
    expect(screen.getByText(/Nothing left to move this month/)).toBeInTheDocument();
    expect(screen.getByLabelText("Amount to move")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
  });
});
