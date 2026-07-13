import { describe, expect, it } from "vitest";

import {
  buildSessionQualityMetrics,
  calibrateFitFoScore,
  computeFitFoWorkoutScore,
} from "./fitfoWorkoutScore";
import {
  encodeFitFoScoreBreakdownTag,
  encodeFitFoScoreTag,
  readFitFoScoreBreakdownFromTags,
  readFitFoScoreFromTags,
  scoreToLetterGrade,
} from "./workoutGrades";
import type { ActiveExercisePreview, CompletedWorkoutRecord } from "../types";

function makeSet(
  overrides: Partial<ActiveExercisePreview["sets"][number]> = {},
): ActiveExercisePreview["sets"][number] {
  return {
    id: "set-1",
    label: "Set 1",
    targetReps: 5,
    targetDurationSec: null,
    loggedWeight: "135",
    loggedReps: "5",
    completed: true,
    ...overrides,
  };
}

function makeExercise(
  overrides: Partial<ActiveExercisePreview> = {},
): ActiveExercisePreview {
  return {
    id: "ex-1",
    name: "Bench Press (Barbell)",
    subtitle: "",
    blockName: null,
    notes: null,
    restSeconds: 90,
    sets: [makeSet()],
    ...overrides,
  };
}

function makeCompletedWorkout(
  overrides: Partial<CompletedWorkoutRecord> = {},
): CompletedWorkoutRecord {
  return {
    id: "w-1",
    user_id: "user-1",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Push Day",
    description: null,
    summary: null,
    exercises: [makeExercise()],
    workout_plan: { workout_type: "push", muscle_groups: ["chest"], equipment: [], blocks: [] },
    notes: null,
    calories: null,
    difficulty: "A",
    tags: [],
    average_rest_seconds: 90,
    started_at: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    completed_at: new Date().toISOString(),
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("computeFitFoWorkoutScore", () => {
  it("returns a bounded score with six breakdown categories", () => {
    const result = computeFitFoWorkoutScore({
      exercises: [makeExercise()],
      durationSec: 45 * 60,
      priorWorkouts: [],
      athlete: { goals: ["build_muscle"], experienceLevel: "intermediate" },
    });

    expect(result.score).toBeGreaterThanOrEqual(40);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.breakdown).toHaveLength(6);
    expect(result.breakdown.every((item) => item.points <= item.maxPoints)).toBe(true);
  });

  it("keeps typical completed sessions in the high seventies to nineties", () => {
    const result = computeFitFoWorkoutScore({
      exercises: [
        makeExercise({
          sets: [
            makeSet({ loggedWeight: "185", loggedReps: "5", rir: "2" }),
            makeSet({ id: "set-2", loggedWeight: "185", loggedReps: "5", rir: "1" }),
            makeSet({ id: "set-3", loggedWeight: "185", loggedReps: "5", rir: "2" }),
            makeSet({ id: "set-4", loggedWeight: "185", loggedReps: "5", rir: "2" }),
          ],
        }),
      ],
      durationSec: 50 * 60,
      priorWorkouts: [],
      athlete: { goals: ["build_muscle"], experienceLevel: "intermediate" },
    });

    expect(result.score).toBeGreaterThanOrEqual(75);
    expect(result.score).toBeLessThanOrEqual(92);
  });

  it("rewards stronger sessions with higher scores than empty sessions", () => {
    const strong = computeFitFoWorkoutScore({
      exercises: [
        makeExercise({
          sets: [
            makeSet({ loggedWeight: "185", loggedReps: "5", rir: "2" }),
            makeSet({ id: "set-2", loggedWeight: "185", loggedReps: "5", rir: "1" }),
            makeSet({ id: "set-3", loggedWeight: "185", loggedReps: "5", rir: "2" }),
          ],
        }),
      ],
      durationSec: 50 * 60,
      priorWorkouts: [],
    });

    const weak = computeFitFoWorkoutScore({
      exercises: [
        makeExercise({
          sets: [makeSet({ loggedWeight: "", loggedReps: "", completed: false, skipped: true })],
        }),
      ],
      durationSec: 8 * 60,
      priorWorkouts: [],
    });

    expect(strong.score).toBeGreaterThan(weak.score);
    expect(weak.score).toBeLessThan(40);
  });
});

describe("calibrateFitFoScore", () => {
  it("never drops below forty unless the session is atrocious", () => {
    const metrics = buildSessionQualityMetrics({
      exercises: [makeExercise()],
      durationSec: 20 * 60,
    });
    expect(calibrateFitFoScore(20, metrics)).toBeGreaterThanOrEqual(40);
  });
});

describe("workoutGrades helpers", () => {
  it("maps numeric scores to letter grades", () => {
    expect(scoreToLetterGrade(95)).toBe("S");
    expect(scoreToLetterGrade(86)).toBe("A");
    expect(scoreToLetterGrade(40)).toBe("F");
  });

  it("round-trips fitfo score tags", () => {
    const tag = encodeFitFoScoreTag(87);
    expect(readFitFoScoreFromTags([tag, "push"])).toBe(87);
  });

  it("round-trips fitfo score breakdown tags", () => {
    const breakdown = [
      {
        id: "completion",
        label: "Set completion",
        description: "12 sets logged.",
        points: 18,
        maxPoints: 20,
      },
    ];
    const tag = encodeFitFoScoreBreakdownTag(breakdown);
    expect(readFitFoScoreBreakdownFromTags([tag])).toEqual(breakdown);
  });
});

describe("prior workout comparison", () => {
  it("scores higher when volume improves versus a comparable prior session", () => {
    const prior = makeCompletedWorkout({
      id: "prior",
      completed_at: new Date(Date.now() - 86_400_000).toISOString(),
      exercises: [
        makeExercise({
          sets: [makeSet({ loggedWeight: "135", loggedReps: "5" })],
        }),
      ],
    });
    const currentExercises = [
      makeExercise({
        sets: [
          makeSet({ loggedWeight: "185", loggedReps: "5", rir: "2" }),
          makeSet({ id: "set-2", loggedWeight: "185", loggedReps: "5", rir: "2" }),
        ],
      }),
    ];

    const improved = computeFitFoWorkoutScore({
      exercises: currentExercises,
      durationSec: 45 * 60,
      priorWorkouts: [prior],
      title: "Push Day",
      workoutPlan: prior.workout_plan,
    });

    const flat = computeFitFoWorkoutScore({
      exercises: prior.exercises,
      durationSec: 45 * 60,
      priorWorkouts: [prior],
      title: "Push Day",
      workoutPlan: prior.workout_plan,
    });

    expect(improved.score).toBeGreaterThanOrEqual(flat.score);
  });
});
