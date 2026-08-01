import {
  isSwimCoach,
  isSwimProgram,
  isSwimWorkout,
  normalizeSport,
  resolveSwimSessionForDate,
  resolveSwimSessionToStart,
  swimDistanceLabel,
  swimPayload,
  swimProgramUnit,
  swimSessionPlainText,
  swimSessionSubtitle,
  swimSessionsForWeek,
  swimWeekVolume,
} from "./swimProgram";
import { planProgressSummary } from "./coachHub";
import {
  hasTrainableCoachingProgram,
  isProgramWeekLocked,
  resolveCoachingWorkoutToStart,
} from "./coachingProgramPlan";
import type { CoachingProgram, CoachingProgramWorkout } from "../types";

/** A lift program in the exact shape `coaching_programs.weeks` has today. */
const liftProgram: CoachingProgram = {
  id: "prog-lift",
  name: "Foundation hypertrophy",
  status: "active",
  weeks: [
    {
      week: 1,
      status: "generated",
      workouts: [
        {
          day: 1,
          name: "Lower body, squat focus",
          exercises: [{ name: "Back Squat", sets: "4", reps: "6-8" }],
        },
        { day: 2, name: "Rest", exercises: [] },
      ],
    },
    { week: 2, status: "locked", workouts: [] },
  ],
};

const swimSession: CoachingProgramWorkout = {
  day: 1,
  name: "Threshold",
  kind: "swim",
  exercises: [],
  swim: {
    version: 1,
    unit: "yd",
    pool_length: 25,
    environment: "pool",
    total_distance: 2200,
    estimated_minutes: 60,
    target_rpe: 7,
    blocks: [
      {
        kind: "warmup",
        label: "Warm-up",
        text: "400 easy free",
        distance: 400,
        rationale: "Raises heart rate gradually.",
      },
      { kind: "main", label: "Main set", text: "8 x 100 at CSS", distance: 800 },
    ],
    rationale: "Threshold work moves sustainable speed.",
  },
};

const swimProgram: CoachingProgram = {
  id: "prog-swim",
  name: "Swim block",
  status: "active",
  sport: "swim",
  weeks: [
    { week: 1, status: "generated", label: "Build 1", workouts: [swimSession] },
    { week: 2, status: "locked", workouts: [] },
  ],
};

describe("normalizeSport", () => {
  it("treats missing, empty and unknown values as lift", () => {
    expect(normalizeSport(undefined)).toBe("lift");
    expect(normalizeSport(null)).toBe("lift");
    expect(normalizeSport("")).toBe("lift");
    expect(normalizeSport("strength_recomp")).toBe("lift");
  });

  it("recognises swim regardless of case or padding", () => {
    expect(normalizeSport("swim")).toBe("swim");
    expect(normalizeSport(" SWIM ")).toBe("swim");
  });
});

describe("isSwimProgram", () => {
  it("is false for an existing lift program", () => {
    expect(isSwimProgram(liftProgram)).toBe(false);
  });

  it("is false for null/undefined", () => {
    expect(isSwimProgram(null)).toBe(false);
    expect(isSwimProgram(undefined)).toBe(false);
  });

  it("is true for a program marked swim on the column or in metadata", () => {
    expect(isSwimProgram(swimProgram)).toBe(true);
    expect(isSwimProgram({ sport: null, metadata: { sport: "swim" } })).toBe(true);
  });
});

describe("isSwimCoach", () => {
  it("defaults to lift when the API hasn't sent sport yet", () => {
    expect(isSwimCoach({})).toBe(false);
    expect(isSwimCoach(null)).toBe(false);
    expect(isSwimCoach({ sport: "lift" })).toBe(false);
    expect(isSwimCoach({ sport: "swim" })).toBe(true);
  });
});

describe("isSwimWorkout / swimPayload", () => {
  it("is false for lift workouts and rest days", () => {
    const [lift, rest] = liftProgram.weeks[0].workouts;
    expect(isSwimWorkout(lift)).toBe(false);
    expect(isSwimWorkout(rest)).toBe(false);
    expect(swimPayload(lift)).toBeNull();
  });

  it("is true for a swim session and returns its payload", () => {
    expect(isSwimWorkout(swimSession)).toBe(true);
    expect(swimPayload(swimSession)?.total_distance).toBe(2200);
  });
});

describe("swim display helpers", () => {
  it("formats distance with the session's unit", () => {
    expect(swimDistanceLabel(2200, "yd")).toBe("2,200 yd");
    expect(swimDistanceLabel(1500, "m")).toBe("1,500 m");
    expect(swimDistanceLabel(0, "yd")).toBe("");
    expect(swimDistanceLabel(null, "yd")).toBe("");
  });

  it("builds a session subtitle from distance, time and RPE", () => {
    expect(swimSessionSubtitle(swimSession)).toBe("2,200 yd · 60 min · RPE 7");
  });

  it("renders TrainingPeaks-style plain text", () => {
    const text = swimSessionPlainText(swimSession);
    expect(text).toContain("WARM-UP");
    expect(text).toContain("400 easy free");
    expect(text).toContain("— Raises heart rate gradually.");
    expect(text).toContain("TOTAL: 2,200 yd");
  });

  it("renders nothing for a lift workout", () => {
    expect(swimSessionPlainText(liftProgram.weeks[0].workouts[0])).toBe("");
  });

  it("sums a week's prescribed volume and reads the program unit", () => {
    expect(swimWeekVolume(swimProgram.weeks[0])).toBe(2200);
    expect(swimWeekVolume(liftProgram.weeks[0])).toBe(0);
    expect(swimProgramUnit(swimProgram)).toBe("yd");
    expect(swimProgramUnit(liftProgram)).toBe("yd");
  });

  it("lists only swim sessions in a week", () => {
    expect(swimSessionsForWeek(swimProgram.weeks[0])).toHaveLength(1);
    expect(swimSessionsForWeek(liftProgram.weeks[0])).toHaveLength(0);
  });
});

describe("resolveSwimSessionToStart", () => {
  it("returns null for a lift program", () => {
    expect(
      resolveSwimSessionToStart({ program: liftProgram, weekNumber: 1, day: 1 }),
    ).toBeNull();
  });

  it("returns null for a locked swim week", () => {
    expect(resolveSwimSessionToStart({ program: swimProgram, weekNumber: 2 })).toBeNull();
  });

  it("prefers the session matching the target day", () => {
    const program: CoachingProgram = {
      ...swimProgram,
      weeks: [
        {
          week: 1,
          status: "generated",
          workouts: [swimSession, { ...swimSession, day: 2, name: "Endurance" }],
        },
      ],
    };
    expect(
      resolveSwimSessionToStart({ program, weekNumber: 1, day: 2 })?.workout.name,
    ).toBe("Endurance");
    expect(
      resolveSwimSessionToStart({ program, weekNumber: 1 })?.workout.name,
    ).toBe("Threshold");
  });
});

describe("resolveSwimSessionForDate", () => {
  it("packs the first swim session onto the program start weekday", () => {
    const program: CoachingProgram = {
      ...swimProgram,
      start_date: "2026-07-31",
    };
    expect(
      resolveSwimSessionForDate({
        program,
        weekNumber: 1,
        onDate: new Date(2026, 6, 31),
      })?.workout.name,
    ).toBe("Threshold");
  });

  it("returns null on a packed rest day", () => {
    const program: CoachingProgram = {
      ...swimProgram,
      start_date: "2026-07-27", // Monday → session on Mon only
    };
    expect(
      resolveSwimSessionForDate({
        program,
        weekNumber: 1,
        onDate: new Date(2026, 6, 31), // Friday
      }),
    ).toBeNull();
  });

  it("prefers explicit weekday metadata", () => {
    const program: CoachingProgram = {
      ...swimProgram,
      start_date: "2026-07-27",
      weeks: [
        {
          week: 1,
          status: "generated",
          workouts: [{ ...swimSession, weekday: 4 }], // Friday
        },
      ],
    };
    expect(
      resolveSwimSessionForDate({
        program,
        weekNumber: 1,
        onDate: new Date(2026, 6, 31),
      })?.workout.name,
    ).toBe("Threshold");
  });
});

// ── Lift-path regressions: swim must not change any of this ──────────────
describe("lift path is unchanged by the swim vertical", () => {
  it("still locks and unlocks lift weeks the same way", () => {
    expect(isProgramWeekLocked(liftProgram.weeks[0])).toBe(false);
    expect(isProgramWeekLocked(liftProgram.weeks[1])).toBe(true);
    expect(hasTrainableCoachingProgram(liftProgram)).toBe(true);
  });

  it("still resolves the lift workout to start", () => {
    const started = resolveCoachingWorkoutToStart({
      program: liftProgram,
      weekNumber: 1,
      day: 1,
    });
    expect(started?.workout.name).toBe("Lower body, squat focus");
  });

  it("never launches a swim session through the lift start resolver", () => {
    expect(
      resolveCoachingWorkoutToStart({ program: swimProgram, weekNumber: 1, day: 1 }),
    ).toBeNull();
  });

  it("counts lift sessions the same as before (rest days excluded)", () => {
    const progress = planProgressSummary(liftProgram, 1, [
      { day: 1, completed_at: "2026-07-30T10:00:00Z" },
    ]);
    expect(progress?.sessionsThisWeek).toBe(1);
    expect(progress?.sessionsDoneThisWeek).toBe(1);
    expect(progress?.progressPct).toBe(100);
  });

  it("counts swim sessions too, which carry no exercises", () => {
    const progress = planProgressSummary(swimProgram, 1, [
      { day: 1, completed_at: "2026-07-30T10:00:00Z" },
    ]);
    expect(progress?.sessionsThisWeek).toBe(1);
    expect(progress?.sessionsDoneThisWeek).toBe(1);
  });

  it("swim week reveal reuses the shared lock mechanics", () => {
    expect(isProgramWeekLocked(swimProgram.weeks[0])).toBe(false);
    expect(isProgramWeekLocked(swimProgram.weeks[1])).toBe(true);
    expect(hasTrainableCoachingProgram(swimProgram)).toBe(true);
  });
});
