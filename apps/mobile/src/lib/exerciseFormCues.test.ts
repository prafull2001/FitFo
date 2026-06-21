import { describe, expect, it } from "vitest";

import {
  alignRepMentionsWithTarget,
  extractCoachingSegments,
  formatCoachCueLines,
  getExerciseFormCue,
  resolveCoachCueLines,
  resolveWorkoutFormCue,
} from "./exerciseFormCues";

describe("exerciseFormCues", () => {
  it("returns a short bench press cue", () => {
    expect(getExerciseFormCue("Barbell Bench Press")).toBe(
      "Feet planted, elbows ~45°",
    );
  });

  it("filters generic rep-range boilerplate from imported notes", () => {
    expect(
      extractCoachingSegments(
        "Target 6-8 reps for each working set. Pause on chest for 1s",
      ),
    ).toEqual(["Pause on chest for 1s"]);
  });

  it("replaces contradictory rep ranges with the set target", () => {
    expect(alignRepMentionsWithTarget("Target 6-8 reps at controlled tempo", 6)).toBe(
      "6 reps at controlled tempo",
    );
  });

  it("uses coaching notes and mechanical cues without generic programming", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Barbell Bench Press",
        exerciseNotes: "Pause on chest for 1s",
        targetReps: 6,
      }),
    ).toBe("Pause on chest for 1s · Feet planted, elbows ~45° · Hit 6 reps");
  });

  it("shows contextual deadlift cues for a 6-rep set instead of 6-8 boilerplate", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Barbell Deadlift",
        exerciseNotes: "Target 6-8 reps for each working set.",
        targetReps: 6,
      }),
    ).toBe("Hinge hips, bar stays close · Hit 6 reps");
  });

  it("updates dynamically when the set target changes", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Barbell Deadlift",
        exerciseNotes: "Target 6-8 reps for each working set.",
        targetReps: 5,
      }),
    ).toBe("Hinge hips, bar stays close · Hit 5 reps");
  });

  it("builds timed cues from the current set duration target", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Plank",
        exerciseNotes: null,
        targetDurationSec: 45,
      }),
    ).toBe("Ribs down, breathe steady · Hold steady for 45s");
  });

  it("falls back to generated cues when no imported notes exist", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Hammer Curl",
        exerciseNotes: null,
        targetReps: 10,
      }),
    ).toBe("Elbows pinned, smooth reps · Hit 10 reps");
  });

  it("returns null for unknown exercises without notes or targets", () => {
    expect(
      resolveWorkoutFormCue({
        exerciseName: "Quantum Flux Press",
        exerciseNotes: null,
      }),
    ).toBeNull();
  });

  it("drops rep targets already shown in the exercise subtitle", () => {
    expect(
      formatCoachCueLines("Lead with elbows, no swinging · Hit 8 reps", {
        targetReps: 8,
      }),
    ).toEqual(["Lead with elbows, no swinging"]);
  });

  it("turns generic imported notes into contextual cue lines", () => {
    expect(
      resolveCoachCueLines({
        exerciseName: "Cable Lateral Raises",
        exerciseNotes: "Target 6-8 reps for each working set.",
        sets: [{ targetReps: 8 }],
      }),
    ).toEqual(["Lead with elbows, no swinging"]);
  });
});
