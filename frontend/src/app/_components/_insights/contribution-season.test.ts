import { describe, expect, it } from "vitest";
import type { Account, Profile } from "@/lib/api";
import {
  buildContributionSeasonNudges,
  getRrspDeadline,
  type ContributionSeasonInput,
} from "./contribution-season";

/** Builds an account of the given type; only the type matters to these nudges. */
function makeAccount(accountType: Account["accountType"]): Account {
  return { id: accountType.toLowerCase(), accountType, balance: 0 } as Account;
}

/** Builds a profile with no registered-account details unless overridden. */
function makeProfile(overrides: Partial<Profile>): Profile {
  return {
    tfsaBirthYear: null,
    tfsaRoomUsedElsewhere: null,
    rrspContributionRoom: null,
    ...overrides,
  } as Profile;
}

/** Nudges for the given local date, with no accounts or profile unless overridden. */
function nudgesOn(date: Date, overrides: Partial<ContributionSeasonInput> = {}) {
  return buildContributionSeasonNudges({ accounts: [], profile: null, now: date, ...overrides });
}

describe("getRrspDeadline", () => {
  it("is Mar 1 in a regular year when that's a weekday", () => {
    expect(getRrspDeadline(2027)).toEqual(new Date(2027, 2, 1));
  });

  it("is Feb 29 in a leap year (the 60th day)", () => {
    expect(getRrspDeadline(2028)).toEqual(new Date(2028, 1, 29));
  });

  it("moves a Saturday deadline to Monday", () => {
    // Mar 1, 2025 was a Saturday; the CRA deadline was Mar 3.
    expect(getRrspDeadline(2025)).toEqual(new Date(2025, 2, 3));
  });

  it("moves a Sunday deadline to Monday", () => {
    // Mar 1, 2026 was a Sunday; the CRA deadline was Mar 2.
    expect(getRrspDeadline(2026)).toEqual(new Date(2026, 2, 2));
  });
});

describe("buildContributionSeasonNudges — TFSA new room", () => {
  it("previews next year's room in December for a TFSA holder", () => {
    const [nudge] = nudgesOn(new Date(2026, 11, 1), { accounts: [makeAccount("TFSA")] });

    expect(nudge).toMatchObject({
      id: "tfsa-new-room",
      severity: "info",
      message: "Your TFSA gets $7,500 of new room on Jan 1",
    });
    expect(nudge.detail).toContain("anything you withdrew this year is added back");
  });

  it("says the room is open in January", () => {
    const [nudge] = nudgesOn(new Date(2027, 0, 15), { accounts: [makeAccount("TFSA")] });

    expect(nudge.message).toBe("Your TFSA has $7,500 of new room for 2027");
  });

  it("is gone by February", () => {
    expect(nudgesOn(new Date(2027, 1, 1), { accounts: [makeAccount("TFSA")] })).toEqual([]);
  });

  it("shows to someone with a birth year on file even without a TFSA yet", () => {
    const nudges = nudgesOn(new Date(2026, 11, 10), {
      profile: makeProfile({ tfsaBirthYear: 1995 }),
    });

    expect(nudges.map((nudge) => nudge.id)).toEqual(["tfsa-new-room"]);
  });

  it("shows to someone who turns 18 next year, since that's when their first room arrives", () => {
    const nudges = nudgesOn(new Date(2026, 11, 10), {
      profile: makeProfile({ tfsaBirthYear: 2009 }),
    });

    expect(nudges).toHaveLength(1);
  });

  it("stays hidden for someone still too young to have room next year", () => {
    expect(
      nudgesOn(new Date(2026, 11, 10), { profile: makeProfile({ tfsaBirthYear: 2010 }) })
    ).toEqual([]);
  });

  it("leaves the amount out when next year's limit isn't on record yet", () => {
    const [nudge] = nudgesOn(new Date(2027, 11, 1), { accounts: [makeAccount("TFSA")] });

    expect(nudge.message).toBe("Your TFSA gets new room on Jan 1");
  });

  it("is hidden outside December and January", () => {
    expect(nudgesOn(new Date(2026, 10, 30), { accounts: [makeAccount("TFSA")] })).toEqual([]);
  });
});

describe("buildContributionSeasonNudges — FHSA year-end", () => {
  it("reminds an FHSA holder in December, with days left", () => {
    const nudges = nudgesOn(new Date(2026, 11, 1), { accounts: [makeAccount("FHSA")] });

    expect(nudges).toHaveLength(1);
    expect(nudges[0]).toMatchObject({
      id: "fhsa-year-end",
      severity: "info",
      message: "FHSA contributions count for 2026 until Dec 31",
    });
    expect(nudges[0].detail).toContain("30 days left");
    expect(nudges[0].detail).toContain("no grace period");
    expect(nudges[0].detail).toContain("up to $8,000 of unused room carries forward");
  });

  it("turns into a warning in the last week", () => {
    const [nudge] = nudgesOn(new Date(2026, 11, 24), { accounts: [makeAccount("FHSA")] });

    expect(nudge.severity).toBe("warning");
    expect(nudge.detail).toContain("7 days left");
  });

  it("stays a reminder 8 days out", () => {
    const [nudge] = nudgesOn(new Date(2026, 11, 23), { accounts: [makeAccount("FHSA")] });

    expect(nudge.severity).toBe("info");
  });

  it("says it's the last day on Dec 31", () => {
    const [nudge] = nudgesOn(new Date(2026, 11, 31, 18, 0), { accounts: [makeAccount("FHSA")] });

    expect(nudge.detail).toMatch(/^Last day\./);
  });

  it("is hidden outside December and for people without an FHSA", () => {
    expect(nudgesOn(new Date(2026, 10, 30), { accounts: [makeAccount("FHSA")] })).toEqual([]);
    expect(nudgesOn(new Date(2026, 11, 1), { accounts: [makeAccount("CHEQUING")] })).toEqual([]);
  });
});

describe("buildContributionSeasonNudges — RRSP deadline", () => {
  it("counts down to the deadline for last year's taxes from January", () => {
    const [nudge] = nudgesOn(new Date(2027, 0, 5), { accounts: [makeAccount("RRSP")] });

    expect(nudge).toMatchObject({
      id: "rrsp-deadline",
      severity: "info",
      message: "Contribute to your RRSP by Mar 1 to deduct it on your 2026 taxes",
    });
    expect(nudge.detail).toContain("55 days left");
    expect(nudge.detail).toContain("latest CRA Notice of Assessment");
  });

  it("quotes the deduction limit on file", () => {
    const [nudge] = nudgesOn(new Date(2027, 0, 5), {
      accounts: [makeAccount("RRSP")],
      profile: makeProfile({ rrspContributionRoom: 12000 }),
    });

    expect(nudge.detail).toContain("Your deduction limit on file is $12,000");
  });

  it("shows to someone with a deduction limit on file but no RRSP in Bloom yet", () => {
    const nudges = nudgesOn(new Date(2027, 0, 5), {
      profile: makeProfile({ rrspContributionRoom: 12000 }),
    });

    expect(nudges.map((nudge) => nudge.id)).toEqual(["rrsp-deadline"]);
  });

  it("turns into a warning in the last two weeks", () => {
    const [nudge] = nudgesOn(new Date(2027, 1, 15), { accounts: [makeAccount("RRSP")] });

    expect(nudge.severity).toBe("warning");
    expect(nudge.detail).toContain("14 days left");
  });

  it("says it's the last day on the deadline and disappears the day after", () => {
    expect(nudgesOn(new Date(2027, 2, 1), { accounts: [makeAccount("RRSP")] })[0].detail).toMatch(
      /^Last day\./
    );
    expect(nudgesOn(new Date(2027, 2, 2), { accounts: [makeAccount("RRSP")] })).toEqual([]);
  });

  it("is hidden in December, when the deadline is months away", () => {
    expect(nudgesOn(new Date(2026, 11, 1), { accounts: [makeAccount("RRSP")] })).toEqual([]);
  });
});

describe("buildContributionSeasonNudges — ordering", () => {
  it("puts the sooner deadline first in December (FHSA before the TFSA preview)", () => {
    const nudges = nudgesOn(new Date(2026, 11, 1), {
      accounts: [makeAccount("TFSA"), makeAccount("FHSA")],
    });

    expect(nudges.map((nudge) => nudge.id)).toEqual(["fhsa-year-end", "tfsa-new-room"]);
  });

  it("puts the RRSP deadline ahead of the open TFSA room in January", () => {
    const nudges = nudgesOn(new Date(2027, 0, 5), {
      accounts: [makeAccount("TFSA"), makeAccount("RRSP")],
    });

    expect(nudges.map((nudge) => nudge.id)).toEqual(["rrsp-deadline", "tfsa-new-room"]);
  });
});
