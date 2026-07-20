import { describe, expect, it } from "vitest";
import {
  buildDashboardSearch,
  normalizeViewParam,
  readDashboardLocation,
  viewToSearchParam,
  type DashboardView,
} from "./viewKeys";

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
    expect(normalizeViewParam("checkins")).toBe("checkins");
    expect(normalizeViewParam("check-ins")).toBe("checkins");
    expect(normalizeViewParam("landing")).toBe("landing");
    expect(normalizeViewParam("landing-page")).toBe("landing");
    expect(normalizeViewParam("storefront")).toBe("landing");
    expect(normalizeViewParam("bogus")).toBeNull();
    expect(normalizeViewParam(null)).toBeNull();
  });

  it("serializes canonical keys for the URL", () => {
    const views: DashboardView[] = [
      "today",
      "inbox",
      "clients",
      "checkins",
      "plans",
      "calls",
      "brain",
      "growth",
      "materials",
      "profile",
      "landing",
    ];
    expect(normalizeViewParam("materials")).toBe("materials");
    expect(normalizeViewParam("marketing")).toBe("materials");
    for (const v of views) {
      expect(viewToSearchParam(v)).toBe(v);
    }
  });

  it("round-trips dashboard locations for browser history", () => {
    const qs = buildDashboardSearch({
      view: "clients",
      clientId: "c1",
      tab: "plan",
    });
    expect(qs).toBe("view=clients&client_id=c1&tab=plan");
    expect(readDashboardLocation(`?${qs}`)).toEqual({
      view: "clients",
      clientId: "c1",
      tab: "plan",
      reviewClientId: null,
    });

    const plansQs = buildDashboardSearch({
      view: "plans",
      reviewClientId: "c2",
    });
    expect(plansQs).toBe("view=plans&review_client_id=c2");
    expect(readDashboardLocation(`?${plansQs}`)).toEqual({
      view: "plans",
      clientId: null,
      tab: "overview",
      reviewClientId: "c2",
    });
  });
});
