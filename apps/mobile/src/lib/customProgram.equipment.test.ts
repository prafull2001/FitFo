import { describe, expect, it } from "vitest";

import { buildCustomProgramScheduledWorkouts } from "./customProgram";
import { exerciseFitsAvailableEquipment } from "./equipment";
import {
  getExerciseSwapRecommendations,
  matchCatalogExercise,
} from "./exerciseSubstitutions";
import type { CustomProgramConfig } from "./customProgram";

const BODYWEIGHT: CustomProgramConfig["availableEquipment"] = [
  "bodyweight",
  "pull-up bar",
  "dip station",
];

const bodyweightConfig = (): CustomProgramConfig => ({
  availableEquipment: BODYWEIGHT,
  durationWeeks: 8,
  experienceLevel: "intermediate",
  frequency: 5,
  goals: ["build_muscle"],
  scheduleMode: "flexible",
  weekdays: [],
});

describe("custom program equipment adaptation", () => {
  it("suggests bodyweight swaps when equipment is limited", () => {
    const recs = getExerciseSwapRecommendations("Flat Press", {
      equipment: [...BODYWEIGHT],
      muscleGroups: ["chest"],
      workoutType: "hypertrophy",
    });
    expect(recs.length).toBeGreaterThan(0);
    expect(
      recs.every((rec) => {
        const entry = matchCatalogExercise(rec.name);
        return (
          entry &&
          exerciseFitsAvailableEquipment(entry.equipment, BODYWEIGHT)
        );
      }),
    ).toBe(true);
  });

  it("never schedules barbell or machine-only lifts for bodyweight-only programs", () => {
    const workouts = buildCustomProgramScheduledWorkouts(bodyweightConfig(), {
      startDate: new Date(2026, 5, 15),
    });
    const push = workouts.find((workout) => workout.title === "Fitfo Push");
    expect(push).toBeTruthy();

    const names =
      push?.workout_plan?.blocks?.flatMap((block) =>
        block.exercises.map((exercise) => exercise.name),
      ) ?? [];

    expect(names.some((name) => /bench press/i.test(name))).toBe(false);
    expect(names.some((name) => /pec deck|hack squat|leg extension/i.test(name))).toBe(
      false,
    );

    for (const name of names) {
      const entry = matchCatalogExercise(name);
      if (entry) {
        expect(
          exerciseFitsAvailableEquipment(entry.equipment, BODYWEIGHT),
          name,
        ).toBe(true);
      }
    }
  });

  it("never repeats the same exercise within a single day, even with limited equipment", () => {
    // Bodyweight + bands is the pool where machine-heavy leg slots used to all
    // collapse onto the same fallback (e.g. 4× Clamshell). Every generated day
    // must have distinct exercises.
    const bandsConfig: CustomProgramConfig = {
      ...bodyweightConfig(),
      availableEquipment: ["bodyweight", "resistance band", "pull-up bar"],
    };
    const workouts = buildCustomProgramScheduledWorkouts(bandsConfig, {
      startDate: new Date(2026, 5, 15),
    });

    for (const workout of workouts) {
      const names =
        workout.workout_plan?.blocks?.flatMap((block) =>
          block.exercises.map((exercise) => exercise.name.toLowerCase()),
        ) ?? [];
      const unique = new Set(names);
      expect(unique.size, `${workout.title}: ${names.join(", ")}`).toBe(
        names.length,
      );
    }
  });
});
