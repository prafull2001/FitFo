import { describe, expect, it } from "vitest";

import {
  createCustomWorkoutExercise,
  CUSTOM_EXERCISE_SUGGESTION_URL,
  sessionUsedCustomExercises,
} from "./customExercise";
import { catalogExerciseToWorkoutExercise } from "./exerciseSubstitutions";
import { createActiveExercisePreviewFromWorkoutExercise } from "../components/workout/workoutUtils";

describe("customExercise", () => {
  it("marks created exercises as custom", () => {
    const exercise = createCustomWorkoutExercise({
      name: "Plate Hack Squat",
      workingSets: 4,
      workingReps: 8,
    });

    expect(exercise.is_custom).toBe(true);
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

  it("propagates custom flag into active session rows", () => {
    const active = createActiveExercisePreviewFromWorkoutExercise(
      createCustomWorkoutExercise({ name: "Landmine Twist" }),
    );

    expect(active.isCustom).toBe(true);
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
  });

  it("uses the public exercise suggestion URL", () => {
    expect(CUSTOM_EXERCISE_SUGGESTION_URL).toBe(
      "https://fitfo.app/exercise-suggestion",
    );
  });
});
