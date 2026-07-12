import { describe, expect, it } from "vitest";

import {
  computeRestElapsedSeconds,
  computeRestEndAtMs,
  computeRestRemainingSeconds,
  resolveActiveRestSeconds,
  resolveRestTimerNowMs,
} from "./workoutRestTimer";
import type { ActiveExercisePreview } from "../../types";

const sampleExercise = (restSeconds: number | null): ActiveExercisePreview => ({
  id: "ex-1",
  name: "Bench Press",
  blockName: "Main",
  notes: null,
  restSeconds,
  sets: [],
});

describe("workoutRestTimer", () => {
  it("prefers a positive per-exercise rest target", () => {
    expect(resolveActiveRestSeconds(sampleExercise(120), 90, 150)).toBe(120);
  });

  it("falls back when per-exercise rest is zero or missing", () => {
    expect(resolveActiveRestSeconds(sampleExercise(0), 90, 150)).toBe(90);
    expect(resolveActiveRestSeconds(sampleExercise(null), 0, 150)).toBe(150);
  });

  it("freezes now while the workout is paused", () => {
    expect(
      resolveRestTimerNowMs(5_000, {
        isPaused: true,
        pausedAtWallMs: 1_000,
      }),
    ).toBe(1_000);
  });

  it("does not freeze when only pausedAtWallMs is set without an active pause", () => {
    expect(
      resolveRestTimerNowMs(5_000, {
        isPaused: false,
        pausedAtWallMs: 1_000,
      }),
    ).toBe(5_000);
  });

  it("counts down from an end timestamp", () => {
    const endAtMs = computeRestEndAtMs(1_000, 90);
    expect(computeRestRemainingSeconds(endAtMs, 1_000)).toBe(90);
    expect(computeRestRemainingSeconds(endAtMs, 1_500)).toBe(90);
    expect(computeRestRemainingSeconds(endAtMs, 2_000)).toBe(89);
    expect(computeRestRemainingSeconds(endAtMs, 91_000)).toBe(0);
  });

  it("derives elapsed seconds for the progress ring", () => {
    const endAtMs = computeRestEndAtMs(0, 60);
    expect(computeRestElapsedSeconds(60, endAtMs, 0)).toBe(0);
    expect(computeRestElapsedSeconds(60, endAtMs, 30_000)).toBe(30);
    expect(computeRestElapsedSeconds(60, endAtMs, 60_000)).toBe(60);
  });

  it("keeps elapsed in sync when the rest target is extended mid-period", () => {
    const startedAtMs = 1_000;
    const initialTarget = 90;
    const endAtMs = computeRestEndAtMs(startedAtMs, initialTarget + 15);
    const nowMs = startedAtMs + 30_000;

    expect(computeRestRemainingSeconds(endAtMs, nowMs)).toBe(75);
    expect(
      computeRestElapsedSeconds(initialTarget + 15, endAtMs, nowMs),
    ).toBe(30);
  });
});
