import {
  EMPTY_SWIM_INTAKE,
  canAdvanceSwimIntake,
  goalImpliesRace,
  isSwimIntakeComplete,
  normalizeEnvironments,
  shouldAskTimes,
  swimIntakeFromPayload,
  swimIntakeRecap,
  swimIntakeToSubmission,
  toggleInList,
  visibleSwimIntakeSteps,
  SWIM_INTAKE_STEPS,
  type SwimIntakeForm,
} from "./swimIntake";

function form(over: Partial<SwimIntakeForm> = {}): SwimIntakeForm {
  return { ...EMPTY_SWIM_INTAKE, ...over };
}

const answered = form({
  ability: "intermediate",
  goal: "General fitness",
  sessions_per_week: 3,
  environment: ["pool"],
});

describe("visibleSwimIntakeSteps", () => {
  it("hides the race step unless the goal implies a race", () => {
    const ids = visibleSwimIntakeSteps(answered).map((s) => s.id);
    expect(ids).not.toContain("race");

    const racing = form({ ...answered, goal: "Ironman / 70.3" });
    expect(goalImpliesRace(racing)).toBe(true);
    expect(visibleSwimIntakeSteps(racing).map((s) => s.id)).toContain("race");
  });

  it("skips the times step for learn-to-swim clients", () => {
    const learner = form({ ability: "learn_to_swim", goal: "Learn to swim" });
    expect(shouldAskTimes(learner)).toBe(false);
    expect(visibleSwimIntakeSteps(learner).map((s) => s.id)).not.toContain("times");
  });

  it("asks for times once a non-beginner ability is picked", () => {
    expect(visibleSwimIntakeSteps(answered).map((s) => s.id)).toContain("times");
  });

  it("always ends on the recap", () => {
    const steps = visibleSwimIntakeSteps(answered);
    expect(steps[steps.length - 1].id).toBe("recap");
  });
});

describe("canAdvanceSwimIntake", () => {
  const stepById = (id: string) => SWIM_INTAKE_STEPS.find((s) => s.id === id)!;

  it("blocks Next until a required question is answered", () => {
    expect(canAdvanceSwimIntake(stepById("ability"), form())).toBe(false);
    expect(canAdvanceSwimIntake(stepById("ability"), answered)).toBe(true);
  });

  it("lets optional steps through unanswered", () => {
    expect(canAdvanceSwimIntake(stepById("times"), form())).toBe(true);
    expect(canAdvanceSwimIntake(stepById("equipment"), form())).toBe(true);
    expect(canAdvanceSwimIntake(stepById("weakness"), form())).toBe(true);
  });

  it("requires at least one swim environment", () => {
    expect(canAdvanceSwimIntake(stepById("environment"), form())).toBe(false);
    expect(
      canAdvanceSwimIntake(
        stepById("environment"),
        form({ environment: ["pool", "open_water"] }),
      ),
    ).toBe(true);
  });
});

describe("isSwimIntakeComplete", () => {
  it("is false until ability and goal are set", () => {
    expect(isSwimIntakeComplete(form())).toBe(false);
    expect(isSwimIntakeComplete(form({ ability: "beginner" }))).toBe(false);
    expect(isSwimIntakeComplete(answered)).toBe(true);
  });
});

describe("toggleInList", () => {
  it("adds then removes", () => {
    expect(toggleInList([], "fins")).toEqual(["fins"]);
    expect(toggleInList(["fins", "paddles"], "fins")).toEqual(["paddles"]);
  });

  it("does not spread a legacy string into characters", () => {
    expect(toggleInList("pool" as never, "open_water")).toEqual([
      "pool",
      "open_water",
    ]);
  });
});

describe("normalizeEnvironments", () => {
  it("accepts string or list and drops character debris", () => {
    expect(normalizeEnvironments("pool")).toEqual(["pool"]);
    expect(normalizeEnvironments(["pool", "open_water"])).toEqual([
      "pool",
      "open_water",
    ]);
    expect(
      normalizeEnvironments(["p", "o", "o", "l", "open_water", "pool"]),
    ).toEqual(["open_water", "pool"]);
  });
});

describe("swimIntakeToSubmission", () => {
  it("drops blank times and marks the brief complete", () => {
    const submission = swimIntakeToSubmission(
      form({ ...answered, times: { time_200: "3:10", time_400: "  " } }),
    );
    expect(submission.times).toEqual({ time_200: "3:10" });
    expect(submission.completed).toBe(true);
  });

  it("omits race_week when there's no race", () => {
    expect(swimIntakeToSubmission(answered).race_week).toBeUndefined();
    expect(
      swimIntakeToSubmission(form({ ...answered, race_week: 8 })).race_week,
    ).toBe(8);
  });
});

describe("swimIntakeFromPayload", () => {
  it("round-trips a submission", () => {
    const original = form({
      ...answered,
      unit: "m",
      pool_length: 50,
      equipment: ["fins", "paddles"],
      strength_opt_in: false,
      race_week: 12,
      goal: "Ironman / 70.3",
    });
    const restored = swimIntakeFromPayload(swimIntakeToSubmission(original));
    expect(restored).toEqual(original);
  });

  it("never opts into dryland from intake", () => {
    const submission = swimIntakeToSubmission(
      form({ ...answered, strength_opt_in: true }),
    );
    expect(submission.strength_opt_in).toBe(false);
  });

  it("falls back safely on a missing or malformed payload", () => {
    expect(swimIntakeFromPayload(null)).toEqual(EMPTY_SWIM_INTAKE);
    const restored = swimIntakeFromPayload({
      unit: "bogus" as never,
      sessions_per_week: undefined,
      equipment: "not-an-array" as never,
    });
    expect(restored.unit).toBe("yd");
    expect(restored.sessions_per_week).toBe(3);
    // Legacy string values become a one-item list (never character-spread).
    expect(restored.equipment).toEqual(["not-an-array"]);
  });
});

describe("swimIntakeRecap", () => {
  it("tells the client week 1 will test when they gave no times", () => {
    const rows = swimIntakeRecap(answered);
    expect(rows.find((r) => r.label === "Times")?.value).toBe("None — week 1 tests");
  });

  it("shows the labels the client picked, not raw values", () => {
    const rows = swimIntakeRecap(form({ ...answered, equipment: ["pull_buoy"] }));
    expect(rows.find((r) => r.label === "Gear")?.value).toBe("Pull buoy");
    expect(rows.find((r) => r.label === "Level")?.value).toBe("Intermediate");
  });

  it("only lists a race when one was given", () => {
    expect(swimIntakeRecap(answered).some((r) => r.label === "Race")).toBe(false);
    expect(
      swimIntakeRecap(form({ ...answered, race_week: 8 })).some((r) => r.label === "Race"),
    ).toBe(true);
  });
});
