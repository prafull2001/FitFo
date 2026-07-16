import type { CompletedWorkoutRecord } from "../types";
import { convertWeightValue, normalizeWeightUnit } from "./measurementUnits";

export type StrMuscleGroup = "Chest" | "Back" | "Shoulders" | "Arms" | "Legs" | "Core" | "Other";

/** Always shown on the strength progression filter bar (placeholders when empty). */
export const STRENGTH_FILTER_GROUPS: readonly StrMuscleGroup[] = [
  "Chest",
  "Back",
  "Shoulders",
  "Legs",
  "Arms",
] as const;

// ── Step 1 — clean up the raw name before any lookup ─────────────────────────
// Expands abbreviations, normalises plurals and minor typos.
// Does NOT strip "single arm", "incline", etc. — those stay in the canonical.
// Only strips pure body-position prefixes (seated / standing / lying …) from
// the START of the name because they never change the primary muscle trained.

const ABBREV_RULES: Array<[RegExp, string]> = [
  [/\bDB\b/gi,              "Dumbbell"],
  [/\bBB\b/gi,              "Barbell"],
  [/\bKB\b/gi,              "Kettlebell"],
  [/\bDumbell(s)?\b/gi,     "Dumbbell"],
  [/\bDumbbells?\b/gi,      "Dumbbell"],
  [/\bBarbells?\b/gi,       "Barbell"],
  [/\bEZ[-\s]?Bar\b/gi,     "EZ Bar"],
  [/\bSmith\s+Machine\b/gi, "Smith Machine"],
  [/\bMach\.\b/gi,          "Machine"],
  [/\bCbl\b/gi,             "Cable"],
  [/\bSgl\b/gi,             "Single"],
];

// Only leading body-position words — NOT "single arm", "incline", "decline"
const POSITION_PREFIX = /^(seated|standing|lying|supine|prone|kneeling)\s+/i;

function cleanRawName(raw: string): string {
  let s = raw.trim();
  for (const [re, rep] of ABBREV_RULES) s = s.replace(re, rep);
  // Strip position prefix(es) that stack (e.g. "Seated Lying …")
  let prev = "";
  while (prev !== s) { prev = s; s = s.replace(POSITION_PREFIX, ""); }
  return s.replace(/\s+/g, " ").trim();
}

// Produce a lowercase lookup key used ONLY for alias map matching.
function aliasKey(raw: string): string {
  return cleanRawName(raw)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")  // punctuation → space
    .replace(/\s+/g, " ")
    .trim();
}

function toTitleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

// ── Step 2 — alias map (exact / near-exact matching) ──────────────────────────
// Entries: [alias string (raw, will be run through aliasKey()), canonicalName, group]
// Order within a group doesn't matter — all get compiled into the map.
// Equipment variations are SEPARATE entries so they stay distinct charts.
// Spell-variants / phrasing variants point to the same canonical.

const ALIAS_ENTRIES: Array<[string, string, StrMuscleGroup]> = [
  // ── Chest ──────────────────────────────────────────────────────────────────
  ["Pec Dec",                 "Pec Deck",           "Chest"],
  ["Pec Deck",                "Pec Deck",           "Chest"],
  ["Peck Deck",               "Pec Deck",           "Chest"],
  ["Pec Deck Machine",        "Pec Deck",           "Chest"],
  ["Butterfly Machine",       "Pec Deck",           "Chest"],
  ["Machine Chest Fly",       "Pec Deck",           "Chest"],
  ["Machine Fly",             "Pec Deck",           "Chest"],
  ["Chest Fly Machine",       "Pec Deck",           "Chest"],
  ["Push Up",                 "Push Up",            "Chest"],
  ["Push-Up",                 "Push Up",            "Chest"],
  ["Pushup",                  "Push Up",            "Chest"],
  ["Cable Fly",               "Cable Fly",          "Chest"],
  ["Cable Crossover",         "Cable Crossover",    "Chest"],
  ["Cable Cross",             "Cable Crossover",    "Chest"],
  ["Chest Fly",               "Dumbbell Chest Fly", "Chest"],
  ["Dumbbell Fly",            "Dumbbell Chest Fly", "Chest"],
  ["Flat Dumbbell Fly",       "Dumbbell Chest Fly", "Chest"],

  // ── Arms — Cable Tricep Extension cluster ───────────────────────────────────
  // "Cable Extension" alone defaults to tricep (most common usage).
  // If the user has a leg cable extension, the name will contain "leg".
  ["Cable Extension",             "Cable Tricep Extension", "Arms"],
  ["Single Arm Cable Extension",  "Cable Tricep Extension", "Arms"],
  ["Cable Tricep Extension Single Arm", "Cable Tricep Extension", "Arms"],
  ["Cable Tricep Extension",      "Cable Tricep Extension", "Arms"],
  ["Cable Triceps Extension",     "Cable Tricep Extension", "Arms"],
  ["Tricep Cable Extension",      "Cable Tricep Extension", "Arms"],
  ["Cable Overhead Extension",    "Cable Tricep Extension", "Arms"],
  ["Overhead Cable Extension",    "Cable Tricep Extension", "Arms"],
  ["Overhead Extension",          "Cable Tricep Extension", "Arms"],
  ["Cable Overhead Tricep",       "Cable Tricep Extension", "Arms"],
  // Tricep Pushdown cluster
  ["Tricep Pushdown",             "Tricep Pushdown", "Arms"],
  ["Triceps Pushdown",            "Tricep Pushdown", "Arms"],
  ["Cable Pushdown",              "Tricep Pushdown", "Arms"],
  ["Rope Pushdown",               "Tricep Pushdown", "Arms"],
  ["Rope Tricep Pushdown",        "Tricep Pushdown", "Arms"],
  ["V Bar Pushdown",              "Tricep Pushdown", "Arms"],
  ["Bar Pushdown",                "Tricep Pushdown", "Arms"],
  // Skull crusher cluster
  ["Skull Crusher",               "Skull Crusher",   "Arms"],
  ["Skull Crushers",              "Skull Crusher",   "Arms"],
  ["EZ Bar Skull Crusher",        "Skull Crusher",   "Arms"],
  ["Lying Tricep Extension",      "Skull Crusher",   "Arms"],
  // Overhead Tricep Extension (dumbbell)
  ["Overhead Tricep Extension",   "Overhead Tricep Extension", "Arms"],
  ["Dumbbell Overhead Extension", "Overhead Tricep Extension", "Arms"],
  // Dips
  ["Tricep Dip",                  "Dip",             "Arms"],
  ["Tricep Dips",                 "Dip",             "Arms"],
  ["Bench Dip",                   "Dip",             "Arms"],
  ["Dip",                         "Dip",             "Arms"],
  ["Dips",                        "Dip",             "Arms"],
  // Curls
  ["Hammer Curl",                 "Hammer Curl",     "Arms"],
  ["Hammer Curls",                "Hammer Curl",     "Arms"],
  ["Dumbbell Hammer Curl",        "Hammer Curl",     "Arms"],
  ["Preacher Curl",               "Preacher Curl",   "Arms"],
  ["Preacher Curls",              "Preacher Curl",   "Arms"],
  ["EZ Bar Curl",                 "EZ Bar Curl",     "Arms"],
  ["EZ Curl",                     "EZ Bar Curl",     "Arms"],
  ["Barbell Curl",                "Barbell Curl",    "Arms"],
  ["Straight Bar Curl",           "Barbell Curl",    "Arms"],
  ["Dumbbell Curl",               "Dumbbell Curl",   "Arms"],
  ["Dumbbell Bicep Curl",         "Dumbbell Curl",   "Arms"],
  ["Alternating Dumbbell Curl",   "Dumbbell Curl",   "Arms"],
  ["Cable Curl",                  "Cable Curl",      "Arms"],
  ["Cable Bicep Curl",            "Cable Curl",      "Arms"],
  ["Concentration Curl",          "Concentration Curl", "Arms"],

  // ── Shoulders ───────────────────────────────────────────────────────────────
  ["Lateral Raise",               "Lateral Raise",            "Shoulders"],
  ["Side Lateral Raise",          "Lateral Raise",            "Shoulders"],
  ["Side Raise",                  "Lateral Raise",            "Shoulders"],
  ["Dumbbell Lateral Raise",      "Dumbbell Lateral Raise",   "Shoulders"],
  ["Cable Lateral Raise",         "Cable Lateral Raise",      "Shoulders"],
  ["Single Arm Lateral Raise",    "Single Arm Lateral Raise", "Shoulders"],
  ["Rear Delt Fly",               "Rear Delt Fly",            "Shoulders"],
  ["Rear Fly",                    "Rear Delt Fly",            "Shoulders"],
  ["Reverse Fly",                 "Rear Delt Fly",            "Shoulders"],
  ["Dumbbell Rear Delt Fly",      "Rear Delt Fly",            "Shoulders"],
  ["Machine Rear Delt Fly",       "Machine Rear Delt Fly",    "Shoulders"],
  ["Pec Deck Rear Delt",          "Machine Rear Delt Fly",    "Shoulders"],
  ["Face Pull",                   "Face Pull",                "Shoulders"],
  ["Face Pulls",                  "Face Pull",                "Shoulders"],
  ["Front Raise",                 "Front Raise",              "Shoulders"],
  ["Dumbbell Front Raise",        "Front Raise",              "Shoulders"],
  ["Upright Row",                 "Upright Row",              "Shoulders"],
  ["Barbell Upright Row",         "Upright Row",              "Shoulders"],
  ["Dumbbell Upright Row",        "Upright Row",              "Shoulders"],
  ["Arnold Press",                "Arnold Press",             "Shoulders"],

  // ── Back ───────────────────────────────────────────────────────────────────
  ["Lat Pulldown",                "Lat Pulldown",             "Back"],
  ["Cable Pulldown",              "Lat Pulldown",             "Back"],
  ["Wide Grip Pulldown",          "Lat Pulldown",             "Back"],
  ["Close Grip Pulldown",         "Lat Pulldown",             "Back"],
  ["Pull Up",                     "Pull Up",                  "Back"],
  ["Pull-Up",                     "Pull Up",                  "Back"],
  ["Pullup",                      "Pull Up",                  "Back"],
  ["Chin Up",                     "Chin Up",                  "Back"],
  ["Chin-Up",                     "Chin Up",                  "Back"],
  ["Chinup",                      "Chin Up",                  "Back"],
  ["Seated Cable Row",            "Cable Row",                "Back"],
  ["Cable Row",                   "Cable Row",                "Back"],
  ["Low Row",                     "Cable Row",                "Back"],
  ["Low Cable Row",               "Cable Row",                "Back"],
  ["Chest Supported Row",         "Chest Supported Row",      "Back"],
  ["Chest Supported Dumbbell Row","Chest Supported Row",      "Back"],
  ["Barbell Row",                 "Barbell Row",              "Back"],
  ["Bent Over Row",               "Barbell Row",              "Back"],
  ["Bent Over Barbell Row",       "Barbell Row",              "Back"],
  ["Pendlay Row",                 "Barbell Row",              "Back"],
  ["Dumbbell Row",                "Dumbbell Row",             "Back"],
  ["Single Arm Dumbbell Row",     "Dumbbell Row",             "Back"],
  ["T Bar Row",                   "T-Bar Row",                "Back"],
  ["T-Bar Row",                   "T-Bar Row",                "Back"],
  ["Machine Row",                 "Machine Row",              "Back"],
  ["Shrug",                       "Shrug",                    "Back"],
  ["Barbell Shrug",               "Shrug",                    "Back"],
  ["Dumbbell Shrug",              "Shrug",                    "Back"],
  ["Hyperextension",              "Hyperextension",           "Back"],
  ["Back Extension",              "Hyperextension",           "Back"],
  ["Rack Pull",                   "Rack Pull",                "Back"],
  ["RDL",                         "Romanian Deadlift",        "Back"],
  ["Romanian Deadlift",           "Romanian Deadlift",        "Back"],
  ["Stiff Leg Deadlift",          "Romanian Deadlift",        "Back"],

  // ── Legs ───────────────────────────────────────────────────────────────────
  ["Squat",                       "Squat",                    "Legs"],
  ["Back Squat",                  "Squat",                    "Legs"],
  ["Barbell Squat",               "Squat",                    "Legs"],
  ["Dumbbell Squat",              "Dumbbell Squat",           "Legs"],
  ["Goblet Squat",                "Goblet Squat",             "Legs"],
  ["Front Squat",                 "Front Squat",              "Legs"],
  ["Hack Squat",                  "Hack Squat",               "Legs"],
  ["Smith Machine Squat",         "Smith Machine Squat",      "Legs"],
  ["Leg Press",                   "Leg Press",                "Legs"],
  ["Leg Extension",               "Leg Extension",            "Legs"],
  ["Cable Leg Extension",         "Leg Extension",            "Legs"],
  ["Leg Curl",                    "Leg Curl",                 "Legs"],
  ["Hamstring Curl",              "Leg Curl",                 "Legs"],
  ["Lying Leg Curl",              "Leg Curl",                 "Legs"],
  ["Nordic Curl",                 "Nordic Curl",              "Legs"],
  ["Nordic Curls",                "Nordic Curl",              "Legs"],
  ["Lunge",                       "Lunge",                    "Legs"],
  ["Dumbbell Lunge",              "Lunge",                    "Legs"],
  ["Walking Lunge",               "Lunge",                    "Legs"],
  ["Split Squat",                 "Split Squat",              "Legs"],
  ["Bulgarian Split Squat",       "Split Squat",              "Legs"],
  ["Hip Thrust",                  "Hip Thrust",               "Legs"],
  ["Barbell Hip Thrust",          "Hip Thrust",               "Legs"],
  ["Glute Bridge",                "Glute Bridge",             "Legs"],
  ["Calf Raise",                  "Calf Raise",               "Legs"],
  ["Standing Calf Raise",         "Calf Raise",               "Legs"],
  ["Deadlift",                    "Deadlift",                 "Legs"],

  // ── Core ──────────────────────────────────────────────────────────────────
  ["Crunch",                      "Crunch",                   "Core"],
  ["Crunches",                    "Crunch",                   "Core"],
  ["Cable Crunch",                "Cable Crunch",             "Core"],
  ["Plank",                       "Plank",                    "Core"],
  ["Side Plank",                  "Side Plank",               "Core"],
  ["Sit Up",                      "Sit Up",                   "Core"],
  ["Sit-Up",                      "Sit Up",                   "Core"],
  ["Russian Twist",               "Russian Twist",            "Core"],
  ["Leg Raise",                   "Leg Raise",                "Core"],
  ["Hanging Leg Raise",           "Hanging Leg Raise",        "Core"],
  ["Hanging Knee Raise",          "Hanging Leg Raise",        "Core"],
  ["Ab Rollout",                  "Ab Rollout",               "Core"],
  ["Ab Wheel",                    "Ab Rollout",               "Core"],
  ["Mountain Climber",            "Mountain Climber",         "Core"],
  ["Mountain Climbers",           "Mountain Climber",         "Core"],
];

// Compile to a Map at module init — O(1) lookups at runtime.
const ALIAS_MAP = new Map<string, { canonicalName: string; group: StrMuscleGroup }>();
for (const [raw, canonical, group] of ALIAS_ENTRIES) {
  ALIAS_MAP.set(aliasKey(raw), { canonicalName: canonical, group });
}

// ── Step 3 — keyword fallback for names not in the alias map ─────────────────
// Rules are checked in declaration order; first match wins.
// Shoulders is checked before Back to prevent "lateral" matching the "lat" rule.
// Each test operates on the fully cleaned (lowercase) canonical string.

function wordBoundary(text: string, word: string): boolean {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z])${esc}([^a-z]|$)`).test(text);
}

const KEYWORD_RULES: Array<{ group: StrMuscleGroup; test: (l: string) => boolean }> = [
  {
    group: "Shoulders",
    test: (l) =>
      l.includes("lateral raise") || l.includes("front raise") ||
      l.includes("rear delt") || l.includes("face pull") ||
      l.includes("upright row") || l.includes("overhead press") ||
      l.includes("military press") || l.includes("arnold press") ||
      l.includes("ohp") || l.includes("shoulder"),
  },
  {
    group: "Chest",
    test: (l) =>
      l.includes("bench press") || l.includes("chest press") ||
      l.includes("incline press") || l.includes("decline press") ||
      l.includes("chest fly") || l.includes("dumbbell fly") ||
      l.includes("cable fly") || l.includes("cable crossover") ||
      l.includes("pec deck") || l.includes("push-up") || l.includes("pushup") ||
      (l.includes("chest") && !l.includes("chest supported") && !l.includes("chest-supported")),
  },
  {
    group: "Core",
    // Core before Back/Legs: "leg raise" should be Core not Legs
    test: (l) =>
      l.includes("crunch") || l.includes("plank") ||
      l.includes("sit-up") || l.includes("sit up") ||
      l.includes("russian twist") || l.includes("leg raise") ||
      l.includes("ab rollout") || l.includes("mountain climber") ||
      l.includes("hanging knee") ||
      wordBoundary(l, "abs") || wordBoundary(l, "core"),
  },
  {
    group: "Arms",
    test: (l) =>
      l.includes("tricep") || l.includes("bicep") ||
      l.includes("skull crusher") || l.includes("pushdown") ||
      l.includes("close grip bench") ||
      wordBoundary(l, "curl") || wordBoundary(l, "dip"),
  },
  {
    group: "Back",
    test: (l) =>
      wordBoundary(l, "lat") ||       // "lat pulldown" but NOT "lateral"
      l.includes("pulldown") || l.includes("pull-up") || l.includes("pull up") ||
      l.includes("pullup") || l.includes("chin-up") || l.includes("chin up") ||
      l.includes("row") ||            // seated row, cable row, etc. (upright row caught by Shoulders first)
      l.includes("hyperextension") || l.includes("good morning") ||
      wordBoundary(l, "shrug") || wordBoundary(l, "trap") ||
      l.includes("rdl") || l.includes("romanian") || l.includes("rack pull") ||
      l.includes("pullover") || wordBoundary(l, "back"),
  },
  {
    group: "Legs",
    test: (l) =>
      l.includes("squat") || l.includes("leg press") || l.includes("lunge") ||
      l.includes("leg curl") || l.includes("leg extension") ||
      l.includes("hip thrust") || l.includes("glute bridge") ||
      l.includes("calf raise") || l.includes("step up") || l.includes("box jump") ||
      l.includes("deadlift") || l.includes("hamstring") ||
      wordBoundary(l, "quad") || wordBoundary(l, "glute") || wordBoundary(l, "calf"),
  },
];

// ── Public entry point ────────────────────────────────────────────────────────
export function normalizeExerciseForAnalytics(rawName: string): {
  canonicalName: string;
  primaryMuscleGroup: StrMuscleGroup;
} {
  const cleaned = cleanRawName(rawName);
  const key = aliasKey(rawName);

  // Phase 1: exact alias lookup — try raw key then cleaned key
  const hit = ALIAS_MAP.get(key) ?? ALIAS_MAP.get(aliasKey(cleaned));
  if (hit) return { canonicalName: hit.canonicalName, primaryMuscleGroup: hit.group };

  // Phase 2: derive a tidy display name + keyword classify
  const displayName = toTitleCase(cleaned);
  const lower = cleaned.toLowerCase();
  for (const { group, test } of KEYWORD_RULES) {
    if (test(lower)) return { canonicalName: displayName, primaryMuscleGroup: group };
  }

  return { canonicalName: displayName, primaryMuscleGroup: "Other" };
}

// ── Helpers ───────────────────────────────────────────────────────────────────
export function computeE1RM(weight: number, reps: number): number {
  return weight * (1 + reps / 30);
}

function formatStrDate(iso: string): string {
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const [, m, d] = iso.split("-");
  return `${MONTHS[(parseInt(m, 10) || 1) - 1]} ${parseInt(d, 10)}`;
}

export interface StrPoint {
  date: string;
  label: string;
  e1rm: number;
  weight: number;
  reps: number;
}

export function buildStrengthData(
  workouts: CompletedWorkoutRecord[],
  overrides: Record<string, StrMuscleGroup> = {},
) {
  // canonical name → date → best {e1rm, weight, reps}
  const exMap = new Map<string, { group: StrMuscleGroup; dates: Map<string, { e1rm: number; weight: number; reps: number }> }>();

  for (const w of workouts) {
    const date = w.completed_at.slice(0, 10);
    for (const ex of w.exercises) {
      const { canonicalName, primaryMuscleGroup } = normalizeExerciseForAnalytics(ex.name);
      const resolvedGroup = overrides[canonicalName] ?? primaryMuscleGroup;
      if (!exMap.has(canonicalName)) {
        exMap.set(canonicalName, { group: resolvedGroup, dates: new Map() });
      } else {
        // If an override was applied after initial insertion, update the group.
        exMap.get(canonicalName)!.group = resolvedGroup;
      }
      const entry = exMap.get(canonicalName)!;
      for (const set of ex.sets) {
        if (!set.completed) continue;
        const rawWeight = parseFloat(set.loggedWeight);
        const reps = parseInt(set.loggedReps, 10);
        if (!Number.isFinite(rawWeight) || rawWeight <= 0 || !Number.isFinite(reps) || reps <= 0) {
          continue;
        }
        // Analytics are stored in pounds so mixed lb/kg logs stay comparable.
        const fromUnit = normalizeWeightUnit(set.weightUnit) ?? "lb";
        const weight = convertWeightValue(rawWeight, fromUnit, "lb");
        const e1rm = computeE1RM(weight, reps);
        const prev = entry.dates.get(date);
        if (!prev || e1rm > prev.e1rm) entry.dates.set(date, { e1rm, weight, reps });
      }
    }
  }

  const byGroup: Record<string, Set<string>> = {};
  const pointsBy: Record<string, StrPoint[]> = {};

  for (const [canonical, { group, dates }] of exMap) {
    if (dates.size === 0) continue;
    if (!byGroup[group]) byGroup[group] = new Set();
    byGroup[group].add(canonical);
    pointsBy[canonical] = Array.from(dates.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, d]) => ({
        date,
        label: formatStrDate(date),
        e1rm: Math.round(d.e1rm * 10) / 10,
        weight: d.weight,
        reps: d.reps,
      }));
  }

  const GROUP_ORDER: StrMuscleGroup[] = ["Chest","Back","Shoulders","Legs","Arms","Core","Other"];
  const muscleGroups = Object.keys(byGroup).sort(
    (a, b) => GROUP_ORDER.indexOf(a as StrMuscleGroup) - GROUP_ORDER.indexOf(b as StrMuscleGroup),
  );
  const exercisesByGroup: Record<string, string[]> = {};
  for (const g of muscleGroups) {
    exercisesByGroup[g] = Array.from(byGroup[g]).sort();
  }

  return { muscleGroups, exercisesByGroup, pointsBy };
}
