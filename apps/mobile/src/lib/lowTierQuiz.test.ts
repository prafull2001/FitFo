import { describe, expect, it } from "vitest";

import { quizAnswersToSubmission, type QuizAnswers } from "./lowTierQuiz";

const BASE_ANSWERS: QuizAnswers = {
  program: "custom",
  equipment: "full_gym",
  days: 4,
  minutes: 60,
  experience: "intermediate",
  goal: "lose_fat",
  sex: "male",
  activity: "moderate",
  pace: "standard",
  age: 28,
  heightIn: 70,
  weightLb: 178,
  mealFrequency: "3",
  nutrientTiming: "around_training",
};

describe("quizAnswersToSubmission", () => {
  it.each([
    ["lose_fat", "Lose fat while keeping muscle"],
    ["build_muscle", "Build muscle"],
    ["recomp", "Lose fat and build muscle"],
    ["get_fit", "Improve overall fitness and athletic performance"],
  ])("provides a valid goal detail for %s", (goal, expectedDetail) => {
    const submission = quizAnswersToSubmission({ ...BASE_ANSWERS, goal });

    expect(submission.goal_detail).toBe(expectedDetail);
    expect(submission.goal_detail.trim().length).toBeGreaterThan(0);
  });
});
