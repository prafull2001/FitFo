import { describe, expect, it } from "vitest";

import {
  buildRestCompleteNotificationCopy,
  resolveRestNotificationFireAtMs,
} from "./restNotificationCopy";

describe("rest notification helpers", () => {
  it("schedules only when the rest end is far enough in the future", () => {
    const nowMs = 10_000;
    expect(resolveRestNotificationFireAtMs(20_000, nowMs)).toBe(20_000);
    expect(resolveRestNotificationFireAtMs(11_000, nowMs)).toBeNull();
    expect(resolveRestNotificationFireAtMs(10_000, nowMs)).toBeNull();
  });

  it("uses simple ready-for copy without stale set numbers", () => {
    expect(
      buildRestCompleteNotificationCopy({ nextExerciseName: "Bench Press" }),
    ).toEqual({
      title: "Rest's up",
      body: "Ready for Bench Press.",
    });
  });

  it("skips workout-complete placeholders", () => {
    expect(
      buildRestCompleteNotificationCopy({ nextExerciseName: "Workout complete" }),
    ).toBeNull();
  });
});
