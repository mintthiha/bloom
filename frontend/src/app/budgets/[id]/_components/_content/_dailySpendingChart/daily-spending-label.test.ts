import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDayLabel } from "./daily-spending-label";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("formatDayLabel", () => {
  it.each(["America/Toronto", "UTC", "Pacific/Kiritimati"])(
    "shows the day as it is, wherever the viewer is (%s)",
    (timeZone) => {
      vi.stubEnv("TZ", timeZone);
      expect(formatDayLabel("2026-10-15")).toBe("Oct 15");
    }
  );
});
