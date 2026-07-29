import { describe, expect, it } from "vitest";
import {
  buildDashboardSearch,
  intentForView,
  normalizeViewParam,
  readDashboardLocation,
  viewToSearchParam,
  type DashboardView,
} from "./viewKeys";

describe("viewKeys", () => {
  it("maps legacy and new query params to DashboardView", () => {
    expect(normalizeViewParam("overview")).toBe("today");
    expect(normalizeViewParam("today")).toBe("today");
    expect(normalizeViewParam("hub")).toBe("today");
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
      "webinars",
      "brain",
      "growth",
      "materials",
      "payouts",
      "profile",
      "landing",
    ];
    expect(normalizeViewParam("materials")).toBe("materials");
    expect(normalizeViewParam("marketing")).toBe("materials");
    for (const v of views) {
      expect(viewToSearchParam(v)).toBe(v);
    }
  });

  it("groups every canonical view into a presentation-only workspace", () => {
    expect(intentForView("today")).toBe("hub");
    for (const view of ["inbox", "clients", "checkins", "plans", "calls"] as const) {
      expect(intentForView(view)).toBe("coaching");
    }
    for (const view of ["webinars", "brain", "growth", "materials"] as const) {
      expect(intentForView(view)).toBe("business");
    }
    for (const view of ["payouts", "profile", "landing"] as const) {
      expect(intentForView(view)).toBe("settings");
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
      section: null,
      stripe: null,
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
      section: null,
      stripe: null,
    });
  });

  it("preserves Profile Stripe return state when normalizing the URL", () => {
    const qs = buildDashboardSearch({
      view: "profile",
      section: "payouts",
      stripe: "refresh",
    });
    expect(qs).toBe("view=profile&section=payouts&stripe=refresh");
    expect(readDashboardLocation(`?${qs}`)).toMatchObject({
      view: "profile",
      section: "payouts",
      stripe: "refresh",
    });
  });
});
