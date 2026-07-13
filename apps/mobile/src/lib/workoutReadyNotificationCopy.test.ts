import { describe, expect, it } from "vitest";

import { buildWorkoutReadyNotificationCopy } from "./workoutReadyNotificationCopy";

describe("buildWorkoutReadyNotificationCopy", () => {
  it("uses creator handle and avoids tap CTAs", () => {
    const copy = buildWorkoutReadyNotificationCopy({
      title: "Upper",
      creatorHandle: "@coach",
    });

    expect(copy.title).toBe("Your workout's ready");
    expect(copy.body).toBe("@coach's Upper is ready to save.");
    expect(copy.body).not.toMatch(/tap/i);
  });

  it("falls back when title is empty", () => {
    const copy = buildWorkoutReadyNotificationCopy({
      title: "   ",
      creatorHandle: null,
    });

    expect(copy.body).toBe("Your workout is ready to save.");
  });
});
