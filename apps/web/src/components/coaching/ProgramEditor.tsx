"use client";

/**
 * Shared program-editor building blocks used by the coach dashboard.
 *
 * These sit on top of the existing `weeks` JSONB program structure — they never
 * create a new program. `AiProgramEditBox` calls the preview-only backend
 * (`POST /coaching/programs/ai-edit/preview`) and hands the coach a diff +
 * warnings; applying just swaps `proposed_weeks` into the editor's local state,
 * which is then saved through the normal PATCH / approve / publish paths.
 */

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  ImagePlus,
  Loader2,
  MessageSquareText,
  Mic,
  RotateCcw,
  Sparkles,
  User,
  X,
} from "lucide-react";

import {
  importProgramFromPhotos,
  previewNutritionAiEdit,
  previewProgramAiEdit,
  type ClientDeepDive,
  type NutritionAiEditPreview,
  type PlanReviewClientContext,
  type ProgramAiEditPreview,
  type ProgramMessageNote,
  type ProgramWeek,
} from "@/lib/coachingApi";
import {
  collectIntakePhotos,
  formatIntakeChoice,
  formatIntakeDaysPerWeek,
  formatIntakeEquipment,
  formatIntakeExperience,
  formatIntakeGoal,
  formatIntakeNutritionSupport,
  formatIntakeSessionLength,
  formatIntakeTrainingDay,
  PAIN_FLAG_LABELS,
  TRAINING_SPLIT_LABELS,
  type IntakePhoto,
} from "@/lib/clientIntakeDisplay";
import { groupProgramMessageNotes } from "@/lib/programMessageNotes";

const IMPORT_ACCEPT = "image/png,image/jpeg,image/webp,image/heic,application/pdf";
const IMPORT_MAX_FILES = 12;

const panelCard = "rounded-3xl border border-border-soft bg-surface p-6 sm:p-7";
const fieldInput =
  "rounded-[10px] border border-border-soft bg-bg px-3 py-2.5 text-sm text-text-primary outline-none transition focus:border-primary";
const primaryBtn =
  "inline-flex items-center gap-2 rounded-[14px] bg-primary px-5 py-3 text-[14px] font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50";
const ghostBtn =
  "inline-flex items-center gap-2 rounded-[13px] border border-border-soft px-4 py-2.5 text-sm font-medium text-text-secondary transition hover:text-text-primary disabled:opacity-50";

// ── Client context ──────────────────────────────────────────────────────────

export interface ClientContextFields {
  name: string;
  photoUrl?: string | null;
  goal?: string | null;
  experience?: string | null;
  daysPerWeek?: string | null;
  sessionLength?: string | null;
  age?: string | null;
  height?: string | null;
  weight?: string | null;
  injuries?: string | null;
  avoidExercises: string[];
  weakPoints: string[];
  equipment: string[];
  trainingDays: string[];
  goalDetail?: string | null;
  cardioPreference?: string | null;
  nutritionPhase?: string | null;
  diet?: string | null;
  preferredSplit?: string | null;
  notes: string[];
}

const prettify = (value: string) => value.replace(/_/g, " ").trim();

/**
 * Collapse a set of free-text fragments into a de-duplicated list.
 *
 * Intake data often stores the same sentence in multiple places
 * (`intake.injuries`, `pain_notes`, `pain_flags`), which previously rendered
 * the same text two or three times. We drop exact case-insensitive duplicates
 * and any fragment already contained within a longer kept fragment.
 */
function dedupeParts(parts: (string | null | undefined)[]): string[] {
  const cleaned = parts.map((p) => (p == null ? "" : String(p).trim())).filter(Boolean);
  const kept: string[] = [];
  for (const part of cleaned) {
    const lower = part.toLowerCase();
    if (kept.some((k) => k.toLowerCase().includes(lower))) continue;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (lower.includes(kept[i].toLowerCase())) kept.splice(i, 1);
    }
    kept.push(part);
  }
  return kept;
}

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (value == null) return [];
  const text = String(value).trim();
  return text ? [text] : [];
}

function str(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Adult height band (matches API clamps) — guards against impossible legacy
// values like a lone "6" that would otherwise render as 0′ 6″.
const MIN_HEIGHT_INCHES = 36;
const MAX_HEIGHT_INCHES = 96;

function formatHeightInches(inches: number | null | undefined): string | null {
  if (inches == null || !Number.isFinite(inches)) return null;
  const rounded = Math.round(inches);
  if (rounded < MIN_HEIGHT_INCHES || rounded > MAX_HEIGHT_INCHES) return null;
  return `${Math.floor(rounded / 12)}′ ${rounded % 12}″`;
}

function deriveBodyMetrics(deep: ClientDeepDive): {
  age: string | null;
  height: string | null;
  weight: string | null;
} {
  const intake = deep.intake;
  const extra = (intake?.extra ?? {}) as Record<string, unknown>;
  const bodyData =
    extra.body_data && typeof extra.body_data === "object"
      ? (extra.body_data as Record<string, unknown>)
      : {};
  const onboarding = (deep.mobile?.onboarding ?? {}) as Record<string, unknown>;
  const weightLogs = deep.weight?.length ? deep.weight : deep.mobile?.body_weight ?? [];

  const age = num(bodyData.age) ?? num(onboarding.age);
  const height = num(bodyData.height_inches) ?? num(onboarding.height_inches);
  let weight = num(bodyData.weight_lbs) ?? num(onboarding.weight_lbs);
  const latestLog = weightLogs[0] as { weight_lbs?: number | null } | undefined;
  if (latestLog?.weight_lbs != null) {
    weight = num(latestLog.weight_lbs) ?? weight;
  }

  return {
    age: age ? `${Math.round(age)} years` : null,
    height: formatHeightInches(height),
    weight: weight ? `${Math.round(weight)} lb` : null,
  };
}

/**
 * Flatten a coach deep-dive payload (and, during plan review, the structured
 * plan-review client context) into the single set of fields the context panel
 * shows. When both sources are present the structured review context wins for
 * overlapping fields; the deep dive fills in body metrics and free-text notes.
 */
export function deriveClientContext(
  deep: ClientDeepDive | null | undefined,
  review?: PlanReviewClientContext | null,
): ClientContextFields | null {
  if (!deep && !review) return null;
  const client = (deep?.client ?? {}) as Record<string, unknown>;
  const intake = deep?.intake ?? undefined;
  const extra = (intake?.extra ?? {}) as Record<string, unknown>;
  const mobile = deep?.mobile ?? undefined;
  const onboarding = (mobile?.onboarding ?? {}) as Record<string, unknown>;
  const profile = (mobile?.profile ?? {}) as Record<string, unknown>;

  const name =
    str(client.preferred_name) ||
    str(client.name) ||
    str(profile.full_name) ||
    str(client.email) ||
    "Client";

  const photoUrl =
    str(deep?.progress_photos?.[0]?.url) ||
    str(profile.avatar_url) ||
    str(client.photo_url) ||
    null;

  const intakeInjury = str(intake?.injuries);
  const injuries =
    dedupeParts([
      intakeInjury
        ? formatIntakeChoice(PAIN_FLAG_LABELS, intakeInjury) ?? prettify(intakeInjury)
        : null,
      str(extra.pain_notes),
      ...toList(extra.pain_flags).map((flag) => formatIntakeChoice(PAIN_FLAG_LABELS, flag) ?? prettify(flag)),
      str(review?.injuries?.pain_notes),
      ...(review?.injuries?.pain_flags ?? []).map(
        (flag) => formatIntakeChoice(PAIN_FLAG_LABELS, flag) ?? prettify(flag),
      ),
    ]).join(" · ") || null;

  const equipmentRaw = toList(intake?.equipment).length
    ? toList(intake?.equipment)
    : toList(onboarding.available_equipment);

  const sessionLength =
    review?.session_length_minutes != null
      ? `${review.session_length_minutes} min`
      : formatIntakeSessionLength(str(intake?.time_per_session)) ||
        formatIntakeSessionLength(str(extra.session_length));

  const body = deep
    ? deriveBodyMetrics(deep)
    : { age: null, height: null, weight: null };

  const nutritionSupport =
    formatIntakeNutritionSupport(str(review?.nutrition_phase)) ||
    formatIntakeNutritionSupport(str(extra.nutrition_support));

  return {
    name,
    photoUrl,
    goal:
      formatIntakeGoal(str(review?.goal)) ||
      formatIntakeGoal(str(intake?.primary_goal)) ||
      formatIntakeGoal(str(client.goal_statement)),
    experience:
      formatIntakeExperience(str(review?.experience_level)) ||
      formatIntakeExperience(str(intake?.experience_level)) ||
      formatIntakeExperience(str(onboarding.experience_level)),
    daysPerWeek:
      review?.days_per_week != null
        ? formatIntakeDaysPerWeek(review.days_per_week)
        : formatIntakeDaysPerWeek(str(intake?.sessions_per_week)) ||
          formatIntakeDaysPerWeek(str(onboarding.days_per_week)),
    sessionLength: sessionLength ?? null,
    age: body.age,
    height: body.height,
    weight: body.weight,
    injuries,
    avoidExercises: dedupeParts([
      ...toList(extra.avoid_exercises).map(prettify),
      ...(review?.avoid_exercises ?? []).map(prettify),
    ]),
    weakPoints: (review?.weak_points ?? []).map(prettify),
    equipment: dedupeParts([
      ...(review?.equipment ?? []).map((item) => formatIntakeEquipment(item)),
      ...equipmentRaw.map(formatIntakeEquipment),
    ]),
    trainingDays: review?.training_day_names?.length
      ? review.training_day_names
      : toList(extra.training_days).map(formatIntakeTrainingDay),
    goalDetail: str(review?.goal_detail) || str(intake?.motivation) || str(extra.goal_detail),
    cardioPreference: review?.cardio_preference ? prettify(review.cardio_preference) : null,
    nutritionPhase: nutritionSupport,
    diet:
      dedupeParts([
        ...toList(extra.dietary_restrictions).map(prettify),
        str(extra.diet_notes),
        ...toList(intake?.food_restrictions).map(prettify),
      ]).join(" · ") || null,
    preferredSplit: formatIntakeChoice(TRAINING_SPLIT_LABELS, str(onboarding.training_split)),
    notes: dedupeParts([
      ...(review?.coach_notes ?? []),
      str(extra.extra_notes),
      str(onboarding.custom_split_notes),
    ]),
  };
}

// ── Exercise conflict warnings ───────────────────────────────────────────────

export interface ExerciseConflictContext {
  injuriesText: string;
  avoidExercises: string[];
  dislikedExercises: string[];
  painFlags: string[];
}

const AVOID_EXERCISE_PHRASES: Record<string, { label: string; phrases: string[] }> = {
  barbell_squat: { label: "barbell squat", phrases: ["barbell squat", "back squat", "bb squat"] },
  deadlift_rdl: { label: "deadlift / RDL", phrases: ["deadlift", "rdl", "romanian deadlift"] },
  bench_press: { label: "bench press", phrases: ["bench press", "bb bench", "barbell bench"] },
  overhead_press: { label: "overhead press", phrases: ["overhead press", "ohp", "military press", "strict press"] },
  pullups: { label: "pull-ups", phrases: ["pull up", "pull-up", "pullup", "chin up", "chin-up"] },
  lunges_bulgarian_split_squats: {
    label: "lunges / split squats",
    phrases: ["lunge", "bulgarian", "split squat"],
  },
  leg_press: { label: "leg press", phrases: ["leg press"] },
  hack_squat: { label: "hack squat", phrases: ["hack squat"] },
  dips: { label: "dips", phrases: ["dip", "dips", "chest dip", "tricep dip"] },
};

const KNEE_SENSITIVE_EXERCISES = ["leg extension"];

const LOWER_BACK_SENSITIVE_PHRASES = ["barbell squat", "back squat", "front squat", "deadlift", "rdl", "romanian deadlift"];

const PAIN_SIGNAL_RE =
  /\b(hurt|pain|ache|sore|injur|limit|avoid|aggrav|bother|flare|can'?t|cannot|issue|problem|uncomfort)\b/i;

function normalizeExercisePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s(\w+)s\b/g, " $1")
    .replace(/\s+/g, " ")
    .trim();
}

function exerciseMatchesPhrase(exerciseName: string, phrase: string): boolean {
  const ex = normalizeExercisePhrase(exerciseName);
  const ph = normalizeExercisePhrase(phrase);
  if (!ex || !ph) return false;
  if (ex === ph || ex.includes(ph) || ph.includes(ex)) return true;
  const exWords = ex.split(" ").filter((w) => w.length > 2);
  const phWords = ph.split(" ").filter((w) => w.length > 2);
  if (phWords.length >= 2 && phWords.every((w) => ex.includes(w))) return true;
  if (exWords.length >= 2 && exWords.every((w) => ph.includes(w))) return true;
  return false;
}

function injuriesMentionPhrase(injuriesText: string, phrase: string): boolean {
  const injuriesNorm = normalizeExercisePhrase(injuriesText);
  const ph = normalizeExercisePhrase(phrase);
  return ph.length > 0 && injuriesNorm.includes(ph);
}

/** Skip exercises the client named as a swap-in (e.g. "use hack squat instead"). */
function isSubstitutionMention(injuriesText: string, phrase: string): boolean {
  const norm = normalizeExercisePhrase(injuriesText);
  const ph = normalizeExercisePhrase(phrase);
  if (!ph) return false;
  const escaped = ph.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`\\buse\\s+${escaped}\\s+instead\\b`),
    new RegExp(`\\b${escaped}\\s+instead\\b`),
    new RegExp(`\\binstead\\s+of\\s+${escaped}\\b`),
    new RegExp(`\\bswitch(?:ed)?\\s+to\\s+${escaped}\\b`),
    new RegExp(`\\bprefer\\s+${escaped}\\b`),
  ];
  return patterns.some((re) => re.test(norm));
}

function injuryLimitationWarning(label: string, hasPainSignal: boolean): string {
  return hasPainSignal
    ? `Client reported pain with ${label} — swap or regress this movement.`
    : `Client noted a limitation with ${label} in their intake.`;
}

/** Merge deep-dive + plan-review intake into one conflict-check payload. */
export function deriveExerciseConflictContext(
  deep?: ClientDeepDive | null,
  review?: PlanReviewClientContext | null,
): ExerciseConflictContext | null {
  const fromDeep = deriveClientContext(deep);
  const extra = (deep?.intake?.extra ?? {}) as Record<string, unknown>;
  const avoid = new Set<string>();
  const disliked = new Set<string>();
  const injuryParts: string[] = [];
  const painFlags = new Set<string>();

  if (fromDeep?.avoidExercises) fromDeep.avoidExercises.forEach((item) => avoid.add(item));
  if (fromDeep?.injuries) injuryParts.push(fromDeep.injuries);
  if (review?.avoid_exercises) review.avoid_exercises.forEach((item) => avoid.add(item));
  if (review?.injuries?.pain_notes) injuryParts.push(review.injuries.pain_notes);
  if (review?.disliked_exercises) review.disliked_exercises.forEach((item) => disliked.add(item));
  for (const flag of toList(extra.pain_flags)) {
    painFlags.add(flag);
  }
  if (review?.injuries?.pain_flags) {
    review.injuries.pain_flags.forEach((flag) => painFlags.add(flag));
  }

  const injuriesText = injuryParts.filter(Boolean).join(" · ");
  if (!injuriesText && avoid.size === 0 && disliked.size === 0 && painFlags.size === 0) {
    return null;
  }

  return {
    injuriesText,
    avoidExercises: [...avoid],
    dislikedExercises: [...disliked],
    painFlags: [...painFlags],
  };
}

/** Return a coach-facing warning when an exercise conflicts with client intake. */
export function getExerciseConflictWarning(
  exerciseName: string,
  ctx: ExerciseConflictContext | null | undefined,
): string | null {
  const name = exerciseName.trim();
  if (!name || !ctx) return null;

  for (const token of ctx.avoidExercises) {
    const spec = AVOID_EXERCISE_PHRASES[token];
    if (spec?.phrases.some((phrase) => exerciseMatchesPhrase(name, phrase))) {
      return `Client asked to avoid ${spec.label}.`;
    }
    if (exerciseMatchesPhrase(name, token.replaceAll("_", " "))) {
      return `Client asked to avoid ${token.replaceAll("_", " ")}.`;
    }
  }

  for (const disliked of ctx.dislikedExercises) {
    if (exerciseMatchesPhrase(name, disliked.replaceAll("_", " "))) {
      return `Client marked ${disliked.replaceAll("_", " ")} as a disliked exercise.`;
    }
  }

  if (ctx.injuriesText) {
    const hasPainSignal = PAIN_SIGNAL_RE.test(ctx.injuriesText);
    const injuriesNorm = normalizeExercisePhrase(ctx.injuriesText);
    const exNorm = normalizeExercisePhrase(name);

    for (const spec of Object.values(AVOID_EXERCISE_PHRASES)) {
      const mentioned = spec.phrases.some(
        (phrase) =>
          injuriesMentionPhrase(ctx.injuriesText, phrase) &&
          !isSubstitutionMention(ctx.injuriesText, phrase),
      );
      const matchesExercise = spec.phrases.some((phrase) => exerciseMatchesPhrase(name, phrase));
      if (mentioned && matchesExercise) {
        return injuryLimitationWarning(spec.label, hasPainSignal);
      }
    }

    if (exNorm.length >= 4 && injuriesNorm.includes(exNorm)) {
      return injuryLimitationWarning(name, hasPainSignal);
    }
    const exWords = exNorm.split(" ").filter((w) => w.length > 2);
    if (exWords.length >= 2 && exWords.every((w) => injuriesNorm.includes(w))) {
      return injuryLimitationWarning(name, hasPainSignal);
    }
  }

  if (ctx.painFlags.includes("knee")) {
    const exNorm = normalizeExercisePhrase(name);
    if (KNEE_SENSITIVE_EXERCISES.some((item) => exerciseMatchesPhrase(exNorm, item))) {
      return `Client flagged knee pain — review ${name} carefully.`;
    }
  }

  if (ctx.painFlags.includes("lower_back")) {
    if (LOWER_BACK_SENSITIVE_PHRASES.some((phrase) => exerciseMatchesPhrase(name, phrase))) {
      return `Client flagged lower-back pain — review ${name} carefully.`;
    }
  }

  return null;
}

function ContextFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <span className="shrink-0 text-[12px] text-text-muted">{label}</span>
      <span className="text-right text-[13px] font-medium leading-snug text-text-primary">{value}</span>
    </div>
  );
}

function ContextFactGrid({ facts }: { facts: { label: string; value: string }[] }) {
  if (!facts.length) return null;
  return (
    <div className="divide-y divide-border-soft border border-border-soft bg-bg/40 px-3">
      {facts.map((fact) => (
        <ContextFact key={fact.label} label={fact.label} value={fact.value} />
      ))}
    </div>
  );
}

function Chip({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "avoid" }) {
  const toneClass =
    tone === "avoid"
      ? "border-red-500/30 bg-red-500/10 text-red-200/90"
      : "border-border-soft bg-surface-muted text-text-secondary";
  return (
    <span className={`inline-flex items-center rounded-md border px-2.5 py-1 text-[12px] ${toneClass}`}>
      {children}
    </span>
  );
}

function ChipGroup({
  label,
  items,
  tone,
}: {
  label: string;
  items: string[];
  tone?: "default" | "avoid";
}) {
  if (!items.length) return null;
  return (
    <div className="space-y-1.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {items.map((item, i) => (
          <Chip key={`${label}-${i}`} tone={tone}>
            {item}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function SidebarFact({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: string;
  wide?: boolean;
}) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-2" : ""}`}>
      <p className="text-[8.5px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="truncate text-[11.5px] font-medium leading-snug text-text-primary" title={value}>
        {value}
      </p>
    </div>
  );
}

function SidebarChipGroup({
  label,
  items,
  tone,
}: {
  label: string;
  items: string[];
  tone?: "default" | "avoid";
}) {
  if (!items.length) return null;
  return (
    <div className="space-y-0.5">
      <p className="text-[8.5px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <div className="flex flex-wrap gap-1">
        {items.map((item, i) => (
          <Chip key={`${label}-${i}`} tone={tone}>
            {item}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function ClientContextSidebar({
  ctx,
  initials,
  className,
  photos = [],
}: {
  ctx: ClientContextFields;
  initials: string;
  className?: string;
  photos?: IntakePhoto[];
}) {
  const schedule = [ctx.daysPerWeek, ctx.sessionLength].filter(Boolean).join(" · ");
  const body = [ctx.age, ctx.height, ctx.weight].filter(Boolean).join(" · ");
  const nutrition = [ctx.nutritionPhase, ctx.diet].filter(Boolean).join(" · ");

  return (
    <div className={`${className ?? panelCard} space-y-2.5 p-3`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/15 text-[9px] font-bold text-primary-bright">
          {ctx.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={ctx.photoUrl}
              alt=""
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : initials ? (
            initials
          ) : (
              <User size={14} />
          )}
        </span>
        <div className="min-w-0">
          <h3 className="truncate text-[13px] font-semibold text-text-primary">{ctx.name}</h3>
          <p className="text-[10px] text-text-muted">Intake &amp; onboarding</p>
        </div>
      </div>

      {photos.length ? (
        <div>
          <p className="mb-1.5 text-[8.5px] font-semibold uppercase tracking-wide text-text-muted">
            Physique
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {photos.slice(0, 3).map((photo) => (
              <a
                key={photo.url}
                href={photo.url}
                target="_blank"
                rel="noreferrer"
                className="group relative aspect-[3/4] overflow-hidden rounded-lg border border-border-soft bg-bg"
                aria-label={`Open ${photo.label}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt={photo.label}
                  className="h-full w-full object-cover transition group-hover:scale-[1.03]"
                  referrerPolicy="no-referrer"
                />
              </a>
            ))}
          </div>
        </div>
      ) : null}

      {ctx.goal ? (
        <div className="rounded-lg border border-primary/30 bg-primary/[0.08] px-2.5 py-2">
          <p className="text-[8.5px] font-semibold uppercase tracking-wide text-primary-bright">Goal</p>
          <p className="text-[14px] font-bold leading-tight text-text-primary">{ctx.goal}</p>
          {ctx.goalDetail ? (
            <p className="mt-0.5 line-clamp-1 text-[10.5px] text-text-secondary" title={ctx.goalDetail}>
              {ctx.goalDetail}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-y border-border-soft py-2">
        {ctx.experience ? <SidebarFact label="Experience" value={ctx.experience} /> : null}
        {schedule ? <SidebarFact label="Schedule" value={schedule} /> : null}
        {body ? <SidebarFact label="Body" value={body} /> : null}
        {nutrition ? <SidebarFact label="Nutrition" value={nutrition} wide /> : null}
        {ctx.cardioPreference ? <SidebarFact label="Cardio" value={ctx.cardioPreference} wide /> : null}
        {ctx.preferredSplit ? <SidebarFact label="Split" value={ctx.preferredSplit} wide /> : null}
      </div>

      <div className="space-y-1.5">
        <SidebarChipGroup label="Equipment" items={ctx.equipment} />

        {ctx.injuries ? (
          <div className="rounded-md border border-red-500/35 bg-red-500/10 px-2 py-1.5">
            <p className="flex items-center gap-1 text-[8.5px] font-semibold uppercase tracking-wide text-red-300">
              <AlertTriangle size={10} /> Injuries / limits
            </p>
            <p className="line-clamp-1 text-[11px] leading-snug text-red-100/90" title={ctx.injuries}>
              {ctx.injuries}
            </p>
          </div>
        ) : null}

        <div className="grid gap-1.5 sm:grid-cols-2">
          <SidebarChipGroup label="Avoid" items={ctx.avoidExercises} tone="avoid" />
          <SidebarChipGroup label="Weak points" items={ctx.weakPoints} />
        </div>
        <SidebarChipGroup label="Training days" items={ctx.trainingDays} />
      </div>

      {ctx.notes.length ? (
        <div className="border-t border-border-soft pt-2">
          <p className="text-[8.5px] font-semibold uppercase tracking-wide text-text-muted">Notes</p>
          <p className="line-clamp-2 text-[11px] leading-snug text-text-secondary" title={ctx.notes.join(" · ")}>
            {ctx.notes.join(" · ")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** Long free-text (goal detail / motivation) clamped to a few lines with a toggle. */
function ExpandableText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 160;
  return (
    <div>
      <p className={`text-[13px] leading-snug text-text-secondary ${!expanded && isLong ? "line-clamp-3" : ""}`}>
        {text}
      </p>
      {isLong ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 text-[11.5px] font-semibold text-primary-bright hover:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Read-only card showing the client's intake / onboarding context. During plan
 * review, pass `review` as well — the structured review context is merged into
 * this single card so the coach doesn't see the same fields in two places.
 */
export function ClientContextPanel({
  deep,
  review,
  loading,
  className,
  compact = false,
  sidebar = false,
  showPhotos = false,
}: {
  deep: ClientDeepDive | null;
  review?: PlanReviewClientContext | null;
  loading?: boolean;
  className?: string;
  compact?: boolean;
  /** Dense, full-context layout used by the sticky plan-editor sidebar. */
  sidebar?: boolean;
  showPhotos?: boolean;
}) {
  const ctx = useMemo(() => deriveClientContext(deep, review), [deep, review]);
  const photos = useMemo(
    () => collectIntakePhotos(deep?.weekly_check_ins, deep?.progress_photos),
    [deep?.progress_photos, deep?.weekly_check_ins],
  );
  const profileFacts = useMemo(() => {
    if (!ctx) return [];
    const all = [
      ctx.goal ? { label: "Goal", value: ctx.goal } : null,
      ctx.experience ? { label: "Experience", value: ctx.experience } : null,
      ctx.daysPerWeek ? { label: "Frequency", value: ctx.daysPerWeek } : null,
      ctx.sessionLength ? { label: "Session", value: ctx.sessionLength } : null,
      ctx.age ? { label: "Age", value: ctx.age } : null,
      ctx.height ? { label: "Height", value: ctx.height } : null,
      ctx.weight ? { label: "Weight", value: ctx.weight } : null,
      ctx.preferredSplit ? { label: "Split", value: ctx.preferredSplit } : null,
      ctx.nutritionPhase ? { label: "Nutrition", value: ctx.nutritionPhase } : null,
      ctx.diet ? { label: "Diet", value: ctx.diet } : null,
      ctx.cardioPreference ? { label: "Cardio", value: ctx.cardioPreference } : null,
    ].filter((row): row is { label: string; value: string } => Boolean(row));
    if (!compact) return all;
    return all.filter((row) =>
      ["Goal", "Weight", "Nutrition", "Split", "Experience"].includes(row.label),
    );
  }, [compact, ctx]);

  if (loading) {
    const shell = className ?? panelCard;
    return (
      <div className={`${shell} flex items-center gap-3 text-sm text-text-muted`}>
        <Loader2 className="animate-spin text-primary" size={18} /> Loading client…
      </div>
    );
  }
  if (!ctx) return null;

  const shell = className ?? panelCard;
  const initials = ctx.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  if (sidebar) {
    return <ClientContextSidebar ctx={ctx} initials={initials} className={className} photos={photos} />;
  }

  return (
    <div className={`${shell} ${compact ? "space-y-3" : "space-y-4"}`}>
      {!compact ? (
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/15 text-[11px] font-bold text-primary-bright">
            {ctx.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={ctx.photoUrl}
                alt=""
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : initials ? (
              initials
            ) : (
              <User size={17} />
            )}
          </span>
          <div>
            <h3 className="text-[15px] font-semibold text-text-primary">{ctx.name}</h3>
            <p className="text-[12px] text-text-muted">Intake &amp; onboarding</p>
          </div>
        </div>
      ) : (
        <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Client</p>
      )}

      {!compact && showPhotos && photos.length ? (
        <div>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Client photos
          </p>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {photos.map((photo) => (
              <a
                key={photo.url}
                href={photo.url}
                target="_blank"
                rel="noreferrer"
                className="group relative h-28 w-24 shrink-0 overflow-hidden rounded-xl border border-border-soft bg-bg"
                aria-label={`Open ${photo.label}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt={photo.label}
                  className="h-full w-full object-cover transition group-hover:scale-[1.03]"
                  referrerPolicy="no-referrer"
                />
                <span className="absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1.5 text-[10px] leading-tight text-white">
                  {photo.label}
                </span>
              </a>
            ))}
          </div>
        </div>
      ) : null}

      <ContextFactGrid facts={profileFacts} />

      {!compact ? (
        <>
          <ChipGroup label="Equipment" items={ctx.equipment} />

          {ctx.injuries ? (
            <div className="border border-red-500/35 bg-red-500/10 px-3 py-2.5">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-red-300">
                <AlertTriangle size={12} /> Injuries / limits
              </span>
              <p className="mt-1 text-[13px] leading-snug text-red-100/90">{ctx.injuries}</p>
            </div>
          ) : null}

          <ChipGroup label="Avoid" items={ctx.avoidExercises} tone="avoid" />
          <ChipGroup label="Weak points" items={ctx.weakPoints} />
          <ChipGroup label="Training days" items={ctx.trainingDays} />

          {ctx.goalDetail ? (
            <div className="border border-border-soft bg-bg/40 px-3 py-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Goal detail</span>
              <div className="mt-1">
                <ExpandableText text={ctx.goalDetail} />
              </div>
            </div>
          ) : null}

          {ctx.notes.length ? (
            <div className="space-y-1 border-t border-border-soft pt-3">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Notes</span>
              {ctx.notes.map((n, i) => (
                <p key={i} className="text-[13px] leading-snug text-text-secondary">
                  {n}
                </p>
              ))}
            </div>
          ) : null}
        </>
      ) : ctx.injuries ? (
        <p className="text-[12px] leading-snug text-red-200/90">{ctx.injuries}</p>
      ) : null}
    </div>
  );
}

// ── Program message notes ────────────────────────────────────────────────────

/**
 * Passive reminder card of what the client asked for in chat since the coach
 * last built their program (e.g. "Wants PPLPPL", "Rest day Saturday"). Clicking
 * a note jumps to the source message. Renders nothing when there are no asks.
 */
export function ProgramMessageNotes({
  notes,
  loading,
  onOpenMessage,
  className,
}: {
  notes: ProgramMessageNote[];
  loading?: boolean;
  onOpenMessage?: (messageId: string) => void;
  className?: string;
}) {
  const grouped = useMemo(() => groupProgramMessageNotes(notes), [notes]);

  if (loading) {
    return (
      <div
        className={`rounded-3xl border border-primary/25 bg-primary/[0.06] p-5 ${className ?? ""}`}
      >
        <div className="flex items-center gap-2 text-[13px] text-text-muted">
          <Loader2 className="animate-spin text-primary" size={15} /> Checking recent messages…
        </div>
      </div>
    );
  }

  if (!notes.length) return null;

  return (
    <div
      className={`rounded-3xl border border-primary/25 bg-primary/[0.06] p-5 space-y-3 ${className ?? ""}`}
    >
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-primary-bright">
          <MessageSquareText size={15} />
        </span>
        <div>
          <h3 className="text-[13px] font-bold uppercase tracking-[0.1em] text-primary">
            From recent messages
          </h3>
          <p className="text-[11.5px] text-text-muted">What they&apos;ve asked for since your last build</p>
        </div>
      </div>

      <div className="space-y-2.5">
        {grouped.map((group) => (
          <div key={group.category} className="space-y-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">
              {group.label}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {group.items.map((note, i) => {
                const linkable = Boolean(note.source_message_id && onOpenMessage);
                const chip = (
                  <span className="text-[12.5px] font-medium text-text-primary">{note.text}</span>
                );
                if (!linkable) {
                  return (
                    <span
                      key={`${group.category}-${i}`}
                      className="inline-flex items-center rounded-full border border-border-soft bg-surface px-2.5 py-1"
                      title={note.source_excerpt ?? undefined}
                    >
                      {chip}
                    </span>
                  );
                }
                return (
                  <button
                    key={`${group.category}-${i}`}
                    type="button"
                    onClick={() => onOpenMessage!(note.source_message_id!)}
                    title={note.source_excerpt ?? "View message"}
                    className="inline-flex items-center rounded-full border border-primary/30 bg-surface px-2.5 py-1 transition hover:border-primary hover:bg-primary/10"
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Diff preview ────────────────────────────────────────────────────────────

export function ProgramDiffPreview({ preview }: { preview: ProgramAiEditPreview }) {
  const grouped = useMemo(() => {
    const map = new Map<string, { week: number; workout: string; changes: string[] }>();
    for (const d of preview.diff) {
      const key = `${d.week}::${d.workout}`;
      const existing = map.get(key);
      if (existing) existing.changes.push(d.change);
      else map.set(key, { week: d.week, workout: d.workout, changes: [d.change] });
    }
    return Array.from(map.values()).sort((a, b) => a.week - b.week);
  }, [preview.diff]);

  return (
    <div className="space-y-4">
      <div className="rounded-[12px] border border-primary/25 bg-primary/10 px-4 py-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">Proposed changes</p>
        <p className="mt-1 text-[14px] leading-relaxed text-text-primary">{preview.summary}</p>
      </div>

      {grouped.length ? (
        <div className="space-y-2">
          {grouped.map((g) => (
            <div key={`${g.week}-${g.workout}`} className="rounded-[12px] border border-border-soft bg-bg px-3.5 py-3">
              <p className="text-[12.5px] font-semibold text-text-secondary">
                Week {g.week}
                {g.workout && g.workout !== "—" ? ` · ${g.workout}` : ""}
              </p>
              <ul className="mt-1 space-y-1">
                {g.changes.map((c, i) => (
                  <li key={i} className="text-[13.5px] leading-snug text-text-primary">
                    <span className="text-primary">+</span> {c}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[13.5px] text-text-muted">No structural changes detected.</p>
      )}

      {preview.warnings.length ? (
        <div className="rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <p className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-amber-300">
            <AlertTriangle size={13} /> Coaching cautions
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {preview.warnings.map((w, i) => (
              <li key={i} className="text-[13px] leading-snug text-amber-100/90">
                {w}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ── AI edit box (text + mic) ────────────────────────────────────────────────

export interface AiEditSource {
  programId?: string;
  planReviewJobId?: string;
  clientId?: string | null;
  weeks: ProgramWeek[];
  equipment?: string;
}

/** Minimal shape of the browser SpeechRecognition API (not in lib.dom types everywhere). */
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function AiProgramEditBox({
  source,
  applyScope = "all_weeks",
  onApply,
  variant = "panel",
}: {
  source: AiEditSource;
  applyScope?: string;
  onApply: (weeks: ProgramWeek[]) => void;
  /** `dock` = sticky bottom chat composer. */
  variant?: "panel" | "dock";
}) {
  const [instruction, setInstruction] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ProgramAiEditPreview | null>(null);
  const [listening, setListening] = useState(false);
  const [photos, setPhotos] = useState<File[]>([]);
  const [dockOpen, setDockOpen] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const baseTextRef = useRef("");
  const dockRootRef = useRef<HTMLDivElement | null>(null);
  const dockLauncherRef = useRef<HTMLButtonElement | null>(null);
  const dockId = useId();
  const speechSupported = useMemo(() => getSpeechRecognition() !== null, []);

  const closeDock = () => {
    recognitionRef.current?.stop();
    setListening(false);
    setDockOpen(false);
    window.requestAnimationFrame(() => dockLauncherRef.current?.focus());
  };

  const addPhotos = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setPhotos((prev) => [...prev, ...Array.from(files)].slice(0, IMPORT_MAX_FILES));
  };

  const removePhoto = (idx: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== idx));
  };

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (variant !== "dock" || !dockOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (dockRootRef.current?.contains(event.target as Node)) return;
      recognitionRef.current?.stop();
      setListening(false);
      setDockOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [dockOpen, variant]);

  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    baseTextRef.current = instruction ? instruction.trim() + " " : "";
    rec.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      setInstruction(baseTextRef.current + transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const canPreview = instruction.trim().length > 0 || photos.length > 0;

  const runPreview = async () => {
    if (loading || !canPreview) return;
    if (listening) recognitionRef.current?.stop();
    setLoading(true);
    setError(null);
    try {
      const result =
        photos.length > 0
          ? await importProgramFromPhotos({
              files: photos,
              instruction: instruction.trim() || undefined,
              programId: source.programId,
              planReviewJobId: source.planReviewJobId,
              clientId: source.clientId ?? undefined,
              weeks: source.programId || source.planReviewJobId ? undefined : source.weeks,
              applyScope,
              equipment: source.equipment,
            })
          : await previewProgramAiEdit({
              program_id: source.programId,
              plan_review_job_id: source.planReviewJobId,
              client_id: source.clientId ?? undefined,
              weeks: source.programId || source.planReviewJobId ? undefined : source.weeks,
              instruction: instruction.trim(),
              apply_scope: applyScope,
              equipment: source.equipment,
            });
      setPreview(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't preview those changes. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const apply = () => {
    if (!preview) return;
    onApply(preview.proposed_weeks);
    setPreview(null);
    setInstruction("");
    setPhotos([]);
    if (variant === "dock") setDockOpen(false);
  };

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept={IMPORT_ACCEPT}
      multiple
      className="hidden"
      onChange={(e) => {
        addPhotos(e.target.files);
        e.target.value = "";
      }}
    />
  );

  const photoChips =
    photos.length > 0 ? (
      <div className="flex flex-wrap gap-2">
        {photos.map((file, i) => (
          <span
            key={`${file.name}-${i}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-border-soft bg-surface-muted px-3 py-1.5 text-[12px] text-text-secondary"
          >
            <ImagePlus size={13} className="shrink-0 text-primary-bright" />
            <span className="max-w-[140px] truncate">{file.name}</span>
            <button
              type="button"
              onClick={() => removePhoto(i)}
              aria-label={`Remove ${file.name}`}
              className="text-text-muted hover:text-text-primary"
            >
              <X size={13} />
            </button>
          </span>
        ))}
      </div>
    ) : null;

  if (variant === "dock") {
    return (
      <div
        ref={dockRootRef}
        className="absolute bottom-[calc(100%+0.75rem)] right-1 z-40"
      >
        {dockOpen ? (
          <div
            id={dockId}
            role="dialog"
            aria-modal={false}
            aria-labelledby={`${dockId}-title`}
            onKeyDown={(event) => {
              if (event.key === "Escape") closeDock();
            }}
            className="absolute bottom-[calc(100%+0.5rem)] right-0 max-h-[min(70vh,40rem)] w-[min(28rem,calc(100vw-2rem))] space-y-4 overflow-y-auto rounded-2xl border border-border-soft bg-surface p-4 shadow-2xl shadow-black/50"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary-bright">
                  <Sparkles size={17} />
                </span>
                <div className="min-w-0">
                  <h3 id={`${dockId}-title`} className="text-[15px] font-semibold text-text-primary">
                    Ask FitFo
                  </h3>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-text-secondary">
                    Describe a change or import a plan from photos.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeDock}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                aria-label="Close FitFo editor"
              >
                <X size={16} />
              </button>
            </div>

            {preview ? (
              <>
                <ProgramDiffPreview preview={preview} />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={apply} className={primaryBtn}>
                    <Check size={16} /> Apply changes
                  </button>
                  <button type="button" onClick={() => setPreview(null)} className={ghostBtn}>
                    <RotateCcw size={15} /> Try again
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setInstruction("");
                      setPhotos([]);
                      closeDock();
                    }}
                    className={ghostBtn}
                  >
                    <X size={15} /> Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                {error ? (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
                  >
                    <span className="shrink-0 text-red-400">!</span>
                    {error}
                  </div>
                ) : null}

                {photoChips}
                {fileInput}

                <textarea
                  autoFocus
                  value={instruction}
                  onChange={(event) => setInstruction(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void runPreview();
                    }
                  }}
                  placeholder={
                    photos.length > 0
                      ? "Optional note for these photos…"
                      : "e.g. Replace barbell squats with goblet squats"
                  }
                  rows={3}
                  className={`${fieldInput} w-full resize-none`}
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={loading || photos.length >= IMPORT_MAX_FILES}
                      className={ghostBtn}
                    >
                      <ImagePlus size={15} />
                      {photos.length > 0 ? "Add more" : "Upload photos"}
                    </button>
                    {speechSupported ? (
                      <button
                        type="button"
                        onClick={toggleMic}
                        aria-label={listening ? "Stop dictation" : "Dictate"}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                          listening
                            ? "animate-pulse border-red-500/40 bg-red-500/15 text-red-300"
                            : "border-border-soft text-text-muted hover:text-text-primary"
                        }`}
                      >
                        <Mic size={15} />
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => void runPreview()}
                    disabled={loading || !canPreview}
                    className={primaryBtn}
                  >
                    {loading ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Sparkles size={15} />
                    )}
                    {loading
                      ? "Working…"
                      : photos.length > 0
                        ? "Preview import"
                        : "Preview changes"}
                  </button>
                </div>
                {loading ? (
                  <p aria-live="polite" className="text-[12px] text-text-secondary">
                    FitFo is drafting the update. This can take up to a minute.
                  </p>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        <button
          ref={dockLauncherRef}
          type="button"
          onClick={() => {
            if (dockOpen) {
              closeDock();
            } else {
              setDockOpen(true);
            }
          }}
          aria-expanded={dockOpen}
          aria-controls={dockId}
          aria-haspopup="dialog"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-black shadow-xl shadow-black/40 transition hover:scale-[1.04] hover:bg-primary-bright focus:outline-none focus:ring-2 focus:ring-primary/60 focus:ring-offset-2 focus:ring-offset-bg"
          title="Ask FitFo"
        >
          <Sparkles size={20} />
          <span className="sr-only">Ask FitFo</span>
        </button>
      </div>
    );
  }

  return (
    <div className={`${panelCard} space-y-4`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-primary-bright">
          <Sparkles size={17} />
        </span>
        <div>
          <h3 className="text-[15px] font-semibold text-text-primary">Edit with FitFo</h3>
          <p className="text-[12px] text-text-muted">
            Describe the change in plain English, or upload photos of a plan to import it.
            {loading ? " This can take up to a minute." : ""}
          </p>
        </div>
      </div>

      {preview ? (
        <>
          <ProgramDiffPreview preview={preview} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={apply} className={primaryBtn}>
              <Check size={16} /> Apply changes
            </button>
            <button type="button" onClick={() => setPreview(null)} className={ghostBtn}>
              <RotateCcw size={15} /> Try again
            </button>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setInstruction("");
                setPhotos([]);
              }}
              className={ghostBtn}
            >
              <X size={15} /> Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="relative">
            <textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder={
                photos.length > 0
                  ? "Optional: how should FitFo apply these photos? e.g. “only import the push day” — leave blank to import the whole plan."
                  : "Ask FitFo to change this program… e.g. “Have him squat twice a week — one heavy day at 3-5 reps and one lighter recovery day at 12-15 — and add hip hinges 3x a week.”"
              }
              rows={4}
              className={`${fieldInput} w-full resize-none pr-12`}
            />
            {speechSupported ? (
              <button
                type="button"
                onClick={toggleMic}
                aria-label={listening ? "Stop dictation" : "Dictate instruction"}
                className={`absolute right-2.5 top-2.5 flex h-9 w-9 items-center justify-center rounded-full border transition ${
                  listening
                    ? "border-red-500/40 bg-red-500/15 text-red-300 animate-pulse"
                    : "border-border-soft bg-surface-muted text-text-secondary hover:text-text-primary"
                }`}
              >
                <Mic size={16} />
              </button>
            ) : null}
          </div>

          {fileInput}
          {photoChips}

          {error ? (
            <div className="flex items-center gap-2 rounded-[12px] border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
              <span className="shrink-0 text-red-400">!</span>
              {error}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading || photos.length >= IMPORT_MAX_FILES}
              className={ghostBtn}
            >
              <ImagePlus size={15} /> {photos.length > 0 ? "Add more" : "Upload photos"}
            </button>
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={loading || !canPreview}
              className={primaryBtn}
            >
              {loading ? (
                <>
                  <Loader2 size={16} className="animate-spin" />{" "}
                  {photos.length > 0 ? "Importing…" : "Previewing…"}
                </>
              ) : (
                <>
                  <Sparkles size={16} /> {photos.length > 0 ? "Import plan" : "Preview changes"}
                </>
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function NutritionAiDiffPreview({ preview }: { preview: NutritionAiEditPreview }) {
  return (
    <div className="space-y-3 rounded-[14px] border border-border-soft bg-bg px-4 py-3.5">
      <p className="text-[14px] leading-snug text-text-primary">{preview.summary}</p>
      {preview.warnings.length ? (
        <div className="rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <p className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-amber-300">
            <AlertTriangle size={13} /> Coaching cautions
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {preview.warnings.map((w, i) => (
              <li key={i} className="text-[13px] leading-snug text-amber-100/90">
                {w}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function AiNutritionEditBox({
  clientId,
  nutritionMarkdown,
  nutritionPlan,
  onApply,
}: {
  clientId: string;
  nutritionMarkdown: string;
  nutritionPlan: Record<string, unknown> | null;
  onApply: (markdown: string, planPatch: Record<string, unknown> | null) => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<NutritionAiEditPreview | null>(null);
  const [listening, setListening] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseTextRef = useRef("");
  const speechSupported = useMemo(() => getSpeechRecognition() !== null, []);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    baseTextRef.current = instruction ? instruction.trim() + " " : "";
    rec.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      setInstruction(baseTextRef.current + transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const runPreview = async () => {
    if (loading || !instruction.trim() || !nutritionMarkdown.trim()) return;
    if (listening) recognitionRef.current?.stop();
    setLoading(true);
    setError(null);
    try {
      const result = await previewNutritionAiEdit(clientId, {
        instruction: instruction.trim(),
        nutrition_markdown: nutritionMarkdown,
        nutrition_plan: nutritionPlan,
      });
      setPreview(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't preview those changes. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const apply = () => {
    if (!preview) return;
    onApply(
      preview.nutrition_notes || preview.proposed_markdown || nutritionMarkdown,
      preview.nutrition_plan ?? preview.proposed_plan ?? null,
    );
    setPreview(null);
    setInstruction("");
  };

  return (
    <div className={`${panelCard} space-y-4`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-primary-bright">
          <Sparkles size={17} />
        </span>
        <div>
          <h3 className="text-[15px] font-semibold text-text-primary">Edit with FitFo</h3>
          <p className="text-[12px] text-text-muted">
            Describe the change in plain English — macros and guidance update together.
            {loading ? " This can take up to a minute." : ""}
          </p>
        </div>
      </div>

      {preview ? (
        <>
          <NutritionAiDiffPreview preview={preview} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={apply} className={primaryBtn}>
              <Check size={16} /> Apply changes
            </button>
            <button type="button" onClick={() => setPreview(null)} className={ghostBtn}>
              <RotateCcw size={15} /> Try again
            </button>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setInstruction("");
              }}
              className={ghostBtn}
            >
              <X size={15} /> Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="relative">
            <textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="Ask FitFo to change this nutrition plan… e.g. “Drop carbs on rest days and add a high-protein breakfast option.”"
              rows={4}
              className={`${fieldInput} w-full resize-none pr-12`}
            />
            {speechSupported ? (
              <button
                type="button"
                onClick={toggleMic}
                aria-label={listening ? "Stop dictation" : "Dictate instruction"}
                className={`absolute right-2.5 top-2.5 flex h-9 w-9 items-center justify-center rounded-full border transition ${
                  listening
                    ? "border-red-500/40 bg-red-500/15 text-red-300 animate-pulse"
                    : "border-border-soft bg-surface-muted text-text-secondary hover:text-text-primary"
                }`}
              >
                <Mic size={16} />
              </button>
            ) : null}
          </div>

          {error ? (
            <div className="flex items-center gap-2 rounded-[12px] border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
              <span className="shrink-0 text-red-400">!</span>
              {error}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] text-text-muted">
              {listening ? "Listening…" : "Preview before anything is saved."}
            </span>
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={loading || !instruction.trim() || !nutritionMarkdown.trim()}
              className={primaryBtn}
            >
              {loading ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Previewing…
                </>
              ) : (
                <>
                  <Sparkles size={16} /> Preview changes
                </>
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
