import { describe, expect, it } from "vitest";

import {
  getWorkoutCompletionRatio,
  qualifiesForStoreReviewPrompt,
  STORE_REVIEW_COMPLETION_RATIO_THRESHOLD,
} from "./storeReviewPromptLogic";

describe("storeReviewPrompt", () => {
  it("computes completion ratio from logged sets", () => {
    expect(
      getWorkoutCompletionRatio([
        {
          sets: [{ completed: true }, { completed: false }, { completed: true }],
        },
        { sets: [{ completed: true }] },
      ]),
    ).toBe(0.75);
  });

  it("requires a meaningful completion ratio before prompting", () => {
    expect(qualifiesForStoreReviewPrompt(STORE_REVIEW_COMPLETION_RATIO_THRESHOLD)).toBe(
      true,
    );
    expect(
      qualifiesForStoreReviewPrompt(STORE_REVIEW_COMPLETION_RATIO_THRESHOLD - 0.01),
    ).toBe(false);
  });
});
