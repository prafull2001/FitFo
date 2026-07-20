import { describe, expect, it } from "vitest";

import type { CohortClient } from "@/lib/coachingApi";

import { clientHealth } from "./health";

function stub(partial: Partial<CohortClient>): CohortClient {
  return {
    id: "1",
    name: "Test",
    preferred_name: null,
    email: null,
    profile_id: "profile-linked",
    status: "active",
    tier: null,
    created_at: null,
    last_activity_at: null,
    hit_yesterday: false,
    workouts_this_week: 0,
    adherence: null,
    weight_today: null,
    weekly_check_ins: [],
    review_flags: [],
    ...partial,
  };
}

describe("clientHealth", () => {
  it("marks paused status", () => {
    expect(clientHealth(stub({ status: "paused" })).key).toBe("paused");
  });

  it("marks other for non-active, non-paused status", () => {
    expect(clientHealth(stub({ status: "cancelled" })).key).toBe("other");
  });

  it("marks at_risk when inactive 6d with no workouts this week (but hit yesterday)", () => {
    expect(
      clientHealth(
        stub({
          hit_yesterday: true,
          workouts_this_week: 0,
          last_activity_at: new Date(Date.now() - 6 * 864e5).toISOString(),
        }),
      ).key,
    ).toBe("at_risk");
  });

  it("marks at_risk when adherence drops below 70%, even with a workout logged this week", () => {
    expect(
      clientHealth(
        stub({
          hit_yesterday: true,
          workouts_this_week: 1,
          adherence: {
            workout_adherence_pct: 55,
            days_checked_in: 2,
            cycle_number: 1,
            end_date: null,
          },
        }),
      ).key,
    ).toBe("at_risk");
  });

  it("marks new for recently created clients with a workout logged and no flags", () => {
    expect(
      clientHealth(
        stub({
          created_at: new Date(Date.now() - 2 * 864e5).toISOString(),
          last_activity_at: new Date().toISOString(),
          workouts_this_week: 2,
          hit_yesterday: true,
        }),
      ).key,
    ).toBe("new");
  });

  it("marks needs_attention when a linked client misses workouts but is otherwise active", () => {
    expect(
      clientHealth(
        stub({
          profile_id: "profile-1",
          last_activity_at: new Date().toISOString(),
          workouts_this_week: 0,
          weekly_check_ins: [{ submitted_at: new Date().toISOString() }],
        }),
      ).key,
    ).toBe("needs_attention");
  });

  it("marks code_sent when an access code is waiting to be unlocked", () => {
    expect(
      clientHealth(
        stub({
          profile_id: null,
          has_unclaimed_access_code: true,
          workouts_this_week: 0,
        }),
      ).key,
    ).toBe("code_sent");
  });

  it("marks pending when unlinked with no access code yet", () => {
    expect(
      clientHealth(
        stub({
          profile_id: null,
          has_unclaimed_access_code: false,
        }),
      ).key,
    ).toBe("pending");
  });

  it("marks on_track for an active, engaged client with no flags", () => {
    expect(
      clientHealth(
        stub({
          last_activity_at: new Date().toISOString(),
          hit_yesterday: true,
          workouts_this_week: 4,
          adherence: {
            workout_adherence_pct: 90,
            days_checked_in: 5,
            cycle_number: 1,
            end_date: null,
          },
        }),
      ).key,
    ).toBe("on_track");
  });
});
