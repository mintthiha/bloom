import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppNotification } from "@/lib/api";
import { NotificationItem } from "./NotificationItem";

const reviewReminder: AppNotification = {
  id: "n-1",
  kind: "MONTHLY_REVIEW",
  recurringTransactionId: null,
  title: "Your October review is ready",
  body: "A few minutes to see how the month went and set up the next one.",
  dueDate: null,
  linkHref: "/review?month=2026-10",
  status: "UNREAD",
  createdAt: "2026-11-01T00:00:00.000Z",
  readAt: null,
};

describe("NotificationItem", () => {
  it("shows the reminder to review last month and opens it on click", () => {
    const onActivate = vi.fn();
    render(
      <NotificationItem notification={reviewReminder} onActivate={onActivate} onDismiss={vi.fn()} />
    );

    expect(screen.getByText(/A few minutes to see how the month went/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Your October review is ready"));
    expect(onActivate).toHaveBeenCalledWith(reviewReminder);
  });
});
