import { describe, expect, it } from "vitest";

import type { StrPoint } from "./strengthAnalytics";
import { buildExercisePrStats } from "./strengthPrStats";

function point(overrides: Partial<StrPoint> & Pick<StrPoint, "e1rm" | "weight" | "reps">): StrPoint {
  return {
    date: "2026-06-18",
    label: "Jun 18",
    ...overrides,
  };
}

describe("buildExercisePrStats", () => {
  it("flags a first log as a personal best", () => {
    const stats = buildExercisePrStats([
      point({ e1rm: 37, weight: 37, reps: 1 }),
    ]);

    expect(stats).toMatchObject({
      isFirstLog: true,
      isNewPr: true,
      sessionCount: 1,
    });
  });

  it("flags a higher latest session as a new PR", () => {
    const stats = buildExercisePrStats([
      point({ date: "2026-06-10", label: "Jun 10", e1rm: 35, weight: 35, reps: 1 }),
      point({ date: "2026-06-18", label: "Jun 18", e1rm: 37, weight: 37, reps: 1 }),
    ]);

    expect(stats).toMatchObject({
      isNewPr: true,
      isFirstLog: false,
      prDeltaLbs: 2,
      latest: expect.objectContaining({ weight: 37 }),
    });
  });

  it("does not flag a repeat best as a new PR", () => {
    const stats = buildExercisePrStats([
      point({ date: "2026-06-10", label: "Jun 10", e1rm: 37, weight: 37, reps: 1 }),
      point({ date: "2026-06-18", label: "Jun 18", e1rm: 35, weight: 35, reps: 1 }),
    ]);

    expect(stats).toMatchObject({
      isNewPr: false,
      lifetimeE1rm: 37,
    });
  });
});
