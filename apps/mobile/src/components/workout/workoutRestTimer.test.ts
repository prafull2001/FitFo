import { describe, expect, it } from "vitest";

import {
  adjustRestEndAtMs,
  computeRestElapsedSeconds,
  computeRestEndAtMs,
  computeRestRemainingSeconds,
  computeRestTotalSeconds,
  deriveRestStartedAtMs,
  isRestTimerActive,
  resolveActiveRestSeconds,
  resolveRestTimerNowMs,
  shiftRestTiming,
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

  it("extends the rest end time by the requested delta", () => {
    const endAtMs = 100_000;
    const nowMs = 50_000;
    expect(adjustRestEndAtMs(endAtMs, nowMs, 15)).toBe(115_000);
    expect(adjustRestEndAtMs(endAtMs, nowMs, -15)).toBe(85_000);
  });

  it("never shortens rest below the minimum remaining window", () => {
    const endAtMs = 60_000;
    const nowMs = 58_000;
    expect(adjustRestEndAtMs(endAtMs, nowMs, -30)).toBe(63_000);
  });

  it("derives total rest seconds from start and end timestamps", () => {
    expect(computeRestTotalSeconds(1_000, 91_000)).toBe(90);
    expect(computeRestTotalSeconds(1_000, 1_500)).toBe(1);
  });

  it("reconstructs the rest start instant from end and target duration", () => {
    expect(deriveRestStartedAtMs(91_000, 90)).toBe(1_000);
  });

  it("treats paused rest as active even when the raw deadline passed", () => {
    const endAtMs = 60_000;
    expect(
      isRestTimerActive(endAtMs, 120_000, {
        isPaused: true,
        pausedAtWallMs: 30_000,
      }),
    ).toBe(true);
    expect(isRestTimerActive(endAtMs, 120_000)).toBe(false);
  });

  it("shifts rest start and end together on resume", () => {
    expect(shiftRestTiming(1_000, 91_000, 30_000)).toEqual({
      startedAtMs: 31_000,
      endAtMs: 121_000,
    });
  });

  it("does not treat a long pause as remaining rest when starting a fresh rest", () => {
    // Regression: logging a set after a long pause used to shift the new rest
    // by the pause delta, so remaining looked like hours (e.g. 9:04:17).
    const pauseStartedAtMs = 1_000;
    const resumeAtMs = pauseStartedAtMs + 9 * 3600_000 + 4 * 60_000 + 17_000;
    const pauseDeltaMs = resumeAtMs - pauseStartedAtMs;
    const restTargetSec = 150;
    const freshStartedAt = resumeAtMs;
    const freshEndAt = computeRestEndAtMs(freshStartedAt, restTargetSec);

    // Correct: brand-new rest is not shifted — remaining ≈ configured rest.
    expect(computeRestRemainingSeconds(freshEndAt, resumeAtMs)).toBe(
      restTargetSec,
    );

    // Incorrect legacy path: shifting a fresh rest by the pause age.
    const wronglyShifted = shiftRestTiming(
      freshStartedAt,
      freshEndAt,
      pauseDeltaMs,
    );
    expect(
      computeRestRemainingSeconds(wronglyShifted.endAtMs, resumeAtMs),
    ).toBeGreaterThan(9 * 3600);
  });
});
