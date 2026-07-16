import { describe, expect, it } from "vitest";

import { LOGS_PREVIEW_WORKOUTS } from "./logsPreviewFixtures";
import {
  buildStrengthData,
  computeE1RM,
  normalizeExerciseForAnalytics,
  type StrMuscleGroup,
} from "./strengthAnalytics";
import type { ActiveExercisePreview, CompletedWorkoutRecord } from "../types";

function makeSet(weight: number, reps: number) {
  return {
    id: "set-1",
    label: "Working",
    targetReps: null,
    targetDurationSec: null,
    loggedWeight: String(weight),
    loggedReps: String(reps),
    completed: true,
  };
}

function makeExercise(name: string, weight: number, reps: number): ActiveExercisePreview {
  return {
    id: `ex-${name}`,
    name,
    subtitle: "",
    blockName: null,
    notes: null,
    restSeconds: 90,
    sets: [makeSet(weight, reps)],
  };
}

function makeWorkout(
  id: string,
  completedAt: string,
  exercises: ActiveExercisePreview[],
): CompletedWorkoutRecord {
  return {
    id,
    user_id: "test-user",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Test workout",
    description: null,
    summary: null,
    exercises,
    workout_plan: null,
    notes: null,
    calories: null,
    difficulty: null,
    tags: [],
    average_rest_seconds: null,
    started_at: completedAt,
    completed_at: completedAt,
    created_at: completedAt,
    updated_at: completedAt,
  };
}

describe("normalizeExerciseForAnalytics", () => {
  it("classifies chest, back, and leg exercises into the right muscle groups", () => {
    expect(normalizeExerciseForAnalytics("Bench Press").primaryMuscleGroup).toBe("Chest");
    expect(normalizeExerciseForAnalytics("Lat Pulldown").primaryMuscleGroup).toBe("Back");
    expect(normalizeExerciseForAnalytics("Barbell Squat").primaryMuscleGroup).toBe("Legs");
  });

  it("normalizes aliases to canonical exercise names", () => {
    expect(normalizeExerciseForAnalytics("Wide Grip Pulldown").canonicalName).toBe(
      "Lat Pulldown",
    );
    expect(normalizeExerciseForAnalytics("Back Squat").canonicalName).toBe("Squat");
  });
});

describe("buildStrengthData", () => {
  it("builds muscle groups with exercises sorted for switching", () => {
    const workouts = [
      makeWorkout("w1", "2026-05-01T12:00:00.000Z", [
        makeExercise("Bench Press", 185, 5),
      ]),
      makeWorkout("w2", "2026-05-08T12:00:00.000Z", [
        makeExercise("Lat Pulldown", 150, 8),
      ]),
      makeWorkout("w3", "2026-05-15T12:00:00.000Z", [
        makeExercise("Barbell Squat", 225, 5),
      ]),
    ];

    const { muscleGroups, exercisesByGroup } = buildStrengthData(workouts);

    expect(muscleGroups).toEqual(["Chest", "Back", "Legs"]);
    expect(exercisesByGroup.Chest).toEqual(["Bench Press"]);
    expect(exercisesByGroup.Back).toEqual(["Lat Pulldown"]);
    expect(exercisesByGroup.Legs).toEqual(["Squat"]);
  });

  it("normalizes kg-logged sets to pounds for comparable progression", () => {
    const workout = makeWorkout("w1", "2026-05-01T12:00:00.000Z", [
      {
        ...makeExercise("Bench Press", 100, 5),
        sets: [
          {
            ...makeSet(100, 5),
            weightUnit: "kg" as const,
          },
        ],
      },
    ]);

    const { pointsBy } = buildStrengthData([workout]);
    const point = pointsBy["Bench Press"][0];

    expect(point.weight).toBeCloseTo(220.5, 0);
    expect(point.e1rm).toBeCloseTo(computeE1RM(point.weight, 5), 1);
  });

  it("tracks estimated 1RM progression over time for the same exercise", () => {
    const workouts = [
      makeWorkout("w1", "2026-04-01T12:00:00.000Z", [
        makeExercise("Bench Press", 185, 5),
      ]),
      makeWorkout("w2", "2026-04-15T12:00:00.000Z", [
        makeExercise("Bench Press", 195, 5),
      ]),
      makeWorkout("w3", "2026-05-01T12:00:00.000Z", [
        makeExercise("Bench Press", 205, 5),
      ]),
    ];

    const { pointsBy } = buildStrengthData(workouts);
    const benchPoints = pointsBy["Bench Press"];

    expect(benchPoints).toHaveLength(3);
    expect(benchPoints.map((p) => p.date)).toEqual([
      "2026-04-01",
      "2026-04-15",
      "2026-05-01",
    ]);
    expect(benchPoints[0].e1rm).toBeCloseTo(computeE1RM(185, 5), 1);
    expect(benchPoints[2].e1rm).toBeGreaterThan(benchPoints[0].e1rm);
    expect(benchPoints[2].weight).toBe(205);
  });

  it("moves an exercise to another muscle group when overridden", () => {
    const workouts = [
      makeWorkout("w1", "2026-05-01T12:00:00.000Z", [
        makeExercise("Romanian Deadlift", 225, 8),
      ]),
    ];

    const defaultData = buildStrengthData(workouts);
    expect(defaultData.exercisesByGroup.Back).toContain("Romanian Deadlift");
    expect(defaultData.exercisesByGroup.Legs ?? []).not.toContain("Romanian Deadlift");

    const overrides: Record<string, StrMuscleGroup> = {
      "Romanian Deadlift": "Legs",
    };
    const movedData = buildStrengthData(workouts, overrides);

    expect(movedData.exercisesByGroup.Legs).toContain("Romanian Deadlift");
    expect(movedData.exercisesByGroup.Back ?? []).not.toContain("Romanian Deadlift");
    expect(movedData.pointsBy["Romanian Deadlift"]).toHaveLength(1);
  });

  it("ignores incomplete sets and invalid logged values", () => {
    const workout = makeWorkout("w1", "2026-05-01T12:00:00.000Z", [
      {
        ...makeExercise("Bench Press", 0, 0),
        sets: [
          {
            ...makeSet(0, 0),
            completed: false,
          },
          {
            ...makeSet(185, 5),
            loggedWeight: "",
            loggedReps: "",
          },
        ],
      },
    ]);

    const { muscleGroups } = buildStrengthData([workout]);
    expect(muscleGroups).toEqual([]);
  });
});

describe("LOGS_PREVIEW_WORKOUTS", () => {
  it("provides multi-week chest, back, and leg progression for the Logs preview", () => {
    const { muscleGroups, exercisesByGroup, pointsBy } =
      buildStrengthData(LOGS_PREVIEW_WORKOUTS);

    expect(muscleGroups).toEqual(["Chest", "Back", "Legs"]);
    expect(exercisesByGroup.Chest).toContain("Bench Press");
    expect(exercisesByGroup.Back).toContain("Lat Pulldown");
    expect(exercisesByGroup.Legs).toContain("Squat");

    const bench = pointsBy["Bench Press"];
    const lat = pointsBy["Lat Pulldown"];
    const squat = pointsBy["Squat"];

    expect(bench.length).toBeGreaterThanOrEqual(4);
    expect(lat.length).toBeGreaterThanOrEqual(3);
    expect(squat.length).toBeGreaterThanOrEqual(3);

    expect(bench[bench.length - 1].e1rm).toBeGreaterThan(bench[0].e1rm);
    expect(lat[lat.length - 1].e1rm).toBeGreaterThan(lat[0].e1rm);
    expect(squat[squat.length - 1].e1rm).toBeGreaterThan(squat[0].e1rm);
  });
});
