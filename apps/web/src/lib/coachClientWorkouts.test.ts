import { describe, expect, it } from "vitest";

import {
  buildClientWorkoutActivity,
  groupWorkoutSetsByExercise,
  resolveClientWorkoutDetail,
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

  it("resolves app workout set detail with logged weights and reps", () => {
    const detail = resolveClientWorkoutDetail(
      {
        mobile: {
          completed_workouts: [
            {
              id: "w1",
              title: "Lower",
              completed_at: "2026-07-03T12:00:00Z",
              started_at: "2026-07-03T11:00:00Z",
              exercises: [
                {
                  name: "Squat",
                  sets: [
                    {
                      label: "1",
                      completed: true,
                      loggedWeight: "225",
                      loggedReps: "5",
                      rir: "2",
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
      "w1",
    );

    expect(detail?.source).toBe("app");
    expect(detail?.title).toBe("Lower");
    expect(detail?.durationMin).toBe(60);
    expect(detail?.sets).toEqual([
      {
        exerciseName: "Squat",
        setLabel: "1",
        reps: "5",
        weight: "225 lb",
        rpe: "2 RIR",
        notes: undefined,
        skipped: false,
      },
    ]);
  });

  it("resolves coaching session logs with exact weights", () => {
    const detail = resolveClientWorkoutDetail(
      {
        workouts: [
          {
            id: "s1",
            completed_at: "2026-07-03T12:00:00Z",
            duration_min: 48,
            notes: JSON.stringify({ name: "Upper A" }),
          },
        ],
        workout_logs: [
          {
            session_id: "s1",
            exercise_name: "Bench Press",
            set_number: 1,
            reps: 8,
            weight_lbs: 185,
            rpe: "8",
          },
        ],
      },
      "s1",
    );

    expect(detail?.source).toBe("coaching");
    expect(detail?.sets[0]).toMatchObject({
      exerciseName: "Bench Press",
      reps: "8",
      weight: "185 lb",
      rpe: "8",
    });
  });

  it("groups sets by exercise and totals volume", () => {
    const groups = groupWorkoutSetsByExercise([
      {
        exerciseName: "Squat",
        setLabel: "1",
        reps: "5",
        weight: "225 lb",
        rpe: "—",
      },
      {
        exerciseName: "Squat",
        setLabel: "2",
        reps: "5",
        weight: "225 lb",
        rpe: "—",
      },
      {
        exerciseName: "Bench Press",
        setLabel: "1",
        reps: "8",
        weight: "185 lb",
        rpe: "8",
      },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]?.name).toBe("Squat");
    expect(groups[0]?.volumeLbs).toBe(2250);
    expect(groups[1]?.sets).toHaveLength(1);
  });
});
