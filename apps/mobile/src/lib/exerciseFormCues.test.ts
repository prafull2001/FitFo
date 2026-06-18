import { describe, expect, it } from "vitest";

import {
  getExerciseFormCue,
  resolveWorkoutFormCue,
} from "./exerciseFormCues";

describe("exerciseFormCues", () => {
  it("returns a short bench press cue", () => {
    expect(getExerciseFormCue("Barbell Bench Press")).toBe(
      "Feet planted, elbows ~45°",
    );
  });

  it("prefers imported exercise notes over generated cues", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Barbell Bench Press",
        exerciseNotes: "Pause on chest for 1s",
      }),
    ).toBe("Pause on chest for 1s");
  });

  it("falls back to generated cues when no imported notes exist", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Hammer Curl",
        exerciseNotes: null,
      }),
    ).toBe("Elbows pinned, smooth reps");
  });

  it("returns null for unknown exercises", () => {
    expect(getExerciseFormCue("Quantum Flux Press")).toBeNull();
  });
});
