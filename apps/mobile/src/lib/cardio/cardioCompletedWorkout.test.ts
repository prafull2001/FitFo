import { describe, expect, it } from "vitest";

import {
  buildCardioCompletedWorkoutRequest,
  buildCardioExercises,
  CARDIO_WORKOUT_TAG,
  cardioShareDistanceLabel,
} from "./cardioCompletedWorkout";
import type { CardioSessionResult } from "../../components/cardio/CardioSessionScreen";

const baseResult: CardioSessionResult = {
  modality: "run",
  durationMin: 30,
  activeSeconds: 30 * 60,
  distance: 3.2,
  distanceUnit: "mi",
  calories: 320,
  intensity: "moderate",
  source: "manual",
  startedAtMs: Date.UTC(2026, 0, 15, 12, 0, 0),
  endedAtMs: Date.UTC(2026, 0, 15, 12, 30, 0),
};

describe("buildCardioExercises", () => {
  it("creates a completed timed session row", () => {
    const [exercise] = buildCardioExercises(baseResult);
    expect(exercise.name).toBe("Run");
    expect(exercise.sets[0]?.completed).toBe(true);
    expect(exercise.sets[0]?.targetDurationSec).toBe(30 * 60);
  });
});

describe("buildCardioCompletedWorkoutRequest", () => {
  it("tags cardio and links the log id", () => {
    const request = buildCardioCompletedWorkoutRequest(baseResult, {
      id: "log-1",
      user_id: "u1",
      logged_on: "2026-01-15",
      modality: "run",
      duration_min: 30,
    }, null);
    expect(request.tags).toContain(CARDIO_WORKOUT_TAG);
    expect(request.tags).toContain("cardio_log:log-1");
    expect(request.workout_plan?.workout_type).toBe("cardio");
  });
});

describe("cardioShareDistanceLabel", () => {
  it("reads distance from summary for share cards", () => {
    const request = buildCardioCompletedWorkoutRequest(baseResult, {
      id: "log-1",
      user_id: "u1",
      logged_on: "2026-01-15",
      modality: "run",
      duration_min: 30,
    }, null);
    const label = cardioShareDistanceLabel({
      id: "cw-1",
      user_id: "u1",
      workout_id: null,
      job_id: null,
      source_url: null,
      title: "Run",
      description: null,
      summary: request.summary,
      exercises: request.exercises,
      workout_plan: request.workout_plan ?? null,
      notes: null,
      calories: 320,
      difficulty: null,
      tags: request.tags ?? [],
      average_rest_seconds: null,
      started_at: request.started_at ?? null,
      completed_at: request.completed_at ?? new Date().toISOString(),
      created_at: null,
      updated_at: null,
    });
    expect(label).toMatch(/mi/i);
  });
});
