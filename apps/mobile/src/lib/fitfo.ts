import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  ActiveSetPreview,
  CompletedWorkoutCreateRequest,
  CompletedWorkoutRecord,
  JobResponse,
  LiftLatestSetSnapshot,
  MuscleGroup,
  SavedWorkoutRecord,
  SavedRoutinePreview,
  ScheduledWorkoutRecord,
  WorkoutExercise,
  WorkoutPlan,
  WorkoutRow,
} from "../types";
import { suggestRestSecondsForExercise } from "./exerciseRest";
import { isUnilateralExerciseName, sideLabel } from "./unilateral";
import { getMuscleGroupsForPlan } from "./muscleGroups";
import { buildWorkoutEnergySummary } from "./workoutEnergyEstimate";
import {
  encodeFitFoScoreBreakdownTag,
  encodeFitFoScoreTag,
  FITFO_SCORE_AI_TAG,
} from "./workoutGrades";
import type { FitFoWorkoutScore } from "./fitfoWorkoutScore";
import {
  formatMetricNumber,
  lbsToKg,
  type WeightUnit,
} from "./measurementUnits";

const LEGACY_IMPORT_DESCRIPTORS = [
  "Killer",
  "Savage",
  "Explosive",
  "Dialed",
  "Brutal",
  "Focused",
  "Elite",
  "Relentless",
  "Powerhouse",
  "Sharp",
  "Loaded",
  "Prime",
  "Dynamic",
  "Ferocious",
  "Electric",
  "Tough",
  "Locked-In",
  "Targeted",
  "Heavy",
  "Rapid",
  "Strong",
  "Peak",
  "Athletic",
  "Crushing",
];

const LEGACY_IMPORT_DESCRIPTOR_SET = new Set(
  LEGACY_IMPORT_DESCRIPTORS.map((descriptor) => descriptor.toLowerCase()),
);

const GENERIC_ROUTINE_TITLES = new Set([
  "workout",
  "routine",
  "session",
  "training",
  "training session",
  "imported workout",
  "imported tiktok workout",
  "tiktok workout",
  "new tiktok routine",
]);

/** When parsing omits per-exercise `rest_sec`, rest UI and timers use this fallback. */
export const DEFAULT_REST_BETWEEN_SETS_SEC = 150;

/** Prefer plan/log average rest between sets when present; fallback so countdowns aren't blank. */
export function resolveExerciseRestBaseline(
  averageRestSeconds: number | null | undefined,
): number {
  if (
    averageRestSeconds != null &&
    averageRestSeconds > 0 &&
    Number.isFinite(averageRestSeconds)
  ) {
    return Math.round(averageRestSeconds);
  }
  return DEFAULT_REST_BETWEEN_SETS_SEC;
}

function coerceParsedRestSec(
  value: number | null | undefined,
  baselineSeconds: number,
): number {
  if (value != null && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  return baselineSeconds;
}

function fillMissingExerciseRest(
  exercises: ActiveExercisePreview[],
): ActiveExercisePreview[] {
  return exercises.map((exercise) =>
    exercise.restSeconds == null
      ? {
          ...exercise,
          restSeconds: suggestRestSecondsForExercise(exercise.name),
        }
      : exercise,
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function humanizeWords(value: string): string {
  return value
    .replace(/^@/, "")
    .replace(/[._-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

// Short acronyms we leave uppercase during title-casing (e.g. HIIT, EMOM, AMRAP).
const PRESERVE_UPPERCASE_TOKENS = new Set([
  "HIIT",
  "EMOM",
  "AMRAP",
  "RPE",
  "PR",
  "DB",
  "BB",
  "KB",
  "RDL",
  "SLDL",
  "JM",
]);

function titleCaseWord(word: string): string {
  if (word.length === 0) {
    return word;
  }
  const upper = word.toUpperCase();
  if (PRESERVE_UPPERCASE_TOKENS.has(upper)) {
    return upper;
  }
  // Respect tokens that are obviously not words (numbers, reps like "5x5").
  if (/^[\d]/.test(word)) {
    return word;
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function titleCaseToken(token: string): string {
  return token
    .split("/")
    .map((part) => titleCaseWord(part))
    .join("/");
}

export function titleCase(value: string | null | undefined): string {
  if (!value) {
    return "";
  }
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(titleCaseToken)
    .join(" ");
}

export function sentenceCase(value: string | null | undefined): string {
  if (!value) {
    return "";
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return trimmed;
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function toPossessive(name: string): string {
  return name.endsWith("s") ? `${name}'` : `${name}'s`;
}

function parseCreatorFromSourceUrl(sourceUrl: string | null | undefined): string | null {
  if (!sourceUrl) {
    return null;
  }

  try {
    const url = new URL(sourceUrl);
    const match = url.pathname.match(/@([^/]+)/i);
    return match?.[1] || null;
  } catch {
    return null;
  }
}

/** Creator chip / reminders: @handle from TikTok-style URLs, else possessive prefix in title (e.g. "Sam's Leg Day"). */
export function getCreatorDisplayLabel(
  sourceUrl: string | null | undefined,
  title?: string | null,
): string | null {
  const fromUrl = getCreatorHandle(sourceUrl);
  if (fromUrl) {
    return fromUrl;
  }
  if (title) {
    const fromTitle = parsePossessiveCreatorFromTitle(title);
    if (fromTitle) {
      return fromTitle;
    }
  }
  return null;
}

function parsePossessiveCreatorFromTitle(title: string): string | null {
  const t = title.trim();
  const m = /^(.+?)(?:'|\u2019)s\s+\S/.exec(t);
  if (!m?.[1]) {
    return null;
  }
  const name = m[1].trim();
  if (name.length < 2 || name.length > 48) {
    return null;
  }
  if (/^\d+$/.test(name)) {
    return null;
  }
  return name.includes(" ") ? name : `@${name}`;
}

export function getCreatorHandle(sourceUrl: string | null | undefined): string | null {
  const slug = parseCreatorFromSourceUrl(sourceUrl);
  return slug ? `@${slug}` : null;
}

function normalizeTitleToken(value: string): string {
  return value.replace(/^[^a-zA-Z]+|[^a-zA-Z-]+$/g, "").toLowerCase();
}

function stripLegacyImportDescriptor(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return title;
  }

  const leadingDescriptor = normalizeTitleToken(words[0]);
  if (LEGACY_IMPORT_DESCRIPTOR_SET.has(leadingDescriptor)) {
    return words.slice(1).join(" ").trim();
  }

  for (let index = 0; index < words.length - 1; index += 1) {
    const currentWord = words[index];
    const nextWord = words[index + 1];
    const hasPossessiveEnding = /('s|')$/i.test(currentWord);
    const nextDescriptor = normalizeTitleToken(nextWord);

    if (hasPossessiveEnding && LEGACY_IMPORT_DESCRIPTOR_SET.has(nextDescriptor)) {
      return [...words.slice(0, index + 1), ...words.slice(index + 2)].join(" ").trim();
    }
  }

  return title.trim();
}

/** Long captions / hashtag dumps from TikTok & Reels — poor one-line UI titles. */
function looksLikeSocialCaption(title: string): boolean {
  const t = title.trim();
  if (!t) {
    return false;
  }
  if (/#/.test(t)) {
    return true;
  }
  if (t.length > 64) {
    return true;
  }
  const words = t.split(/\s+/).filter(Boolean);
  return words.length >= 12;
}

function stripHashtagsForDisplay(value: string): string {
  return value
    .replace(/#[^\s#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function compactReadableCaption(cleanedTitle: string, maxWords: number): string {
  const trimmed = stripHashtagsForDisplay(cleanedTitle);
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return cleanedTitle.trim();
  }
  return words.slice(0, maxWords).join(" ");
}

/** Drop noisy social captions when choosing a structured label from ``WorkoutPlan``. */
function normalizeTitleCandidateForPlan(raw: string | null | undefined): string | null {
  const t = asString(raw);
  if (!t) {
    return null;
  }
  return looksLikeSocialCaption(t) ? null : t;
}

function extractCreatorName(job?: JobResponse | null): string | null {
  const providerMeta = asRecord(job?.provider_meta);

  const ownerFull = asString(providerMeta?.owner_full_name);
  const ownerUser = asString(providerMeta?.owner_username);

  const apify = asRecord(providerMeta?.apify);
  const fromApifyFull =
    asString(apify?.ownerFullName) ||
    asString(apify?.fullName) ||
    asString(apify?.owner_full_name);
  const fromApifyUser =
    asString(apify?.ownerUsername) ||
    asString(apify?.username) ||
    asString(apify?.owner_username);

  const instagramCreator =
    ownerFull || fromApifyFull || ownerUser || fromApifyUser || null;

  const tikwm = asRecord(providerMeta?.tikwm);
  const data = asRecord(tikwm?.data);
  const author = asRecord(data?.author);

  const rawCreator =
    asString(author?.nickname) ||
    asString(author?.unique_id) ||
    asString(author?.uniqueId) ||
    asString(data?.author_nickname) ||
    asString(data?.author_unique_id) ||
    asString(data?.nickname) ||
    instagramCreator ||
    parseCreatorFromSourceUrl(job?.source_url);

  return rawCreator ? humanizeWords(rawCreator) : null;
}

function extractCaption(job?: JobResponse | null): string | null {
  const providerMeta = asRecord(job?.provider_meta);

  const topCaption = asString(providerMeta?.caption);
  if (topCaption) {
    return topCaption;
  }

  const apify = asRecord(providerMeta?.apify);
  if (apify) {
    const fromApify =
      asString(apify.caption) ||
      asString(apify.text) ||
      asString(apify.description) ||
      asString(apify.accessibilityCaption);
    if (fromApify) {
      return fromApify;
    }
    const edge = asRecord(apify.edge_media_to_caption);
    const edges = edge?.edges;
    if (Array.isArray(edges) && edges.length > 0) {
      const node = asRecord(asRecord(edges[0])?.node);
      const text = asString(node?.text);
      if (text) {
        return text;
      }
    }
  }

  const tikwm = asRecord(providerMeta?.tikwm);
  const data = asRecord(tikwm?.data);

  return (
    asString(data?.title) ||
    asString(data?.desc) ||
    asString(data?.caption) ||
    asString(data?.content) ||
    null
  );
}

function isInstagramSourceUrl(sourceUrl: string | null | undefined): boolean {
  if (!sourceUrl) {
    return false;
  }
  try {
    const host = new URL(sourceUrl).hostname.replace(/^www\./i, "").toLowerCase();
    return host.includes("instagram.com");
  } catch {
    return false;
  }
}

function isLikelyMisassignedExerciseTitle(
  title: string | null | undefined,
  plan: WorkoutPlan | null | undefined,
): boolean {
  const t = asString(title);
  if (!t || !plan?.blocks?.length) {
    return false;
  }
  let count = 0;
  let primary: string | null = null;
  for (const block of plan.blocks) {
    for (const exercise of block.exercises) {
      count += 1;
      if (!primary) {
        primary = asString(exercise.name);
      }
    }
  }
  if (count < 2 || !primary) {
    return false;
  }
  return t.toLowerCase() === primary.trim().toLowerCase();
}

function inferFocusFromText(text: string): string | null {
  const normalized = text.toLowerCase();

  const keywordMap: Array<{ keywords: string[]; label: string }> = [
    { keywords: ["deadlift", "rdl", "romanian deadlift"], label: "Deadlift Day" },
    { keywords: ["push day", "push workout"], label: "Push Day" },
    { keywords: ["pull day", "pull workout"], label: "Pull Day" },
    { keywords: ["squat", "hack squat", "leg press"], label: "Squat Day" },
    { keywords: ["bench", "bench press"], label: "Bench Day" },
    { keywords: ["pull up", "pull-up", "chin up", "chin-up"], label: "Pull-Up Session" },
    { keywords: ["row", "lat pulldown", "back day", "back workout", "back builder"], label: "Back Builder" },
    { keywords: ["shoulder", "overhead press", "lateral raise"], label: "Shoulder Day" },
    { keywords: ["bicep", "tricep", "arm day", "arms"], label: "Arm Day" },
    { keywords: ["glute", "glutes", "hip thrust", "hip thrusts"], label: "Glute Day" },
    { keywords: ["leg day", "legs", "quad", "quads", "hamstring", "hamstrings"], label: "Leg Day" },
    { keywords: ["chest"], label: "Chest Day" },
    { keywords: ["upper body"], label: "Upper Body Session" },
    { keywords: ["lower body"], label: "Lower Body Session" },
    { keywords: ["full body"], label: "Full Body Session" },
    { keywords: ["core", "ab", "abs"], label: "Core Session" },
    { keywords: ["hiit", "conditioning"], label: "Conditioning Blast" },
    { keywords: ["cardio", "run", "treadmill"], label: "Cardio Session" },
    { keywords: ["mobility", "stretch", "warm up", "warmup"], label: "Mobility Flow" },
  ];

  for (const entry of keywordMap) {
    if (entry.keywords.some((keyword) => normalized.includes(keyword))) {
      return entry.label;
    }
  }

  return null;
}

const FOCUS_TITLE_BY_GROUP: Record<MuscleGroup, string> = {
  chest: "Chest Day",
  back: "Back Builder",
  shoulders: "Shoulder Day",
  arms: "Arm Day",
  legs: "Leg Day",
};

const TITLE_EXERCISE_GROUP_PATTERNS: Array<{
  group: MuscleGroup;
  patterns: RegExp[];
}> = [
  {
    group: "legs",
    patterns: [
      /\bsquat(?:s)?\b/,
      /\blunge(?:s)?\b/,
      /\bleg\s*press\b/,
      /\bleg\s*extensions?\b/,
      /\bleg\s*curl\b/,
      /\bham(?:string)?\s*curl\b/,
      /\bhip\s*(?:adduction|abduction)\b/,
      /\badductor(?:s)?\b/,
      /\babductor(?:s)?\b/,
      /\bhip\s*thrust\b/,
      /\bglute\s*bridge\b/,
      /\bcalf\s*raises?\b/,
      /\bstep[-\s]?up\b/,
      /\bbulgarian\s*split\s*squat\b/,
      /\bsplit\s*squat\b/,
      /\bgoblet\s*squat\b/,
      /\bwall\s*sit\b/,
      /\bquad(?:ricep)?s?\b/,
      /\bglute(?:s)?\b/,
      /\bhamstring(?:s)?\b/,
    ],
  },
  {
    group: "back",
    patterns: [
      /\brow(?:s|ing)?\b/,
      /\bpull[-\s]?up\b/,
      /\bpullup\b/,
      /\bchin[-\s]?up\b/,
      /\blat\s*(?:pull[-\s]?down|pulldown)?\b/,
      /\bdeadlift\b/,
      /\brdl\b/,
      /\bromanian\s*deadlift\b/,
      /\bshrug\b/,
      /\bpullover\b/,
      /\bback\s*extension\b/,
      /\bsuperman\b/,
    ],
  },
  {
    group: "chest",
    patterns: [
      /\bbench\s*press\b/,
      /\bchest\s*press\b/,
      /\bpec(?:toral)?\s*(?:fly|flye|deck)?\b/,
      /\b(?:cable|dumbbell|db|incline|decline|flat)?\s*fly(?:e|es)?\b/,
      /\bpush[-\s]?up\b/,
      /\bpushup\b/,
      /\bdip(?:s)?\b/,
      /\bchest\b/,
    ],
  },
  {
    group: "shoulders",
    patterns: [
      /\boverhead\s*press\b/,
      /\b(?:military|shoulder|ohp|strict|push)\s*press\b/,
      /\blateral\s*raises?\b/,
      /\bside\s*raises?\b/,
      /\bfront\s*raises?\b/,
      /\brear\s*delt\b/,
      /\bupright\s*row\b/,
      /\barnold\s*press\b/,
      /\bdelt(?:oid)?\b/,
      /\bshoulder\b/,
    ],
  },
  {
    group: "arms",
    patterns: [
      /\bbicep(?:s)?\b/,
      /\btricep(?:s)?\b/,
      /\bhammer\s*curl\b/,
      /\bpreacher\s*curl\b/,
      /\bconcentration\s*curl\b/,
      /\bskull\s*crusher\b/,
      /\btricep\s*extension\b/,
      /\bpush[-\s]?down\b/,
      /\bkickback(?:s)?\b/,
      /\bclose[-\s]?grip\s*(?:bench|press)\b/,
    ],
  },
];

function groupsForFocusLabel(label: string | null | undefined): MuscleGroup[] {
  if (!label) {
    return [];
  }
  const normalized = label.toLowerCase();
  if (normalized.includes("leg") || normalized.includes("squat") || normalized.includes("glute")) {
    return ["legs"];
  }
  if (normalized.includes("back") || normalized.includes("pull") || normalized.includes("deadlift")) {
    return ["back"];
  }
  if (normalized.includes("chest") || normalized.includes("bench")) {
    return ["chest"];
  }
  if (normalized.includes("shoulder")) {
    return ["shoulders"];
  }
  if (normalized.includes("arm") || normalized.includes("bicep") || normalized.includes("tricep")) {
    return ["arms"];
  }
  if (normalized.includes("upper body")) {
    return ["chest", "back", "shoulders", "arms"];
  }
  if (normalized.includes("full body")) {
    return ["chest", "back", "shoulders", "arms", "legs"];
  }
  return [];
}

function groupsOverlap(left: MuscleGroup[], right: MuscleGroup[]): boolean {
  return left.some((group) => right.includes(group));
}

function focusLabelFromMuscleGroups(groups: MuscleGroup[]): string | null {
  const unique = Array.from(new Set(groups));
  if (unique.length === 0) {
    return null;
  }
  if (unique.length === 1) {
    return FOCUS_TITLE_BY_GROUP[unique[0]];
  }
  const has = (group: MuscleGroup) => unique.includes(group);
  if (has("chest") && has("shoulders") && has("arms") && !has("back") && !has("legs")) {
    return "Push Day";
  }
  if (has("back") && has("arms") && !has("chest") && !has("legs")) {
    return "Pull Day";
  }
  if (has("legs") && unique.length <= 2) {
    return "Lower Body Session";
  }
  if (!has("legs") && unique.length >= 2) {
    return "Upper Body Session";
  }
  return "Full Body Session";
}

function inferGroupsFromExerciseNameForTitle(name: string): MuscleGroup[] {
  const text = name.toLowerCase();
  const groups = new Set<MuscleGroup>();
  for (const { group, patterns } of TITLE_EXERCISE_GROUP_PATTERNS) {
    if (patterns.some((pattern) => pattern.test(text))) {
      groups.add(group);
    }
  }
  return Array.from(groups);
}

function getExerciseNames(plan: WorkoutPlan): string[] {
  return (plan.blocks ?? []).flatMap((block) =>
    (block.exercises ?? [])
      .map((exercise) => asString(exercise.name))
      .filter((name): name is string => Boolean(name)),
  );
}

function getDominantExerciseGroup(plan: WorkoutPlan): MuscleGroup | null {
  const names = getExerciseNames(plan);
  if (names.length < 2) {
    return null;
  }
  const counts: Record<MuscleGroup, number> = {
    chest: 0,
    back: 0,
    shoulders: 0,
    arms: 0,
    legs: 0,
  };
  let matchedExerciseCount = 0;
  for (const name of names) {
    const groups = inferGroupsFromExerciseNameForTitle(name);
    if (groups.length === 0) {
      continue;
    }
    matchedExerciseCount += 1;
    for (const group of groups) {
      counts[group] += 1;
    }
  }
  if (matchedExerciseCount < 2) {
    return null;
  }
  const ranked = (Object.entries(counts) as Array<[MuscleGroup, number]>)
    .sort((left, right) => right[1] - left[1]);
  const [topGroup, topCount] = ranked[0];
  const secondCount = ranked[1]?.[1] ?? 0;
  if (topCount >= 2 && topCount / matchedExerciseCount >= 0.6 && topCount > secondCount) {
    return topGroup;
  }
  return null;
}

function getPlanFocusEvidence(
  plan: WorkoutPlan | null | undefined,
): { label: string; groups: MuscleGroup[]; strong: boolean } | null {
  if (!plan) {
    return null;
  }
  const dominantGroup = getDominantExerciseGroup(plan);
  if (dominantGroup) {
    return {
      label: FOCUS_TITLE_BY_GROUP[dominantGroup],
      groups: [dominantGroup],
      strong: true,
    };
  }

  const groups = getMuscleGroupsForPlan(plan);
  const label = focusLabelFromMuscleGroups(groups);
  return label ? { label, groups, strong: groups.length === 1 } : null;
}

function shouldPreferPlanFocusOverTitle(
  title: string | null | undefined,
  planFocus: { groups: MuscleGroup[]; strong: boolean } | null,
): boolean {
  if (!title || !planFocus?.strong) {
    return false;
  }
  const titleGroups = groupsForFocusLabel(inferFocusFromText(title));
  return titleGroups.length > 0 && !groupsOverlap(titleGroups, planFocus.groups);
}

function formatFocusWithCreator(
  focus: string,
  sourceUrl: string | null | undefined,
  title?: string | null,
): string {
  const creatorLabel = getCreatorDisplayLabel(sourceUrl, title);
  const creatorName = creatorLabel
    ? humanizeWords(creatorLabel.replace(/^@/, ""))
    : null;
  return creatorName ? `${toPossessive(creatorName)} ${focus}` : focus;
}

function getPrimaryExerciseName(plan: WorkoutPlan): string | null {
  for (const block of plan.blocks ?? []) {
    for (const exercise of block.exercises ?? []) {
      const name = asString(exercise.name);
      if (name) {
        return name;
      }
    }
  }

  return null;
}

function getWorkoutFocus(workout: WorkoutRow, job?: JobResponse | null): string {
  const explicitRaw = asString(workout.title) || asString(workout.plan.title);
  const suspectExerciseTitle = isLikelyMisassignedExerciseTitle(explicitRaw, workout.plan);
  const explicitTitle = normalizeTitleCandidateForPlan(explicitRaw);
  const planFocus = getPlanFocusEvidence(workout.plan);
  if (
    explicitTitle &&
    !GENERIC_ROUTINE_TITLES.has(explicitTitle.toLowerCase()) &&
    !suspectExerciseTitle
  ) {
    if (shouldPreferPlanFocusOverTitle(explicitTitle, planFocus)) {
      return planFocus!.label;
    }
    return humanizeWords(explicitTitle);
  }

  if (planFocus?.strong) {
    return planFocus.label;
  }

  const captionMatch = extractCaption(job);
  if (captionMatch) {
    const inferredFromCaption = inferFocusFromText(captionMatch);
    if (inferredFromCaption) {
      return inferredFromCaption;
    }
    const trimmed = captionMatch.trim();
    if (
      trimmed.length >= 3 &&
      trimmed.length <= 80 &&
      !looksLikeSocialCaption(trimmed)
    ) {
      return humanizeWords(trimmed);
    }
  }

  const primaryExercise = getPrimaryExerciseName(workout.plan);
  if (primaryExercise) {
    const inferredFromExercise = inferFocusFromText(primaryExercise);
    if (inferredFromExercise) {
      return inferredFromExercise;
    }

    return titleCase(primaryExercise) || primaryExercise;
  }

  switch (workout.plan.workout_type) {
    case "strength":
      return "Strength Session";
    case "cardio":
      return "Cardio Session";
    case "HIIT":
      return "HIIT Blast";
    case "flexibility":
      return "Flexibility Flow";
    case "mobility":
      return "Mobility Flow";
    case "mixed":
      return "Full Body Session";
    default:
      return "Workout";
  }
}

function getWorkoutFocusFromPlan(plan: WorkoutPlan, fallbackTitle?: string | null): string | null {
  const planTitleCandidate = normalizeTitleCandidateForPlan(asString(plan.title));
  const fallbackCandidate = normalizeTitleCandidateForPlan(fallbackTitle);
  const explicitTitle = planTitleCandidate || fallbackCandidate;
  const suspectSource = asString(plan.title) || asString(fallbackTitle);
  const suspectExerciseTitle = isLikelyMisassignedExerciseTitle(suspectSource, plan);
  const planFocus = getPlanFocusEvidence(plan);
  if (
    explicitTitle &&
    !GENERIC_ROUTINE_TITLES.has(explicitTitle.toLowerCase()) &&
    !suspectExerciseTitle
  ) {
    if (shouldPreferPlanFocusOverTitle(explicitTitle, planFocus)) {
      return planFocus!.label;
    }
    return stripLegacyImportDescriptor(humanizeWords(explicitTitle));
  }

  if (planFocus?.strong) {
    return planFocus.label;
  }

  const primaryExercise = getPrimaryExerciseName(plan);
  if (primaryExercise) {
    const inferredFromExercise = inferFocusFromText(primaryExercise);
    if (inferredFromExercise) {
      return inferredFromExercise;
    }

    return titleCase(primaryExercise) || primaryExercise;
  }

  switch (plan.workout_type) {
    case "strength":
      return "Strength Session";
    case "cardio":
      return "Cardio Session";
    case "HIIT":
      return "HIIT Blast";
    case "flexibility":
      return "Flexibility Flow";
    case "mobility":
      return "Mobility Flow";
    case "mixed":
      return "Full Body Session";
    default:
      return "Workout";
  }
}

export function getRoutineDisplayTitle(input: {
  sourceUrl?: string | null;
  title: string;
  workoutPlan?: WorkoutPlan | null;
}): string {
  const cleanedTitle = stripLegacyImportDescriptor(input.title);
  const planFocusEvidence = getPlanFocusEvidence(input.workoutPlan);
  const suspectExerciseTitle =
    input.workoutPlan &&
    cleanedTitle &&
    isLikelyMisassignedExerciseTitle(cleanedTitle, input.workoutPlan);

  const captionNoise = Boolean(cleanedTitle && looksLikeSocialCaption(cleanedTitle));

  if (
    cleanedTitle &&
    !GENERIC_ROUTINE_TITLES.has(cleanedTitle.toLowerCase()) &&
    !suspectExerciseTitle &&
    !captionNoise
  ) {
    if (shouldPreferPlanFocusOverTitle(cleanedTitle, planFocusEvidence)) {
      return formatFocusWithCreator(
        planFocusEvidence!.label,
        input.sourceUrl,
        cleanedTitle,
      );
    }
    return titleCase(cleanedTitle) || cleanedTitle;
  }

  const planFocusRaw = input.workoutPlan
    ? getWorkoutFocusFromPlan(input.workoutPlan, cleanedTitle)
    : null;
  const planFocus =
    planFocusRaw && planFocusRaw.trim().toLowerCase() !== "workout"
      ? planFocusRaw
      : null;
  const captionFocus = cleanedTitle ? inferFocusFromText(cleanedTitle) : null;
  const focus = planFocus || captionFocus;

  if (focus) {
    return formatFocusWithCreator(
      focus,
      input.sourceUrl,
      suspectExerciseTitle ? undefined : cleanedTitle,
    );
  }

  if (cleanedTitle) {
    const compact = compactReadableCaption(cleanedTitle, 7);
    return titleCase(compact) || compact;
  }

  return "Workout";
}

function getImportedDescription(
  workout: WorkoutRow,
  creatorName: string | null,
  focus: string,
  sourceUrl?: string | null,
): string {
  const normalizedNotes = workout.plan.notes?.trim().toLowerCase() || "";

  if (workout.plan.notes && normalizedNotes !== "no workout content found") {
    return sentenceCase(workout.plan.notes) || workout.plan.notes;
  }

  const platform = isInstagramSourceUrl(sourceUrl) ? "Instagram" : "TikTok";
  if (creatorName) {
    return `Imported from ${toPossessive(creatorName)} ${platform} and tagged as ${focus.toLowerCase()}.`;
  }

  return `Imported from ${platform} and tagged as ${focus.toLowerCase()}.`;
}

function sanitizeRoutineDescription(description: string | null | undefined): string {
  const normalized = description?.trim() || "";
  if (!normalized) {
    return "";
  }

  const autogeneratedSummaryPattern =
    /^\d+\s+exercises?\s+across\s+\d+\s+blocks?(?:\s+using\s+\d+\s+equipment\s+tags?)?\.$/i;

  if (autogeneratedSummaryPattern.test(normalized)) {
    return "";
  }

  if (/^imported from the .+ demo reel during onboarding\.?$/i.test(normalized)) {
    return "";
  }

  if (/^imported from .+ and tagged as .+\.?$/i.test(normalized)) {
    return "";
  }

  if (/^created from a voice request/i.test(normalized)) {
    return "";
  }

  if (/^fresh template for a manually created workout session\.?$/i.test(normalized)) {
    return "";
  }

  return normalized;
}

const INTERNAL_ROUTINE_BADGE_LABELS = new Set([
  "voice",
  "demo import",
  "imported",
  "draft",
  "saved",
  "logged",
]);

const INTERNAL_ROUTINE_META_LABELS = new Set([
  "demo import",
  "ready",
  "editable",
  "draft",
  "saved workout",
]);

/** Hide internal creation/import labels from library cards. */
export function getRoutineBadgeLabelForDisplay(
  badgeLabel: string | undefined | null,
  options?: { isDraft?: boolean; isScheduled?: boolean },
): string | null {
  if (options?.isScheduled) {
    return "Scheduled";
  }
  const normalized = badgeLabel?.trim().toLowerCase() || "";
  if (normalized === MANUAL_WORKOUT_IN_PROGRESS_BADGE) {
    return "In progress";
  }
  if (options?.isDraft) {
    return null;
  }
  if (!normalized || INTERNAL_ROUTINE_BADGE_LABELS.has(normalized)) {
    return null;
  }
  return badgeLabel!.trim();
}

export function getRoutineMetaRightForDisplay(
  metaRight: string | undefined | null,
): string | null {
  return getRoutineMetaLabelForDisplay(metaRight);
}

export function getRoutineMetaLabelForDisplay(
  label: string | undefined | null,
): string | null {
  let trimmed = label?.trim() || "";
  if (!trimmed) {
    return null;
  }
  trimmed = trimmed
    .replace(/\s*·\s*in progress\s*$/i, "")
    .replace(/^in progress\s*$/i, "")
    .trim();
  if (!trimmed) {
    return null;
  }
  const normalized = trimmed.toLowerCase();
  if (INTERNAL_ROUTINE_META_LABELS.has(normalized)) {
    return null;
  }
  return trimmed;
}

function sanitizeCompletedWorkoutSummary(summary: string | null | undefined): string {
  const normalized = summary?.trim() || "";
  if (!normalized) {
    return "";
  }

  const autogeneratedCompletedSummaryPattern =
    /^\d+\s+exercises?\s+completed\s+across\s+\d+\s+logged\s+sets?\.$/i;

  if (autogeneratedCompletedSummaryPattern.test(normalized)) {
    return "";
  }

  return normalized;
}

export function isTimedWorkoutSet(
  set: Pick<ActiveSetPreview, "targetDurationSec">,
): boolean {
  return set.targetDurationSec != null;
}

export function formatExerciseDurationSeconds(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  return `${rounded} ${rounded === 1 ? "second" : "seconds"}`;
}

export function formatLoggedSetMetric(
  set: Pick<ActiveSetPreview, "loggedReps" | "targetDurationSec">,
): string | null {
  const value = set.loggedReps.trim();
  if (!value) {
    return null;
  }

  const numeric = Number(value);
  if (isTimedWorkoutSet(set)) {
    return Number.isFinite(numeric)
      ? formatExerciseDurationSeconds(numeric)
      : `${value} seconds`;
  }

  return `${value} reps`;
}

export function formatTargetSetMetric(
  set: Pick<ActiveSetPreview, "targetDurationSec" | "targetReps">,
): string | null {
  if (set.targetDurationSec != null) {
    return `${formatExerciseDurationSeconds(set.targetDurationSec)} target`;
  }
  if (set.targetReps != null) {
    return `${set.targetReps} reps target`;
  }
  return null;
}

function isTimedWorkoutExercise(exercise: WorkoutExercise): boolean {
  if (exercise.duration_sec != null && exercise.duration_sec >= 0) {
    return true;
  }
  return exercise.reps == null && isCardioExercise(exercise.name);
}

function formatExerciseSummary(exercise: WorkoutExercise): string {
  const parts: string[] = [];
  const timed = isTimedWorkoutExercise(exercise);

  if (exercise.sets != null) {
    parts.push(`${exercise.sets} sets`);
  }

  if (timed && exercise.duration_sec != null) {
    parts.push(formatExerciseDurationSeconds(exercise.duration_sec));
  } else if (!timed && exercise.reps != null) {
    parts.push(`${exercise.reps} reps`);
  }

  if (exercise.rest_sec != null) {
    parts.push(`${exercise.rest_sec}s rest`);
  }

  const targetLine = parts.join(" • ");

  if (targetLine) {
    return targetLine;
  }

  const trimmedNotes = exercise.notes?.trim() ?? "";
  if (trimmedNotes) {
    return sentenceCase(trimmedNotes) || trimmedNotes;
  }

  return "Follow coach notes";
}

const CARDIO_PHRASE_KEYWORDS = [
  "jump rope",
  "assault bike",
  "air bike",
  "ski erg",
  "stair climber",
];

const CARDIO_WORD_KEYWORDS = [
  "cardio",
  "running",
  "treadmill",
  "bike",
  "cycling",
  "cycle",
  "rowing",
  "rower",
  "elliptical",
  "stair",
  "stairs",
  "skipping",
  "sprint",
  "jogging",
  "hiit",
  "interval",
  "conditioning",
  "sled",
];

function isCardioExercise(name: string): boolean {
  const normalized = name.toLowerCase();
  if (CARDIO_PHRASE_KEYWORDS.some((kw) => normalized.includes(kw))) {
    return true;
  }
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  return CARDIO_WORD_KEYWORDS.some((kw) => tokens.includes(kw));
}

function createSessionSets(exercise: WorkoutExercise, exerciseIndex: number) {
  // When the parser didn't pick up a set count, default to 3 so users start with
  // a realistic template they can trim or extend, instead of a single set.
  const setCount = exercise.sets != null ? Math.max(1, exercise.sets) : 3;

  // If the parser gave us a duration, use it. If it's a cardio exercise with no
  // duration, default to 60 s so the timed input shows instead of weight+reps.
  const targetDurationSec =
    exercise.duration_sec ?? (isCardioExercise(exercise.name) ? 60 : null);

  const unilateral = isUnilateralExerciseName(exercise.name);
  const makeSet = (
    setIndex: number,
    side: "left" | "right" | null,
  ): ActiveSetPreview => ({
    id: `${exerciseIndex + 1}-${setIndex + 1}${side ? `-${side}` : ""}`,
    label: side
      ? `Set ${setIndex + 1} · ${sideLabel(side)}`
      : `Set ${setIndex + 1}`,
    targetReps: targetDurationSec != null ? null : exercise.reps,
    targetDurationSec,
    loggedWeight: "",
    loggedReps: "",
    rir: "",
    completed: false,
    ...(side ? { side } : {}),
  });

  // Unilateral: split every working set into a left + right row (paired order:
  // Set 1 Left, Set 1 Right, Set 2 Left, …) so each limb is logged separately.
  if (unilateral) {
    return Array.from({ length: setCount }, (_, setIndex) => setIndex).flatMap(
      (setIndex) => [makeSet(setIndex, "left"), makeSet(setIndex, "right")],
    );
  }

  return Array.from({ length: setCount }, (_, setIndex) =>
    makeSet(setIndex, null),
  );
}

function buildSessionExercises(plan: WorkoutPlan): ActiveExercisePreview[] {
  return plan.blocks.flatMap((block, blockIndex) =>
    block.exercises.map((exercise, exerciseIndex) => ({
      id: `${blockIndex + 1}-${exerciseIndex + 1}-${exercise.name}`,
      name: titleCase(exercise.name) || exercise.name,
      subtitle: formatExerciseSummary(exercise),
      blockName: block.name ? titleCase(block.name) : null,
      notes: exercise.notes ? sentenceCase(exercise.notes) : null,
      restSeconds: coerceParsedRestSec(
        exercise.rest_sec,
        suggestRestSecondsForExercise(exercise.name),
      ),
      sets: createSessionSets(exercise, blockIndex * 100 + exerciseIndex),
      isCustom: exercise.is_custom ? true : undefined,
      customMuscleGroup: exercise.custom_muscle_group ?? null,
      isUnilateral: isUnilateralExerciseName(exercise.name),
      supersetId: exercise.superset_id ?? null,
    })),
  );
}

function computeAverageRestSeconds(plan: WorkoutPlan): number | null {
  let totalRest = 0;
  let totalSets = 0;

  for (const block of plan.blocks) {
    for (const exercise of block.exercises) {
      if (exercise.rest_sec == null) {
        continue;
      }

      const setCount = Math.max(1, exercise.sets ?? 1);
      totalRest += exercise.rest_sec * setCount;
      totalSets += setCount;
    }
  }

  if (totalSets === 0) {
    return null;
  }

  return Math.round(totalRest / totalSets);
}

/** Fresh session rows from last completed log targets (plan missing fallback). */
function exercisesFromCompletedLog(
  exercises: ActiveExercisePreview[],
): ActiveExercisePreview[] {
  return exercises.map((exercise, exerciseIndex) => ({
    ...exercise,
    id: `replay-${exerciseIndex + 1}-${exercise.name}-${Date.now().toString(36)}`,
    sets: exercise.sets.map((set, setIndex) => ({
      id: `replay-${exerciseIndex + 1}-${setIndex + 1}${set.side ? `-${set.side}` : ""}`,
      // Keep the side-aware label so replayed unilateral workouts still read as
      // "Set 1 · Left" / "Set 1 · Right".
      label: set.side ? `Set ${setIndex + 1} · ${sideLabel(set.side)}` : `Set ${setIndex + 1}`,
      targetReps: set.targetReps,
      targetDurationSec: set.targetDurationSec,
      // Preserve last session's log numbers as the default starting point for
      // "Start" / "Schedule again" flows. These are still editable and the set
      // is not auto-marked complete.
      loggedWeight: set.loggedWeight ?? "",
      loggedReps: set.loggedReps ?? "",
      rir: set.rir ?? "",
      // Notes survive into the replayed session so users see past coaching
      // cues / sensations while logging the next session of the same workout.
      notes: set.notes ?? null,
      // Replays inherit the unit the original set was logged in so the
      // pre-filled `loggedWeight` value stays meaningful.
      weightUnit: set.weightUnit,
      // Carry the body side so per-side tracking survives replay / schedule-again.
      ...(set.side ? { side: set.side } : {}),
      completed: false,
    })),
  }));
}

/** Start today from any completed session (recent history or summary). */
export function createActiveSessionFromCompletedWorkout(
  record: CompletedWorkoutRecord,
): ActiveSessionPreview {
  const displayTitle = getRoutineDisplayTitle({
    sourceUrl: record.source_url,
    title: record.title,
    workoutPlan: record.workout_plan,
  });
  const rawTitle = displayTitle.trim() || record.workout_plan?.title || "Workout Session";
  const title = titleCase(rawTitle) || rawTitle;
  const summaryBit = sanitizeCompletedWorkoutSummary(record.summary)?.trim();
  const descPiece = sanitizeRoutineDescription(record.description)?.trim();
  const description =
    descPiece ||
    summaryBit ||
    record.workout_plan?.notes?.trim() ||
    "Practice session restarted from your log.";

  // Prefer logged exercise rows when present — they carry last-session
  // weights/reps. Custom workouts often save an empty plan shell, so checking
  // blocks.length alone used to restart an empty session.
  if (record.exercises.length > 0) {
    const descFinal = sentenceCase(description) || description;
    const replayBaseline = resolveExerciseRestBaseline(record.average_rest_seconds);
    return {
      title,
      description: descFinal,
      startedAt: Date.now(),
      averageRestSeconds: replayBaseline,
      exercises: fillMissingExerciseRest(
        exercisesFromCompletedLog(record.exercises),
      ),
      sourceWorkoutId: record.workout_id ?? null,
      sourceJobId: record.job_id ?? null,
      sourceUrl: record.source_url ?? null,
      workoutPlan: resolveReplayWorkoutPlan(record),
    };
  }

  if (countExercisesInPlan(record.workout_plan) > 0 && record.workout_plan) {
    return createActiveSessionFromPlan(record.workout_plan, {
      description: sentenceCase(description) || description,
      sourceJobId: record.job_id,
      sourceUrl: record.source_url,
      sourceWorkoutId: record.workout_id,
      title,
    });
  }

  return createDefaultActiveSession({
    title,
    description: sentenceCase(description) || description,
    sourceJobId: record.job_id,
    sourceUrl: record.source_url,
    sourceWorkoutId: record.workout_id,
    workoutPlan: record.workout_plan ?? undefined,
  });
}

/** True when we can seed a new active session from this log (plan or exercise rows). */
export function canReplayCompletedSession(record: CompletedWorkoutRecord): boolean {
  return (
    countExercisesInPlan(record.workout_plan) > 0 ||
    record.exercises.length > 0
  );
}

function workoutPlanFromCompletedExercises(
  title: string,
  exercises: ActiveExercisePreview[],
): WorkoutPlan {
  const workoutExercises: WorkoutExercise[] = exercises.map((exercise) => ({
    name: exercise.name,
    // Count working sets (not per-limb rows) so a replayed/saved unilateral
    // exercise reports the same set count the coach's detail card shows.
    sets: getExerciseWorkingSetCount(exercise) || null,
    reps: exercise.sets[0]?.targetReps ?? null,
    duration_sec: exercise.sets[0]?.targetDurationSec ?? null,
    rest_sec: exercise.restSeconds,
    notes: exercise.notes,
    ...(exercise.supersetId ? { superset_id: exercise.supersetId } : {}),
  }));

  return {
    title,
    workout_type: "custom",
    muscle_groups: [],
    equipment: [],
    blocks: [{ name: null, exercises: workoutExercises }],
    notes: null,
  };
}

/** Read-only preview payload for restarting a logged session. */
export function createRoutinePreviewFromCompletedWorkout(
  record: CompletedWorkoutRecord,
): SavedRoutinePreview {
  const title = getRoutineDisplayTitle({
    sourceUrl: record.source_url,
    title: record.title,
    workoutPlan: record.workout_plan,
  });
  const meta = getCompletedWorkoutMeta(record);
  const plan = resolveReplayWorkoutPlan(record);

  return {
    id: `replay-${record.id}`,
    workoutId: record.workout_id,
    jobId: record.job_id,
    sourceUrl: record.source_url,
    title,
    description:
      sanitizeRoutineDescription(record.description) ||
      sanitizeCompletedWorkoutSummary(record.summary) ||
      "Restart this session from your log.",
    metaLeft: meta.metaLeft,
    metaRight: meta.metaRight,
    badgeLabel: "Logged",
    workoutPlan: plan,
  };
}

export function createImportedRoutinePreview(
  workout: WorkoutRow,
  options?: {
    job?: JobResponse | null;
  },
): SavedRoutinePreview {
  const creatorName = extractCreatorName(options?.job);
  const focus = getWorkoutFocus(workout, options?.job);
  const exerciseCount = workout.plan.blocks.reduce(
    (count, block) => count + block.exercises.length,
    0,
  );

  return {
    id: workout.id,
    workoutId: workout.id,
    jobId: workout.job_id,
    sourceUrl: options?.job?.source_url ?? null,
    title: creatorName
      ? `${toPossessive(creatorName)} ${focus}`
      : focus,
    description: getImportedDescription(
      workout,
      creatorName,
      focus,
      options?.job?.source_url ?? null,
    ),
    metaLeft: exerciseCount > 0 ? `${exerciseCount} exercises` : `${workout.plan.blocks.length} blocks`,
    metaRight: workout.plan.blocks.length === 1
      ? `${workout.plan.blocks.length} block`
      : `${workout.plan.blocks.length} blocks`,
    badgeLabel: undefined,
    workoutPlan: workout.plan,
    thumbnailUrl: options?.job?.thumbnail_url ?? null,
  };
}

export const CUSTOM_DRAFT_WORKOUT_TITLE = "Custom Draft";
export const MANUAL_WORKOUT_IN_PROGRESS_BADGE = "in_progress";

export function isDefaultCustomDraftTitle(title: string | null | undefined): boolean {
  const normalized = title?.trim().toLowerCase() || "";
  return (
    normalized === "custom draft" ||
    normalized === "new workout" ||
    normalized === "custom routine draft"
  );
}

export function countExercisesInPlan(
  plan: WorkoutPlan | null | undefined,
): number {
  return (plan?.blocks ?? []).reduce(
    (sum, block) => sum + (block.exercises?.length ?? 0),
    0,
  );
}

/**
 * Plan to use when restarting a logged session.
 * Custom workouts often store an empty `workout_plan` shell while the real
 * lifts live in `exercises` — only prefer the plan when it has exercises.
 */
export function resolveReplayWorkoutPlan(
  record: CompletedWorkoutRecord,
): WorkoutPlan | undefined {
  if (countExercisesInPlan(record.workout_plan) > 0 && record.workout_plan) {
    return record.workout_plan;
  }
  const title = getRoutineDisplayTitle({
    sourceUrl: record.source_url,
    title: record.title,
    workoutPlan: record.workout_plan,
  });
  if (record.exercises.length > 0) {
    return workoutPlanFromCompletedExercises(title, record.exercises);
  }
  return undefined;
}

export function createEmptyCustomWorkoutPlan(
  title = CUSTOM_DRAFT_WORKOUT_TITLE,
): WorkoutPlan {
  return {
    title,
    workout_type: "custom",
    muscle_groups: [],
    equipment: [],
    blocks: [{ name: null, exercises: [] }],
    notes: null,
  };
}

export function isManualWorkoutInProgress(
  routine: Pick<
    SavedRoutinePreview,
    "sourceUrl" | "jobId" | "badgeLabel" | "title" | "workoutPlan"
  >,
): boolean {
  if (routine.sourceUrl || routine.jobId) {
    return false;
  }
  if (
    routine.badgeLabel?.trim().toLowerCase() === MANUAL_WORKOUT_IN_PROGRESS_BADGE
  ) {
    return true;
  }
  return isDefaultCustomDraftTitle(routine.title);
}

export function resolveManualWorkoutStatusFields(
  routine: Pick<
    SavedRoutinePreview,
    "sourceUrl" | "jobId" | "title" | "workoutPlan" | "badgeLabel"
  >,
  updates: { title?: string; workoutPlan?: WorkoutPlan | null },
): { badge_label: string | null; meta_left: string | null } | null {
  if (routine.sourceUrl || routine.jobId) {
    return null;
  }

  const title = updates.title ?? routine.title;
  const plan =
    updates.workoutPlan !== undefined ? updates.workoutPlan : routine.workoutPlan;
  const exerciseCount = countExercisesInPlan(plan ?? null);
  const stillInProgress =
    isDefaultCustomDraftTitle(title) || exerciseCount === 0;

  if (stillInProgress) {
    return {
      badge_label: MANUAL_WORKOUT_IN_PROGRESS_BADGE,
      meta_left:
        exerciseCount > 0
          ? `${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`
          : null,
    };
  }

  return {
    badge_label: null,
    meta_left:
      exerciseCount > 0
        ? `${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`
        : null,
  };
}

export function createManualRoutinePreview(): SavedRoutinePreview {
  return {
    id: `manual-${Date.now()}`,
    title: CUSTOM_DRAFT_WORKOUT_TITLE,
    description: "",
    metaLeft: "",
    metaRight: "",
  };
}

export function createDefaultActiveSession(overrides?: {
  description?: string;
  scheduledWorkoutId?: string | null;
  sourceJobId?: string | null;
  sourceUrl?: string | null;
  sourceWorkoutId?: string | null;
  title?: string;
  workoutPlan?: WorkoutPlan | null;
}): ActiveSessionPreview {
  return {
    title: overrides?.title || "Workout Session",
    description: overrides?.description ?? "",
    startedAt: Date.now(),
    averageRestSeconds: null,
    exercises: [],
    scheduledWorkoutId: overrides?.scheduledWorkoutId ?? undefined,
    sourceWorkoutId: overrides?.sourceWorkoutId ?? null,
    sourceJobId: overrides?.sourceJobId ?? null,
    sourceUrl: overrides?.sourceUrl ?? null,
    workoutPlan: overrides?.workoutPlan ?? null,
  };
}

export function createActiveSessionFromPlan(
  plan: WorkoutPlan,
  overrides?: {
    description?: string;
    scheduledWorkoutId?: string | null;
    sourceJobId?: string | null;
    sourceUrl?: string | null;
    sourceWorkoutId?: string | null;
    title?: string;
  },
): ActiveSessionPreview {
  const requestedTitle = overrides?.title || plan.title || "Imported Workout";
  const rawTitle = getRoutineDisplayTitle({
    sourceUrl: overrides?.sourceUrl,
    title: requestedTitle,
    workoutPlan: plan,
  });
  const title = titleCase(rawTitle) || rawTitle;
  const rawDescription =
    overrides?.description ||
    plan.notes ||
    `Structured ${plan.workout_type.toLowerCase()} session tuned from your TikTok reference.`;
  const description = sentenceCase(rawDescription) || rawDescription;
  const planAverageRest = computeAverageRestSeconds(plan);
  const restBaseline = resolveExerciseRestBaseline(planAverageRest);
  const exercises = buildSessionExercises(plan);

  return {
    title,
    description,
    startedAt: Date.now(),
    averageRestSeconds: restBaseline,
    exercises,
    scheduledWorkoutId: overrides?.scheduledWorkoutId ?? undefined,
    sourceWorkoutId: overrides?.sourceWorkoutId ?? null,
    sourceJobId: overrides?.sourceJobId ?? null,
    sourceUrl: overrides?.sourceUrl ?? null,
    workoutPlan: plan,
  };
}

export function createSavedRoutinePreviewFromRecord(
  record: SavedWorkoutRecord,
): SavedRoutinePreview {
  return {
    id: record.id,
    savedWorkoutId: record.id,
    workoutId: record.workout_id,
    jobId: record.job_id,
    sourceUrl: record.source_url,
    title: getRoutineDisplayTitle({
      sourceUrl: record.source_url,
      title: record.title,
      workoutPlan: record.workout_plan,
    }),
    description: sanitizeRoutineDescription(record.description),
    metaLeft: record.meta_left || "Saved workout",
    metaRight: record.meta_right || "Ready",
    badgeLabel: record.badge_label || "Saved",
    workoutPlan: record.workout_plan || undefined,
    thumbnailUrl: record.thumbnail_url ?? null,
  };
}

export function createScheduledRoutinePreview(
  record: ScheduledWorkoutRecord,
): SavedRoutinePreview {
  return {
    id: record.id,
    scheduledWorkoutId: record.id,
    savedWorkoutId: record.source_workout_id ?? undefined,
    workoutId: record.workout_id,
    jobId: record.job_id,
    sourceUrl: record.source_url,
    scheduledFor: record.scheduled_for,
    scheduledTimeMinutes: record.scheduled_time_minutes ?? undefined,
    title: getRoutineDisplayTitle({
      sourceUrl: record.source_url,
      title: record.title,
      workoutPlan: record.workout_plan,
    }),
    description: sanitizeRoutineDescription(record.description),
    metaLeft: record.meta_left || "Scheduled",
    metaRight: record.meta_right || "Ready",
    badgeLabel: record.badge_label || "Scheduled",
    workoutPlan: record.workout_plan || undefined,
    thumbnailUrl: record.thumbnail_url ?? null,
  };
}

function parseNumber(value: string): number | null {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Matches DB lift_set_logs.exercise_key: trimmed lower-case with collapsed whitespace. */
export function normalizeExerciseKeyForLiftHistory(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function formatWeightForLiftHint(weightLbs: number): string {
  const rounded = Math.round(weightLbs * 100) / 100;
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return String(rounded).replace(/\.?0+$/, "");
}

/** Single-line hint for the tracker (“Last time”) row; aligns with logged set copy style. */
export function formatLastLiftSnapshotLine(
  snapshot: LiftLatestSetSnapshot,
  displayUnit: WeightUnit = "lb",
): string {
  const formatStoredWeight = (weightLbs: number): string => {
    if (displayUnit === "kg") {
      return `${formatMetricNumber(lbsToKg(weightLbs), 1)} kg`;
    }
    return `${formatWeightForLiftHint(weightLbs)} lb`;
  };

  if (snapshot.duration_sec != null && snapshot.duration_sec >= 0) {
    const weightPart =
      snapshot.weight_lbs != null && snapshot.weight_lbs > 0
        ? `${formatStoredWeight(snapshot.weight_lbs)} · `
        : "";
    return `${weightPart}${formatExerciseDurationSeconds(snapshot.duration_sec)}`;
  }

  const parts: string[] = [];
  if (snapshot.weight_lbs != null && snapshot.weight_lbs > 0) {
    parts.push(formatStoredWeight(snapshot.weight_lbs));
  }
  if (snapshot.reps != null && snapshot.reps >= 0) {
    parts.push(`${snapshot.reps} reps`);
  }
  return parts.join(" × ");
}

export function formatPersonalRecordLiftLine(
  snapshot: Pick<LiftLatestSetSnapshot, "personal_record_reps" | "personal_record_weight_lbs">,
  displayUnit: WeightUnit = "lb",
): string | null {
  if (
    snapshot.personal_record_weight_lbs == null ||
    snapshot.personal_record_weight_lbs <= 0
  ) {
    return null;
  }

  const weight =
    displayUnit === "kg"
      ? `${formatMetricNumber(lbsToKg(snapshot.personal_record_weight_lbs), 1)} kg`
      : `${formatWeightForLiftHint(snapshot.personal_record_weight_lbs)} lb`;
  if (snapshot.personal_record_reps != null && snapshot.personal_record_reps > 0) {
    return `${weight} × ${snapshot.personal_record_reps}`;
  }
  return weight;
}

/**
 * Working-set count for one exercise, matching the detail card.
 * Unilateral moves store a left + right row per working set, so counting raw
 * rows double-counts them (a 3-set unilateral lift would read as 6). Count the
 * "right" rows as the pair completion of an already-counted set instead.
 */
export function getExerciseWorkingSetCount(
  exercise: ActiveExercisePreview | null | undefined,
): number {
  return (exercise?.sets ?? []).filter((set) => set.side !== "right").length;
}

export function getCompletedWorkoutSetCount(
  exercises: ActiveExercisePreview[] | null | undefined,
): number {
  return (exercises ?? []).reduce(
    (count, exercise) => count + getExerciseWorkingSetCount(exercise),
    0,
  );
}

export function getCompletedWorkoutTotalReps(
  exercises: ActiveExercisePreview[] | null | undefined,
): number {
  return (exercises ?? []).reduce((total, exercise) => {
    return (
      total +
      (exercise.sets ?? []).reduce((setTotal, set) => {
        if (set.completed === false || set.skipped) {
          return setTotal;
        }

        if (set.targetDurationSec != null) {
          return setTotal;
        }

        const reps = parseNumber(set.loggedReps);
        return reps == null ? setTotal : setTotal + reps;
      }, 0)
    );
  }, 0);
}

export function formatCompletedWorkoutDuration(totalSeconds: number): string {
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes < 60) {
    if (seconds === 0) {
      return `${minutes} min`;
    }
    return `${minutes}m ${seconds}s`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

export function getCompletedWorkoutDurationSeconds(
  record: Pick<CompletedWorkoutRecord, "started_at" | "completed_at">,
): number | null {
  if (!record.started_at) {
    return null;
  }

  const start = Date.parse(record.started_at);
  const end = Date.parse(record.completed_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null;
  }

  return Math.round((end - start) / 1000);
}

export function getCompletedWorkoutVolume(
  exercises: ActiveExercisePreview[] | null | undefined,
): number {
  return (exercises ?? []).reduce((total, exercise) => {
    return (
      total +
      (exercise.sets ?? []).reduce((exerciseTotal, set) => {
        if (set.completed === false || set.skipped) {
          return exerciseTotal;
        }

        const rawWeight = parseNumber(set.loggedWeight);
        const reps = parseNumber(set.loggedReps);
        if (rawWeight == null || reps == null) {
          return exerciseTotal;
        }

        const weight =
          set.weightUnit === "kg" ? rawWeight * 2.20462 : rawWeight;
        return exerciseTotal + weight * reps;
      }, 0)
    );
  }, 0);
}

/** Sum weight × reps across every logged set in completed history (+ optional in-progress session). */
export function getTotalLoggedLiftVolume(
  workouts: CompletedWorkoutRecord[],
  activeWorkout?: ActiveSessionPreview | null,
): number {
  const fromHistory = workouts.reduce(
    (sum, workout) => sum + getCompletedWorkoutVolume(workout.exercises ?? []),
    0,
  );

  if (!activeWorkout) {
    return fromHistory;
  }

  const activeExercises = (activeWorkout.exercises ?? []).map((exercise) => ({
    ...exercise,
    sets: (exercise.sets ?? []).filter((set) => set.completed),
  }));

  return fromHistory + getCompletedWorkoutVolume(activeExercises);
}

export function formatTotalLiftedVolume(lbs: number): string {
  if (lbs <= 0) {
    return "0 lb";
  }
  return `${Math.round(lbs).toLocaleString()} lb`;
}

export function formatCompletedWorkoutDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function isOptimisticCompletedWorkoutId(id: string): boolean {
  return id.startsWith("optimistic-");
}

function pickPreferredCompletedWorkout(
  a: CompletedWorkoutRecord,
  b: CompletedWorkoutRecord,
): CompletedWorkoutRecord {
  const aOptimistic = isOptimisticCompletedWorkoutId(a.id);
  const bOptimistic = isOptimisticCompletedWorkoutId(b.id);
  if (aOptimistic !== bOptimistic) {
    return aOptimistic ? b : a;
  }

  const aTime = new Date(a.completed_at).getTime();
  const bTime = new Date(b.completed_at).getTime();
  if (Number.isNaN(aTime) || Number.isNaN(bTime)) {
    return a;
  }
  return bTime >= aTime ? b : a;
}

/** Collapse duplicate history rows (same session logged twice). */
export function dedupeCompletedWorkouts(
  rows: CompletedWorkoutRecord[],
): CompletedWorkoutRecord[] {
  const bestByKey = new Map<string, CompletedWorkoutRecord>();

  for (const row of rows) {
    const key = row.started_at?.trim() ? row.started_at.trim() : row.id;
    const existing = bestByKey.get(key);
    bestByKey.set(
      key,
      existing ? pickPreferredCompletedWorkout(existing, row) : row,
    );
  }

  return [...bestByKey.values()].sort(
    (a, b) =>
      new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime(),
  );
}

export interface BuildCompletedWorkoutRequestOptions {
  activeDurationSeconds?: number;
  bodyWeightLbs?: number | null;
  /** Stamp missing set units before persistence so kg logs are not stored as lbs. */
  defaultWeightUnit?: WeightUnit;
  /** Free-text session note (different gym, travel, etc.). */
  notes?: string | null;
}

function stampExerciseWeightUnitsForSave(
  exercises: ActiveExercisePreview[],
  defaultWeightUnit: WeightUnit = "lb",
): ActiveExercisePreview[] {
  return exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.map((set) => {
      if (!String(set.loggedWeight).trim()) {
        return set;
      }
      return {
        ...set,
        weightUnit: set.weightUnit ?? defaultWeightUnit,
      };
    }),
  }));
}

export function createOptimisticCompletedWorkoutRecord(
  session: ActiveSessionPreview,
  userId: string,
  selfGrade?: string | null,
  fitfoScore?: number | FitFoWorkoutScore | null,
  options?: BuildCompletedWorkoutRequestOptions,
): CompletedWorkoutRecord {
  const request = buildCompletedWorkoutRequest(session, selfGrade, fitfoScore, options);
  return {
    id: `optimistic-${session.startedAt}`,
    user_id: userId,
    workout_id: request.workout_id ?? null,
    job_id: request.job_id ?? null,
    source_url: request.source_url ?? null,
    title: request.title,
    description: request.description ?? null,
    summary: request.summary ?? null,
    exercises: request.exercises,
    workout_plan: request.workout_plan ?? null,
    notes: request.notes ?? null,
    calories: request.calories ?? null,
    difficulty: request.difficulty ?? null,
    tags: request.tags ?? [],
    average_rest_seconds: request.average_rest_seconds ?? null,
    started_at: request.started_at ?? null,
    completed_at: request.completed_at ?? new Date().toISOString(),
    created_at: null,
    updated_at: null,
  };
}

export function buildCompletedWorkoutRequest(
  session: ActiveSessionPreview,
  selfGrade?: string | null,
  fitfoScore?: number | FitFoWorkoutScore | null,
  options?: BuildCompletedWorkoutRequestOptions,
): CompletedWorkoutCreateRequest {
  const tags = [
    session.workoutPlan?.workout_type,
    ...(session.workoutPlan?.equipment || []),
  ].filter((value): value is string => Boolean(value));

  const resolvedScore =
    fitfoScore != null && typeof fitfoScore === "object"
      ? fitfoScore.score
      : fitfoScore;

  if (resolvedScore != null && Number.isFinite(resolvedScore)) {
    tags.push(encodeFitFoScoreTag(resolvedScore));
  }
  if (fitfoScore != null && typeof fitfoScore === "object" && fitfoScore.breakdown.length) {
    tags.push(encodeFitFoScoreBreakdownTag(fitfoScore.breakdown));
    if (fitfoScore.aiPowered) {
      tags.push(FITFO_SCORE_AI_TAG);
    }
  }

  const energy =
    options?.activeDurationSeconds != null && options.activeDurationSeconds > 0
      ? buildWorkoutEnergySummary({
          activeDurationSeconds: options.activeDurationSeconds,
          bodyWeightLbs: options.bodyWeightLbs,
          exercises: session.exercises,
        })
      : null;

  const defaultWeightUnit = options?.defaultWeightUnit ?? "lb";

  return {
    workout_id: session.sourceWorkoutId ?? null,
    job_id: session.sourceJobId ?? null,
    source_url: session.sourceUrl ?? null,
    title: session.title,
    description: session.description,
    summary: energy
      ? `${energy.activeCaloriesKcal} active cal · +${energy.afterburnCaloriesKcal} gym effect`
      : null,
    exercises: stampExerciseWeightUnitsForSave(
      session.exercises,
      defaultWeightUnit,
    ),
    // Keep plan in sync with logged exercises so "Start again" isn't empty
    // when the session began from a blank custom plan shell.
    workout_plan:
      countExercisesInPlan(session.workoutPlan) > 0
        ? session.workoutPlan ?? null
        : session.exercises.length > 0
          ? workoutPlanFromCompletedExercises(session.title, session.exercises)
          : session.workoutPlan ?? null,
    calories: energy?.activeCaloriesKcal ?? null,
    difficulty: selfGrade ?? null,
    notes: options?.notes?.trim() ? options.notes.trim() : null,
    average_rest_seconds: session.averageRestSeconds,
    started_at: new Date(session.startedAt).toISOString(),
    // A watch finish can reach the phone long after it happened — stamp the
    // real completion time so the workout counts toward the right day.
    completed_at: new Date(
      Math.max(session.startedAt, session.watchFinishedAtMs ?? Date.now()),
    ).toISOString(),
    tags,
  };
}

export function getCompletedWorkoutMeta(record: CompletedWorkoutRecord): {
  metaLeft: string;
  metaRight: string;
  heroStatLeftLabel: string;
  heroStatRightLabel: string;
} {
  const volume = getCompletedWorkoutVolume(record.exercises);
  const setCount = getCompletedWorkoutSetCount(record.exercises);
  const totalReps = getCompletedWorkoutTotalReps(record.exercises);
  const durationSec = getCompletedWorkoutDurationSeconds(record);
  const exerciseCount = record.exercises.length;

  let metaLeft: string;
  let heroStatLeftLabel = "Volume";

  if (volume > 0) {
    metaLeft = `${Math.round(volume).toLocaleString()} lb`;
  } else if (totalReps > 0) {
    metaLeft = totalReps.toLocaleString();
    heroStatLeftLabel = "Reps";
  } else if (durationSec != null && durationSec >= 30) {
    metaLeft = formatCompletedWorkoutDuration(durationSec);
    heroStatLeftLabel = "Time";
  } else if (exerciseCount > 0) {
    metaLeft = String(exerciseCount);
    heroStatLeftLabel = exerciseCount === 1 ? "Exercise" : "Exercises";
  } else {
    metaLeft = "—";
    heroStatLeftLabel = "Session";
  }

  return {
    metaLeft,
    metaRight: `${setCount} ${setCount === 1 ? "set" : "sets"}`,
    heroStatLeftLabel,
    heroStatRightLabel: "Sets",
  };
}

export function isCompletedWorkoutSavedInLibrary(
  record: CompletedWorkoutRecord,
  savedWorkouts: SavedRoutinePreview[],
): boolean {
  if (record.workout_id) {
    return savedWorkouts.some((item) => item.workoutId === record.workout_id);
  }
  if (record.job_id) {
    return savedWorkouts.some((item) => item.jobId === record.job_id);
  }
  return false;
}

export function getCompletedWorkoutDisplaySummary(
  record: CompletedWorkoutRecord,
): string {
  return (
    sanitizeCompletedWorkoutSummary(record.summary) ||
    sanitizeRoutineDescription(record.description) ||
    "Tap to view the full workout summary."
  );
}
