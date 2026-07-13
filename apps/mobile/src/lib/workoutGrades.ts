export const WORKOUT_SELF_GRADES = ["S", "A", "B", "C", "D", "E", "F"] as const;

export type WorkoutSelfGrade = (typeof WORKOUT_SELF_GRADES)[number];

export const WORKOUT_SELF_GRADE_META: Record<
  WorkoutSelfGrade,
  { label: string; hint: string; color: string }
> = {
  S: {
    label: "S",
    hint: "All-time great session",
    color: "#C084FC",
  },
  A: {
    label: "A",
    hint: "Strong, productive workout",
    color: "#34D399",
  },
  B: {
    label: "B",
    hint: "Solid work overall",
    color: "#60A5FA",
  },
  C: {
    label: "C",
    hint: "Got it done",
    color: "#94A3B8",
  },
  D: {
    label: "D",
    hint: "Below your usual standard",
    color: "#FB923C",
  },
  E: {
    label: "E",
    hint: "Rough or incomplete session",
    color: "#F87171",
  },
  F: {
    label: "F",
    hint: "Off day. Reset and come back",
    color: "#EF4444",
  },
};

const LEGACY_DIFFICULTY = new Set(["easy", "moderate", "hard"]);

export function isWorkoutSelfGrade(value: string | null | undefined): value is WorkoutSelfGrade {
  if (!value) {
    return false;
  }
  return WORKOUT_SELF_GRADES.includes(value.toUpperCase() as WorkoutSelfGrade);
}

export function normalizeWorkoutSelfGrade(
  value: string | null | undefined,
): WorkoutSelfGrade | null {
  if (!value) {
    return null;
  }
  const upper = value.toUpperCase();
  return isWorkoutSelfGrade(upper) ? upper : null;
}

export function formatStoredWorkoutGrade(value: string | null | undefined): string | null {
  const grade = normalizeWorkoutSelfGrade(value);
  if (grade) {
    return grade;
  }
  if (value && LEGACY_DIFFICULTY.has(value.toLowerCase())) {
    return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
  }
  return null;
}

export function scoreToLetterGrade(score: number): WorkoutSelfGrade {
  if (score >= 93) return "S";
  if (score >= 85) return "A";
  if (score >= 77) return "B";
  if (score >= 69) return "C";
  if (score >= 61) return "D";
  if (score >= 53) return "E";
  return "F";
}

export const FITFO_SCORE_TAG_PREFIX = "fitfo_score:";

export function encodeFitFoScoreTag(score: number): string {
  return `${FITFO_SCORE_TAG_PREFIX}${Math.round(score)}`;
}

export function readFitFoScoreFromTags(tags: readonly string[] | null | undefined): number | null {
  if (!tags?.length) {
    return null;
  }
  for (const tag of tags) {
    if (!tag.startsWith(FITFO_SCORE_TAG_PREFIX)) {
      continue;
    }
    const parsed = Number.parseInt(tag.slice(FITFO_SCORE_TAG_PREFIX.length), 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
      return parsed;
    }
  }
  return null;
}

export const FITFO_SCORE_BD_PREFIX = "fitfo_score_bd:";
export const FITFO_SCORE_AI_TAG = "fitfo_score_ai";

type StoredBreakdownRow = [string, string, string, number, number];

export function encodeFitFoScoreBreakdownTag(
  items: Array<{
    id: string;
    label: string;
    description: string;
    points: number;
    maxPoints: number;
  }>,
): string {
  const compact: StoredBreakdownRow[] = items.map((item) => [
    item.id,
    item.label,
    item.description,
    item.points,
    item.maxPoints,
  ]);
  return `${FITFO_SCORE_BD_PREFIX}${encodeURIComponent(JSON.stringify(compact))}`;
}

export function readFitFoScoreBreakdownFromTags(
  tags: readonly string[] | null | undefined,
): Array<{
  id: string;
  label: string;
  description: string;
  points: number;
  maxPoints: number;
}> | null {
  if (!tags?.length) {
    return null;
  }
  for (const tag of tags) {
    if (!tag.startsWith(FITFO_SCORE_BD_PREFIX)) {
      continue;
    }
    try {
      const parsed = JSON.parse(
        decodeURIComponent(tag.slice(FITFO_SCORE_BD_PREFIX.length)),
      ) as StoredBreakdownRow[];
      if (!Array.isArray(parsed)) {
        continue;
      }
      return parsed
        .filter((row) => Array.isArray(row) && row.length >= 5)
        .map(([id, label, description, points, maxPoints]) => ({
          id: String(id),
          label: String(label),
          description: String(description),
          points: Number(points),
          maxPoints: Number(maxPoints),
        }));
    } catch {
      continue;
    }
  }
  return null;
}
