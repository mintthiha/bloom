import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransactionListItem, TransactionListResult } from "@/lib/api";
import { fetchAllTransactions } from "./fetch-all-transactions";

const { apiMock } = vi.hoisted(() => ({ apiMock: { listTransactions: vi.fn() } }));

vi.mock("@/lib/api", () => ({ api: apiMock }));

/** Builds one page of results holding transactions with the given ids. */
function makePage(ids: string[], hasMore: boolean): TransactionListResult {
  const rows = ids.map((id) => ({ id }) as TransactionListItem);
  return { rows, total: 3, page: 1, limit: 100, hasMore };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("fetchAllTransactions", () => {
  it("reads every page with the same filters and keeps the order", async () => {
    apiMock.listTransactions
      .mockResolvedValueOnce(makePage(["t-1", "t-2"], true))
      .mockResolvedValueOnce(makePage(["t-3"], false));

    const transactions = await fetchAllTransactions({ search: "coffee", sort: "date_asc" });

    expect(transactions.map((transaction) => transaction.id)).toEqual(["t-1", "t-2", "t-3"]);
    expect(apiMock.listTransactions.mock.calls).toEqual([
      [{ search: "coffee", sort: "date_asc", page: 1, limit: 100 }],
      [{ search: "coffee", sort: "date_asc", page: 2, limit: 100 }],
    ]);
  });

  it("stops after the first page when there are no more", async () => {
    apiMock.listTransactions.mockResolvedValueOnce(makePage([], false));

    expect(await fetchAllTransactions({})).toEqual([]);
    expect(apiMock.listTransactions).toHaveBeenCalledTimes(1);
  });

  it("fails as a whole when a later page fails, rather than returning part of the list", async () => {
    apiMock.listTransactions
      .mockResolvedValueOnce(makePage(["t-1"], true))
      .mockRejectedValueOnce(new Error("nope"));

    await expect(fetchAllTransactions({})).rejects.toThrow("nope");
  });
});
