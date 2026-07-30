import { describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => {
  const store = new Map<string, string>();
  return {
    default: {
      setItem: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      getItem: vi.fn(async (key: string) => store.get(key) ?? null),
      removeItem: vi.fn(async (key: string) => {
        store.delete(key);
      }),
      __store: store,
    },
  };
});

// notificationInbox.ts -> coachingChatNotifications.ts -> api.ts pulls in
// expo-constants (-> expo-modules-core, which needs a native __DEV__ global)
// and appVersion.ts (which imports `Platform` from react-native, whose Flow
// syntax vitest's transform can't parse). notificationInbox.ts only uses two
// named exports from coachingChatNotifications.ts, so stub the whole module
// rather than chase every native/Expo transitive dependency.
vi.mock("./coachingChatNotifications", () => ({
  COACHING_CHAT_NOTIFICATION_KIND: "coaching-chat",
  normalizeCoachingChatKind: (kind: string) =>
    kind === "community" ? "general" : kind,
}));

import {
  COMMUNITY_COMMENT_KIND,
  COMMUNITY_COMMENT_REACTION_KIND,
  COMMUNITY_REACTION_KIND,
  COMMUNITY_REPLY_KIND,
  countUnreadInboxNotifications,
  inboxItemFromPushPayload,
  inboxItemFromWorkoutReady,
  scrubNotificationCopy,
} from "./notificationInbox";
import type { InboxNotification } from "./notificationInbox";

describe("notificationInbox helpers", () => {
  it("maps import-ready push payloads to workout inbox items", () => {
    const item = inboxItemFromPushPayload({
      title: "Your workout's ready",
      body: "Upper is ready to save.",
      data: { kind: "ingestion-ready", jobId: "job-1" },
    });

    expect(item).toMatchObject({
      category: "workout",
      dedupeKey: "import-job-1",
      action: { type: "import", jobId: "job-1" },
    });
  });

  it("builds workout-ready inbox items with stable dedupe keys", () => {
    const item = inboxItemFromWorkoutReady({
      title: "Your workout is ready",
      body: "Upper is ready to save.",
      jobId: "job-2",
    });

    expect(item.dedupeKey).toBe("import-job-2");
  });

  it("maps post-workout recovery pushes to recovery inbox items", () => {
    const item = inboxItemFromPushPayload({
      title: "After Leg Day: Rehydrate now",
      body: "Drink 16–24 oz of water in the next hour.",
      data: {
        kind: "post-workout-recovery",
        workoutId: "w1",
        slot: "soon",
      },
    });

    expect(item).toMatchObject({
      category: "workout",
      dedupeKey: "recovery-w1-soon",
      action: { type: "recovery" },
    });
  });

  it("maps coaching-plans welcome pushes to coaching inbox items", () => {
    const item = inboxItemFromPushPayload({
      title: "Coaching plans are here 🔥",
      body: "Check out coaching plans from the creators who brought you here.",
      data: { kind: "coaching-plans-welcome" },
    });

    expect(item).toMatchObject({
      category: "coach",
      dedupeKey: "coaching-plans-welcome",
      action: { type: "coaching" },
    });
  });

  it("scrubs em dashes from legacy coaching-plans welcome copy", () => {
    expect(
      scrubNotificationCopy(
        "Yo — check out coaching plans from the fitness creators who brought you here.",
      ),
    ).toBe(
      "Check out coaching plans from the fitness creators who brought you here.",
    );

    const item = inboxItemFromPushPayload({
      title: "Coaching plans are here 🔥",
      body: "Yo — check out coaching plans from the fitness creators who brought you here.",
      data: { kind: "coaching-plans-welcome" },
    });
    expect(item?.body).toBe(
      "Check out coaching plans from the fitness creators who brought you here.",
    );
  });

  it("counts unread notifications", () => {
    const rows: InboxNotification[] = [
      {
        id: "1",
        category: "system",
        title: "A",
        body: "B",
        createdAt: new Date().toISOString(),
        readAt: null,
        action: { type: "none" },
      },
      {
        id: "2",
        category: "system",
        title: "C",
        body: "D",
        createdAt: new Date().toISOString(),
        readAt: new Date().toISOString(),
        action: { type: "none" },
      },
    ];

    expect(countUnreadInboxNotifications(rows)).toBe(1);
  });

  it("returns null when data.kind is missing", () => {
    expect(inboxItemFromPushPayload({ title: "Hi", body: "There", data: {} })).toBeNull();
    expect(inboxItemFromPushPayload({ title: "Hi", body: "There" })).toBeNull();
  });

  it("falls back unknown kinds to a dead-tap system catch-all (existing behavior)", () => {
    const item = inboxItemFromPushPayload({
      title: "Mystery",
      body: "Something new",
      data: { kind: "totally-unrecognized-kind" },
    });

    expect(item).toMatchObject({
      category: "system",
      action: { type: "none" },
    });
  });

  it.each([
    [COMMUNITY_REACTION_KIND, "New reaction"],
    [COMMUNITY_COMMENT_KIND, "New comment"],
    [COMMUNITY_REPLY_KIND, "New reply"],
    [COMMUNITY_COMMENT_REACTION_KIND, "New reaction"],
  ])("maps %s pushes to social inbox items with a community_post action", (kind, fallbackTitle) => {
    const item = inboxItemFromPushPayload({
      title: "Alex reacted to your post",
      body: "Tap to view",
      data: {
        kind,
        friendUserId: "friend-1",
        postId: "post-1",
        commentId: "comment-1",
        dedupeKey: `${kind}-dedupe-1`,
      },
    });

    expect(item).toMatchObject({
      category: "social",
      id: `${kind}-dedupe-1`,
      dedupeKey: `${kind}-dedupe-1`,
      title: "Alex reacted to your post",
      action: { type: "community_post", postId: "post-1", commentId: "comment-1" },
    });

    // Fallback title only kicks in when the push carries no title.
    const untitled = inboxItemFromPushPayload({
      data: { kind, postId: "post-1", dedupeKey: `${kind}-dedupe-2` },
    });
    expect(untitled?.title).toBe(fallbackTitle);
  });

  it("degrades community pushes with a missing/blank postId to the feed tab, still category social", () => {
    const missing = inboxItemFromPushPayload({
      title: "New reaction",
      data: { kind: COMMUNITY_REACTION_KIND, friendUserId: "friend-1" },
    });
    expect(missing).toMatchObject({
      category: "social",
      action: { type: "tab", tab: "feed" },
    });

    const blank = inboxItemFromPushPayload({
      title: "New reaction",
      data: { kind: COMMUNITY_REACTION_KIND, postId: "   " },
    });
    expect(blank).toMatchObject({
      category: "social",
      action: { type: "tab", tab: "feed" },
    });
  });

  it("synthesizes a stable dedupeKey for community pushes when the payload omits one", () => {
    const item = inboxItemFromPushPayload({
      title: "New comment",
      data: {
        kind: COMMUNITY_COMMENT_KIND,
        postId: "post-9",
        commentId: "comment-9",
      },
    });

    expect(item?.dedupeKey).toBe(`${COMMUNITY_COMMENT_KIND}-post-9-comment-9`);

    // Calling it again with the same content produces the same dedupeKey
    // (deterministic, not time-based).
    const again = inboxItemFromPushPayload({
      title: "New comment",
      data: {
        kind: COMMUNITY_COMMENT_KIND,
        postId: "post-9",
        commentId: "comment-9",
      },
    });
    expect(again?.dedupeKey).toBe(item?.dedupeKey);
  });

  it("maps friend-dm pushes to category social (not the dead system catch-all)", () => {
    const item = inboxItemFromPushPayload({
      title: "Jordan",
      body: "Hey, great workout today!",
      data: { kind: "friend-dm", friendUserId: "friend-2", threadId: "thread-1" },
    });

    expect(item).not.toBeNull();
    expect(item?.category).toBe("social");
    expect(item?.action.type).not.toBe("none");
  });
});
