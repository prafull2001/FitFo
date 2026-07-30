type WorkoutWeek = {
  workouts: {
    exercises: { name?: string | null }[];
  }[];
};

export function hasNamedExercise(weeks: WorkoutWeek[]): boolean {
  return weeks.some((week) =>
    week.workouts.some((workout) =>
      workout.exercises.some((exercise) => Boolean(exercise.name?.trim())),
    ),
  );
}

export function isMealPlanReady(
  mealPlanDirty: boolean,
  mealDays: number,
): boolean {
  return !mealPlanDirty && mealDays > 0;
}
