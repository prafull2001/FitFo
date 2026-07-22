import {
  coachingWorkoutNamesMatch,
  findCoachingPlanDayByName,
  parseCoachingSessionNotes,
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
