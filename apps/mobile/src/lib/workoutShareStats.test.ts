import { describe, expect, it } from "vitest";

import { getSessionHighlightSets } from "./workoutShareStats";
import type { ActiveExercisePreview } from "../types";

describe("getSessionHighlightSets", () => {
  it("offers a completed set even when only its planned reps were recorded", () => {
    const exercises: ActiveExercisePreview[] = [
      {
        id: "leg-press",
        name: "Leg Press",
        subtitle: "",
        blockName: null,
        notes: null,
        restSeconds: null,
        sets: [
          {
            id: "set-1",
            label: "Set 1",
            targetReps: 10,
            targetDurationSec: null,
            loggedWeight: "",
            loggedReps: "",
            completed: true,
          },
        ],
      },
    ];

    expect(getSessionHighlightSets(exercises)).toEqual([
      expect.objectContaining({
        exerciseName: "Leg Press",
        valueLabel: "10 reps",
      }),
    ]);
  });

  it("labels timed sets in seconds instead of reps", () => {
    const exercises: ActiveExercisePreview[] = [
      {
        id: "rowing",
        name: "Rowing Machine",
        subtitle: "",
        blockName: null,
        notes: null,
        restSeconds: null,
        sets: [
          {
            id: "set-1",
            label: "Set 1",
            targetReps: null,
            targetDurationSec: 60,
            loggedWeight: "",
            loggedReps: "90",
            completed: true,
          },
        ],
      },
    ];

    expect(getSessionHighlightSets(exercises)).toEqual([
      expect.objectContaining({
        exerciseName: "Rowing Machine",
        valueLabel: "90 seconds",
      }),
    ]);
  });
});
