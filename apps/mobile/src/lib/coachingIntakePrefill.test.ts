import { describe, expect, it } from "vitest";

import {
  dedupeExerciseList,
  getFirstIncompleteIntakeStep,
  mapSplitChangeToKeepCurrent,
  scoreToPainSeverityBucket,
  EMPTY_INTAKE_PREFILL,
} from "./coachingIntakePrefill";

describe("coachingIntakePrefill empty baseline", () => {
  it("starts with unselected selectable fields and empty free text", () => {
    expect(EMPTY_INTAKE_PREFILL.primaryGoal).toBe("");
    expect(EMPTY_INTAKE_PREFILL.goalDetail).toBe("");
    expect(EMPTY_INTAKE_PREFILL.trainingDays).toEqual([]);
    expect(EMPTY_INTAKE_PREFILL.equipment).toEqual([]);
  });
});

describe("coachingIntakePrefill enrichment helpers", () => {
  it("dedupes exercise lists case-insensitively", () => {
    expect(dedupeExerciseList(["Bench", "bench", "  Squat ", "Squat"])).toEqual([
      "Bench",
      "Squat",
    ]);
  });

  it("maps split change preference to keep_current_split", () => {
    expect(mapSplitChangeToKeepCurrent("keep_exactly")).toBe("yes");
    expect(mapSplitChangeToKeepCurrent("improve_structure")).toBe("no");
    expect(mapSplitChangeToKeepCurrent("replace_completely")).toBe("no");
    expect(mapSplitChangeToKeepCurrent("no_current_split")).toBe("no");
  });

  it("maps severity scores to legacy buckets", () => {
    expect(scoreToPainSeverityBucket(2)).toBe("mild");
    expect(scoreToPainSeverityBucket(5)).toBe("moderate");
    expect(scoreToPainSeverityBucket(9)).toBe("severe");
  });

  it("allows completing questionnaire without optional enrichment fields", () => {
    const form = {
      ...EMPTY_INTAKE_PREFILL,
      preferredName: "Alex Rivera",
      primaryGoal: "build_muscle",
      goalDetail: "get stronger",
      goalTimeframe: "no_deadline",
      experienceLevel: "one_to_three_years",
      trainingDays: ["mon", "wed", "fri"],
      sessionLength: "sixty_to_75",
      splitChangePreference: "no_current_split",
      keepCurrentSplit: "no",
      equipment: ["full_commercial_gym"],
    };
    expect(getFirstIncompleteIntakeStep(form)).toBe(4);
  });

  it("blocks completion until a real name is provided", () => {
    const form = {
      ...EMPTY_INTAKE_PREFILL,
      preferredName: "Fitfo User",
      primaryGoal: "build_muscle",
      goalDetail: "get stronger",
      goalTimeframe: "no_deadline",
      experienceLevel: "one_to_three_years",
      trainingDays: ["mon", "wed", "fri"],
      sessionLength: "sixty_to_75",
      splitChangePreference: "no_current_split",
      keepCurrentSplit: "no",
      equipment: ["full_commercial_gym"],
    };
    expect(getFirstIncompleteIntakeStep(form)).toBe(0);
  });
});
