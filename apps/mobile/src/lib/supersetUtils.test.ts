import { describe, expect, it } from "vitest";

import { findCursor } from "../components/workout/workoutUtils";
import {
  resolveRestNextCursorAfterLoggedSet,
  resolveRestSecondsAfterLoggedSet,
} from "../components/workout/workoutRestTimer";
import {
  buildWorkoutOrder,
  SUPERSET_TRANSITION_REST_SEC,
} from "./supersetUtils";
import type { ActiveExercisePreview } from "../types";

function makeExercise(
  name: string,
  setCount: number,
  supersetId?: string | null,
): ActiveExercisePreview {
  return {
    id: name,
    name,
    subtitle: "",
    blockName: null,
    notes: null,
    restSeconds: 120,
    supersetId: supersetId ?? null,
    sets: Array.from({ length: setCount }, (_, index) => ({
      id: `${name}-set-${index + 1}`,
      label: `Set ${index + 1}`,
      targetReps: 10,
      targetDurationSec: null,
      loggedWeight: "",
      loggedReps: "",
      completed: false,
    })),
  };
}

describe("superset workout order", () => {
  it("alternates exercises within a superset before moving to the next round", () => {
    const exercises = [
      makeExercise("Bench Press", 2, "ss-1"),
      makeExercise("Row", 2, "ss-1"),
    ];

    expect(buildWorkoutOrder(exercises)).toEqual([
      { exerciseIndex: 0, setIndex: 0 },
      { exerciseIndex: 1, setIndex: 0 },
      { exerciseIndex: 0, setIndex: 1 },
      { exerciseIndex: 1, setIndex: 1 },
    ]);
  });

  it("advances to the partner exercise after logging the first superset set", () => {
    const exercises = [
      {
        ...makeExercise("Bench Press", 2, "ss-1"),
        sets: [
          { ...makeExercise("Bench Press", 1).sets[0], completed: true },
          makeExercise("Bench Press", 2).sets[1],
        ],
      },
      makeExercise("Row", 2, "ss-1"),
    ];

    expect(findCursor(exercises)).toEqual({ exerciseIndex: 1, setIndex: 0 });
  });

  it("uses a short transition rest inside a superset round", () => {
    const exercises = [
      makeExercise("Bench Press", 2, "ss-1"),
      makeExercise("Row", 2, "ss-1"),
    ];

    const rest = resolveRestSecondsAfterLoggedSet(
      exercises,
      { exerciseIndex: 0, setIndex: 0 },
      { exerciseIndex: 1, setIndex: 0 },
      90,
      150,
    );

    expect(rest).toBe(SUPERSET_TRANSITION_REST_SEC);
  });

  it("uses full rest after completing a superset round", () => {
    const exercises = [
      makeExercise("Bench Press", 2, "ss-1"),
      makeExercise("Row", 2, "ss-1"),
    ];

    const rest = resolveRestSecondsAfterLoggedSet(
      exercises,
      { exerciseIndex: 1, setIndex: 0 },
      { exerciseIndex: 0, setIndex: 1 },
      90,
      150,
    );

    expect(rest).toBe(120);
  });

  it("rests toward the next set of a peeked-ahead exercise, not an earlier incomplete one", () => {
    const calf = makeExercise("Calf Raise", 3);
    const legExt = {
      ...makeExercise("Leg Extension", 3),
      sets: [
        { ...makeExercise("Leg Extension", 1).sets[0], completed: true },
        makeExercise("Leg Extension", 3).sets[1],
        makeExercise("Leg Extension", 3).sets[2],
      ],
    };
    const exercises = [calf, legExt];

    // Global cursor is still calf set 0, but the athlete just logged LE set 0.
    expect(findCursor(exercises)).toEqual({ exerciseIndex: 0, setIndex: 0 });
    expect(
      resolveRestNextCursorAfterLoggedSet(exercises, {
        exerciseIndex: 1,
        setIndex: 0,
      }),
    ).toEqual({ exerciseIndex: 1, setIndex: 1 });
  });
});
