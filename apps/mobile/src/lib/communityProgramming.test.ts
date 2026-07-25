import { describe, expect, it } from "vitest";

import {
  COMMUNITY_PROGRAMMING_INTAKE_FIELDS,
  COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT,
} from "./communityProgramming";

describe("$30 community programming intake", () => {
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
});
