import { describe, expect, it } from "vitest";

import {
  buildExerciseSuggestionUrl,
  collectCustomExercisesForSuggestion,
  createCustomWorkoutExercise,
  CUSTOM_EXERCISE_SUGGESTION_URL,
  muscleGroupToSuggestionPrefill,
  sessionUsedCustomExercises,
} from "./customExercise";
import { catalogExerciseToWorkoutExercise } from "./exerciseSubstitutions";
import { createActiveExercisePreviewFromWorkoutExercise } from "../components/workout/workoutUtils";
import type { ActiveExercisePreview } from "../types";

describe("customExercise", () => {
  it("marks created exercises as custom with muscle group", () => {
    const exercise = createCustomWorkoutExercise({
      name: "Plate Hack Squat",
      muscleGroup: "quads",
      workingSets: 4,
      workingReps: 8,
    });

    expect(exercise.is_custom).toBe(true);
    expect(exercise.custom_muscle_group).toBe("quads");
    expect(exercise.name).toBe("Plate Hack Squat");
    expect(exercise.sets).toBe(4);
    expect(exercise.reps).toBe(8);
  });

  it("detects custom exercises in an active session", () => {
    expect(
      sessionUsedCustomExercises([
        { isCustom: false },
        { isCustom: undefined },
      ]),
    ).toBe(false);
    expect(
      sessionUsedCustomExercises([
        { isCustom: false },
        { isCustom: true },
      ]),
    ).toBe(true);
  });

  it("propagates custom flag and muscle group into active session rows", () => {
    const active = createActiveExercisePreviewFromWorkoutExercise(
      createCustomWorkoutExercise({ name: "Landmine Twist", muscleGroup: "core" }),
    );

    expect(active.isCustom).toBe(true);
    expect(active.customMuscleGroup).toBe("core");
  });

  it("maps picker muscle groups into suggestion prefill fields", () => {
    expect(muscleGroupToSuggestionPrefill("biceps")).toEqual({
      coarse_group: "arms",
      primary_muscle_group: "biceps",
      primary_muscles: undefined,
      movement: "isolation",
    });
  });

  it("collects custom exercises from a finished session", () => {
    const exercises: ActiveExercisePreview[] = [
      {
        id: "1",
        name: "Plate Curl",
        subtitle: "",
        blockName: "Accessory",
        notes: null,
        restSeconds: 90,
        sets: [
          {
            id: "s1",
            label: "Set 1",
            targetReps: 12,
            targetDurationSec: null,
            loggedWeight: "",
            loggedReps: "",
            rir: "",
            completed: true,
          },
        ],
        isCustom: true,
        customMuscleGroup: "biceps",
      },
    ];

    expect(collectCustomExercisesForSuggestion(exercises)).toEqual([
      {
        name: "Plate Curl",
        coarse_group: "arms",
        primary_muscle_group: "biceps",
        movement: "isolation",
        sets: 1,
        reps: 12,
        rest_sec: 90,
      },
    ]);
  });

  it("builds a prefilled public suggestion URL", () => {
    const url = buildExerciseSuggestionUrl(
      [
        {
          name: "Plate Curl",
          coarse_group: "arms",
          primary_muscle_group: "biceps",
          sets: 3,
          reps: 10,
          rest_sec: 90,
          movement: "isolation",
        },
      ],
      { email: "athlete@example.com" },
    );

    expect(url.startsWith(`${CUSTOM_EXERCISE_SUGGESTION_URL}?`)).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get("name")).toBe("Plate Curl");
    expect(params.get("coarse_group")).toBe("arms");
    expect(params.get("primary_muscle_group")).toBe("biceps");
    expect(params.get("sets")).toBe("3");
    expect(params.get("reps")).toBe("10");
    expect(params.get("rest_sec")).toBe("90");
    expect(params.get("movement")).toBe("isolation");
    expect(params.get("email")).toBe("athlete@example.com");
  });

  it("marks saved custom catalog entries as custom workout exercises", () => {
    const exercise = catalogExerciseToWorkoutExercise({
      id: "custom:abc",
      name: "My Move",
      pickerGroup: "back",
      coarseGroup: "back",
      equipment: [],
      movement: "isolation",
      isCustom: true,
    });

    expect(exercise.is_custom).toBe(true);
    expect(exercise.custom_muscle_group).toBe("back");
  });
});
