import { api, TransactionListItem, TransactionListQuery } from "@/lib/api";

/** The most transactions the list endpoint returns at once; a larger limit is silently lowered to it. */
const MAX_PAGE_SIZE = 100;

/** Reads every page of the transactions that match the filters, in their sorted order. */
export async function fetchAllTransactions(
  filters: Omit<TransactionListQuery, "page" | "limit">
): Promise<TransactionListItem[]> {
  const transactions: TransactionListItem[] = [];
  let hasMore = true;
  for (let page = 1; hasMore; page++) {
    const result = await api.listTransactions({ ...filters, page, limit: MAX_PAGE_SIZE });
    transactions.push(...result.rows);
    hasMore = result.hasMore;
  }
  return transactions;
}
