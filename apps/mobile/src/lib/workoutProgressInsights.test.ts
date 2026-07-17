import { describe, expect, it } from "vitest";

import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";
import {
  buildWeeklyProgressInsights,
  buildWorkoutProgressInsights,
  findPriorComparableWorkout,
  formatRepPrMessage,
  formatWeightPrMessage,
  getComparisonDayLabel,
  getWeeklyProgressSnapshot,
  getWorkoutComparisonKey,
  listSessionWeightPrs,
  sessionHasNewRepRecord,
} from "./workoutProgressInsights";

function makeExercise(
  name: string,
  sets: Array<{ weight: string; reps: string; completed?: boolean }>,
): ActiveExercisePreview {
  return {
    name,
    restSeconds: 90,
    sets: sets.map((set, index) => ({
      id: `${name}-${index}`,
      targetReps: set.reps,
      loggedWeight: set.weight,
      loggedReps: set.reps,
      completed: set.completed ?? true,
      skipped: false,
      weightUnit: "lb" as const,
    })),
  };
}

function makeWorkout(
  overrides: Partial<CompletedWorkoutRecord> & Pick<CompletedWorkoutRecord, "id">,
): CompletedWorkoutRecord {
  return {
    user_id: "user-1",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Fitfo Pull",
    description: null,
    summary: null,
    exercises: [],
    workout_plan: null,
    notes: null,
    calories: null,
    difficulty: null,
    tags: [],
    average_rest_seconds: null,
    started_at: null,
    completed_at: "2026-06-13T12:00:00.000Z",
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("getWorkoutComparisonKey", () => {
  it("matches pull day titles", () => {
    expect(getWorkoutComparisonKey(makeWorkout({ id: "1", title: "Fitfo Pull" }))).toBe(
      "day:pull",
    );
  });

  it("prefers workout plan type when available", () => {
    expect(
      getWorkoutComparisonKey(
        makeWorkout({
          id: "1",
          title: "Anything",
          workout_plan: {
            title: "Pull",
            workout_type: "pull",
            equipment: [],
            blocks: [],
            notes: null,
          },
        }),
      ),
    ).toBe("type:pull");
  });
});

describe("findPriorComparableWorkout", () => {
  it("finds the most recent prior pull day", () => {
    const prior = makeWorkout({
      id: "prior",
      title: "Fitfo Pull",
      completed_at: "2026-06-06T12:00:00.000Z",
      exercises: [makeExercise("Row", [{ weight: "135", reps: "8" }])],
    });
    const current = makeWorkout({
      id: "current",
      title: "Fitfo Pull",
      completed_at: "2026-06-13T12:00:00.000Z",
      exercises: [makeExercise("Row", [{ weight: "145", reps: "8" }])],
    });

    expect(findPriorComparableWorkout(current, [prior, current])).toEqual(prior);
    expect(getComparisonDayLabel(current)).toBe("last pull day");
  });
});

describe("formatRepPrMessage", () => {
  it("names the lift, weight, reps, and prior best", () => {
    expect(
      formatRepPrMessage({
        exerciseName: "Bench Press",
        displayWeight: 185,
        weightUnit: "lb",
        reps: 8,
        priorMaxReps: 6,
      }),
    ).toBe(
      "New rep PR on Bench Press: 185 lb × 8 reps — 2 more than your previous best of 6.",
    );
  });
});

describe("formatWeightPrMessage", () => {
  it("names the lift, load, and prior best", () => {
    expect(
      formatWeightPrMessage({
        exerciseName: "Lat Pulldown",
        displayWeight: 112,
        weightUnit: "lb",
        reps: 10,
        priorMaxWeightLbs: 100,
      }),
    ).toBe("New weight PR on Lat Pulldown: 112 lb × 10 reps — up from 100 lb.");
  });
});

describe("listSessionWeightPrs", () => {
  it("returns one PR per exercise that beat the snapshot record", () => {
    const snapshots: LiftLatestSetSnapshot[] = [
      {
        exercise_key: "bench press",
        exercise_name: "Bench Press",
        set_position: 1,
        weight_lbs: 200,
        reps: 3,
        duration_sec: null,
        recorded_at: "2026-01-01T00:00:00.000Z",
        personal_record_weight_lbs: 200,
        personal_record_reps: 3,
      },
    ];
    const exercises = [
      makeExercise("Bench Press", [
        { weight: "225", reps: "3" },
        { weight: "205", reps: "5" },
      ]),
      makeExercise("Curl", [{ weight: "40", reps: "10" }]),
    ];
    const prs = listSessionWeightPrs(exercises, snapshots);
    // Curl has no prior snapshot max → still listed (caller can filter first-logs).
    expect(prs.find((pr) => pr.exerciseName === "Bench Press")?.displayWeight).toBe(
      225,
    );
    expect(prs.find((pr) => pr.exerciseName === "Bench Press")?.priorMaxWeightLbs).toBe(
      200,
    );
  });
});

describe("buildWorkoutProgressInsights", () => {
  it("builds set count, volume delta, and rep PR insights", () => {
    const prior = makeWorkout({
      id: "prior",
      title: "Fitfo Pull",
      completed_at: "2026-06-06T12:00:00.000Z",
      exercises: [
        makeExercise("Lat Pulldown", [
          { weight: "100", reps: "10" },
          { weight: "100", reps: "10" },
          { weight: "100", reps: "10" },
        ]),
      ],
    });
    const current = makeWorkout({
      id: "current",
      title: "Fitfo Pull",
      completed_at: "2026-06-13T12:00:00.000Z",
      exercises: [
        makeExercise("Lat Pulldown", [
          { weight: "112", reps: "10" },
          { weight: "112", reps: "10" },
          { weight: "112", reps: "10" },
        ]),
      ],
    });

    const insights = buildWorkoutProgressInsights({
      workout: current,
      priorWorkouts: [prior],
      liftSnapshots: [1, 2, 3].map((setPosition) => ({
        exercise_key: "lat pulldown",
        exercise_name: "Lat Pulldown",
        set_position: setPosition,
        weight_lbs: 112,
        reps: 10,
        duration_sec: null,
        recorded_at: "2026-06-06T12:00:00.000Z",
        personal_record_weight_lbs: 112,
        personal_record_reps: 10,
      })),
    });

    expect(insights.map((row) => row.message)).toEqual([
      "You completed 3 sets today.",
      "You did 12% more volume than last pull day.",
    ]);
  });

  it("includes rep PR insight when reps beat prior history", () => {
    const prior = makeWorkout({
      id: "prior",
      title: "Fitfo Pull",
      completed_at: "2026-06-06T12:00:00.000Z",
      exercises: [makeExercise("Row", [{ weight: "120", reps: "10" }])],
    });
    const current = makeWorkout({
      id: "current",
      title: "Fitfo Pull",
      completed_at: "2026-06-13T12:00:00.000Z",
      exercises: [makeExercise("Row", [{ weight: "120", reps: "12" }])],
    });

    const insights = buildWorkoutProgressInsights({
      workout: current,
      priorWorkouts: [prior],
      liftSnapshots: [],
    });

    expect(insights.some((row) => row.kind === "rep_pr")).toBe(true);
    const repPr = insights.find((row) => row.kind === "rep_pr");
    expect(repPr?.message).toContain("Row");
    expect(repPr?.message).toContain("12");
    expect(repPr?.message).toContain("10");
  });

  it("detects rep PRs against lift snapshots", () => {
    const snapshotWorkout = makeWorkout({
      id: "current",
      title: "Upper",
      exercises: [makeExercise("Bench Press", [{ weight: "135", reps: "9" }])],
    });
    const snapshots: LiftLatestSetSnapshot[] = [
      {
        exercise_key: "bench press",
        exercise_name: "Bench Press",
        set_position: 1,
        weight_lbs: 135,
        reps: 8,
        duration_sec: null,
        recorded_at: "2026-06-01T00:00:00.000Z",
        personal_record_weight_lbs: 135,
        personal_record_reps: 8,
      },
    ];

    expect(
      sessionHasNewRepRecord(snapshotWorkout.exercises, [], snapshots),
    ).toBe(true);
  });
});

describe("getWeeklyProgressSnapshot", () => {
  it("counts workouts in rolling 7-day windows", () => {
    const nowMs = new Date("2026-06-13T18:00:00.000Z").getTime();
    const workouts = [
      makeWorkout({ id: "w1", completed_at: "2026-06-13T12:00:00.000Z" }),
      makeWorkout({ id: "w2", completed_at: "2026-06-10T12:00:00.000Z" }),
      makeWorkout({ id: "w3", completed_at: "2026-06-04T12:00:00.000Z" }),
      makeWorkout({ id: "w4", completed_at: "2026-06-02T12:00:00.000Z" }),
    ];

    const snapshot = getWeeklyProgressSnapshot(workouts, { nowMs });

    expect(snapshot.thisWeek.workoutCount).toBe(2);
    expect(snapshot.lastWeek.workoutCount).toBe(2);
  });
});

describe("buildWeeklyProgressInsights", () => {
  it("celebrates more workouts than last week", () => {
    const nowMs = new Date("2026-06-13T18:00:00.000Z").getTime();
    const workouts = [
      makeWorkout({
        id: "current",
        completed_at: "2026-06-13T12:00:00.000Z",
        exercises: [makeExercise("Row", [{ weight: "135", reps: "8" }])],
      }),
      makeWorkout({
        id: "w2",
        completed_at: "2026-06-10T12:00:00.000Z",
        exercises: [makeExercise("Row", [{ weight: "135", reps: "8" }])],
      }),
      makeWorkout({
        id: "w3",
        completed_at: "2026-06-04T12:00:00.000Z",
        exercises: [makeExercise("Row", [{ weight: "135", reps: "8" }])],
      }),
    ];

    const insights = buildWeeklyProgressInsights({
      allWorkouts: workouts,
      nowMs,
    });

    expect(insights.some((row) => row.kind === "workout_count")).toBe(true);
    expect(insights[0]?.message).toContain("more than last week");
  });

  it("includes volume progress when weekly volume is up", () => {
    const nowMs = new Date("2026-06-13T18:00:00.000Z").getTime();
    const workouts = [
      makeWorkout({
        id: "current",
        completed_at: "2026-06-13T12:00:00.000Z",
        exercises: [
          makeExercise("Bench", [
            { weight: "225", reps: "5" },
            { weight: "225", reps: "5" },
            { weight: "225", reps: "5" },
          ]),
        ],
      }),
      makeWorkout({
        id: "prior-week",
        completed_at: "2026-06-04T12:00:00.000Z",
        exercises: [makeExercise("Bench", [{ weight: "135", reps: "8" }])],
      }),
    ];

    const insights = buildWeeklyProgressInsights({
      allWorkouts: workouts,
      nowMs,
    });

    expect(insights.some((row) => row.kind === "volume_vs_last_week")).toBe(true);
  });

  it("welcomes first-time lifters", () => {
    const insights = buildWeeklyProgressInsights({
      allWorkouts: [
        makeWorkout({
          id: "first",
          completed_at: "2026-06-13T12:00:00.000Z",
          exercises: [makeExercise("Row", [{ weight: "95", reps: "10" }])],
        }),
      ],
    });

    expect(insights[0]?.message).toContain("First workout complete");
  });
});
