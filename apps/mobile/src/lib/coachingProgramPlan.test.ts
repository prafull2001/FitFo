import {
  coachingSessionAlreadyCoversPlanDay,
  coachingWorkoutNamesMatch,
  findCoachingPlanDayByCompletedWorkout,
  findCoachingPlanDayByName,
  parseCoachingSessionNotes,
  programWeekForCompletedAt,
  resolveTrainableProgramWeek,
  isProgramWeekLocked,
} from "./coachingProgramPlan";
import type { CoachingProgram } from "../types";

describe("parseCoachingSessionNotes", () => {
  it("coerces string week/day values from JSON notes", () => {
    expect(
      parseCoachingSessionNotes(
        JSON.stringify({ week: "2", day: "3", name: "Upper A", program_id: "p1" }),
      ),
    ).toEqual({
      week: 2,
      day: 3,
      name: "Upper A",
      program_id: "p1",
    });
  });

  it("accepts already-parsed note objects", () => {
    expect(
      parseCoachingSessionNotes({
        week: 1,
        day: 1,
        name: "Lower",
        program_id: "p1",
      }),
    ).toEqual({
      week: 1,
      day: 1,
      name: "Lower",
      program_id: "p1",
    });
  });
});

describe("coachingWorkoutNamesMatch", () => {
  it("matches brand-prefixed session titles to plan day names", () => {
    expect(coachingWorkoutNamesMatch("Upper A", "Fitfo Upper A")).toBe(true);
    expect(coachingWorkoutNamesMatch("Upper A", "Upper A")).toBe(true);
    expect(coachingWorkoutNamesMatch("Upper A", "Lower B")).toBe(false);
  });
});

describe("findCoachingPlanDayByName", () => {
  const program = {
    id: "prog-1",
    name: "Fitfo",
    weeks: [
      {
        workouts: [
          { name: "Upper A", day: 1, exercises: [{ name: "Bench" }] },
          { name: "Lower B", day: 2, exercises: [{ name: "Squat" }] },
        ],
      },
    ],
  } as CoachingProgram;

  it("matches title-cased / prefixed session titles", () => {
    expect(findCoachingPlanDayByName(program, 1, "Fitfo Upper A")).toEqual({
      week: 1,
      day: 1,
      name: "Upper A",
      program_id: "prog-1",
    });
  });
});

describe("programWeekForCompletedAt", () => {
  const program = {
    id: "prog-1",
    name: "Fitfo",
    start_date: "2026-07-16",
    weeks: [{ workouts: [] }, { workouts: [] }],
  } as CoachingProgram;

  it("maps completion dates into the program week from start_date", () => {
    expect(programWeekForCompletedAt(program, "2026-07-20T17:36:16.452Z")).toBe(1);
    expect(programWeekForCompletedAt(program, "2026-07-23T19:06:53.744Z")).toBe(2);
    expect(programWeekForCompletedAt(program, "2026-07-24T21:05:25.569Z")).toBe(2);
  });
});

describe("findCoachingPlanDayByCompletedWorkout", () => {
  const program = {
    id: "prog-1",
    name: "Fitfo",
    start_date: "2026-07-16",
    weeks: [
      {
        workouts: [
          { name: "Upper A", day: 1, exercises: [{ name: "Bench" }] },
          { name: "Upper B", day: 3, exercises: [{ name: "Row" }] },
        ],
      },
      {
        workouts: [
          { name: "Upper A", day: 1, exercises: [{ name: "Bench" }] },
          { name: "Upper B", day: 3, exercises: [{ name: "Row" }] },
        ],
      },
    ],
  } as CoachingProgram;

  it("attributes week-1 history to week 1, not the current calendar week", () => {
    expect(
      findCoachingPlanDayByCompletedWorkout(
        program,
        "Upper B",
        "2026-07-20T17:36:16.452Z",
        2,
      ),
    ).toEqual({
      week: 1,
      day: 3,
      name: "Upper B",
      program_id: "prog-1",
    });
  });

  it("attributes week-2 history to week 2", () => {
    expect(
      findCoachingPlanDayByCompletedWorkout(
        program,
        "Upper A",
        "2026-07-23T19:06:53.744Z",
        2,
      ),
    ).toEqual({
      week: 2,
      day: 1,
      name: "Upper A",
      program_id: "prog-1",
    });
  });
});

describe("coachingSessionAlreadyCoversPlanDay", () => {
  it("does not let a prior week's same-named session block the current week", () => {
    const sessions = [
      {
        day: 1,
        completed_at: "2026-07-16T19:34:51Z",
        notes: JSON.stringify({ week: 1, day: 1, name: "Upper A" }),
      },
    ];
    expect(
      coachingSessionAlreadyCoversPlanDay(sessions, {
        week: 2,
        day: 1,
        name: "Upper A",
      }),
    ).toBe(false);
  });

  it("treats the same week/day key as already covered", () => {
    const sessions = [
      {
        day: 3,
        completed_at: "2026-07-25T23:54:53Z",
        notes: JSON.stringify({ week: 2, day: 3, name: "Upper B" }),
      },
    ];
    expect(
      coachingSessionAlreadyCoversPlanDay(sessions, {
        week: 2,
        day: 3,
        name: "Upper B",
      }),
    ).toBe(true);
  });
});

describe("resolveTrainableProgramWeek", () => {
  const weeks = [
    { status: "generated", workouts: [{ name: "A" }] },
    { status: "locked", workouts: [] },
    { status: "locked", workouts: [] },
  ];

  it("keeps calendar week when it is trainable", () => {
    expect(resolveTrainableProgramWeek(weeks, 1)).toEqual({
      displayWeek: 1,
      calendarWeek: 1,
      calendarWeekLocked: false,
      hasTrainableWeek: true,
    });
  });

  it("falls back to the latest unlocked week when calendar week is locked", () => {
    expect(resolveTrainableProgramWeek(weeks, 2)).toEqual({
      displayWeek: 1,
      calendarWeek: 2,
      calendarWeekLocked: true,
      hasTrainableWeek: true,
    });
    expect(isProgramWeekLocked(weeks[1])).toBe(true);
  });
});
