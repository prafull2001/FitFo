import { describe, expect, it } from "vitest";

import { CoachingApiError, type CohortClient } from "@/lib/coachingApi";
import { friendlyScheduleError, isSchedulable } from "./ScheduleCallModal";

function client(overrides: Partial<CohortClient>): CohortClient {
  return {
    id: "c1",
    name: "Sam Rivers",
    preferred_name: null,
    email: "sam@example.com",
    profile_id: "prof-1",
    status: "active",
    tier: null,
    created_at: null,
    last_activity_at: null,
    hit_yesterday: false,
    workouts_this_week: 0,
    adherence: null,
    weight_today: null,
    ...overrides,
  } as CohortClient;
}

describe("isSchedulable", () => {
  it("allows an active client with a linked app account", () => {
    expect(isSchedulable(client({}))).toBe(true);
  });

  it("blocks a client who has not linked a FitFo profile", () => {
    // Without a profile_id there is no device to ring.
    expect(isSchedulable(client({ profile_id: null }))).toBe(false);
    expect(isSchedulable(client({ profile_id: "" }))).toBe(false);
  });

  it("blocks community-tier members (no 1:1 entitlement)", () => {
    expect(isSchedulable(client({ client_type: "community" }))).toBe(false);
    // Casing from older rows must not slip through.
    expect(
      isSchedulable(client({ client_type: "COMMUNITY" as CohortClient["client_type"] })),
    ).toBe(false);
  });

  it("blocks paused, churned, and inactive clients", () => {
    for (const status of ["paused", "churned", "inactive", "PAUSED"]) {
      expect(isSchedulable(client({ status }))).toBe(false);
    }
  });

  it("still allows clients whose status is unset", () => {
    expect(isSchedulable(client({ status: null }))).toBe(true);
  });
});

describe("friendlyScheduleError", () => {
  it("explains a double booking in terms the coach can act on", () => {
    // Deliberately not "another call": a community live session blocks the
    // slot too, so the copy has to cover the whole calendar.
    expect(friendlyScheduleError(new CoachingApiError(409, "slot_conflict"))).toBe(
      "That window clashes with something already on your calendar. Pick another time.",
    );
  });

  it("maps every scheduling error code the API can return", () => {
    const codes = [
      "start_in_past",
      "client_not_linked",
      "invalid_duration",
      "call_not_open",
      "call_already_started",
      "awaiting_client_approval",
    ];
    for (const code of codes) {
      const copy = friendlyScheduleError(new CoachingApiError(409, code));
      // Never leak the raw snake_case code to a coach.
      expect(copy).not.toContain("_");
      expect(copy.length).toBeGreaterThan(10);
    }
  });

  it("falls back to the API message for unmapped codes", () => {
    expect(friendlyScheduleError(new CoachingApiError(500, "something_odd"))).toBe(
      "something_odd",
    );
  });

  it("handles non-API errors without throwing", () => {
    expect(friendlyScheduleError(new Error("boom"))).toBe(
      "Could not schedule the call. Try again.",
    );
    expect(friendlyScheduleError(null)).toBe("Could not schedule the call. Try again.");
    expect(friendlyScheduleError(undefined)).toBe(
      "Could not schedule the call. Try again.",
    );
  });
});
