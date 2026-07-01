import { describe, expect, it } from "vitest";

import {
  buildClientWorkoutActivity,
  coachingSessionTitle,
  parseCoachingSessionMeta,
} from "./coachClientWorkouts";

describe("coachClientWorkouts", () => {
  it("parses coaching session notes json", () => {
    const meta = parseCoachingSessionMeta({
      day: 2,
      notes: JSON.stringify({ week: 1, day: 2, name: "Upper A" }),
    });
    expect(meta.name).toBe("Upper A");
    expect(meta.week).toBe(1);
    expect(meta.day).toBe(2);
  });

  it("builds unified activity feed newest first", () => {
    const items = buildClientWorkoutActivity({
      workouts: [
        {
          id: "s1",
          completed_at: "2026-06-28T12:00:00Z",
          notes: JSON.stringify({ name: "Lower B" }),
          duration_min: 52,
        },
      ],
      workout_logs: [{ session_id: "s1" }, { session_id: "s1" }],
      mobile: {
        completed_workouts: [
          {
            id: "w1",
            title: "Push day",
            completed_at: "2026-06-29T12:00:00Z",
            exercises: [{ sets: [{}, {}] }],
          },
        ],
      },
    });
    expect(items[0]?.title).toBe("Push day");
    expect(items[1]?.title).toBe("Lower B");
    expect(items[1]?.setCount).toBe(2);
  });

  it("titles sessions from metadata", () => {
    expect(
      coachingSessionTitle({
        notes: JSON.stringify({ week: 3, day: 1, name: "Legs" }),
      }),
    ).toBe("Legs");
  });
});
