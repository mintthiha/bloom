import { describe, expect, it } from "vitest";
import {
  hasRealCalendarDay,
  optionalString,
  parseOptionalCalendarDate,
  parseOptionalTimeZone,
  requireObject,
  requirePositiveNumber,
  requireString,
} from "./validation";

describe("validation sanitization", () => {
  it("normalizes whitespace and strips control characters for required strings", () => {
    const value = requireString("  Jane\t\n\u0000Doe  ", "firstName");

    expect(value).toBe("Jane Doe");
  });

  it("normalizes whitespace and strips control characters for optional strings", () => {
    const value = optionalString("  Main\u0000 \n Account  ", "nickname");

    expect(value).toBe("Main Account");
  });

  it("returns undefined for optional strings that become empty after sanitization", () => {
    const value = optionalString(" \u0000 \n ", "description");

    expect(value).toBeUndefined();
  });
});

describe("requireObject", () => {
  it("throws 400 for null", () => {
    expect(() => requireObject(null)).toThrow("Request body must be an object");
  });

  it("throws 400 for arrays (which are typeof object)", () => {
    expect(() => requireObject([])).toThrow("Request body must be an object");
  });

  it("throws 400 for primitive values", () => {
    expect(() => requireObject("string")).toThrow("Request body must be an object");
    expect(() => requireObject(42)).toThrow("Request body must be an object");
  });

  it("returns the object when valid", () => {
    const body = { key: "value" };
    expect(requireObject(body)).toBe(body);
  });

  it("uses the provided message in the error", () => {
    expect(() => requireObject(null, "Payload is required")).toThrow("Payload is required");
  });
});

describe("requireString — options", () => {
  it("throws 400 when the value is shorter than min", () => {
    expect(() => requireString("ab", "name", { min: 3 })).toThrow("at least 3 characters");
  });

  it("accepts a value exactly at the min boundary", () => {
    expect(requireString("abc", "name", { min: 3 })).toBe("abc");
  });

  it("throws 400 when the value exceeds max", () => {
    expect(() => requireString("toolong", "name", { max: 5 })).toThrow("at most 5 characters");
  });

  it("accepts a value exactly at the max boundary", () => {
    expect(requireString("exact", "name", { max: 5 })).toBe("exact");
  });

  it("throws 400 when the value does not match the pattern", () => {
    expect(() =>
      requireString("bad-value!", "code", {
        pattern: /^[a-z]+$/,
        patternMessage: "code must be lowercase letters only",
      })
    ).toThrow("code must be lowercase letters only");
  });

  it("falls back to a default pattern message when patternMessage is not provided", () => {
    expect(() => requireString("123", "slug", { pattern: /^[a-z]+$/ })).toThrow("slug is invalid");
  });

  it("accepts a value that matches the pattern", () => {
    expect(requireString("valid", "slug", { pattern: /^[a-z]+$/ })).toBe("valid");
  });
});

describe("optionalString — null / undefined inputs and max", () => {
  it("returns undefined when the value is null", () => {
    expect(optionalString(null, "nickname")).toBeUndefined();
  });

  it("returns undefined when the value is undefined", () => {
    expect(optionalString(undefined, "nickname")).toBeUndefined();
  });

  it("throws 400 when the value exceeds max", () => {
    expect(() => optionalString("toolong", "note", { max: 4 })).toThrow("at most 4 characters");
  });

  it("accepts a value within max", () => {
    expect(optionalString("ok", "note", { max: 10 })).toBe("ok");
  });
});

describe("requirePositiveNumber", () => {
  it("throws 400 for a non-number value", () => {
    expect(() => requirePositiveNumber("100", "amount")).toThrow("amount must be a number");
    expect(() => requirePositiveNumber(null, "amount")).toThrow("amount must be a number");
  });

  it("throws 400 for non-finite numbers", () => {
    expect(() => requirePositiveNumber(NaN, "amount")).toThrow("amount must be a number");
    expect(() => requirePositiveNumber(Infinity, "amount")).toThrow("amount must be a number");
  });

  it("throws 400 for zero", () => {
    expect(() => requirePositiveNumber(0, "amount")).toThrow("amount must be positive");
  });

  it("throws 400 for negative numbers", () => {
    expect(() => requirePositiveNumber(-1, "amount")).toThrow("amount must be positive");
  });

  it("returns the value when it is a positive finite number", () => {
    expect(requirePositiveNumber(0.01, "amount")).toBe(0.01);
    expect(requirePositiveNumber(1000, "amount")).toBe(1000);
  });

  it("throws 400 for a number too large to store as money", () => {
    expect(requirePositiveNumber(1_000_000_000_000, "amount")).toBe(1_000_000_000_000);
    expect(() => requirePositiveNumber(1_000_000_000_001, "amount")).toThrow(
      "amount must be at most 1,000,000,000,000"
    );
  });
});

describe("parseOptionalTimeZone", () => {
  it("returns undefined when there is no time zone", () => {
    expect(parseOptionalTimeZone(undefined)).toBeUndefined();
    expect(parseOptionalTimeZone("")).toBeUndefined();
  });

  it("returns a real IANA time zone unchanged", () => {
    expect(parseOptionalTimeZone("America/Toronto")).toBe("America/Toronto");
  });

  it.each([["Mars/Olympus"], [42], ["x".repeat(65)]])("throws 400 for %s", (value) => {
    expect(() => parseOptionalTimeZone(value)).toThrow("timeZone must be a valid IANA time zone");
  });
});

describe("hasRealCalendarDay", () => {
  it.each(["2026-01-15", "2028-02-29", "2026-01-15T23:30:00-05:00", "01/15/2026"])(
    "accepts %s",
    (value) => {
      expect(hasRealCalendarDay(value)).toBe(true);
    }
  );

  it.each(["2026-02-31", "2027-02-29", "2026-04-31T10:00:00Z", "2026-00-10"])(
    "rejects %s, whose day is not on the calendar",
    (value) => {
      expect(hasRealCalendarDay(value)).toBe(false);
    }
  );
});

describe("parseOptionalCalendarDate", () => {
  it("returns null when there is no date", () => {
    expect(parseOptionalCalendarDate(undefined, "date")).toBeNull();
    expect(parseOptionalCalendarDate(null, "date")).toBeNull();
    expect(parseOptionalCalendarDate("", "date")).toBeNull();
  });

  it("returns a real date unchanged", () => {
    expect(parseOptionalCalendarDate("2028-02-29", "date")).toBe("2028-02-29");
  });

  it("throws 400 for anything not written as YYYY-MM-DD", () => {
    expect(() => parseOptionalCalendarDate("15/01/2026", "date")).toThrow(
      "date must be a YYYY-MM-DD string"
    );
    expect(() => parseOptionalCalendarDate(20260115, "date")).toThrow(
      "date must be a YYYY-MM-DD string"
    );
  });

  it.each(["2026-13-45", "2026-02-31", "2027-02-29", "2026-00-10"])(
    "throws 400 for %s, which is not on the calendar",
    (value) => {
      expect(() => parseOptionalCalendarDate(value, "date")).toThrow("date must be a real date");
    }
  );
});
