type FormCueRule = {
  test: (name: string) => boolean;
  cue: string;
};

/** Ordered most-specific first. Returns one short coaching line or null. */
const FORM_CUE_RULES: FormCueRule[] = [
  {
    test: (n) => n.includes("bench press") || n.includes("chest press"),
    cue: "Feet planted, elbows ~45°",
  },
  {
    test: (n) => n.includes("incline") && (n.includes("press") || n.includes("fly")),
    cue: "Retract shoulders, press up and in",
  },
  {
    test: (n) =>
      n.includes("fly") || n.includes("crossover") || n.includes("pec deck"),
    cue: "Soft elbows, squeeze at the top",
  },
  {
    test: (n) => n.includes("push-up") || n.includes("pushup") || n.includes("dip"),
    cue: "Brace core, control the descent",
  },
  {
    test: (n) => n.includes("deadlift") || n.includes("rdl") || n.includes("romanian"),
    cue: "Hinge hips, bar stays close",
  },
  {
    test: (n) => n.includes("squat") || n.includes("leg press"),
    cue: "Brace core, knees track toes",
  },
  {
    test: (n) => n.includes("lunge") || n.includes("split squat") || n.includes("step-up"),
    cue: "Front knee over ankle, torso tall",
  },
  {
    test: (n) => n.includes("hip thrust") || n.includes("glute bridge"),
    cue: "Ribs down, squeeze glutes at top",
  },
  {
    test: (n) => n.includes("leg curl") || n.includes("leg extension") || n.includes("calf"),
    cue: "Control the negative, no bounce",
  },
  {
    test: (n) =>
      n.includes("row") && !n.includes("upright") && !n.includes("lateral"),
    cue: "Pull to hip, squeeze shoulder blades",
  },
  {
    test: (n) =>
      n.includes("pulldown") || n.includes("pull-up") || n.includes("pull up") ||
      n.includes("chin-up") || n.includes("chin up"),
    cue: "Drive elbows down, chest proud",
  },
  {
    test: (n) =>
      n.includes("overhead press") || n.includes("military press") ||
      n.includes("ohp") || n.includes("shoulder press"),
    cue: "Glutes tight, bar path vertical",
  },
  {
    test: (n) => n.includes("lateral raise") || n.includes("front raise"),
    cue: "Lead with elbows, no swinging",
  },
  {
    test: (n) => n.includes("face pull") || n.includes("rear delt") || n.includes("reverse fly"),
    cue: "Pull to ears, pause the squeeze",
  },
  {
    test: (n) => n.includes("curl") || n.includes("skull crusher") || n.includes("pushdown"),
    cue: "Elbows pinned, smooth reps",
  },
  {
    test: (n) => n.includes("plank") || n.includes("crunch") || n.includes("sit-up"),
    cue: "Ribs down, breathe steady",
  },
];

function normalizeExerciseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function getExerciseFormCue(exerciseName: string): string | null {
  const normalized = normalizeExerciseName(exerciseName);
  if (!normalized) {
    return null;
  }

  for (const rule of FORM_CUE_RULES) {
    if (rule.test(normalized)) {
      return rule.cue;
    }
  }

  return null;
}

export function resolveWorkoutFormCue({
  exerciseName,
  exerciseNotes,
}: {
  exerciseName: string;
  exerciseNotes?: string | null;
}): string | null {
  const imported = exerciseNotes?.trim();
  if (imported) {
    return imported.split("\n")[0]?.trim() || null;
  }
  return getExerciseFormCue(exerciseName);
}
