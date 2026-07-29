import { describe, expect, it } from "vitest";

import type { CohortClient, CohortLead, CohortOverview } from "@/lib/coachingApi";

import { buildAttentionItems } from "./attention";

function client(partial: Partial<CohortClient>): CohortClient {
  return {
    id: "1",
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

function lead(partial: Partial<CohortLead>): CohortLead {
  return {
    id: "lead-1",
    name: "Test Lead",
    source: null,
    created_at: null,
    ...partial,
  };
}

function overview(partial: Partial<CohortOverview>): CohortOverview {
  return {
    coach: { id: "coach-1" },
    clients: [],
    pending_reviews: [],
    leads: [],
    upcoming_sessions: [],
    stats: {
      active_clients: 0,
      hit_yesterday: 0,
      unread_messages: 0,
      leads: { total: 0 },
      pending_programs: 0,
    },
    ...partial,
  };
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

describe("buildAttentionItems", () => {
  it("ranks items by priority: billing > message > flag > plan reviews", () => {
    const items = buildAttentionItems(
      overview({
        clients: [
          client({
            id: "flag-1",
            review_flags: [{ flag_kind: "injury", flag_reason: "Knee pain", severity: 2 }],
          }),
          client({
            id: "message-1",
            unread_message_count: 1,
            pending_message_preview: "Hey coach",
            pending_message_at: daysAgo(0),
          }),
          client({
            id: "billing-1",
            launch_billing: { status: "lapsed", current_period_end: daysAgo(1) },
          }),
        ],
      }),
      { pendingPlanReviews: 3 },
    );

    const order = items.map((i) => i.actionKind);
    expect(order).toEqual([
      "resolve_billing",
      "reply_message",
      "review_flag",
      "review_plan",
    ]);
  });

  it("sorts items with the same priority by most recent first", () => {
    const items = buildAttentionItems(
      overview({
        clients: [
          client({
            id: "message-old",
            unread_message_count: 1,
            pending_message_at: daysAgo(5),
          }),
          client({
            id: "message-new",
            unread_message_count: 1,
            pending_message_at: daysAgo(1),
          }),
        ],
      }),
      { pendingPlanReviews: 0 },
    );

    expect(items.map((i) => i.clientId)).toEqual(["message-new", "message-old"]);
  });

  it("contributes at most one item per client, picking the most urgent signal", () => {
    const items = buildAttentionItems(
      overview({
        clients: [
          client({
            id: "multi-signal",
            unread_message_count: 2,
            pending_message_at: daysAgo(0),
            review_flags: [{ flag_kind: "injury", flag_reason: "Shoulder", severity: 3 }],
            last_activity_at: daysAgo(20),
            workouts_this_week: 0,
          }),
        ],
      }),
      { pendingPlanReviews: 0 },
    );

    const forClient = items.filter((i) => i.clientId === "multi-signal");
    expect(forClient).toHaveLength(1);
    expect(forClient[0]?.actionKind).toBe("reply_message");
  });

  it("surfaces an unread message as a reply_message item", () => {
    const items = buildAttentionItems(
      overview({
        clients: [
          client({
            id: "c1",
            unread_message_count: 2,
            pending_message_preview: "When should I do cardio?",
            pending_message_at: daysAgo(0),
          }),
        ],
      }),
      { pendingPlanReviews: 0 },
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      actionKind: "reply_message",
      tagTone: "accent",
      clientId: "c1",
      reason: "sent 2 messages",
    });
  });

  it("keeps a read-but-unanswered message in the reply queue", () => {
    const items = buildAttentionItems(
      overview({
        clients: [
          client({
            id: "c-read",
            awaiting_coach_reply: true,
            awaiting_coach_reply_preview: "Can we swap this exercise?",
            awaiting_coach_reply_at: daysAgo(0),
            unread_message_count: 0,
          }),
        ],
      }),
      { pendingPlanReviews: 0 },
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      actionKind: "reply_message",
      clientId: "c-read",
      reason: "needs a reply",
      context: "Can we swap this exercise?",
    });
  });

  it("keeps inactive-only clients out of the daily queue", () => {
    const items = buildAttentionItems(
      overview({
        clients: [
          client({
            id: "c2",
            last_activity_at: daysAgo(20),
            workouts_this_week: 0,
            weekly_check_ins: [],
          }),
        ],
      }),
      { pendingPlanReviews: 0 },
    );

    expect(items).toHaveLength(0);
  });

  it("surfaces pending plan reviews as a single aggregate item", () => {
    const items = buildAttentionItems(overview({ clients: [] }), { pendingPlanReviews: 4 });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "plan-reviews",
      actionKind: "review_plan",
      reason: "4 plans waiting for review",
    });
  });

  it("omits the plan reviews item when the count is zero", () => {
    const items = buildAttentionItems(overview({ clients: [] }), { pendingPlanReviews: 0 });
    expect(items.find((i) => i.id === "plan-reviews")).toBeUndefined();
  });

  it("surfaces a lead flagged needs_help at billing priority", () => {
    const items = buildAttentionItems(
      overview({
        leads: [
          lead({
            id: "lead-9",
            name: "Jordan",
            pipeline_status: "needs_help",
            last_inbound_text: "Can't get the app to open",
            last_inbound_at: daysAgo(0),
          }),
        ],
        clients: [
          client({
            id: "flag-1",
            review_flags: [{ flag_kind: "injury", flag_reason: "Knee pain", severity: 2 }],
          }),
        ],
      }),
      { pendingPlanReviews: 0 },
    );

    expect(items.map((i) => i.actionKind)).toEqual(["view_client", "review_flag"]);
    expect(items[0]).toMatchObject({ name: "Jordan", tag: "BILLING" });
  });

  it("ignores non-active clients entirely", () => {
    const items = buildAttentionItems(
      overview({
        clients: [
          client({
            id: "paused-1",
            status: "paused",
            unread_message_count: 5,
            pending_message_at: daysAgo(0),
          }),
        ],
      }),
      { pendingPlanReviews: 0 },
    );

    expect(items).toHaveLength(0);
  });
});
