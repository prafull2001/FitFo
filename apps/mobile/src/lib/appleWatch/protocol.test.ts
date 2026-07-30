import { describe, expect, it } from "vitest";

import type { ActiveSessionPreview } from "../../types";
import {
  APPLE_WATCH_PROTOCOL_VERSION,
  applyAppleWatchCommand,
  buildAppleWatchSnapshot,
  isAppleWatchWorkoutCommand,
  type AppleWatchWorkoutCommand,
} from "./protocol";

function session(): ActiveSessionPreview {
  return {
    title: "Push Day",
    description: "",
    startedAt: 1_000,
    averageRestSeconds: 90,
    exercises: [
      {
        id: "bench",
        name: "Bench Press",
        subtitle: "",
        blockName: null,
        notes: null,
        restSeconds: 90,
        sets: [
          {
            id: "bench-1",
            label: "Set 1",
            targetReps: 8,
            targetDurationSec: null,
            loggedWeight: "",
            loggedReps: "",
            completed: false,
          },
        ],
      },
    ],
  };
}

function command<T extends AppleWatchWorkoutCommand["type"]>(
  type: T,
  payload: Extract<AppleWatchWorkoutCommand, { type: T }>["payload"],
): Extract<AppleWatchWorkoutCommand, { type: T }> {
  return {
    protocolVersion: APPLE_WATCH_PROTOCOL_VERSION,
    messageId: `message-${type}`,
    sessionId: "session-1000",
    revision: 1,
    sentAtMs: 2_000,
    type,
    payload,
  } as Extract<AppleWatchWorkoutCommand, { type: T }>;
}

describe("Apple Watch workout protocol", () => {
  it("builds a compact snapshot with the first incomplete set selected", () => {
    const snapshot = buildAppleWatchSnapshot({
      session: session(),
      sessionId: "session-1000",
      revision: 4,
    });
    expect(snapshot).toMatchObject({
      protocolVersion: 1,
      sessionId: "session-1000",
      revision: 4,
      currentExerciseId: "bench",
      currentSetId: "bench-1",
    });
  });

  it("logs a set without mutating the React session object", () => {
    const original = session();
    const result = applyAppleWatchCommand(
      original,
      command("set_logged", {
        exerciseId: "bench",
        setId: "bench-1",
        loggedWeight: "185",
        loggedReps: "8",
        rir: "2",
        weightUnit: "lb",
      }),
    );
    expect(result.applied).toBe(true);
    expect(result.session.exercises[0].sets[0]).toMatchObject({
      completed: true,
      skipped: false,
      loggedWeight: "185",
      loggedReps: "8",
      rir: "2",
    });
    expect(result.session.restEndAtMs).toBe(92_000);
    expect(original.exercises[0].sets[0].completed).toBe(false);
  });

  it("makes pause and resume replay-safe", () => {
    const resting = { ...session(), restEndAtMs: 12_000 };
    const paused = applyAppleWatchCommand(
      resting,
      command("workout_paused", { occurredAtMs: 5_000 }),
    ).session;
    const pausedAgain = applyAppleWatchCommand(
      paused,
      command("workout_paused", { occurredAtMs: 6_000 }),
    ).session;
    expect(pausedAgain.workoutPausedAtWallMs).toBe(5_000);

    const resumed = applyAppleWatchCommand(
      pausedAgain,
      command("workout_resumed", { occurredAtMs: 8_000 }),
    ).session;
    const resumedAgain = applyAppleWatchCommand(
      resumed,
      command("workout_resumed", { occurredAtMs: 9_000 }),
    ).session;
    expect(resumedAgain.workoutPausedAtWallMs).toBeNull();
    expect(resumedAgain.workoutPausedAccumulatorMs).toBe(3_000);
    expect(resumedAgain.restEndAtMs).toBe(15_000);
  });

  it("round-trips Watch rest adjustments into the next snapshot", () => {
    const adjusted = applyAppleWatchCommand(
      session(),
      command("rest_adjusted", { restEndAtMs: 45_000 }),
    ).session;
    expect(
      buildAppleWatchSnapshot({
        session: adjusted,
        sessionId: "session-1000",
        revision: 2,
      }).restEndAtMs,
    ).toBe(45_000);
  });

  it("re-bases watch timestamps onto the phone clock when nowMs is provided", () => {
    // Watch clock says 2_000 (sentAtMs); phone clock says 100_000 — a 98s
    // skew. Rest deadlines must land on the PHONE clock.
    const logged = applyAppleWatchCommand(
      session(),
      command("set_logged", {
        exerciseId: "bench",
        setId: "bench-1",
        loggedWeight: "185",
        loggedReps: "8",
        weightUnit: "lb",
      }),
      { nowMs: 100_000 },
    );
    expect(logged.session.restEndAtMs).toBe(100_000 + 90_000);

    // rest_adjusted carries remaining duration (watch end − watch send)
    // across, so skew never stretches or shrinks the rest.
    const adjusted = applyAppleWatchCommand(
      session(),
      command("rest_adjusted", { restEndAtMs: 45_000 }),
      { nowMs: 100_000 },
    );
    expect(adjusted.session.restEndAtMs).toBe(100_000 + (45_000 - 2_000));
  });

  it("treats an omitted restEndAtMs as skip-rest (NSNull cannot cross WatchConnectivity)", () => {
    const skip = command("rest_adjusted", {});
    expect(isAppleWatchWorkoutCommand(skip)).toBe(true);
    const withRest = applyAppleWatchCommand(
      session(),
      command("rest_adjusted", { restEndAtMs: 45_000 }),
    ).session;
    const cleared = applyAppleWatchCommand(withRest, skip);
    expect(cleared.applied).toBe(true);
    expect(cleared.session.restEndAtMs).toBeNull();
    expect(cleared.restEndAtMs).toBeNull();
  });

  it("preserves the Watch sensor summary on finish", () => {
    const result = applyAppleWatchCommand(
      session(),
      command("workout_finished", {
        occurredAtMs: 9_000,
        averageHeartRateBpm: 142,
        maxHeartRateBpm: 168,
        activeCaloriesKcal: 220,
      }),
    );
    expect(result.finishRequested).toBe(true);
    expect(result.session.watchMetrics).toEqual({
      averageHeartRateBpm: 142,
      maxHeartRateBpm: 168,
      activeCaloriesKcal: 220,
    });
    // The finish command can replay hours later (queued while the phone app
    // was dead) — the real finish time must survive for duration math.
    expect(result.session.watchFinishedAtMs).toBe(9_000);
  });

  it("ignores commands for missing set identifiers", () => {
    const result = applyAppleWatchCommand(
      session(),
      command("set_skipped", { exerciseId: "bench", setId: "missing" }),
    );
    expect(result.applied).toBe(false);
  });

  it("does not add the same Watch-created set twice", () => {
    const add = command("set_added", { exerciseId: "bench" });
    const once = applyAppleWatchCommand(session(), add).session;
    const twice = applyAppleWatchCommand(once, add).session;
    expect(twice.exercises[0].sets).toHaveLength(2);
    expect(twice.exercises[0].sets[1].id).toContain(add.messageId);
  });

  it("rejects unknown or malformed native commands", () => {
    expect(isAppleWatchWorkoutCommand(command("set_skipped", {
      exerciseId: "bench",
      setId: "bench-1",
    }))).toBe(true);
    expect(isAppleWatchWorkoutCommand({
      ...command("set_skipped", { exerciseId: "bench", setId: "bench-1" }),
      type: "launch_missiles",
    })).toBe(false);
    expect(isAppleWatchWorkoutCommand({
      ...command("workout_paused", { occurredAtMs: 5_000 }),
      payload: { occurredAtMs: "soon" },
    })).toBe(false);
  });

  it("accepts finish payloads with optional Watch HR summary fields", () => {
    expect(
      isAppleWatchWorkoutCommand(
        command("workout_finished", {
          occurredAtMs: 9_000,
          averageHeartRateBpm: 142,
          maxHeartRateBpm: 168,
          activeCaloriesKcal: 220,
        }),
      ),
    ).toBe(true);
    expect(
      isAppleWatchWorkoutCommand(
        command("workout_finished", { occurredAtMs: 9_000 }),
      ),
    ).toBe(true);
  });

  it("marks HealthKit ownership when the Watch starts its session", () => {
    const result = applyAppleWatchCommand(
      session(),
      command("watch_workout_started", { occurredAtMs: 1_500 }),
    );
    expect(result.applied).toBe(true);
    expect(result.session.appleHealthWorkoutOwner).toBe("watch");
  });
});
