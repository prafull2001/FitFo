import { describe, expect, it } from "vitest";

import {
  alignRepMentionsWithTarget,
  extractCoachingSegments,
  extractPlanCoachNotes,
  formatCoachCueLines,
  getExerciseFormCue,
  getExerciseFormGuideSteps,
  resolveActiveSetCueLines,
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

  it("splits long goal-anchor notes into readable plan lines", () => {
    const note =
      "This is a goal-anchor movement for your horizontal press work — we keep this pattern every week. " +
      "Target 3×5-9 at RPE 8-9. Leave 1 rep in reserve on the last set. " +
      "Add load next week only if every set was pain-free.";
    const lines = extractPlanCoachNotes(note, { sets: 3, reps: "5-9" });
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.some((line) => /goal-anchor/i.test(line))).toBe(true);
    expect(lines.some((line) => /leave 1 rep/i.test(line))).toBe(true);
    expect(lines.every((line) => !/^target\s3/i.test(line))).toBe(true);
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
    ).toBe("Ribs down, breathe steady · Hold steady for 45 seconds");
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

  it("keeps active-set cues short and drops plan-level coaching paragraphs", () => {
    const note =
      "This is a goal-anchor movement for your horizontal push work — we keep this pattern every week. " +
      "Target 3×5-9 at RPE 8-9. Last set to 1 rep shy — dial in form and loads. " +
      "Advanced: push the top set when all working sets are clean; otherwise repeat. " +
      "Baseline week: log every set — we progress from here based on your check-in.";
    const lines = resolveActiveSetCueLines({
      exerciseName: "Barbell Bench Press",
      exerciseNotes: note,
      targetReps: 5,
    });
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines.some((line) => /last set|rep shy/i.test(line))).toBe(true);
    expect(lines.some((line) => /feet planted/i.test(line))).toBe(true);
    expect(lines.every((line) => !/goal-anchor|baseline week|advanced:/i.test(line))).toBe(
      true,
    );
  });

  it("surfaces coach notes ahead of catalog mechanical cues", () => {
    const lines = resolveActiveSetCueLines({
      exerciseName: "Barbell Bench Press",
      exerciseNotes: "Pause one count on the chest. Drive through your heels.",
      targetReps: 5,
    });
    expect(lines[0]).toMatch(/pause one count/i);
    expect(lines.some((line) => /feet planted/i.test(line))).toBe(true);
  });

  it("falls back to a short coach note when only plan-level lines exist", () => {
    const lines = resolveActiveSetCueLines({
      exerciseName: "Quantum Flux Press",
      exerciseNotes: "Goal-anchor movement — keep this pattern every week.",
    });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]!.length).toBeLessThanOrEqual(96);
  });

  it("never surfaces a rep-target line, keeping only the form cue (em dash)", () => {
    const lines = resolveActiveSetCueLines({
      exerciseName: "Incline Dumbbell Press",
      exerciseNotes: "Target 8—12 controlled reps for each working set",
    });
    expect(lines.every((line) => !/reps?/i.test(line))).toBe(true);
    expect(lines).toEqual(["Retract shoulders, press up and in"]);
  });

  it("returns multi-step unilateral pulldown guidance for sparse catalog rows", () => {
    const steps = getExerciseFormGuideSteps("Single-Arm Lat Pulldown");
    expect(steps.length).toBeGreaterThanOrEqual(3);
    expect(steps.some((step) => /elbow/i.test(step.text))).toBe(true);
    expect(steps.some((step) => /one hand|single/i.test(step.text))).toBe(true);
  });
});
