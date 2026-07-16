import { describe, expect, it } from "vitest";

import {
  buildShareExerciseLines,
  buildWorkoutMuscleShareData,
  buildWorkoutMuscleSplitRows,
} from "./workoutShareMuscleData";
import type { ActiveExercisePreview } from "../types";

const sampleExercises: ActiveExercisePreview[] = [
  {
    id: "row",
    name: "Bent Over Row (Barbell)",
    subtitle: "",
    blockName: null,
    notes: null,
    restSeconds: null,
    sets: [
      {
        id: "set-1",
        label: "Set 1",
        targetReps: 8,
        targetDurationSec: null,
        loggedWeight: "135",
        loggedReps: "8",
        completed: true,
      },
    ],
  },
  {
    id: "thrust",
    name: "Hip Thrust (Barbell)",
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
        loggedWeight: "185",
        loggedReps: "10",
        completed: true,
      },
    ],
  },
];

describe("buildShareExerciseLines", () => {
  it("returns completed exercises with set counts", () => {
    expect(buildShareExerciseLines(sampleExercises)).toEqual([
      { id: "row", label: "Bent Over Row (Barbell)", setCount: 1 },
      { id: "thrust", label: "Hip Thrust (Barbell)", setCount: 1 },
    ]);
  });
});

describe("buildWorkoutMuscleShareData", () => {
  it("maps completed sets into radar and body slug data", () => {
    const data = buildWorkoutMuscleShareData(sampleExercises);
    expect(data.radarValues.Back).toBeGreaterThan(0);
    expect(data.radarValues.Legs).toBeGreaterThan(0);
    expect(data.bodySlugs.length).toBeGreaterThan(0);
  });
});

describe("buildWorkoutMuscleSplitRows", () => {
  it("returns percentage rows sorted by share of completed sets", () => {
    const rows = buildWorkoutMuscleSplitRows(sampleExercises);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.percent).toBeGreaterThan(0);
    expect(rows.reduce((sum, row) => sum + row.percent, 0)).toBe(100);
  });
});
