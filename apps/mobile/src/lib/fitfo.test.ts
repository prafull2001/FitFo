import { describe, expect, it } from "vitest";

import { buildCompletedWorkoutRequest } from "./fitfo";
import type { ActiveSessionPreview } from "../types";

function makeSession(
  exercises: ActiveSessionPreview["exercises"],
): ActiveSessionPreview {
  return {
    title: "Test workout",
    description: "Test",
    startedAt: Date.now(),
    averageRestSeconds: 90,
    exercises,
    sourceWorkoutId: null,
    sourceJobId: null,
    sourceUrl: null,
    workoutPlan: null,
  };
}

describe("buildCompletedWorkoutRequest weight units", () => {
  it("stamps defaultWeightUnit on logged sets missing weightUnit", () => {
    const request = buildCompletedWorkoutRequest(
      makeSession([
        {
          id: "ex-1",
          name: "Bench Press",
          subtitle: "",
          blockName: null,
          notes: null,
          restSeconds: 90,
          sets: [
            {
              id: "set-1",
              label: "Set 1",
              targetReps: 5,
              targetDurationSec: null,
              loggedWeight: "50",
              loggedReps: "5",
              completed: true,
            },
          ],
        },
      ]),
      null,
      null,
      { defaultWeightUnit: "kg" },
    );

    expect(request.exercises[0]?.sets[0]?.weightUnit).toBe("kg");
  });

  it("preserves an existing weightUnit on logged sets", () => {
    const request = buildCompletedWorkoutRequest(
      makeSession([
        {
          id: "ex-1",
          name: "Bench Press",
          subtitle: "",
          blockName: null,
          notes: null,
          restSeconds: 90,
          sets: [
            {
              id: "set-1",
              label: "Set 1",
              targetReps: 5,
              targetDurationSec: null,
              loggedWeight: "135",
              loggedReps: "5",
              weightUnit: "lb",
              completed: true,
            },
          ],
        },
      ]),
      null,
      null,
      { defaultWeightUnit: "kg" },
    );

    expect(request.exercises[0]?.sets[0]?.weightUnit).toBe("lb");
  });
});
