import { describe, expect, it } from "vitest";

import {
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
});
