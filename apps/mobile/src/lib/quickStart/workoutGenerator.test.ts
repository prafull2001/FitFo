import { describe, expect, it } from "vitest";

import { estimateWorkoutMinutes } from "../workoutDuration";
import {
  buildQuickStartCandidate,
  createQuickStartSignature,
  generateQuickStartWorkout,
  QUICK_START_WORKOUT_FOCUSES,
  summarizeQuickStartWorkout,
} from "./workoutGenerator";
import { getQuickStartValidationErrors } from "./workoutValidation";

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

describe("Quick Start workout generator", () => {
  it("builds every workout type from valid, unique exercise slots", () => {
    for (const focus of QUICK_START_WORKOUT_FOCUSES) {
      for (let seed = 1; seed <= 20; seed += 1) {
        const candidate = buildQuickStartCandidate(focus.id, seededRandom(seed));
        expect(getQuickStartValidationErrors(candidate)).toEqual([]);
        expect(new Set(candidate.picks.map((pick) => pick.exercise.id)).size).toBe(
          candidate.picks.length,
        );
      }
    }
  });

  it("uses the requested workout lengths and prescriptions", () => {
    const core = generateQuickStartWorkout({
      workoutType: "core",
      random: seededRandom(4),
    });
    expect(core.plan.blocks[0].exercises).toHaveLength(3);
    expect(core.estimatedMinutes).toBe(estimateWorkoutMinutes(core.plan));
    expect(core.plan.estimated_minutes).toBe(core.estimatedMinutes);

    const sharms = generateQuickStartWorkout({
      workoutType: "sharms",
      random: seededRandom(5),
    });
    const exercises = sharms.plan.blocks[0].exercises;
    expect(exercises).toHaveLength(7);
    expect(exercises[0]).toMatchObject({ sets: 3, reps: 8 });
    expect(exercises.slice(1).every((exercise) => exercise.sets === 2)).toBe(true);
    expect(exercises.reduce((total, exercise) => total + (exercise.sets ?? 0), 0)).toBe(15);
    expect(summarizeQuickStartWorkout(sharms).estimatedMinutes).toBe(
      estimateWorkoutMinutes(sharms.plan),
    );
  });

  it("recalculates estimated minutes when the rolled plan changes", () => {
    const first = generateQuickStartWorkout({
      workoutType: "upper",
      random: seededRandom(2),
    });
    const second = generateQuickStartWorkout({
      workoutType: "upper",
      acceptedHistory: [{ signature: first.signature, acceptedAt: 1 }],
      random: seededRandom(2),
    });
    expect(second.signature).not.toBe(first.signature);
    expect(summarizeQuickStartWorkout(first).estimatedMinutes).toBe(
      estimateWorkoutMinutes(first.plan),
    );
    expect(summarizeQuickStartWorkout(second).estimatedMinutes).toBe(
      estimateWorkoutMinutes(second.plan),
    );
  });

  it("creates a type-and-order signature and rejects an accepted duplicate", () => {
    const first = generateQuickStartWorkout({
      workoutType: "push",
      random: seededRandom(10),
    });
    expect(first.signature).toBe(
      createQuickStartSignature({
        workoutType: first.workoutType,
        label: first.label,
        muscleGroups: first.muscleGroups,
        estimatedMinutes: first.estimatedMinutes,
        picks: first.picks,
      }),
    );

    const second = generateQuickStartWorkout({
      workoutType: "push",
      acceptedHistory: [{ signature: first.signature, acceptedAt: 100 }],
      random: seededRandom(10),
    });
    expect(second.signature).not.toBe(first.signature);
  });

  it("uses the least-recently-used generated workout after duplicate attempts exhaust", () => {
    const first = generateQuickStartWorkout({
      workoutType: "core",
      random: () => 0.1,
    });
    const fallback = generateQuickStartWorkout({
      workoutType: "core",
      acceptedHistory: [{ signature: first.signature, acceptedAt: 1 }],
      random: () => 0.1,
    });
    expect(fallback.signature).toBe(first.signature);
  });

  it("does not include mobility or advanced-power exercises", () => {
    const forbidden = new Set([
      "power_clean",
      "squat_clean",
      "thruster",
      "dumbbell_thruster",
      "turkish_getup",
      "barbell_complex",
      "worlds_greatest_stretch",
      "handstand_push_up",
      "pike_push_up",
    ]);
    for (const focus of QUICK_START_WORKOUT_FOCUSES) {
      const workout = generateQuickStartWorkout({
        workoutType: focus.id,
        random: seededRandom(38),
      });
      expect(workout.exerciseIds.some((id) => forbidden.has(id))).toBe(false);
    }
  });
});
