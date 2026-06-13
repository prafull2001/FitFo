import type { WorkoutContext } from "./chat";

export interface CoachQuickPrompt {
  /** Short label on the chip. */
  label: string;
  /** Full message sent to the coach API. */
  message: string;
}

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

export function buildCoachQuickPrompts(
  workout: WorkoutContext | null,
): CoachQuickPrompt[] {
  const exercise = workout?.current_exercise_name?.trim() || null;
  const setNumber = workout?.current_set_number ?? null;
  const focus = exerciseSetPhrase(exercise, setNumber);
  const hasLoggedSets = Boolean(
    workout?.last_2_completed_sets_summary ||
      workout?.last_completed_set_summary ||
      (workout?.completed_set_count ?? 0) > 0,
  );

  if (hasLoggedSets) {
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
    ];
  }

  return [
    {
      label: "Next weight",
      message:
        "Based on my session snapshot, what weight should I use on my next working set?",
    },
    {
      label: "Form cue",
      message: "What's the most important form cue for what I'm doing right now?",
    },
    {
      label: "Add or drop?",
      message: "Should I add or drop weight on this set? Be direct.",
    },
  ];
}
