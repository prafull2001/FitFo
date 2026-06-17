export const STORE_REVIEW_COMPLETION_RATIO_THRESHOLD = 0.7;
export const STORE_REVIEW_PROMPT_DELAY_MS = 900;

export function getStoreReviewPromptStorageKey(userId: string): string {
  return `@fitfo/store-review-prompted/${userId}`;
}

export function getWorkoutCompletionRatio(
  exercises: ReadonlyArray<{
    sets: ReadonlyArray<{ completed?: boolean }>;
  }>,
): number {
  const totalSetCount = exercises.reduce(
    (count, exercise) => count + exercise.sets.length,
    0,
  );
  if (totalSetCount === 0) {
    return 0;
  }

  const completedSetCount = exercises.reduce(
    (count, exercise) =>
      count + exercise.sets.filter((set) => set.completed).length,
    0,
  );
  return completedSetCount / totalSetCount;
}

export function qualifiesForStoreReviewPrompt(completionRatio: number): boolean {
  return completionRatio >= STORE_REVIEW_COMPLETION_RATIO_THRESHOLD;
}
