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
import { createActiveExercisePreviewFromWorkoutExercise, inferSessionWeightUnitFromExercises, insertExercisesAfterIndex, remapCursorAfterExerciseReorder, resolveInsertAfterExerciseIndex } from "../components/workout/workoutUtils";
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

  it("infers the last explicit session weight unit", () => {
    const exercises: ActiveExercisePreview[] = [
      {
        id: "ex-1",
        name: "Bench",
        subtitle: "",
        blockName: "Main",
        notes: null,
        restSeconds: 120,
        sets: [
          { id: "s-1", label: "Set 1", loggedWeight: "135", loggedReps: "8", completed: true, weightUnit: "lb" },
          { id: "s-2", label: "Set 2", loggedWeight: "", loggedReps: "", completed: false, weightUnit: "kg" },
        ],
      },
    ];

    expect(inferSessionWeightUnitFromExercises(exercises, "lb")).toBe("kg");
    expect(inferSessionWeightUnitFromExercises([], "lb")).toBe("lb");
  });

  it("stamps default weight units on new active exercises", () => {
    const active = createActiveExercisePreviewFromWorkoutExercise(
      createCustomWorkoutExercise({ name: "Curl", muscleGroup: "biceps" }),
      { defaultWeightUnit: "kg" },
    );

    expect(active.sets.every((set) => set.weightUnit === "kg")).toBe(true);
  });

  it("remaps the active cursor after exercise reorder", () => {
    const exercises: ActiveExercisePreview[] = [
      {
        id: "ex-a",
        name: "A",
        subtitle: "",
        blockName: "Main",
        notes: null,
        restSeconds: 90,
        sets: [{ id: "s-a1", label: "Set 1", loggedWeight: "", loggedReps: "", completed: false }],
      },
      {
        id: "ex-b",
        name: "B",
        subtitle: "",
        blockName: "Main",
        notes: null,
        restSeconds: 90,
        sets: [{ id: "s-b1", label: "Set 1", loggedWeight: "", loggedReps: "", completed: false }],
      },
    ];
    const reordered = [exercises[1]!, exercises[0]!];

    expect(
      remapCursorAfterExerciseReorder(exercises, reordered, {
        exerciseIndex: 1,
        setIndex: 0,
      }),
    ).toEqual({ exerciseIndex: 0, setIndex: 0 });
  });

  it("inserts new exercises after the current in-progress movement", () => {
    const exercises: ActiveExercisePreview[] = [
      {
        id: "ex-a",
        name: "Cable Fly",
        subtitle: "",
        blockName: "Main",
        notes: null,
        restSeconds: 90,
        sets: [{ id: "s-a1", label: "Set 1", loggedWeight: "", loggedReps: "", completed: true }],
      },
      {
        id: "ex-b",
        name: "Incline Press",
        subtitle: "",
        blockName: "Main",
        notes: null,
        restSeconds: 90,
        sets: [{ id: "s-b1", label: "Set 1", loggedWeight: "", loggedReps: "", completed: false }],
      },
      {
        id: "ex-c",
        name: "Lat Pulldown",
        subtitle: "",
        blockName: "Main",
        notes: null,
        restSeconds: 90,
        sets: [{ id: "s-c1", label: "Set 1", loggedWeight: "", loggedReps: "", completed: false }],
      },
    ];
    const added = createActiveExercisePreviewFromWorkoutExercise(
      createCustomWorkoutExercise({ name: "Lateral Raise", muscleGroup: "shoulders" }),
    );

    expect(resolveInsertAfterExerciseIndex(exercises)).toBe(1);
    const { exercises: next, firstAddedIndex } = insertExercisesAfterIndex(
      exercises,
      [added],
      resolveInsertAfterExerciseIndex(exercises),
    );

    expect(firstAddedIndex).toBe(2);
    expect(next.map((exercise) => exercise.name)).toEqual([
      "Cable Fly",
      "Incline Press",
      "Lateral Raise",
      "Lat Pulldown",
    ]);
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
