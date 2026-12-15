import { parseLocalDate } from "@/lib/date-range";

/**
 * Formats a "YYYY-MM-DD" day as a compact "Mon D" label. The day is read as the viewer's own date,
 * because reading it as UTC midnight would show the day before anywhere west of UTC.
 */
export function formatDayLabel(day: string): string {
  return new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric" }).format(
    parseLocalDate(day)
  );
}
