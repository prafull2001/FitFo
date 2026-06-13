import { describe, expect, it } from "vitest";

import {
  getExerciseSwapRecommendations,
  matchCatalogExercise,
  searchCatalogExercises,
} from "./exerciseSubstitutions";

describe("matchCatalogExercise", () => {
  it("matches common aliases to catalog entries", () => {
    expect(matchCatalogExercise("Bench Press")?.name).toBe("Barbell Bench Press");
    expect(matchCatalogExercise("Lat Pulldown")?.name).toBe("Lat Pulldown");
    expect(matchCatalogExercise("RDL")?.name).toBe("Romanian Deadlift");
  });
});

describe("getExerciseSwapRecommendations", () => {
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

describe("searchCatalogExercises", () => {
  it("finds exercises by partial query", () => {
    const recs = searchCatalogExercises("curl");
    expect(recs.some((item) => item.name.includes("Curl"))).toBe(true);
  });
});
