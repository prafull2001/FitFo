import { describe, expect, it } from "vitest";

import {
  COMMUNITY_PROGRAMMING_INTAKE_FIELDS,
  COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT,
  communityLogsFromSession,
  communityProgrammingErrorMessage,
  communityWorkoutToPlan,
  isCommunityProgrammingGateActive,
  isCommunityProgressionAlreadyAppliedError,
  type CommunityNextWorkoutResponse,
} from "./communityProgramming";
import type { ActiveSessionPreview } from "../types";

const nextWorkout: CommunityNextWorkoutResponse = {
  program_id: "program-1",
  session_index: 0,
  deload_active: false,
  workout_id: "program-1:0",
  workout: {
    day_index: 0,
    day_name: "Upper",
    session_type: "upper",
    scheduled_weekday: "monday",
    exercises: [
      {
        id: "assignment-1",
        active_exercise_id: "bb_bench_press",
        original_exercise_id: "bb_bench_press",
        disabled: false,
        display_name: "Barbell Bench Press",
        min_reps: 4,
        max_reps: 6,
        prescribed_weight: 100,
        current_weight: 100,
        current_target_reps: 5,
        progression_explanation: "Complete two clean sets.",
        previous_performance: null,
        exercise: {
          exercise_id: "bb_bench_press",
          display_name: "Barbell Bench Press",
          movement_group: "chest",
          movement_pattern: "horizontal_press",
          exercise_category: "main_compound",
          equipment_requirements: ["barbell", "bench"],
        },
      },
    ],
  },
};

describe("$30 community programming intake", () => {
  it("blocks every post-code screen until the community program exists", () => {
    expect(isCommunityProgrammingGateActive(true, false)).toBe(true);
    expect(isCommunityProgrammingGateActive(true, true)).toBe(false);
    expect(isCommunityProgrammingGateActive(false, false)).toBe(false);
  });

  it("stays limited to the six deterministic template inputs", () => {
    expect(COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT).toBe(6);
    expect(COMMUNITY_PROGRAMMING_INTAKE_FIELDS).toEqual([
      "training_days_per_week",
      "preferred_training_days",
      "goal",
      "experience_level",
      "equipment_level",
      "movement_restrictions",
    ]);
  });

  it("does not collect the detailed $100 coaching brief", () => {
    const fields = new Set<string>(COMMUNITY_PROGRAMMING_INTAKE_FIELDS);
    expect(fields.has("goal_detail")).toBe(false);
    expect(fields.has("goal_timeframe")).toBe(false);
    expect(fields.has("session_length")).toBe(false);
    expect(fields.has("current_split")).toBe(false);
    expect(fields.has("recovery")).toBe(false);
    expect(fields.has("body_stats")).toBe(false);
    expect(fields.has("nutrition")).toBe(false);
    expect(fields.has("progress_photos")).toBe(false);
  });

  it("converts the assigned session into the normal FitFo workout plan", () => {
    const plan = communityWorkoutToPlan(nextWorkout);
    expect(plan.title).toBe("Upper");
    expect(plan.blocks[0]?.exercises[0]).toMatchObject({
      name: "Barbell Bench Press",
      sets: 2,
      reps: 5,
      rest_sec: 120,
    });
  });

  it("maps normal workout logs back to deterministic progression IDs", () => {
    const session = {
      title: "Upper",
      description: "",
      startedAt: 1,
      averageRestSeconds: 120,
      exercises: [
        {
          id: "session-exercise-1",
          name: "Barbell Bench Press",
          subtitle: "",
          blockName: "Upper",
          notes: null,
          restSeconds: 120,
          sets: [
            {
              id: "set-1",
              label: "Set 1",
              targetReps: 5,
              targetDurationSec: null,
              loggedWeight: "45.4",
              loggedReps: "6",
              completed: true,
              weightUnit: "kg",
            },
            {
              id: "set-2",
              label: "Set 2",
              targetReps: 5,
              targetDurationSec: null,
              loggedWeight: "45.4",
              loggedReps: "5",
              completed: true,
              weightUnit: "kg",
            },
          ],
        },
      ],
      communityProgrammingContext: {
        programId: "program-1",
        workoutId: "program-1:0",
        dayIndex: 0,
        exerciseAssignments: [
          {
            assignmentId: "assignment-1",
            sessionExerciseId: "session-exercise-1",
            prescribedWeight: 100,
          },
        ],
      },
    } as ActiveSessionPreview;

    expect(communityLogsFromSession(session)).toEqual([
      {
        exercise_assignment_id: "assignment-1",
        completed_weight: 100.09,
        set_1_reps: 6,
        set_2_reps: 5,
        pain_reported: false,
        pain_region: null,
        note: null,
      },
    ]);
  });
});

describe("community programming errors", () => {
  it("does not expose backend implementation codes to members", () => {
    const fallback = "We couldn't create your program right now.";
    expect(
      communityProgrammingErrorMessage(
        new Error("community_programming_request_failed"),
        fallback,
      ),
    ).toBe(fallback);
    expect(
      communityProgrammingErrorMessage(
        new Error(
          "Database migration required. Run apps/api/sql/204_community_programming.sql.",
        ),
        fallback,
      ),
    ).toBe(fallback);
    expect(
      communityProgrammingErrorMessage(
        new Error("workout_not_next_in_sequence"),
        fallback,
      ),
    ).toBe(fallback);
  });

  it("keeps useful member-facing errors", () => {
    expect(
      communityProgrammingErrorMessage(
        new Error("Choose three training days."),
        "Fallback",
      ),
    ).toBe("Choose three training days.");
  });

  it("treats sequence mismatches as already-applied progression", () => {
    expect(
      isCommunityProgressionAlreadyAppliedError(
        new Error("workout_not_next_in_sequence"),
      ),
    ).toBe(true);
    expect(
      isCommunityProgressionAlreadyAppliedError(new Error("network down")),
    ).toBe(false);
  });
});
