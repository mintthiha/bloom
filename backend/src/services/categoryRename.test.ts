import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renameCategoryEverywhere } from "./categoryRename";

const clientMock = { $queryRaw: vi.fn(), $executeRaw: vi.fn() };
const client = clientMock as unknown as Prisma.TransactionClient;

/** Tells a nested piece of SQL, which carries its own values, from a plain value. */
function isSqlFragment(value: unknown): value is Prisma.Sql {
  return typeof value === "object" && value !== null && "values" in value;
}

/** Returns the SQL text of every update that ran. */
function listUpdates(): string[] {
  return clientMock.$executeRaw.mock.calls.map(([sqlParts]) => (sqlParts as string[]).join("?"));
}

beforeEach(() => {
  clientMock.$queryRaw.mockReset().mockResolvedValue([]);
  clientMock.$executeRaw.mockReset().mockResolvedValue(0);
});

describe("renameCategoryEverywhere", () => {
  it.each([
    "Transaction",
    "TransactionSplit",
    "CategoryBudget",
    "RecurringTransaction",
    "AutoCategorizationRule",
  ])("renames the category in %s, for this user only", async (table) => {
    await renameCategoryEverywhere(client, "user-1", "Groceries", "Food");

    const updateIndex = listUpdates().findIndex((sql) => sql.includes(`UPDATE "${table}"`));
    expect(updateIndex).toBeGreaterThanOrEqual(0);
    const values = clientMock.$executeRaw.mock.calls[updateIndex]!.slice(1).flatMap((value) =>
      isSqlFragment(value) ? value.values : [value]
    );
    expect(values).toEqual(expect.arrayContaining(["Food", "Groceries", "user-1"]));
  });

  it("refuses when the new name already has a budget, and changes nothing", async () => {
    clientMock.$queryRaw.mockResolvedValue([{ id: "budget-2" }]);

    await expect(
      renameCategoryEverywhere(client, "user-1", "Groceries", "Food")
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'You already have a budget for "Food". Delete it before renaming this category',
    });
    expect(clientMock.$executeRaw).not.toHaveBeenCalled();
  });
});
