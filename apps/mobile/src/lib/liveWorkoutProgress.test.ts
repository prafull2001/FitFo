import { describe, expect, it } from "vitest";

import type { ActiveExercisePreview, ActiveSetPreview } from "../types";
import { deriveLiveWorkoutProgress } from "./liveWorkoutProgress";

function set(id: string, completed = false, skipped = false): ActiveSetPreview {
  return {
    id,
    label: id,
    targetReps: 8,
    targetDurationSec: null,
    loggedWeight: "",
    loggedReps: "",
    completed,
    skipped,
  };
}

function exercise(
  id: string,
  name: string,
  sets: ActiveSetPreview[],
  supersetId?: string,
): ActiveExercisePreview {
  return {
    id,
    name,
    subtitle: "",
    blockName: null,
    notes: null,
    restSeconds: 90,
    sets,
    supersetId,
  };
}

describe("deriveLiveWorkoutProgress", () => {
  it("starts immediately for an empty manual workout", () => {
    expect(deriveLiveWorkoutProgress([], null, false, null, 1_000)).toEqual({
      exerciseName: "Add your first exercise",
      currentSet: 1,
      totalSets: 1,
      phase: "ready",
      restEndAt: null,
      nextSet: null,
    });
  });

  it("starts on the first exercise and set", () => {
    const result = deriveLiveWorkoutProgress(
      [exercise("bench", "Bench Press", [set("1"), set("2")])],
      null,
      false,
      null,
      1_000,
    );

    expect(result).toMatchObject({
      exerciseName: "Bench Press",
      currentSet: 1,
      totalSets: 2,
      phase: "active",
      nextSet: null,
    });
  });

  it("shows the actual next set during rest without skipping one", () => {
    const result = deriveLiveWorkoutProgress(
      [exercise("bench", "Bench Press", [set("1", true), set("2"), set("3")])],
      61_000,
      false,
      null,
      1_000,
    );

    expect(result).toMatchObject({
      exerciseName: "Bench Press",
      currentSet: 2,
      phase: "rest",
      restEndAt: 61_000,
      nextSet: 2,
    });
  });

  it("moves up next to the first set of the following exercise", () => {
    const result = deriveLiveWorkoutProgress(
      [
        exercise("bench", "Bench Press", [set("1", true)]),
        exercise("row", "Cable Row", [set("1"), set("2")]),
      ],
      61_000,
      false,
      null,
      1_000,
    );

    expect(result).toMatchObject({
      exerciseName: "Cable Row",
      currentSet: 1,
      totalSets: 2,
      phase: "rest",
      nextSet: 1,
    });
  });

  it("ignores skipped sets and follows superset workout order", () => {
    const result = deriveLiveWorkoutProgress(
      [
        exercise("curl", "Curl", [set("c1", true), set("c2")], "arms"),
        exercise("pushdown", "Pushdown", [set("p1", false, true), set("p2")], "arms"),
      ],
      null,
      false,
      null,
      1_000,
    );

    expect(result).toMatchObject({ exerciseName: "Curl", currentSet: 2 });
  });

  it("removes the fixed deadline while a rest is paused", () => {
    const result = deriveLiveWorkoutProgress(
      [exercise("bench", "Bench Press", [set("1", true), set("2")])],
      61_000,
      true,
      10_000,
      30_000,
    );

    expect(result).toMatchObject({
      phase: "ready",
      restEndAt: null,
      nextSet: null,
    });
  });
});
