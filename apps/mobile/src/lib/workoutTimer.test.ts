import { describe, expect, it } from "vitest";

import {
  getWorkoutElapsedReferenceMs,
  getWorkoutElapsedSeconds,
  getWorkoutHubFreezeReferenceMs,
  getWorkoutPausedAccumulatorMs,
  isWorkoutTimerPaused,
} from "./workoutTimer";

const STARTED_AT = 1_000_000;

describe("workoutTimer", () => {
  it("counts elapsed seconds while the timer is running", () => {
    const session = { startedAt: STARTED_AT };
    expect(getWorkoutElapsedSeconds(session, STARTED_AT + 65_000)).toBe(65);
  });

  it("freezes elapsed while the workout is paused", () => {
    const pausedAt = STARTED_AT + 120_000;
    const session = {
      startedAt: STARTED_AT,
      workoutPausedAtWallMs: pausedAt,
      workoutPausedAccumulatorMs: 0,
    };

    expect(isWorkoutTimerPaused(session)).toBe(true);
    expect(getWorkoutElapsedSeconds(session, pausedAt + 30_000)).toBe(120);
    expect(getWorkoutElapsedReferenceMs(session, pausedAt + 30_000)).toBe(
      pausedAt,
    );
  });

  it("excludes accumulated pause time after resume", () => {
    const session = {
      startedAt: STARTED_AT,
      workoutPausedAccumulatorMs: 45_000,
    };

    expect(getWorkoutPausedAccumulatorMs(session)).toBe(45_000);
    expect(getWorkoutElapsedSeconds(session, STARTED_AT + 200_000)).toBe(155);
  });

  it("uses the hub freeze reference when the athlete leaves the session UI", () => {
    const hubFreeze = STARTED_AT + 90_000;
    const session = {
      startedAt: STARTED_AT,
      hubTimerFrozenWallMs: hubFreeze,
    };

    expect(getWorkoutElapsedSeconds(session, hubFreeze + 60_000)).toBe(90);
  });

  it("snapshots the correct hub freeze point while paused", () => {
    const pausedAt = STARTED_AT + 60_000;
    const session = {
      startedAt: STARTED_AT,
      workoutPausedAtWallMs: pausedAt,
      workoutPausedAccumulatorMs: 15_000,
    };

    expect(getWorkoutHubFreezeReferenceMs(session, pausedAt)).toBe(
      STARTED_AT + 45_000,
    );
  });
});
