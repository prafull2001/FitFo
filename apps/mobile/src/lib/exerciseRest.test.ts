import { describe, expect, it } from "vitest";

import {
  COMPOUND_REST_SEC,
  ISOLATION_REST_SEC,
  suggestRestSecondsForExercise,
} from "./exerciseRest";

describe("suggestRestSecondsForExercise", () => {
  it("uses 3 minutes for compound catalog lifts", () => {
    expect(suggestRestSecondsForExercise("Barbell Back Squat")).toBe(COMPOUND_REST_SEC);
    expect(suggestRestSecondsForExercise("Machine Shoulder Press")).toBe(COMPOUND_REST_SEC);
    expect(suggestRestSecondsForExercise("Bench Press")).toBe(COMPOUND_REST_SEC);
  });

  it("uses shorter rest for isolation catalog lifts", () => {
    expect(suggestRestSecondsForExercise("Lateral Raise")).toBe(ISOLATION_REST_SEC);
    expect(suggestRestSecondsForExercise("Tricep Pushdown")).toBe(ISOLATION_REST_SEC);
  });

  it("infers compound vs isolation from free-text names", () => {
    expect(suggestRestSecondsForExercise("Reverse Pec Deck")).toBe(ISOLATION_REST_SEC);
    expect(suggestRestSecondsForExercise("JM Press")).toBe(COMPOUND_REST_SEC);
    expect(suggestRestSecondsForExercise("Custom Cable Curl")).toBe(ISOLATION_REST_SEC);
  });
});
