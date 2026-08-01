import { describe, expect, it } from "vitest";

import {
  representativeFatigueForSoreness,
  recoveryStageForSoreness,
  sorenessLevelForRecoveryStage,
} from "./recovery";

const levels = [1, 2, 3, 4, 5] as const;

describe("recovery soreness", () => {
  it("maps the 1–5 soreness scale to recovery stages", () => {
    expect(levels.map(recoveryStageForSoreness)).toEqual([
      "ready",
      "trainable",
      "recovering",
      "recovering",
      "highlyFatigued",
    ]);
    expect(sorenessLevelForRecoveryStage("highlyFatigued")).toBe(5);
    expect(levels.map(representativeFatigueForSoreness)).toEqual([
      0,
      37,
      55,
      75,
      90,
    ]);
  });
});
