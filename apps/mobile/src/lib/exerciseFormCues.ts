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

const GENERIC_PROGRAMMING_LINE =
  /^(?:target|aim(?:\s+for)?)\s+\d+(?:\s*[-–]\s*\d+)?\s+reps?(?:\s+for\s+(?:each\s+)?(?:working\s+)?set[s]?)?\.?$/i;

const GENERIC_REP_RANGE_FRAGMENT =
  /\b(?:target|aim(?:\s+for)?)\s+\d+\s*[-–]\s*\d+\s+reps?(?:\s+for\s+(?:each\s+)?(?:working\s+)?set[s]?)?\.?/gi;

const REP_RANGE_FRAGMENT = /\b\d+\s*[-–]\s*\d+\s+reps?\b/gi;

function normalizeExerciseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function splitNoteSegments(notes: string): string[] {
  return notes
    .split(/[\n.;]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function isGenericProgrammingSegment(segment: string): boolean {
  const normalized = segment.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return true;
  }
  return GENERIC_PROGRAMMING_LINE.test(normalized);
}

export function extractCoachingSegments(
  exerciseNotes?: string | null,
): string[] {
  if (!exerciseNotes?.trim()) {
    return [];
  }

  return splitNoteSegments(exerciseNotes).filter(
    (segment) => !isGenericProgrammingSegment(segment),
  );
}

function stripGenericProgrammingFragments(text: string): string {
  return text
    .replace(GENERIC_REP_RANGE_FRAGMENT, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
}

export function alignRepMentionsWithTarget(
  text: string,
  targetReps: number | null,
): string {
  if (!text.trim() || targetReps == null) {
    return text.trim();
  }

  let aligned = text
    .replace(
      /\b(?:target|aim(?:\s+for)?)\s+\d+\s*[-–]\s*\d+\s+reps?\b/gi,
      `${targetReps} reps`,
    )
    .replace(REP_RANGE_FRAGMENT, `${targetReps} reps`)
    .replace(
      /\b(target|aim(?:\s+for)?)\s+(\d+)\s+reps?\b/gi,
      (_, verb: string) => `${verb} ${targetReps} reps`,
    );

  aligned = stripGenericProgrammingFragments(aligned);

  if (/^\s*at\s+/i.test(aligned)) {
    aligned = `${targetReps} reps ${aligned.trim()}`;
  }

  return aligned.trim();
}

function buildTimedTargetCue(
  targetDurationSec: number,
  mechanicalCue: string | null,
): string {
  const durationCue = `Hold steady for ${targetDurationSec}s`;
  if (!mechanicalCue) {
    return durationCue;
  }
  if (mechanicalCue.toLowerCase().includes(`${targetDurationSec}s`)) {
    return mechanicalCue;
  }
  return `${mechanicalCue} · ${durationCue}`;
}

function buildRepTargetCue(
  targetReps: number,
  mechanicalCue: string | null,
  coachingCue: string | null,
): string | null {
  const baseCue = joinUniqueCues(coachingCue, mechanicalCue);
  if (!baseCue) {
    return `Hit ${targetReps} reps`;
  }

  const alreadyMentionsTarget = new RegExp(
    `\\b${targetReps}\\s+reps?\\b`,
    "i",
  ).test(baseCue);

  if (alreadyMentionsTarget) {
    return baseCue;
  }

  return `${baseCue} · Hit ${targetReps} reps`;
}

function joinUniqueCues(...cues: Array<string | null | undefined>): string | null {
  const seen = new Set<string>();
  const parts: string[] = [];

  for (const cue of cues) {
    const trimmed = cue?.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    parts.push(trimmed);
  }

  return parts.length > 0 ? parts.join(" · ") : null;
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
  targetReps = null,
  targetDurationSec = null,
}: {
  exerciseName: string;
  exerciseNotes?: string | null;
  targetReps?: number | null;
  targetDurationSec?: number | null;
}): string | null {
  const mechanicalCue = getExerciseFormCue(exerciseName);
  const coachingSegments = extractCoachingSegments(exerciseNotes).map((segment) =>
    alignRepMentionsWithTarget(segment, targetReps),
  );
  const coachingCue =
    coachingSegments
      .map((segment) => stripGenericProgrammingFragments(segment))
      .filter(Boolean)
      .join(" · ")
      .trim() || null;

  if (targetDurationSec != null) {
    return joinUniqueCues(
      coachingCue,
      buildTimedTargetCue(targetDurationSec, mechanicalCue),
    );
  }

  if (targetReps != null) {
    return buildRepTargetCue(targetReps, mechanicalCue, coachingCue);
  }

  return joinUniqueCues(coachingCue, mechanicalCue);
}

function getPrimarySetTarget(
  sets: Array<{ targetReps?: number | null; targetDurationSec?: number | null }>,
): { targetReps: number | null; targetDurationSec: number | null } {
  const first = sets[0];
  if (!first) {
    return { targetReps: null, targetDurationSec: null };
  }

  return {
    targetReps: first.targetReps ?? null,
    targetDurationSec: first.targetDurationSec ?? null,
  };
}

/** Split a composite cue into display lines and drop targets already shown elsewhere. */
export function formatCoachCueLines(
  cue: string,
  options?: {
    targetReps?: number | null;
    targetDurationSec?: number | null;
  },
): string[] {
  const { targetReps = null, targetDurationSec = null } = options ?? {};

  return cue
    .split(" · ")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      if (targetReps != null && new RegExp(`^Hit ${targetReps} reps$`, "i").test(line)) {
        return false;
      }

      if (
        targetDurationSec != null &&
        new RegExp(`^Hold steady for ${targetDurationSec}s$`, "i").test(line)
      ) {
        return false;
      }

      return true;
    });
}

export function resolveCoachCueLines({
  exerciseName,
  exerciseNotes,
  sets = [],
  targetReps,
  targetDurationSec,
}: {
  exerciseName: string;
  exerciseNotes?: string | null;
  sets?: Array<{ targetReps?: number | null; targetDurationSec?: number | null }>;
  targetReps?: number | null;
  targetDurationSec?: number | null;
}): string[] {
  const primaryTarget =
    targetReps != null || targetDurationSec != null
      ? { targetReps: targetReps ?? null, targetDurationSec: targetDurationSec ?? null }
      : getPrimarySetTarget(sets);

  const cue = resolveWorkoutFormCue({
    exerciseName,
    exerciseNotes,
    targetReps: primaryTarget.targetReps,
    targetDurationSec: primaryTarget.targetDurationSec,
  });

  if (!cue) {
    return [];
  }

  return formatCoachCueLines(cue, primaryTarget);
}
