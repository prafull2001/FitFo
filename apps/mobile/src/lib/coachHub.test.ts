import { describe, expect, it } from "vitest";

import {
  checkInBadgeLabel,
  hasCoachingPlanEntitlement,
  isCoachingTabMember,
  liveBadgeLabel,
  planCardState,
  planProgressSummary,
  resolveActiveCommunity,
  resolveCoachingTier,
  resolveHubEntitlements,
  resolveOutreachCoach,
  resolveOutreachCoaches,
  shouldOpenDmInCommunityInbox,
} from "./coachHub";
import type { CoachingHubResponse } from "./api";
import type { CoachingProgram } from "../types";

const program = (weeks: number, workoutsPerWeek: number): CoachingProgram => ({
  id: "p1",
  name: "Push / Pull / Legs",
  status: "active",
  weeks: Array.from({ length: weeks }, (_, w) => ({
    week: w + 1,
    workouts: Array.from({ length: workoutsPerWeek }, (_, d) => ({
      day: d + 1,
      name: `Day ${d + 1}`,
      exercises: [{ name: "Squat" }],
    })),
  })),
});

function hubWithTier(
  tier: "low_tier" | "high_tier" | null,
  offerTier: "low_tier" | "high_tier" | null = null,
): CoachingHubResponse {
  return {
    activeEntitlements: [
      {
        id: "ent-tier",
        tier,
        coach: {
          id: "coach-tier",
          name: "Coach",
          handle: "coach",
          avatarUrl: null,
        },
        offer: {
          id: "offer-tier",
          title: "Coaching",
          tier: offerTier,
        },
        checkIn: {
          submittedThisWeek: false,
          dueAt: null,
          nextOpensAt: null,
          lastSubmittedAt: null,
          daysLeft: null,
        },
        communityRoom: {},
        directRoom: {},
        live: { status: "none" },
      },
    ],
  };
}

describe("resolveCoachingTier", () => {
  it("routes the $30 grant to the separate low-tier questionnaire", () => {
    expect(resolveCoachingTier(hubWithTier("low_tier", "high_tier"))).toBe(
      "low_tier",
    );
  });

  it("keeps $100 and legacy plans on the detailed coaching intake", () => {
    expect(resolveCoachingTier(hubWithTier("high_tier", "low_tier"))).toBe(
      "high_tier",
    );
    expect(resolveCoachingTier(hubWithTier(null, "high_tier"))).toBe(
      "high_tier",
    );
    expect(resolveCoachingTier({ activeEntitlements: [] })).toBe("high_tier");
  });
});

describe("checkInBadgeLabel", () => {
  it("shows Submitted when this week is done", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: true, daysLeft: 3 })).toBe("Submitted");
  });

  it("shows Due today or tomorrow near the deadline", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 0 })).toBe("Due today");
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 1 })).toBe("Due tomorrow");
  });

  it("counts down the remaining days", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 4 })).toBe("Due in 4 days");
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 2 })).toBe("Due in 2 days");
  });

  it("falls back gracefully without a count", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: null })).toBe("Due this week");
    expect(
      checkInBadgeLabel({ submittedThisWeek: false, daysLeft: null, intervalDays: 2 }),
    ).toBe("Due soon");
  });
});

describe("liveBadgeLabel", () => {
  it("maps each live state", () => {
    expect(liveBadgeLabel({ status: "none" })).toBe("No live scheduled");
    expect(liveBadgeLabel({ status: "live" })).toBe("Live now");
    expect(liveBadgeLabel({ status: "replay" })).toBe("Replay available");
  });

  it("formats the next scheduled time with a Next: prefix", () => {
    const label = liveBadgeLabel({
      status: "scheduled",
      scheduledStartAt: "2026-07-02T20:00:00Z",
    });
    expect(label.startsWith("Next:")).toBe(true);
  });
});

describe("planProgressSummary", () => {
  it("returns null without a program with weeks", () => {
    expect(planProgressSummary(null, 1, [])).toBeNull();
    expect(planProgressSummary({ id: "p", name: "n", status: "active", weeks: [] }, 1, [])).toBeNull();
  });

  it("reports the current week within the program length", () => {
    const summary = planProgressSummary(program(10, 4), 3, []);
    expect(summary).toMatchObject({ weekNumber: 3, totalWeeks: 10, sessionsThisWeek: 4 });
  });

  it("clamps the week number into range", () => {
    expect(planProgressSummary(program(10, 4), 99, [])?.weekNumber).toBe(10);
    expect(planProgressSummary(program(10, 4), 0, [])?.weekNumber).toBe(1);
  });

  it("counts completed sessions matched by day into a percentage", () => {
    const summary = planProgressSummary(program(10, 4), 3, [
      { day: 1, completed_at: "2026-06-22T10:00:00Z" },
      { day: 2, completed_at: "2026-06-23T10:00:00Z" },
      { day: 3, completed_at: "2026-06-24T10:00:00Z" },
      { day: 5, completed_at: "2026-06-25T10:00:00Z" }, // not a session day — ignored
      { day: 4, completed_at: null }, // not completed — ignored
    ]);
    expect(summary).toMatchObject({ sessionsDoneThisWeek: 3, progressPct: 75 });
  });
});

describe("planCardState", () => {
  it("is none with no plan and no program", () => {
    expect(planCardState(null, null, null)).toEqual({ kind: "none" });
  });

  it("is building while the delivery is queued or generating without a program", () => {
    expect(
      planCardState({ status: "queued", kind: "initial", deliver_at: "2026-06-25T18:00:00Z" }, null, null),
    ).toEqual({ kind: "building", revision: false, expectedAt: "2026-06-25T18:00:00Z" });
    expect(planCardState({ status: "generating", kind: "revision" }, null, null)).toMatchObject({
      kind: "building",
      revision: true,
    });
  });

  it("is building without a timer while pending coach review", () => {
    expect(
      planCardState({ status: "pending_review", kind: "revision", deliver_at: "2026-06-25T18:00:00Z" }, null, null),
    ).toEqual({ kind: "building", revision: true, expectedAt: "2026-06-25T18:00:00Z" });
  });

  it("is building during intake even if a stale program row exists", () => {
    expect(
      planCardState({ status: "queued", kind: "initial" }, program(10, 4), 3, []),
    ).toMatchObject({ kind: "building", revision: false });
    expect(
      planCardState({ status: "generating", kind: "initial" }, program(10, 4), 3, []),
    ).toMatchObject({ kind: "building" });
    expect(
      planCardState({ status: "pending_review", kind: "initial" }, program(10, 4), 3, []),
    ).toMatchObject({ kind: "building" });
  });

  it("stays ready during a revision while change_pending is true", () => {
    expect(
      planCardState(
        { status: "pending_review", kind: "revision", change_pending: true },
        program(10, 4),
        3,
        [],
      ),
    ).toMatchObject({ kind: "ready", nutritionReady: false });
  });

  it("is building when delivery is ready but nothing is trainable yet", () => {
    const shell: CoachingProgram = {
      id: "p1",
      name: "Starter",
      status: "active",
      weeks: [{ label: "Week 0", status: "locked", workouts: [] }],
    };
    expect(planCardState({ status: "ready" }, null, null)).toMatchObject({
      kind: "building",
      revision: false,
    });
    expect(planCardState({ status: "ready" }, shell, 1)).toMatchObject({ kind: "building" });
  });

  it("is ready with program progress once delivered", () => {
    const state = planCardState({ status: "ready" }, program(10, 4), 3, []);
    expect(state).toMatchObject({ kind: "ready", nutritionReady: false });
    expect(state.kind === "ready" && state.progress?.weekNumber).toBe(3);
  });

  it("falls back to the program when delivery failed", () => {
    expect(planCardState({ status: "failed" }, program(8, 3), 1)).toMatchObject({ kind: "ready" });
    expect(planCardState({ status: "failed" }, null, null)).toEqual({ kind: "failed" });
  });

  it("is ready from a program alone with no delivery record", () => {
    expect(planCardState(null, program(6, 3), 2)).toMatchObject({ kind: "ready", nutritionReady: false });
  });
});

describe("resolveHubEntitlements", () => {
  it("returns active entitlements when present", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [
        {
          id: "ent-1",
          coach: { id: "coach-1", name: "Rohan", handle: "rohan", avatarUrl: null },
          offer: null,
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: {},
          live: { status: "none" },
        },
      ],
    };
    expect(resolveHubEntitlements(hub)).toHaveLength(1);
    expect(resolveHubEntitlements(hub)[0]?.id).toBe("ent-1");
  });

  it("synthesizes entitlements from communities when active list is empty", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [],
      communities: [
        {
          id: "comm-1",
          name: "Jacob & Nuno",
          coachId: "coach-1",
          coach: { id: "coach-1", name: "Jacob", handle: "jacob", avatarUrl: null },
        },
      ],
    };
    const resolved = resolveHubEntitlements(hub);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.id).toBe("community:comm-1");
    expect(resolved[0]?.coach.id).toBe("coach-1");
  });
});

describe("isCoachingTabMember", () => {
  it("is false for community-only hub access", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [],
      communities: [
        {
          id: "comm-1",
          name: "Jacob & Nuno",
          coachId: "coach-1",
          coach: { id: "coach-1", name: "Jacob", handle: "jacob", avatarUrl: null },
        },
      ],
    };
    expect(
      isCoachingTabMember({ linked: true }, hub, { hubLoading: false }),
    ).toBe(false);
  });

  it("is false for phantom linked state with an empty loaded hub", () => {
    expect(
      isCoachingTabMember({ linked: true }, { activeEntitlements: [] }, { hubLoading: false }),
    ).toBe(false);
  });

  it("is true for paid coaching entitlements", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [
        {
          id: "ent-1",
          coach: { id: "coach-1", name: "Jacob", handle: "jacob", avatarUrl: null },
          offer: { id: "offer-1", title: "Coaching" },
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: {},
          live: { status: "none" },
        },
      ],
    };
    expect(isCoachingTabMember({ linked: false }, hub)).toBe(true);
  });

  it("keeps the member shell while hub is still loading after redeem", () => {
    expect(
      isCoachingTabMember({ linked: true }, null, { hubLoading: true }),
    ).toBe(true);
  });
});

describe("hasCoachingPlanEntitlement", () => {
  it("is false for community-only hub access", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [
        {
          id: "community:comm-1",
          coach: { id: "coach-1", name: "Jacob", handle: "jacob", avatarUrl: null },
          offer: null,
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: {},
          live: { status: "none" },
        },
      ],
      communities: [
        {
          id: "comm-1",
          name: "Jacob & Nuno",
          coachId: "coach-1",
          coach: { id: "coach-1", name: "Jacob", handle: "jacob", avatarUrl: null },
        },
      ],
    };
    expect(hasCoachingPlanEntitlement(hub)).toBe(false);
  });

  it("is false for outreach-only inbound DM access", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [
        {
          id: "outreach:client-1",
          coach: { id: "coach-1", name: "Jacob", handle: "jacob", avatarUrl: null },
          offer: null,
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: { id: "room-1" },
          live: { status: "none" },
        },
      ],
      communities: [],
    };
    expect(hasCoachingPlanEntitlement(hub)).toBe(false);
    expect(isCoachingTabMember({ linked: true }, hub, { hubLoading: false })).toBe(
      false,
    );
    expect(resolveOutreachCoach(hub)?.id).toBe("coach-1");
    expect(resolveOutreachCoaches(hub).map((coach) => coach.id)).toEqual([
      "coach-1",
    ]);
  });

  it("lists every distinct outreach coach for the Messages inbox", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [
        {
          id: "outreach:client-1",
          coach: {
            id: "coach-1",
            name: "Jesse",
            handle: "jesse",
            avatarUrl: null,
          },
          offer: null,
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: { id: "room-1" },
          live: { status: "none" },
        },
        {
          id: "outreach:client-2",
          coach: {
            id: "coach-2",
            name: "Alex",
            handle: "alex",
            avatarUrl: null,
          },
          offer: null,
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: { id: "room-2" },
          live: { status: "none" },
        },
        {
          id: "outreach:client-1-dup",
          coach: {
            id: "coach-1",
            name: "Jesse",
            handle: "jesse",
            avatarUrl: null,
          },
          offer: null,
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: { id: "room-1b" },
          live: { status: "none" },
        },
      ],
      communities: [],
    };
    expect(resolveOutreachCoaches(hub).map((coach) => coach.id)).toEqual([
      "coach-1",
      "coach-2",
    ]);
  });

  it("is true when a paid coaching entitlement exists", () => {
    const hub: CoachingHubResponse = {
      activeEntitlements: [
        {
          id: "ent-1",
          coach: { id: "coach-1", name: "Jacob", handle: "jacob", avatarUrl: null },
          offer: { id: "offer-1", title: "Coaching" },
          checkIn: {
            submittedThisWeek: false,
            dueAt: null,
            nextOpensAt: null,
            lastSubmittedAt: null,
            daysLeft: null,
          },
          communityRoom: {},
          directRoom: {},
          live: { status: "none" },
        },
      ],
    };
    expect(hasCoachingPlanEntitlement(hub)).toBe(true);
  });
});

describe("shouldOpenDmInCommunityInbox", () => {
  const planAndOutreach: CoachingHubResponse = {
    activeEntitlements: [
      {
        id: "ent-gabe",
        coach: { id: "gabe", name: "Gabe", handle: "gabe", avatarUrl: null },
        offer: { id: "offer-1", title: "Coaching" },
        checkIn: {
          submittedThisWeek: false,
          dueAt: null,
          nextOpensAt: null,
          lastSubmittedAt: null,
          daysLeft: null,
        },
        communityRoom: {},
        directRoom: {},
        live: { status: "none" },
      },
      {
        id: "outreach:jesse",
        coach: { id: "jesse", name: "Jesse", handle: "jesse", avatarUrl: null },
        offer: null,
        checkIn: {
          submittedThisWeek: false,
          dueAt: null,
          nextOpensAt: null,
          lastSubmittedAt: null,
          daysLeft: null,
        },
        communityRoom: {},
        directRoom: { id: "room-j" },
        live: { status: "none" },
      },
    ],
    communities: [],
  };

  it("keeps plan-coach DMs in the Coaching tab", () => {
    expect(shouldOpenDmInCommunityInbox(planAndOutreach, "gabe")).toBe(false);
  });

  it("routes outreach DMs to Community Messages even with a paid plan", () => {
    expect(shouldOpenDmInCommunityInbox(planAndOutreach, "jesse")).toBe(true);
  });

  it("routes unknown coaches to Community when the member already has a plan", () => {
    expect(shouldOpenDmInCommunityInbox(planAndOutreach, "stranger")).toBe(true);
  });
});

describe("resolveActiveCommunity", () => {
  it("matches synthetic community entitlements by id", () => {
    const communities = [
      {
        id: "comm-1",
        name: "Jacob & Nuno",
        coachId: "coach-nuno",
        coach: { id: "coach-nuno", name: "Nuno", handle: "nuno", avatarUrl: null },
      },
    ];
    const active = {
      id: "community:comm-1",
      coach: { id: "coach-jacob", name: "Jacob", handle: "jacob", avatarUrl: null },
      offer: null,
      checkIn: {
        submittedThisWeek: false,
        dueAt: null,
        nextOpensAt: null,
        lastSubmittedAt: null,
        daysLeft: null,
      },
      communityRoom: {},
      directRoom: {},
      live: { status: "none" as const },
    };

    expect(resolveActiveCommunity(active, communities)?.id).toBe("comm-1");
  });

  it("falls back to the sole community when coach ids differ", () => {
    const communities = [
      {
        id: "comm-1",
        name: "Jacob & Nuno",
        coachId: "coach-nuno",
        coach: { id: "coach-nuno", name: "Nuno", handle: "nuno", avatarUrl: null },
      },
    ];
    const active = {
      id: "ent-1",
      coach: { id: "coach-jacob", name: "Jacob", handle: "jacob", avatarUrl: null },
      offer: null,
      checkIn: {
        submittedThisWeek: false,
        dueAt: null,
        nextOpensAt: null,
        lastSubmittedAt: null,
        daysLeft: null,
      },
      communityRoom: {},
      directRoom: {},
      live: { status: "none" as const },
    };

    expect(resolveActiveCommunity(active, communities)?.id).toBe("comm-1");
  });
});
