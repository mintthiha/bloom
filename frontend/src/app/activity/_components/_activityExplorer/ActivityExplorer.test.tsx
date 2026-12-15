import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TestErrorBoundary } from "@/test-utils/TestErrorBoundary";
import { ActivityExplorer } from "./ActivityExplorer";
import type { ActivityLogEntry } from "@/lib/api";

const { apiMock } = vi.hoisted(() => ({
  apiMock: { listActivityLogs: vi.fn() },
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: { ...actual.api, listActivityLogs: apiMock.listActivityLogs },
  };
});

// Stub children so the test targets the explorer's own fetching/paging/filter logic.
vi.mock("./ActivityFilterBar", () => ({
  ActivityFilterBar: (props: {
    onGroupChange: (v: string) => void;
    onActionChange: (v: string) => void;
    onFromChange: (v: string) => void;
    onToChange: (v: string) => void;
    onClear: () => void;
    onRefresh: () => void;
  }) => (
    <div>
      <button onClick={() => props.onGroupChange("BUDGET")}>set-group</button>
      <button onClick={() => props.onActionChange("DELETED")}>set-action</button>
      <button onClick={() => props.onFromChange("2026-03-10")}>set-from</button>
      <button onClick={() => props.onToChange("2026-03-12")}>set-to</button>
      <button onClick={props.onClear}>clear-filters</button>
      <button onClick={props.onRefresh}>refresh</button>
    </div>
  ),
}));

vi.mock("./ActivityTable", () => ({
  ActivityTable: (props: { rows: ActivityLogEntry[] }) => <span>rows:{props.rows.length}</span>,
}));

/** Builds an activity log result page. */
function makeResult(rows: number, total: number) {
  return {
    logs: Array.from({ length: rows }, (_, i) => ({ id: `log-${i}` })) as ActivityLogEntry[],
    total,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.listActivityLogs.mockResolvedValue(makeResult(2, 2));
});

describe("ActivityExplorer", () => {
  it("shows the result range once a page has loaded", async () => {
    render(<ActivityExplorer />);
    expect(await screen.findByText("Showing 1–2 of 2 events")).toBeInTheDocument();
    expect(screen.getByText("rows:2")).toBeInTheDocument();
  });

  it("shows the empty message when nothing matches", async () => {
    apiMock.listActivityLogs.mockResolvedValue(makeResult(0, 0));
    render(<ActivityExplorer />);
    expect(await screen.findByText("No events")).toBeInTheDocument();
  });

  it("shows the error page instead of 'No events' when loading fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    apiMock.listActivityLogs.mockRejectedValue(new Error("Bloom can't reach its server"));

    render(
      <TestErrorBoundary>
        <ActivityExplorer />
      </TestErrorBoundary>
    );

    expect(await screen.findByText("Caught: Bloom can't reach its server")).toBeInTheDocument();
    expect(screen.queryByText("No events")).not.toBeInTheDocument();
    vi.mocked(console.error).mockRestore();
  });

  it("refetches with the group filter and resets to page one", async () => {
    render(<ActivityExplorer />);
    await screen.findByText("Showing 1–2 of 2 events");

    fireEvent.click(screen.getByRole("button", { name: "set-group" }));

    await waitFor(() =>
      expect(apiMock.listActivityLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ group: "BUDGET", offset: 0 })
      )
    );
  });

  it("refetches with the action filter and resets to page one", async () => {
    render(<ActivityExplorer />);
    await screen.findByText("Showing 1–2 of 2 events");

    fireEvent.click(screen.getByRole("button", { name: "set-action" }));

    await waitFor(() =>
      expect(apiMock.listActivityLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: "DELETED", offset: 0 })
      )
    );
  });

  it("filters from the start of the viewer's own day", async () => {
    render(<ActivityExplorer />);
    await screen.findByText("Showing 1–2 of 2 events");

    fireEvent.click(screen.getByRole("button", { name: "set-from" }));

    await waitFor(() =>
      expect(apiMock.listActivityLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ start: new Date(2026, 2, 10).toISOString(), end: undefined })
      )
    );
  });

  it("filters up to the end of the viewer's own day", async () => {
    render(<ActivityExplorer />);
    await screen.findByText("Showing 1–2 of 2 events");

    fireEvent.click(screen.getByRole("button", { name: "set-to" }));

    await waitFor(() =>
      expect(apiMock.listActivityLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ start: undefined, end: new Date(2026, 2, 13).toISOString() })
      )
    );
  });

  it("paginates to the next page", async () => {
    apiMock.listActivityLogs.mockResolvedValue(makeResult(25, 60));
    render(<ActivityExplorer />);
    expect(await screen.findByText("Page 1 of 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() =>
      expect(apiMock.listActivityLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ offset: 25 })
      )
    );
  });

  it("refetches the current page when refresh is clicked, without changing filters", async () => {
    render(<ActivityExplorer />);
    await screen.findByText("Showing 1–2 of 2 events");
    apiMock.listActivityLogs.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "refresh" }));

    await waitFor(() => expect(apiMock.listActivityLogs).toHaveBeenCalledTimes(1));
    expect(apiMock.listActivityLogs).toHaveBeenCalledWith(
      expect.objectContaining({ group: undefined, action: undefined, offset: 0 })
    );
  });

  it("clears filters back to the default query", async () => {
    apiMock.listActivityLogs.mockResolvedValue(makeResult(25, 60));
    render(<ActivityExplorer />);
    await screen.findByText("Page 1 of 3");

    fireEvent.click(screen.getByRole("button", { name: "set-group" }));
    await waitFor(() =>
      expect(apiMock.listActivityLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ group: "BUDGET" })
      )
    );

    fireEvent.click(screen.getByRole("button", { name: "clear-filters" }));

    await waitFor(() =>
      expect(apiMock.listActivityLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({
          group: undefined,
          action: undefined,
          search: undefined,
          offset: 0,
        })
      )
    );
  });
});
