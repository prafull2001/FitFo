import { describe, expect, it } from "vitest";
import { normalizeViewParam, viewToSearchParam, type DashboardView } from "./viewKeys";

describe("viewKeys", () => {
  it("maps legacy and new query params to DashboardView", () => {
    expect(normalizeViewParam("overview")).toBe("today");
    expect(normalizeViewParam("today")).toBe("today");
    expect(normalizeViewParam("messages")).toBe("inbox");
    expect(normalizeViewParam("inbox")).toBe("inbox");
    expect(normalizeViewParam("programs")).toBe("plans");
    expect(normalizeViewParam("plans")).toBe("plans");
    expect(normalizeViewParam("settings")).toBe("profile");
    expect(normalizeViewParam("profile")).toBe("profile");
    expect(normalizeViewParam("clients")).toBe("clients");
    expect(normalizeViewParam("bogus")).toBeNull();
    expect(normalizeViewParam(null)).toBeNull();
  });

  it("serializes canonical keys for the URL", () => {
    const views: DashboardView[] = [
      "today",
      "inbox",
      "clients",
      "plans",
      "calls",
      "brain",
      "growth",
      "materials",
      "profile",
    ];
    expect(normalizeViewParam("materials")).toBe("materials");
    expect(normalizeViewParam("marketing")).toBe("materials");
    for (const v of views) {
      expect(viewToSearchParam(v)).toBe(v);
    }
  });
});
