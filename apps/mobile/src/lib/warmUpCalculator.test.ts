import { describe, expect, it } from "vitest";

import {
  buildWarmUpSets,
  insertWarmUpSetsIntoExercise,
  roundWarmUpWeight,
  warmUpSetsToActiveSets,
} from "./warmUpCalculator";
import type { ActiveExercisePreview } from "../types";

describe("buildWarmUpSets", () => {
  it("builds percentage-based warm-up sets rounded to plate increments", () => {
    const sets = buildWarmUpSets({
      targetWeight: 225,
      unit: "lb",
      exerciseName: "Bench Press (Barbell)",
      includeBarSet: false,
    });

    expect(sets).toHaveLength(3);
    expect(sets[0]).toMatchObject({ weight: 90, reps: 5, percent: 40 });
    expect(sets[1]).toMatchObject({ weight: 135, reps: 5, percent: 60 });
    expect(sets[2]).toMatchObject({ weight: 180, reps: 3, percent: 80 });
  });

  it("adds an empty bar set for barbell exercises", () => {
    const sets = buildWarmUpSets({
      targetWeight: 185,
      unit: "lb",
      exerciseName: "Barbell Row",
    });

    expect(sets[0]).toMatchObject({ weight: 45, reps: 10, percent: 0 });
  });
});

describe("roundWarmUpWeight", () => {
  it("rounds to the nearest increment", () => {
    expect(roundWarmUpWeight(92, 5)).toBe(90);
    expect(roundWarmUpWeight(93, 5)).toBe(95);
  });
});

describe("insertWarmUpSetsIntoExercise", () => {
  it("prepends warm-up sets and keeps working sets", () => {
    const exercise: ActiveExercisePreview = {
      id: "bench",
      name: "Bench Press",
      subtitle: "",
      blockName: null,
      notes: null,
      restSeconds: 90,
      sets: [
        {
          id: "s-1",
          label: "Set 1",
          targetReps: 5,
          targetDurationSec: null,
          loggedWeight: "",
          loggedReps: "",
          completed: false,
        },
      ],
    };

    const warmUps = warmUpSetsToActiveSets(
      buildWarmUpSets({
        targetWeight: 225,
        unit: "lb",
        exerciseName: exercise.name,
        includeBarSet: false,
      }),
      exercise.id,
    );

    const next = insertWarmUpSetsIntoExercise(exercise, warmUps);
    expect(next.sets).toHaveLength(4);
    expect(next.sets.slice(0, 3).every((set) => set.isWarmup)).toBe(true);
    expect(next.sets[3]?.isWarmup).toBeFalsy();
  });
});
