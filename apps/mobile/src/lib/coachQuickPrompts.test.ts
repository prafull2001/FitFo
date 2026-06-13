import { describe, expect, it } from "vitest";

import { buildCoachQuickPrompts } from "./coachQuickPrompts";
import type { WorkoutContext } from "./chat";

describe("buildCoachQuickPrompts", () => {
  it("prioritizes progression prompts when sets are logged", () => {
    const prompts = buildCoachQuickPrompts({
      current_exercise_name: "Bench Press",
      current_set_number: 3,
      last_2_completed_sets_summary: "Bench set 1: 135 lb · 10 reps; Bench set 2: 185 lb · 8 reps",
      completed_set_count: 2,
    } satisfies WorkoutContext);

    expect(prompts).toHaveLength(3);
    expect(prompts[0]?.label).toBe("Next weight");
    expect(prompts[1]?.message).toContain("Bench Press set 3");
    expect(prompts[2]?.label).toBe("Form cue");
  });

  it("uses warm-up prompts before any sets are logged", () => {
    const prompts = buildCoachQuickPrompts({
      current_exercise_name: "RDL",
      current_set_number: 1,
      completed_set_count: 0,
    } satisfies WorkoutContext);

    expect(prompts[0]?.label).toBe("Start weight");
    expect(prompts[2]?.label).toBe("Warm up");
    expect(prompts[2]?.message).toContain("RDL set 1");
  });

  it("falls back when workout context is missing", () => {
    const prompts = buildCoachQuickPrompts(null);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]?.label).toBe("Next weight");
  });
});
