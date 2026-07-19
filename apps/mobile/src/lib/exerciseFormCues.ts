import { formatExerciseDurationSeconds } from "./fitfo";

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
  /^(?:target|aim(?:\s+for)?)\s+\d+(?:\s*[-–—]\s*\d+)?\s+(?:controlled\s+)?reps?(?:\s+for\s+(?:each\s+)?(?:working\s+)?set[s]?)?\.?$/i;

const GENERIC_REP_RANGE_FRAGMENT =
  /\b(?:target|aim(?:\s+for)?)\s+\d+\s*[-–—]\s*\d+\s+(?:controlled\s+)?reps?(?:\s+for\s+(?:each\s+)?(?:working\s+)?set[s]?)?\.?/gi;

const REP_RANGE_FRAGMENT = /\b\d+\s*[-–—]\s*\d+\s+reps?\b/gi;

/** Lines that are set/rep prescription, not mechanical form cues. */
const PROGRAMMING_LINE_PATTERNS = [
  /^(?:target|aim)\b/i,
  /\d+\s*[-–—]\s*\d+\s+(?:controlled\s+)?reps?/i,
  /\breps?\b[^.]*\bset/i,
];

function isProgrammingLine(segment: string): boolean {
  const trimmed = segment.trim();
  return PROGRAMMING_LINE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function normalizeExerciseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function splitNoteSegments(notes: string): string[] {
  const initial = notes
    .split(/[\n.;]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  const expanded: string[] = [];
  for (const segment of initial) {
    if (segment.length > 96 && segment.includes(" — ")) {
      expanded.push(
        ...segment
          .split(/\s+—\s+/)
          .map((part) => part.trim())
          .filter(Boolean),
      );
      continue;
    }
    expanded.push(segment);
  }
  return expanded;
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

/** Coaching note lines for plan previews — hides prescription duplicated by sets × reps. */
export function extractPlanCoachNotes(
  exerciseNotes?: string | null,
  options?: { sets?: string | number | null; reps?: string | null },
): string[] {
  const sets = options?.sets;
  const reps = options?.reps;
  return extractCoachingSegments(exerciseNotes).filter((segment) => {
    const trimmed = segment.trim();
    if (!trimmed) {
      return false;
    }
    if (sets != null && reps != null && /^target\s/i.test(trimmed)) {
      const compact = trimmed.replace(/\s+/g, "").toLowerCase();
      const setsToken = String(sets).trim();
      const repsToken = String(reps).trim().split("-")[0] ?? "";
      if (
        compact.includes(`${setsToken}×`) ||
        compact.includes(`${setsToken}x`) ||
        (repsToken && compact.includes(`×${repsToken}`))
      ) {
        return false;
      }
    }
    return true;
  });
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
  const durationLabel = formatExerciseDurationSeconds(targetDurationSec);
  const durationCue = `Hold steady for ${durationLabel}`;
  if (!mechanicalCue) {
    return durationCue;
  }
  if (
    mechanicalCue.toLowerCase().includes(durationLabel) ||
    mechanicalCue.toLowerCase().includes(`${targetDurationSec}s`)
  ) {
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

function isUnilateralExerciseName(normalized: string): boolean {
  return (
    /\b(single|one)[-\s]arm\b/.test(normalized) ||
    /\bunilateral\b/.test(normalized) ||
    /\b(single|one)[-\s]leg\b/.test(normalized)
  );
}

type FormGuideStep = { step: number; text: string };

/** Multi-step offline guide when the catalog/API has media but no written copy. */
export function getExerciseFormGuideSteps(exerciseName: string): FormGuideStep[] {
  const normalized = normalizeExerciseName(exerciseName);
  if (!normalized) {
    return [];
  }

  const unilateral = isUnilateralExerciseName(normalized);

  if (
    normalized.includes("pulldown") ||
    normalized.includes("pull-up") ||
    normalized.includes("pull up") ||
    normalized.includes("chin-up") ||
    normalized.includes("chin up")
  ) {
    if (unilateral) {
      return [
        {
          step: 1,
          text: "Set the handle at head height and stand square to the stack.",
        },
        {
          step: 2,
          text: "Grip with one hand, brace your core, and keep your torso still.",
        },
        {
          step: 3,
          text: "Drive your elbow down toward your hip — pull your armpit to your pocket.",
        },
        {
          step: 4,
          text: "Return with control; don't shrug or twist at the top.",
        },
      ];
    }
    return [
      {
        step: 1,
        text: "Grip slightly wider than shoulders; sit tall with thighs under the pads.",
      },
      {
        step: 2,
        text: "Chest up, slight lean back, and brace your core before you pull.",
      },
      {
        step: 3,
        text: "Drive elbows down toward your ribs until the bar reaches upper chest.",
      },
      {
        step: 4,
        text: "Control the stretch at the top — keep shoulders down and away from ears.",
      },
    ];
  }

  if (
    normalized.includes("row") &&
    !normalized.includes("upright") &&
    !normalized.includes("lateral")
  ) {
    if (unilateral) {
      return [
        { step: 1, text: "Hinge forward with a flat back; support yourself on a bench or rack." },
        { step: 2, text: "Let the working arm hang straight, then pull your elbow to your hip." },
        { step: 3, text: "Squeeze your shoulder blade in at the bottom — no torso twist." },
        { step: 4, text: "Lower under control until your arm is fully extended." },
      ];
    }
    return [
      { step: 1, text: "Set your torso angle and brace — slight hinge or chest-supported." },
      { step: 2, text: "Pull toward your lower ribs/hip, leading with your elbow." },
      { step: 3, text: "Pause briefly with shoulder blades squeezed together." },
      { step: 4, text: "Return with control; don't round your lower back." },
    ];
  }

  if (normalized.includes("bench press") || normalized.includes("chest press")) {
    return [
      { step: 1, text: "Feet planted, shoulder blades pinched down and back." },
      { step: 2, text: "Lower with control to mid-chest — elbows about 45° from your torso." },
      { step: 3, text: "Drive up while keeping wrists stacked over elbows." },
      { step: 4, text: "Stop just short of locking out if your shoulders feel pinched." },
    ];
  }

  if (normalized.includes("squat") || normalized.includes("leg press")) {
    return [
      { step: 1, text: "Brace your core and set feet shoulder-width (toes slightly out)." },
      { step: 2, text: "Sit hips back and down — knees track over mid-foot." },
      { step: 3, text: "Keep chest up; depth where you can stay balanced and pain-free." },
      { step: 4, text: "Drive through mid-foot to stand — don't let knees cave in." },
    ];
  }

  if (normalized.includes("deadlift") || normalized.includes("rdl") || normalized.includes("romanian")) {
    return [
      { step: 1, text: "Hinge at the hips with a soft knee bend; bar stays close to legs." },
      { step: 2, text: "Keep your back flat and lats tight — don't let the bar drift forward." },
      { step: 3, text: "Feel tension in hamstrings/glutes at the bottom." },
      { step: 4, text: "Drive hips forward to stand tall; squeeze glutes at the top." },
    ];
  }

  const singleCue = getExerciseFormCue(exerciseName);
  return singleCue ? [{ step: 1, text: singleCue }] : [];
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
        (new RegExp(
          `^Hold steady for ${formatExerciseDurationSeconds(targetDurationSec).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
          "i",
        ).test(line) ||
          new RegExp(`^Hold steady for ${targetDurationSec}s$`, "i").test(line))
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

const ACTIVE_SET_SKIP_PATTERNS = [
  /goal-anchor/i,
  /keep this pattern every week/i,
  /when you earn it/i,
  /baseline week/i,
  /based on your check-in/i,
  /add load or reps next week/i,
  /next week only/i,
  /^advanced:/i,
  /otherwise repeat/i,
  /^beginner focus:/i,
  /^target\s+\d/i,
  /hit the top of the rep range/i,
  /every set was pain-free/i,
];

const ACTIVE_SET_PRIORITY_PATTERNS = [
  /\bRPE\b/i,
  /rep(s)? in reserve/i,
  /\bRIR\b/i,
  /last set/i,
  /rep shy/i,
  /symptoms flare/i,
  /reduce load/i,
  /tempo/i,
  /brace/i,
  /pain-free/i,
];

function isActiveSetSkip(segment: string): boolean {
  return ACTIVE_SET_SKIP_PATTERNS.some((pattern) => pattern.test(segment.trim()));
}

function activeSetPriority(segment: string): number {
  if (ACTIVE_SET_PRIORITY_PATTERNS.some((pattern) => pattern.test(segment))) {
    return 0;
  }
  if (segment.length <= 48) {
    return 1;
  }
  if (segment.length <= 72) {
    return 2;
  }
  return 3;
}

function expandInlineCueSegments(segments: string[]): string[] {
  return segments.flatMap((segment) =>
    segment
      .split(/\s·\s/)
      .map((part) => part.trim())
      .filter(Boolean),
  );
}

/** Short, in-set cues only — plan-level coaching notes stay on the plan screen. */
export function resolveActiveSetCueLines({
  exerciseName,
  exerciseNotes,
  targetReps = null,
  targetDurationSec = null,
}: {
  exerciseName: string;
  exerciseNotes?: string | null;
  targetReps?: number | null;
  targetDurationSec?: number | null;
}): string[] {
  const mechanical = getExerciseFormCue(exerciseName);
  const rawSegments = expandInlineCueSegments(
    extractCoachingSegments(exerciseNotes)
      .map((segment) => alignRepMentionsWithTarget(segment, targetReps))
      .map((segment) => stripGenericProgrammingFragments(segment))
      .filter(Boolean),
  );
  const preferredSegments = rawSegments
    .filter((segment) => !isActiveSetSkip(segment) && !isProgrammingLine(segment))
    .sort((a, b) => activeSetPriority(a) - activeSetPriority(b));
  // If every coach note matched a plan-level skip pattern, still surface the
  // shortest usable line so coached workouts aren't left with an empty cue.
  const segments =
    preferredSegments.length > 0
      ? preferredSegments
      : rawSegments
          .map((segment) => segment.trim())
          .filter(
            (segment) =>
              segment.length > 0 &&
              segment.length <= 96 &&
              !isProgrammingLine(segment),
          )
          .sort((a, b) => a.length - b.length)
          .slice(0, 2);

  const lines: string[] = [];
  const seen = new Set<string>();

  const add = (line: string) => {
    const trimmed = line.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) {
      return;
    }
    seen.add(key);
    lines.push(trimmed);
  };

  // Prefer coach-written cues first when present — mechanical catalog cues
  // are a fallback, not a replacement for the coach's note.
  for (const segment of segments) {
    if (lines.length >= 3) {
      break;
    }
    if (
      mechanical &&
      segment.toLowerCase().includes(mechanical.toLowerCase().slice(0, 12))
    ) {
      continue;
    }
    add(segment);
  }

  if (mechanical && lines.length < 3) {
    add(mechanical);
  }

  if (targetDurationSec != null) {
    const durationLine = `Hold steady for ${formatExerciseDurationSeconds(targetDurationSec)}`;
    if (
      !lines.some(
        (line) =>
          line.includes(formatExerciseDurationSeconds(targetDurationSec)) ||
          line.includes(`${targetDurationSec}s`),
      )
    ) {
      if (lines.length >= 3) {
        lines.pop();
      }
      add(durationLine);
    }
  }

  return lines.slice(0, 3);
}
