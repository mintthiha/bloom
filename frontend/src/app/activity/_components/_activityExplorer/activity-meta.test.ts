import { describe, expect, it } from "vitest";
import { activityMeta, ACTIVITY_GROUP_OPTIONS, ACTIVITY_META } from "./activity-meta";

describe("activityMeta", () => {
  it("returns the configured metadata for a known activity type", () => {
    expect(activityMeta("ACCOUNT_CREATED")).toEqual(ACTIVITY_META.ACCOUNT_CREATED);
  });

  it.each(["CATEGORY_CREATED", "CATEGORY_UPDATED", "CATEGORY_DELETED"])(
    "describes %s in words",
    (type) => {
      expect(activityMeta(type).label).toMatch(/^Category (created|updated|deleted)$/);
    }
  );

  it("offers category changes as a filter", () => {
    expect(ACTIVITY_GROUP_OPTIONS).toContainEqual({ value: "CATEGORY", label: "Categories" });
  });

  it("falls back to a generic entry that echoes the raw type for an unknown type", () => {
    expect(activityMeta("SOMETHING_NEW")).toEqual({
      label: "SOMETHING_NEW",
      color: "var(--text-secondary)",
      icon: "•",
    });
  });
});
