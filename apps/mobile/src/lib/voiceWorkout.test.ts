import { describe, expect, it } from "vitest";

import { mapVoiceDraftResponse } from "./voiceWorkout";

const samplePlan = {
  title: "Chest & Triceps",
  workout_type: "strength",
  muscle_groups: ["chest", "arms"],
  equipment: ["dumbbell", "bench"],
  blocks: [
    {
      name: null,
      exercises: [
        {
          name: "Dumbbell Bench Press",
          sets: 3,
          reps: 10,
          duration_sec: null,
          rest_sec: 90,
          notes: null,
        },
      ],
    },
  ],
  notes: null,
};

describe("mapVoiceDraftResponse", () => {
  it("maps a successful draft response", () => {
    const result = mapVoiceDraftResponse({
      success: true,
      transcript: "make a chest workout",
      draft: {
        plan: samplePlan as any,
        difficulty: "beginner",
        estimatedDurationMinutes: 42,
        warnings: ["heads up"],
        missingInfo: [],
      },
    });

    expect(result.kind).toBe("draft");
    if (result.kind !== "draft") return;
    expect(result.draft.plan.title).toBe("Chest & Triceps");
    expect(result.draft.difficulty).toBe("beginner");
    expect(result.draft.estimatedDurationMinutes).toBe(42);
    expect(result.draft.warnings).toEqual(["heads up"]);
    expect(result.draft.transcript).toBe("make a chest workout");
  });

  it("coerces an invalid difficulty to null", () => {
    const result = mapVoiceDraftResponse({
      success: true,
      transcript: "t",
      draft: {
        plan: samplePlan as any,
        difficulty: "super-hard",
        estimatedDurationMinutes: null,
        warnings: null,
        missingInfo: null,
      },
    });
    if (result.kind !== "draft") throw new Error("expected draft");
    expect(result.draft.difficulty).toBeNull();
    expect(result.draft.warnings).toEqual([]);
  });

  it("maps a follow-up response with the backend message", () => {
    const result = mapVoiceDraftResponse({
      success: false,
      transcript: "make me a workout",
      reason: "missing_info",
      message: "Strength, muscle growth, or endurance?",
    });

    expect(result.kind).toBe("follow_up");
    if (result.kind !== "follow_up") return;
    expect(result.message).toBe("Strength, muscle growth, or endurance?");
    expect(result.reason).toBe("missing_info");
    expect(result.transcript).toBe("make me a workout");
  });

  it("falls back to a default message when none is provided", () => {
    const result = mapVoiceDraftResponse({
      success: false,
      transcript: "",
    });
    if (result.kind !== "follow_up") throw new Error("expected follow_up");
    expect(result.message.length).toBeGreaterThan(0);
  });
});
