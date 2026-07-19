import { describe, expect, it } from "vitest";

import {
  formatSuggestedNextSetPreview,
  getSuggestedNextSet,
  hasMeaningfulSuggestedNextSet,
  resolveSuggestedNextSetForWorkoutSet,
  selectHistoricalSetSnapshot,
} from "./suggestedNextSet";
import type { ActiveExercisePreview } from "../types";

describe("getSuggestedNextSet", () => {
  it("uses Brzycki ramping for low-rep strength sets", () => {
    expect(
      getSuggestedNextSet({
        exerciseName: "Bench Press",
        exerciseCategory: "strength",
        lastWeight: 225,
        lastReps: 3,
        unit: "lb",
      }),
    ).toMatchObject({ weight: 230, reps: 2, weightText: "230", repsText: "2" });
  });

  it("uses compound double progression", () => {
    expect(
      getSuggestedNextSet({
        exerciseName: "Bench Press",
        exerciseCategory: "compound",
        lastWeight: 85,
        lastReps: 8,
        unit: "lb",
      }),
    ).toMatchObject({ weight: 90, reps: 6, weightText: "90", repsText: "6" });
  });

  it("uses the next loadable lower-body step without overshooting", () => {
    expect(
      getSuggestedNextSet({
        exerciseName: "Back Squat",
        exerciseCategory: "compound",
        lastWeight: 225,
        lastReps: 8,
        unit: "lb",
      }),
    ).toMatchObject({ weight: 230, reps: 6, weightText: "230", repsText: "6" });
  });

  it("uses hypertrophy double progression", () => {
    expect(
      getSuggestedNextSet({
        exerciseName: "Barbell Row",
        exerciseCategory: "hypertrophy",
        lastWeight: 135,
        lastReps: 12,
        unit: "lb",
      }),
    ).toMatchObject({ weight: 140, reps: 8, weightText: "140", repsText: "8" });
  });

  it("uses isolation double progression inside the range", () => {
    expect(
      getSuggestedNextSet({
        exerciseName: "Lateral Raise",
        exerciseCategory: "isolation",
        lastWeight: 20,
        lastReps: 12,
        unit: "lb",
      }),
    ).toMatchObject({ weight: 20, reps: 13, weightText: "20", repsText: "13" });
  });

  it("uses isolation double progression at the top of the range", () => {
    expect(
      getSuggestedNextSet({
        exerciseName: "Lateral Raise",
        exerciseCategory: "isolation",
        lastWeight: 20,
        lastReps: 15,
        unit: "lb",
      }),
    ).toMatchObject({ weight: 25, reps: 10, weightText: "25", repsText: "10" });
  });

  it("falls back to planned values when no previous set exists", () => {
    expect(
      getSuggestedNextSet({
        exerciseName: "Custom Exercise",
        exerciseCategory: "hypertrophy",
        unit: "lb",
        plannedReps: 11,
      }),
    ).toMatchObject({ weight: null, reps: 11, repsText: "11", source: "planned" });
  });

  it("returns kg-friendly values when the display unit is metric", () => {
    const suggestion = getSuggestedNextSet({
      exerciseName: "Bench Press",
      exerciseCategory: "compound",
      lastWeight: 40,
      lastReps: 8,
      unit: "kg",
    });

    expect(suggestion).toMatchObject({
      weight: 42.5,
      reps: 6,
      weightText: "42.5",
      repsText: "6",
    });
  });
});

describe("formatSuggestedNextSetPreview", () => {
  it("formats weight and reps for the rest overlay", () => {
    const suggestion = getSuggestedNextSet({
      exerciseName: "Cable Fly",
      exerciseCategory: "isolation",
      lastWeight: 30,
      lastReps: 12,
      unit: "lb",
    });
    expect(formatSuggestedNextSetPreview(suggestion)).toMatch(/^\d+ lb × \d+$/);
  });
});

describe("hasMeaningfulSuggestedNextSet", () => {
  it("returns false for reps-only planned fallbacks", () => {
    expect(
      hasMeaningfulSuggestedNextSet(
        getSuggestedNextSet({
          exerciseName: "Incline Cable Fly",
          unit: "lb",
          plannedReps: 10,
        }),
      ),
    ).toBe(false);
  });

  it("returns true when a loadable weight is suggested", () => {
    expect(
      hasMeaningfulSuggestedNextSet(
        getSuggestedNextSet({
          exerciseName: "Bench Press",
          exerciseCategory: "compound",
          lastWeight: 85,
          lastReps: 8,
          unit: "lb",
        }),
      ),
    ).toBe(true);
  });
});

describe("resolveSuggestedNextSetForWorkoutSet", () => {
  it("prioritizes a completed set from the current workout over history", () => {
    const exercise: ActiveExercisePreview = {
      id: "ex-1",
      name: "Lateral Raise",
      subtitle: "",
      blockName: null,
      notes: null,
      restSeconds: null,
      sets: [
        {
          id: "set-1",
          label: "Set 1",
          targetReps: 12,
          targetDurationSec: null,
          loggedWeight: "20",
          loggedReps: "12",
          completed: true,
          weightUnit: "lb",
        },
        {
          id: "set-2",
          label: "Set 2",
          targetReps: 12,
          targetDurationSec: null,
          loggedWeight: "",
          loggedReps: "",
          completed: false,
        },
      ],
    };

    expect(
      resolveSuggestedNextSetForWorkoutSet({
        exercise,
        setIndex: 1,
        displayUnit: "lb",
        historicalSet: {
          exercise_key: "lateral raise",
          exercise_name: "Lateral Raise",
          set_position: 2,
          weight_lbs: 30,
          reps: 15,
          duration_sec: null,
          recorded_at: "2026-06-01T00:00:00Z",
        },
      }),
    ).toMatchObject({ weight: 20, reps: 13, source: "current_workout" });
  });

  it("converts the suggestion when the active set display unit changes", () => {
    const exercise: ActiveExercisePreview = {
      id: "ex-1",
      name: "Overhead Press",
      subtitle: "",
      blockName: null,
      notes: null,
      restSeconds: null,
      sets: [
        {
          id: "set-1",
          label: "Set 1",
          targetReps: 6,
          targetDurationSec: null,
          loggedWeight: "30",
          loggedReps: "6",
          completed: true,
          weightUnit: "lb",
        },
        {
          id: "set-2",
          label: "Set 2",
          targetReps: 6,
          targetDurationSec: null,
          loggedWeight: "",
          loggedReps: "",
          completed: false,
          weightUnit: "kg",
        },
      ],
    };

    expect(
      resolveSuggestedNextSetForWorkoutSet({
        exercise,
        setIndex: 1,
        displayUnit: "kg",
      }),
    ).toMatchObject({
      unit: "kg",
      weightText: "15",
      source: "current_workout",
    });
  });
});

describe("selectHistoricalSetSnapshot", () => {
  it("prefers the newest historical set over an older matching slot", () => {
    expect(
      selectHistoricalSetSnapshot(
        [
          {
            exercise_key: "bench press",
            exercise_name: "Bench Press",
            set_position: 1,
            weight_lbs: 135,
            reps: 8,
            duration_sec: null,
            recorded_at: "2026-06-01T00:00:00Z",
          },
          {
            exercise_key: "bench press",
            exercise_name: "Bench Press",
            set_position: 2,
            weight_lbs: 145,
            reps: 7,
            duration_sec: null,
            recorded_at: "2026-06-10T00:00:00Z",
          },
        ],
        1,
      ),
    ).toMatchObject({ set_position: 2, weight_lbs: 145, reps: 7 });
  });
});
