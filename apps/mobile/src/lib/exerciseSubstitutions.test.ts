import { describe, expect, it } from "vitest";

import {
  browseCatalogExercises,
  getExerciseSwapRecommendations,
  matchCatalogExercise,
  PICKER_MUSCLE_FILTERS,
  searchCatalogExercises,
} from "./exerciseSubstitutions";

describe("matchCatalogExercise", () => {
  it("matches common aliases to catalog entries", () => {
    expect(matchCatalogExercise("Bench Press")?.name).toBe("Barbell Bench Press");
    expect(matchCatalogExercise("Lat Pulldown")?.name).toBe("Lat Pulldown");
    expect(matchCatalogExercise("RDL")?.name).toBe("Romanian Deadlift");
    expect(matchCatalogExercise("Chest Press Machine")?.name).toBe("Machine Chest Press");
    expect(matchCatalogExercise("Incline Machine Chest Press")?.name).toBe(
      "Incline Machine Chest Press",
    );
    expect(matchCatalogExercise("Reverse Pec Deck")?.name).toBe("Reverse Pec Deck");
  });
});

describe("getExerciseSwapRecommendations", () => {
  it("respects available equipment when suggesting swaps", () => {
    const recs = getExerciseSwapRecommendations("Flat Press", {
      workoutType: "hypertrophy",
      muscleGroups: ["chest"],
      equipment: ["bodyweight", "pull-up bar", "dip station"],
    });

    expect(recs.length).toBeGreaterThan(0);
    expect(recs.some((item) => /bench press|barbell/i.test(item.name))).toBe(false);
  });

  it("suggests same-muscle alternatives for a chest exercise", () => {
    const recs = getExerciseSwapRecommendations("Barbell Bench Press", {
      workoutType: "hypertrophy",
      muscleGroups: ["chest"],
      equipment: ["barbell", "dumbbell", "cable"],
    });

    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((item) => item.name !== "Barbell Bench Press")).toBe(true);
    expect(recs.some((item) => /chest|compound|isolation/i.test(item.reason))).toBe(true);
  });

  it("suggests cardio alternatives for cardio sessions", () => {
    const recs = getExerciseSwapRecommendations("Treadmill Run", {
      workoutType: "cardio",
    });

    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((item) => item.reason.toLowerCase().includes("cardio"))).toBe(true);
  });

  it("excludes exercises already in the workout", () => {
    const recs = getExerciseSwapRecommendations("Lat Pulldown", {
      excludeNames: ["Pull-Up", "Chin-Up"],
    });

    expect(recs.some((item) => item.name === "Pull-Up")).toBe(false);
    expect(recs.some((item) => item.name === "Chin-Up")).toBe(false);
  });
});

describe("browseCatalogExercises", () => {
  it("includes the full seeded catalog", () => {
    expect(browseCatalogExercises({}).length).toBeGreaterThanOrEqual(200);
  });

  it("exposes a filter chip for every major muscle group", () => {
    expect(PICKER_MUSCLE_FILTERS).toEqual([
      "all",
      "chest",
      "back",
      "shoulders",
      "biceps",
      "triceps",
      "core",
      "lower_back",
      "quads",
      "hamstrings",
      "glutes",
      "adductors",
      "abductors",
      "calves",
    ]);
  });

  it("filters by granular muscle group", () => {
    const biceps = browseCatalogExercises({ muscleGroup: "biceps" });
    expect(biceps.length).toBeGreaterThan(10);
    expect(biceps.every((entry) => entry.pickerGroup === "biceps")).toBe(true);
  });

  it("includes saved custom exercises in browse results", () => {
    const results = browseCatalogExercises({
      customExercises: [
        {
          id: "abc-123",
          name: "My Cable Thing",
          muscle_group: "back",
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect(results.some((entry) => entry.name === "My Cable Thing")).toBe(true);
    expect(results.find((entry) => entry.name === "My Cable Thing")?.isCustom).toBe(true);
  });

  it("lists saved custom exercises after the catalog", () => {
    const results = browseCatalogExercises({
      customExercises: [
        {
          id: "older",
          name: "Alpha Custom",
          muscle_group: "back",
          created_at: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "newer",
          name: "Zulu Custom",
          muscle_group: "back",
          created_at: "2026-01-02T00:00:00.000Z",
        },
      ],
    });

    const customIndexes = results
      .map((entry, index) => (entry.isCustom ? index : -1))
      .filter((index) => index >= 0);
    const catalogIndexes = results
      .map((entry, index) => (!entry.isCustom ? index : -1))
      .filter((index) => index >= 0);

    expect(customIndexes.length).toBe(2);
    expect(Math.max(...catalogIndexes)).toBeLessThan(Math.min(...customIndexes));
    expect(results.at(-1)?.name).toBe("Zulu Custom");
  });
});

describe("searchCatalogExercises", () => {
  it("finds exercises by partial query", () => {
    const recs = searchCatalogExercises("curl");
    expect(recs.some((item) => item.name.includes("Curl"))).toBe(true);
  });

  it("ranks stronger name matches before loose ones", () => {
    const recs = searchCatalogExercises("bench press");
    expect(recs.length).toBeGreaterThan(0);
    expect(recs[0]?.name.toLowerCase()).toContain("bench");
    const scores = recs.map((item) => item.score);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });
});
