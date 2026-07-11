import type { WorkoutContext } from "./chat";
import { hasPendingSetOnFocusExercise } from "./coachSetRecommendationIntent";

export interface CoachQuickPrompt {
  /** Short label on the chip. */
  label: string;
  /** Full message sent to the coach API. */
  message: string;
}

const QUICK_PROMPT_BATCH_SIZE = 3;

function exerciseSetPhrase(
  exercise: string | null | undefined,
  setNumber: number | null | undefined,
): string {
  const name = exercise?.trim();
  if (name && setNumber != null) {
    return `${name} set ${setNumber}`;
  }
  if (name) {
    return name;
  }
  return "my next working set";
}

function workoutPromptContext(workout: WorkoutContext | null) {
  const exercise = workout?.current_exercise_name?.trim() || null;
  const setNumber = workout?.current_set_number ?? null;
  const focus = exerciseSetPhrase(exercise, setNumber);
  const hasLoggedSets = Boolean(
    workout?.last_2_completed_sets_summary ||
      workout?.last_completed_set_summary ||
      (workout?.completed_set_count ?? 0) > 0,
  );
  const hasPendingSet = hasPendingSetOnFocusExercise(workout);
  const focusExercise =
    workout?.current_exercise_index && workout.exercises?.length
      ? workout.exercises[workout.current_exercise_index - 1]
      : null;
  const justStartedNextExercise = Boolean(
    hasLoggedSets &&
      exercise &&
      setNumber === 1 &&
      (focusExercise?.sets_completed ?? 0) === 0,
  );

  return {
    exercise,
    focus,
    hasLoggedSets,
    hasPendingSet,
    justStartedNextExercise,
  };
}

export function buildCoachQuickPromptPool(
  workout: WorkoutContext | null,
): CoachQuickPrompt[] {
  const {
    exercise,
    focus,
    hasLoggedSets,
    hasPendingSet,
    justStartedNextExercise,
  } = workoutPromptContext(workout);

  if (hasLoggedSets && justStartedNextExercise) {
    return [
      {
        label: "Start next lift",
        message: `I just finished my last set on the previous exercise. What weight and reps should I start with on ${exercise} set 1?`,
      },
      {
        label: "Form cue",
        message: `Give me one form cue for ${exercise}.`,
      },
      {
        label: "Recovery check",
        message: "Based on my recovery map, am I good to push on this next lift?",
      },
      {
        label: "Warm up",
        message: `How should I warm up before ${focus}?`,
      },
      {
        label: "Effort level",
        message: `How hard should I push on ${exercise} set 1 compared to my last exercise?`,
      },
      {
        label: "Rep target",
        message: `For ${focus}, how many reps should I aim for on set 1?`,
      },
    ];
  }

  if (hasLoggedSets && hasPendingSet) {
    return [
      {
        label: "Next weight",
        message:
          "Based on my last two completed sets in the session snapshot, what exact weight should I use on my very next working set? One number only.",
      },
      {
        label: "Rep target",
        message: `For ${focus}, how many reps should I aim for? Give one concrete target.`,
      },
      {
        label: "Form cue",
        message: `Give me one form cue for ${focus}.`,
      },
      {
        label: "Push or hold",
        message:
          "Based on my last sets, should I add weight, hold, or back off on the next set? One clear call.",
      },
      {
        label: "Rest time",
        message: `How long should I rest before ${focus}?`,
      },
      {
        label: "Missed reps",
        message: `If I miss my rep target on ${focus}, what should I do on the next set?`,
      },
    ];
  }

  if (exercise) {
    return [
      {
        label: "Start weight",
        message: `What weight should I start with on ${exercise}? Give one concrete recommendation.`,
      },
      {
        label: "Form cue",
        message: `Give me one form cue for ${exercise}.`,
      },
      {
        label: "Warm up",
        message: `How should I warm up before ${focus}?`,
      },
      {
        label: "Rep target",
        message: `For ${focus}, how many reps should I aim for?`,
      },
      {
        label: "Substitute",
        message: `If ${exercise} isn't available, what's a good swap for this workout?`,
      },
      {
        label: "Tempo",
        message: `What tempo should I use on ${exercise}?`,
      },
      {
        label: "Rest time",
        message: `How long should I rest between sets on ${exercise}?`,
      },
    ];
  }

  return [
    {
      label: "Form cue",
      message: "What's the most important form cue for what I'm doing right now?",
    },
    {
      label: "Recovery check",
      message: "Based on my recovery map, what should I train next?",
    },
    {
      label: "What's next?",
      message: "What should I focus on next in this workout?",
    },
    {
      label: "Fatigue check",
      message: "Any signs I should back off intensity today?",
    },
    {
      label: "Exercise swap",
      message: "Is there a better exercise swap for what I'm doing right now?",
    },
    {
      label: "Session pacing",
      message: "How should I pace the rest of this workout?",
    },
  ];
}

/** @deprecated Use `pickCoachQuickPrompts` for rotating suggestions. */
export function buildCoachQuickPrompts(
  workout: WorkoutContext | null,
): CoachQuickPrompt[] {
  return pickCoachQuickPrompts(workout);
}

export function pickCoachQuickPrompts(
  workout: WorkoutContext | null,
  options: {
    rotation?: number;
    excludeLabels?: readonly string[];
    count?: number;
  } = {},
): CoachQuickPrompt[] {
  const {
    rotation = 0,
    excludeLabels = [],
    count = QUICK_PROMPT_BATCH_SIZE,
  } = options;
  const pool = buildCoachQuickPromptPool(workout);
  if (pool.length === 0) {
    return [];
  }

  const excluded = new Set(excludeLabels);
  const eligible = pool.filter((prompt) => !excluded.has(prompt.label));
  const source = eligible.length >= count ? eligible : pool;
  const start = ((rotation % source.length) + source.length) % source.length;

  const picked: CoachQuickPrompt[] = [];
  for (let offset = 0; picked.length < count && offset < source.length; offset += 1) {
    const prompt = source[(start + offset) % source.length]!;
    if (picked.some((entry) => entry.label === prompt.label)) {
      continue;
    }
    picked.push(prompt);
  }

  return picked;
}
