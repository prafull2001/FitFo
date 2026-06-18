import { describe, expect, it } from "vitest";

import { buildCoachQuickPrompts } from "./coachQuickPrompts";
import { hasPendingSetOnFocusExercise } from "./coachSetRecommendationIntent";
import type { WorkoutContext } from "./chat";

describe("buildCoachQuickPrompts", () => {
  it("prioritizes progression prompts when another set remains", () => {
    const workout = {
      current_exercise_index: 1,
      current_exercise_name: "Bench Press",
      current_set_number: 3,
      last_2_completed_sets_summary: "Bench set 1: 135 lb · 10 reps; Bench set 2: 185 lb · 8 reps",
      completed_set_count: 2,
      exercises: [{ name: "Bench Press", sets: 3, sets_completed: 2 }],
      has_pending_set_on_focus_exercise: true,
      workout_complete: false,
    } satisfies WorkoutContext;

    expect(hasPendingSetOnFocusExercise(workout)).toBe(true);
    const prompts = buildCoachQuickPrompts(workout);

    expect(prompts).toHaveLength(3);
    expect(prompts[0]?.label).toBe("Next weight");
    expect(prompts[1]?.message).toContain("Bench Press set 3");
    expect(prompts[2]?.label).toBe("Form cue");
  });

  it("switches to next-lift prompts after the final set on an exercise", () => {
    const prompts = buildCoachQuickPrompts({
      current_exercise_index: 2,
      current_exercise_name: "Incline Press",
      current_set_number: 1,
      last_completed_set_summary: "Bench Press set 3: 205 lb · 6 reps",
      completed_set_count: 3,
      exercises: [
        { name: "Bench Press", sets: 3, sets_completed: 3 },
        { name: "Incline Press", sets: 3, sets_completed: 0 },
      ],
      has_pending_set_on_focus_exercise: true,
      workout_complete: false,
    } satisfies WorkoutContext);

    expect(prompts[0]?.label).toBe("Start next lift");
    expect(prompts[0]?.message).toContain("Incline Press set 1");
    expect(prompts.some((prompt) => prompt.label === "Next weight")).toBe(false);
  });

  it("uses warm-up prompts before any sets are logged", () => {
    const prompts = buildCoachQuickPrompts({
      current_exercise_index: 1,
      current_exercise_name: "RDL",
      current_set_number: 1,
      completed_set_count: 0,
      exercises: [{ name: "RDL", sets: 3, sets_completed: 0 }],
      has_pending_set_on_focus_exercise: true,
      workout_complete: false,
    } satisfies WorkoutContext);

    expect(prompts[0]?.label).toBe("Start weight");
    expect(prompts[2]?.label).toBe("Warm up");
    expect(prompts[2]?.message).toContain("RDL set 1");
  });

  it("falls back when workout context is missing", () => {
    const prompts = buildCoachQuickPrompts(null);
    expect(prompts).toHaveLength(3);
    expect(prompts.some((prompt) => prompt.label === "Next weight")).toBe(false);
  });
});
