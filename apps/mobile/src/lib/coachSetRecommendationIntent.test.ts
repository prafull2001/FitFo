import { describe, expect, it } from "vitest";

import {
  hasPendingSetOnFocusExercise,
  resolveCoachSetRecommendationIntent,
} from "./coachSetRecommendationIntent";
import type { WorkoutContext } from "./chat";
import type { ActiveExercisePreview, ActiveSetPreview } from "../types";

function makeSet(overrides: Partial<ActiveSetPreview> = {}): ActiveSetPreview {
  return {
    id: "set-1",
    label: "Set 1",
    targetReps: 8,
    targetDurationSec: null,
    loggedWeight: "",
    loggedReps: "",
    completed: false,
    ...overrides,
  };
}

function makeExercise(
  name: string,
  sets: ActiveSetPreview[],
): ActiveExercisePreview {
  return {
    id: "ex-1",
    name,
    subtitle: "",
    blockName: null,
    restSeconds: 120,
    notes: null,
    sets,
  };
}

describe("resolveCoachSetRecommendationIntent", () => {
  it("requests the next set when more sets remain on the same exercise", () => {
    const exercises = [
      makeExercise("Bench Press", [
        makeSet({ completed: true }),
        makeSet({ id: "set-2", label: "Set 2", completed: false }),
      ]),
    ];

    expect(
      resolveCoachSetRecommendationIntent({
        exercises,
        loggedCursor: { exerciseIndex: 0, setIndex: 0 },
        nextCursor: { exerciseIndex: 0, setIndex: 1 },
      }),
    ).toEqual({ kind: "next_set" });
  });

  it("transitions to the next exercise after the final set", () => {
    const exercises = [
      makeExercise("Bench Press", [
        makeSet({ completed: true }),
        makeSet({ id: "set-2", label: "Set 2", completed: true }),
      ]),
      makeExercise("Incline Press", [makeSet({ id: "set-3", label: "Set 1" })]),
    ];

    expect(
      resolveCoachSetRecommendationIntent({
        exercises,
        loggedCursor: { exerciseIndex: 0, setIndex: 1 },
        nextCursor: { exerciseIndex: 1, setIndex: 0 },
      }),
    ).toEqual({
      kind: "exercise_transition",
      completedExercise: "Bench Press",
      nextExercise: "Incline Press",
    });
  });

  it("skips recommendations when the workout is finished", () => {
    const exercises = [
      makeExercise("Bench Press", [makeSet({ completed: true })]),
    ];

    expect(
      resolveCoachSetRecommendationIntent({
        exercises,
        loggedCursor: { exerciseIndex: 0, setIndex: 0 },
        nextCursor: null,
      }),
    ).toEqual({ kind: "none" });
  });
});

describe("hasPendingSetOnFocusExercise", () => {
  it("returns false when the focus exercise is already complete", () => {
    const workout = {
      current_exercise_index: 1,
      current_set_number: 3,
      exercises: [
        {
          name: "Bench Press",
          sets: 3,
          sets_completed: 3,
        },
      ],
      workout_complete: false,
    } satisfies WorkoutContext;

    expect(hasPendingSetOnFocusExercise(workout)).toBe(false);
  });

  it("returns true when another set remains on the focus exercise", () => {
    const workout = {
      current_exercise_index: 1,
      current_set_number: 2,
      exercises: [
        {
          name: "Bench Press",
          sets: 3,
          sets_completed: 1,
        },
      ],
      workout_complete: false,
    } satisfies WorkoutContext;

    expect(hasPendingSetOnFocusExercise(workout)).toBe(true);
  });

  it("returns true on the final pending set of an exercise", () => {
    const workout = {
      current_exercise_index: 1,
      current_set_number: 3,
      exercises: [
        {
          name: "Bench Press",
          sets: 3,
          sets_completed: 2,
        },
      ],
      workout_complete: false,
    } satisfies WorkoutContext;

    expect(hasPendingSetOnFocusExercise(workout)).toBe(true);
  });
});
