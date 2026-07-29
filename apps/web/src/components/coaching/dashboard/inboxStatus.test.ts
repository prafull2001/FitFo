import { describe, expect, it } from "vitest";

import type { CohortClient } from "@/lib/coachingApi";

import { waitingOnYou } from "./inboxStatus";

function client(partial: Partial<CohortClient>): CohortClient {
  return {
    id: "client-1",
    name: "Test Client",
    preferred_name: null,
    email: null,
    status: "active",
    tier: null,
    created_at: null,
    last_activity_at: null,
    hit_yesterday: false,
    workouts_this_week: 1,
    adherence: null,
    weight_today: null,
    weekly_check_ins: [],
    review_flags: [],
    ...partial,
  };
}

describe("waitingOnYou", () => {
  it("keeps an explicitly awaiting thread in the reply queue after it is read", () => {
    expect(
      waitingOnYou(
        client({
          awaiting_coach_reply: true,
          unread_message_count: 0,
        }),
      ),
    ).toBe(true);
  });

  it("trusts an explicit resolved state even if an unread count remains", () => {
    expect(
      waitingOnYou(
        client({
          awaiting_coach_reply: false,
          unread_message_count: 2,
        }),
      ),
    ).toBe(false);
  });

  it("falls back to unread for older payloads without reply state", () => {
    expect(waitingOnYou(client({ unread_message_count: 1 }))).toBe(true);
  });
});
