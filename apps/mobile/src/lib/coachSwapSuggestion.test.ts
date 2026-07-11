import { describe, expect, it } from "vitest";

import {
  buildCoachSwapSuggestionMessage,
  isSwapRelatedUserMessage,
  parseCoachSwapSuggestion,
} from "./coachSwapSuggestion";

describe("isSwapRelatedUserMessage", () => {
  it("detects substitute quick prompts", () => {
    expect(
      isSwapRelatedUserMessage(
        "If Incline Cable Fly isn't available, what's a good swap for this workout?",
      ),
    ).toBe(true);
  });

  it("ignores unrelated questions", () => {
    expect(isSwapRelatedUserMessage("How should I warm up before bench?")).toBe(
      false,
    );
  });
});

describe("parseCoachSwapSuggestion", () => {
  it("parses swap-with phrasing from coach answers", () => {
    expect(
      parseCoachSwapSuggestion(
        "Swap with Dumbbell Fly on an incline bench for similar chest stretch and contraction, keeping controlled reps and full range [1].",
        "Incline Cable Fly",
      ),
    ).toBe("Incline Dumbbell Fly");
  });

  it("parses try-instead phrasing", () => {
    expect(
      parseCoachSwapSuggestion(
        "Try Machine Chest Press instead for the same pressing pattern.",
        "Barbell Bench Press",
      ),
    ).toBe("Machine Chest Press");
  });

  it("returns null when suggestion matches current exercise", () => {
    expect(
      parseCoachSwapSuggestion(
        "Swap with Incline Cable Fly for the same stimulus.",
        "Incline Cable Fly",
      ),
    ).toBeNull();
  });
});

describe("buildCoachSwapSuggestionMessage", () => {
  it("returns swap metadata for qualifying exchanges", () => {
    expect(
      buildCoachSwapSuggestionMessage({
        userMessage:
          "If Incline Cable Fly isn't available, what's a good swap for this workout?",
        assistantAnswer:
          "Swap with Dumbbell Fly on an incline bench for similar chest stretch [1].",
        fromExerciseName: "Incline Cable Fly",
      }),
    ).toEqual({ swapExerciseName: "Incline Dumbbell Fly" });
  });
});
