import { describe, expect, it } from "vitest";

import { buildNavSections } from "./navConfig";

function build(brainEnabled: boolean) {
  return buildNavSections({
    unreadMessages: 4,
    clientsAtRisk: 2,
    plansNeedingReview: 3,
    missingDailyLogs: 5,
    brainEnabled,
  });
}

describe("buildNavSections", () => {
  it("presents the four coach workspaces in a stable order", () => {
    const sections = build(true);
    expect(sections.map((section) => section.id)).toEqual([
      "hub",
      "coaching",
      "business",
      "settings",
    ]);
    expect(sections.map((section) => section.defaultView)).toEqual([
      "today",
      "inbox",
      "growth",
      "profile",
    ]);
  });

  it("keeps nested and legacy routes highlighted under their visible leaf", () => {
    const sections = build(true);
    const coaching = sections.find((section) => section.id === "coaching");
    const clients = coaching?.items.find((item) => item.key === "clients");
    expect(clients?.matchViews).toEqual(["checkins", "plans"]);

    const business = sections.find((section) => section.id === "business");
    const growth = business?.items.find((item) => item.key === "growth");
    expect(growth?.matchViews).toEqual(["webinars"]);

    const settings = sections.find((section) => section.id === "settings");
    const profile = settings?.items.find((item) => item.key === "profile");
    const landing = settings?.items.find((item) => item.key === "landing");
    expect(profile?.matchViews).toEqual(["payouts"]);
    expect(landing?.label).toBe("Public page");
  });

  it("keeps every canonical route represented by a workspace or visible leaf", () => {
    const represented = new Set<string>();
    for (const section of build(true)) {
      represented.add(section.defaultView);
      for (const item of section.items) {
        represented.add(item.key);
        for (const matched of item.matchViews ?? []) represented.add(matched);
      }
    }

    expect([...represented].sort()).toEqual(
      [
        "brain",
        "calls",
        "checkins",
        "clients",
        "growth",
        "inbox",
        "landing",
        "materials",
        "payouts",
        "plans",
        "profile",
        "schedule",
        "today",
        "webinars",
      ].sort(),
    );
  });

  it("only shows Brain when the coach has access", () => {
    const withBrain = build(true).find((section) => section.id === "business");
    const withoutBrain = build(false).find((section) => section.id === "business");

    expect(withBrain?.items.map((item) => item.key)).toEqual([
      "brain",
      "growth",
      "materials",
    ]);
    expect(withoutBrain?.items.map((item) => item.key)).toEqual([
      "growth",
      "materials",
    ]);
  });
});
