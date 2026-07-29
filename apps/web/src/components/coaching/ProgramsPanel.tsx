"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
  Check,
  ChevronRight,
  GripVertical,
  ImagePlus,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import {
  approvePlanReview,
  assignTemplateBulk,
  createProgram,
  deleteCoachProgram,
  dismissPlanReview,
  fetchPlanReview,
  fetchClientDeepDive,
  fetchClientNutritionPlan,
  fetchProgramLibrary,
  generateClientNutritionPlan,
  generateClientProgramFromIntake,
  generateProgram,
  getClientProgramNotes,
  importProgramFromPhotos,
  listPlanReviews,
  publishProgramAgentV2,
  regeneratePlanReview,
  removeCoachClient,
  savePlanReview,
  sendClientNutritionPlan,
  updateClientNutritionPlan,
  updateProgram,
  type BulkAssignResult,
  type ClientDeepDive,
  type ClientNutritionPlan,
  type ClientNutritionStatus,
  type CoachProgram,
  type CoachProgramLibrary,
  type CohortClient,
  type GeneratedProgram,
  type PlanReviewCard,
  type PlanReviewDetail,
  type ProgramMessageNote,
  type ProgramWeek,
} from "@/lib/coachingApi";
import { ExerciseCombobox } from "./ExerciseCombobox";
import { cueForCatalogExercise } from "@/lib/exerciseCues";
import { loadExerciseCatalog, matchCatalogExercise } from "@/lib/exercisesApi";
import {
  AiProgramEditBox,
  ClientContextPanel,
  ProgramMessageNotes,
  deriveExerciseConflictContext,
  getExerciseConflictWarning,
} from "./ProgramEditor";
import { NutritionAgentPanel, type NutritionAgentStateChange } from "./NutritionAgentPanel";
import { NutritionPlanDocumentView } from "./NutritionPlanDocumentView";
import { resolveNutritionDocument, type NutritionDocument } from "@/lib/nutritionDocument";
import type { NutritionMacroEdit } from "@/lib/nutritionMacroCommit";
import { formatIntakeGoal } from "@/lib/clientIntakeDisplay";
import { normalizeClientDisplayName } from "@/lib/clientDisplayName";
import { hasNamedExercise, isMealPlanReady } from "@/lib/programWizardGuards";

// ── Draft model ─────────────────────────────────────────────────────────
interface DraftExercise {
  name: string;
  sets: string;
  reps: string;
  notes: string;
  /** Set when the row is linked to a shared catalog exercise. */
  exerciseId?: string;
  /** Demo poster URL for the linked catalog exercise (preview thumbnail). */
  posterUrl?: string;
}
interface DraftWorkout {
  name: string;
  /** Coach's custom note for the whole workout, shown in-app before it starts. */
  note?: string;
  exercises: DraftExercise[];
}
interface DraftCardioSession {
  id: string;
  weekday: number;
  modality: string;
  duration_min: number;
  notes: string;
}
interface DraftCardioTarget {
  mode: "weekly_target";
  total_minutes: number;
  recommended_modality: string;
  recommended_session_minutes: number;
  min_session_minutes: number;
  max_session_minutes: number;
  allow_client_modality: boolean;
  notes: string;
}
interface DraftWeek {
  label: string;
  workouts: DraftWorkout[];
  cardio: DraftCardioSession[];
  cardioTarget?: DraftCardioTarget;
}
interface Draft {
  id: string | null;
  name: string;
  description: string;
  weeks: DraftWeek[];
  /** Program Agent V2 staged week — Publish approves+activates instead of assign-bulk. */
  programAgentVersion?: number;
  lifecycleProgramId?: string;
  weekRevisionId?: string;
  lockVersion?: number;
  requiresCoachReview?: boolean;
  reviewReasons?: string[];
  publishRequired?: boolean;
}

type Step = "start" | "build" | "review" | "done";
type ReviewSource = "choose" | "agent" | "scratch" | null;
type CreationMode = "fitfo" | "manual" | null;
type ProgramFlowSection = "setup" | "plan" | "review";

interface ManualSetup {
  name: string;
  weeks: number;
  daysPerWeek: number;
}

const emptyExercise = (): DraftExercise => ({ name: "", sets: "", reps: "", notes: "" });
const emptyManualSetup = (): ManualSetup => ({
  name: "New program",
  weeks: 1,
  daysPerWeek: 3,
});

/** Starter shell for coaches who want to write the program themselves. */
function blankManualDraft(
  name = "New program",
  weeks = 1,
  daysPerWeek = 3,
): Draft {
  const weekCount = Math.max(1, Math.round(weeks));
  const workoutCount = Math.max(1, Math.round(daysPerWeek));
  return {
    id: null,
    name,
    description: "",
    weeks: Array.from({ length: weekCount }, (_, weekIndex) => ({
      label: `Week ${weekIndex + 1}`,
      workouts: Array.from({ length: workoutCount }, (_, dayIndex) => ({
        name: `Day ${dayIndex + 1}`,
        note: "",
        exercises: [emptyExercise()],
      })),
      cardio: [],
    })),
  };
}

const CARDIO_WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function newCardioId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `cardio-${crypto.randomUUID()}`;
  }
  return `cardio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const panelCard =
  "rounded-lg border border-border-soft bg-surface";
const libraryTableScroll =
  "min-h-[28rem] max-h-[calc(100vh-13rem)] overflow-auto bg-surface sm:min-h-[32rem]";
const fieldInput =
  "rounded-[10px] border border-border-soft bg-bg px-3 py-2.5 text-sm text-text-primary outline-none transition focus:border-primary";
const primaryBtn =
  "inline-flex items-center gap-2 rounded-[14px] bg-primary px-6 py-3.5 text-[15px] font-bold text-black shadow-[0_8px_24px_rgba(255,90,20,0.25)] transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50";
const ghostBtn =
  "inline-flex items-center gap-2 rounded-[13px] border border-border-soft px-5 py-3 text-sm font-medium text-text-secondary transition hover:text-text-primary";

function clientPlanToAgentState(plan: ClientNutritionPlan): NutritionAgentStateChange {
  return {
    nutritionMarkdown: plan.nutrition_markdown ?? "",
    nutritionPlan: plan.nutrition_plan ?? null,
    nutritionSkeleton: plan.nutrition_skeleton ?? null,
    mealPlan: plan.meal_plan ?? null,
    mealPlanDirty: Boolean(plan.meal_plan_dirty ?? true),
    mealPlanFingerprint: plan.meal_plan_fingerprint ?? null,
  };
}

function planReviewToAgentState(detail: PlanReviewDetail): NutritionAgentStateChange {
  return {
    nutritionMarkdown: detail.nutrition_markdown ?? "",
    nutritionPlan: detail.nutrition_plan ?? null,
    nutritionSkeleton: detail.nutrition_skeleton ?? null,
    mealPlan: detail.meal_plan ?? null,
    mealPlanDirty: Boolean(detail.meal_plan_dirty ?? true),
    mealPlanFingerprint: detail.meal_plan_fingerprint ?? null,
  };
}

function stripEmDash(text: string): string {
  return text.replace(/\s*—\s*/g, " ").replace(/\s+/g, " ").trim();
}

function programToWeeks(p: CoachProgram | { weeks: ProgramWeek[] }): DraftWeek[] {
  return (p.weeks ?? [])
    .filter((w) => (w.workouts ?? []).length > 0 || (w.cardio ?? []).length > 0 || Boolean(w.cardio_target))
    .map((w, wi) => ({
    label: stripEmDash(w.label || `Week ${w.week ?? wi + 1}`),
    workouts: (w.workouts ?? []).map((d, di) => ({
      name: d.name || `Day ${d.day ?? di + 1}`,
      note: d.note ?? "",
      exercises: (d.exercises ?? []).map((e) => ({
        name: e.name ?? "",
        sets: e.sets ?? "",
        reps: e.reps ?? "",
        notes: e.notes ?? "",
        exerciseId: e.exercise_id ?? undefined,
        posterUrl: e.poster_url ?? undefined,
      })),
    })),
    cardio: (w.cardio ?? [])
      .filter((c) => c && typeof c.weekday === "number" && String(c.modality || "").trim())
      .map((c, ci) => ({
        id: String(c.id || `cardio-${c.weekday}-${ci}`),
        weekday: Math.max(0, Math.min(6, Number(c.weekday))),
        modality: String(c.modality || ""),
        duration_min: Math.max(5, Math.min(180, Number(c.duration_min) || 20)),
        notes: String(c.notes || ""),
      })),
    cardioTarget: w.cardio_target?.mode === "weekly_target"
      ? {
          mode: "weekly_target",
          total_minutes: Math.max(5, Number(w.cardio_target.total_minutes) || 150),
          recommended_modality: String(w.cardio_target.recommended_modality || ""),
          recommended_session_minutes: Math.max(5, Number(w.cardio_target.recommended_session_minutes) || 30),
          min_session_minutes: Math.max(0, Number(w.cardio_target.min_session_minutes) || 0),
          max_session_minutes: Math.max(0, Number(w.cardio_target.max_session_minutes) || 0),
          allow_client_modality: Boolean(w.cardio_target.allow_client_modality),
          notes: String(w.cardio_target.notes || ""),
        }
      : undefined,
  }));
}

function draftToWeeks(d: Draft): ProgramWeek[] {
  return d.weeks.map((w, wi) => ({
    week: wi + 1,
    label: w.label.trim() || `Week ${wi + 1}`,
    workouts: w.workouts.map((day, di) => ({
      day: di + 1,
      name: day.name.trim() || `Day ${di + 1}`,
      ...(day.note?.trim() ? { note: day.note.trim() } : {}),
      exercises: day.exercises
        .filter((e) => e.name.trim())
        .map((e) => ({
          name: e.name.trim(),
          sets: e.sets.trim(),
          reps: e.reps.trim(),
          notes: e.notes.trim(),
          ...(e.exerciseId ? { exercise_id: e.exerciseId } : {}),
          ...(e.posterUrl ? { poster_url: e.posterUrl } : {}),
        })),
    })),
    ...(w.cardio.length
      ? {
          cardio: w.cardio
            .filter((c) => c.modality.trim())
            .map((c) => ({
              id: c.id || newCardioId(),
              weekday: c.weekday,
              modality: c.modality.trim(),
              duration_min: Math.max(5, Math.min(180, c.duration_min || 20)),
              ...(c.notes.trim() ? { notes: c.notes.trim() } : {}),
            })),
        }
      : {}),
    ...(w.cardioTarget
      ? {
          cardio_target: {
            mode: "weekly_target" as const,
            total_minutes: Math.max(5, Math.min(1440, w.cardioTarget.total_minutes || 150)),
            ...(w.cardioTarget.recommended_modality.trim()
              ? { recommended_modality: w.cardioTarget.recommended_modality.trim() }
              : {}),
            recommended_session_minutes: Math.max(5, Math.min(180, w.cardioTarget.recommended_session_minutes || 30)),
            ...(w.cardioTarget.min_session_minutes > 0
              ? { min_session_minutes: Math.min(180, w.cardioTarget.min_session_minutes) }
              : {}),
            ...(w.cardioTarget.max_session_minutes > 0
              ? { max_session_minutes: Math.min(360, w.cardioTarget.max_session_minutes) }
              : {}),
            allow_client_modality: w.cardioTarget.allow_client_modality,
            ...(w.cardioTarget.notes.trim() ? { notes: w.cardioTarget.notes.trim() } : {}),
          },
        }
      : {}),
  }));
}

/** Relink free-text rows (e.g. "DB Press" + "Low incline") to catalog names/media. */
async function linkDraftExercisesToCatalog(draft: Draft): Promise<Draft> {
  try {
    const catalog = await loadExerciseCatalog();
    if (!catalog.length) return draft;
    return {
      ...draft,
      weeks: draft.weeks.map((week) => ({
        ...week,
        workouts: week.workouts.map((day) => ({
          ...day,
          exercises: day.exercises.map((ex) => {
            if (!ex.name.trim()) return ex;
            const found = matchCatalogExercise(catalog, ex.name, ex.notes);
            if (!found) return ex;
            if (ex.exerciseId === found.id) {
              return {
                ...ex,
                name: found.name,
                posterUrl: ex.posterUrl ?? found.poster_url ?? undefined,
              };
            }
            const notesHint = /incline|decline|\bflat\b/i.test(ex.notes || "");
            const nameLacksAngle = !/incline|decline/i.test(ex.name);
            // Relink unlinked rows, or rows whose notes carry angle cues the title lost.
            if (!ex.exerciseId || (notesHint && nameLacksAngle)) {
              return {
                ...ex,
                name: found.name,
                exerciseId: found.id,
                posterUrl: found.poster_url ?? undefined,
              };
            }
            return ex;
          }),
        })),
      })),
    };
  } catch {
    return draft;
  }
}

function countTotals(d: Draft) {
  let workouts = 0;
  let exercises = 0;
  for (const w of d.weeks) {
    workouts += w.workouts.length;
    for (const day of w.workouts) exercises += day.exercises.filter((e) => e.name.trim()).length;
  }
  return { weeks: d.weeks.length, workouts, exercises };
}

function loadExistingProgramDraft(
  deep: ClientDeepDive,
  client: CohortClient,
): Draft | null {
  const program = deep.program;
  if (!program?.id || !program.weeks?.length) {
    return null;
  }
  return {
    id: String(program.id),
    name: String(program.name || `${clientDisplayName(client)} program`),
    description: String(program.description ?? ""),
    weeks: programToWeeks({ weeks: program.weeks as unknown as ProgramWeek[] }),
  };
}

function coachProgramToDraft(program: CoachProgram): Draft {
  return {
    id: program.id,
    name: program.name || "Program",
    description: String(program.description ?? ""),
    weeks: programToWeeks(program),
  };
}

function findLibraryProgram(
  library: CoachProgramLibrary | null,
  programId: string,
): CoachProgram | null {
  if (!library) return null;
  for (const program of library.community) {
    if (program.id === programId) return program;
  }
  for (const section of library.clients) {
    for (const program of section.programs) {
      if (program.id === programId) return program;
    }
  }
  return null;
}

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ── Launch brief (the wizard questions) ───────────────────────────────────
interface Brief {
  goal: string;
  audience: string;
  experience: string;
  daysPerWeek: number;
  weeks: number;
  split: string;
  equipment: string;
  sessionLength: string;
  coachingStyle: string;
  extraNotes: string;
  instagram: string;
  tiktok: string;
  programName: string;
}

const emptyBrief = (): Brief => ({
  goal: "",
  audience: "",
  experience: "intermediate",
  daysPerWeek: 4,
  weeks: 6,
  split: "",
  equipment: "full_gym",
  sessionLength: "",
  coachingStyle: "",
  extraNotes: "",
  instagram: "",
  tiktok: "",
  programName: "",
});

function clientDisplayName(c: {
  preferred_name?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  username?: string | null;
}): string {
  return normalizeClientDisplayName(c);
}

function displayClientLabel(raw: string | null | undefined): string {
  return normalizeClientDisplayName({ name: raw });
}

function mapIntakeGoal(primary?: string | null): string {
  const g = (primary || "").toLowerCase();
  if (g.includes("muscle") || g.includes("hypertrophy") || g.includes("gain")) return "muscle_gain";
  if (g.includes("fat") || g.includes("loss") || g.includes("recomp") || g.includes("lean")) return "fat_loss";
  if (g.includes("strength") || g.includes("stronger")) return "strength";
  if (g.includes("athlete") || g.includes("sport") || g.includes("performance")) return "athlete";
  if (g.includes("beginner") || g.includes("foundation")) return "beginner";
  return "";
}

// Map the raw DB experience enum (e.g. `one_to_three_years`) onto the brief's
// beginner/intermediate/advanced options. Without this the raw enum was written
// straight into the brief and leaked downstream.
function mapIntakeExperience(level?: string | null): string {
  const key = (level || "").trim().toLowerCase();
  if (!key) return "";
  if (key.includes("advanced") || key === "three_plus_years") return "advanced";
  if (
    key.includes("intermediate") ||
    key === "one_to_three_years" ||
    key === "returning_after_layoff"
  ) {
    return "intermediate";
  }
  if (
    key.includes("beginner") ||
    key.includes("new") ||
    key === "zero_to_three_months" ||
    key === "three_to_twelve_months"
  ) {
    return "beginner";
  }
  return "";
}

function mapIntakeEquipment(equipment: unknown): string {
  const items = Array.isArray(equipment) ? equipment.map(String) : equipment ? [String(equipment)] : [];
  const joined = items.join(" ").toLowerCase();
  if (!joined || joined.includes("full") || joined.includes("commercial")) return "full_gym";
  if (joined.includes("bodyweight") && items.length === 1) return "bodyweight";
  if (joined.includes("dumbbell")) return "dumbbells";
  if (joined.includes("band") || joined.includes("minimal")) return "minimal";
  if (joined.includes("home")) return "home_gym";
  return "full_gym";
}

function mapSessionLength(minutes?: number | null): string {
  if (!minutes) return "";
  if (minutes <= 35) return "30 minutes";
  if (minutes <= 50) return "45 minutes";
  if (minutes <= 65) return "60 minutes";
  return "75+ minutes";
}

function buildAudienceFromDeepDive(d: ClientDeepDive, c: CohortClient): string {
  const intake = d.intake;
  const parts: string[] = [clientDisplayName(c)];
  if (intake?.primary_goal) {
    const goal =
      formatIntakeGoal(String(intake.primary_goal)) ??
      String(intake.primary_goal).replace(/[_-]+/g, " ");
    parts.push(`Primary goal: ${goal}`);
  }
  if (intake?.motivation) parts.push(intake.motivation);
  if (intake?.extra?.goal_detail) parts.push(String(intake.extra.goal_detail));
  if (intake?.injuries) parts.push(`Limitations: ${intake.injuries}`);
  const onboarding = d.mobile?.onboarding as { age?: number } | undefined;
  if (onboarding?.age) parts.push(`Age ${onboarding.age}`);
  return parts.join(". ");
}

function mapOnboardingSplit(trainingSplit?: string | null): string {
  const key = (trainingSplit || "").trim().toLowerCase();
  if (key === "ppl") return "push_pull_legs";
  if (key === "upper_lower") return "upper_lower";
  if (key === "bro_split" || key === "arnold_split") return "body_part";
  if (key === "full_body" || key === "five_three_one") return "full_body";
  return "";
}

function prefillBriefFromIntake(brief: Brief, d: ClientDeepDive): Brief {
  const intake = d.intake;
  if (!intake) return brief;
  const next = { ...brief };
  const mappedGoal = mapIntakeGoal(intake.primary_goal);
  if (mappedGoal) next.goal = mappedGoal;
  const mappedExperience = mapIntakeExperience(intake.experience_level);
  if (mappedExperience) next.experience = mappedExperience;
  if (intake.sessions_per_week) next.daysPerWeek = clampNum(intake.sessions_per_week, 1, 7);
  next.equipment = mapIntakeEquipment(
    intake.equipment ?? (d.mobile?.onboarding as { available_equipment?: unknown } | undefined)?.available_equipment,
  );
  if (intake.time_per_session) next.sessionLength = mapSessionLength(intake.time_per_session);
  const onboarding = d.mobile?.onboarding as { training_split?: string } | undefined;
  const mappedSplit = mapOnboardingSplit(onboarding?.training_split);
  if (mappedSplit) next.split = mappedSplit;
  const notes = [
    intake.extra?.extra_notes,
    intake.injuries ? `Injuries: ${intake.injuries}` : null,
  ].filter(Boolean);
  if (notes.length) next.extraNotes = notes.join("\n");
  return next;
}

interface Choice {
  value: string;
  label: string;
  hint?: string;
}

const GOALS: Choice[] = [
  { value: "muscle_gain", label: "Muscle gain", hint: "Hypertrophy & size" },
  { value: "fat_loss", label: "Fat loss", hint: "Lean out, keep muscle" },
  { value: "strength", label: "Strength", hint: "Get strong on the big lifts" },
  { value: "athlete", label: "Athletic performance", hint: "Power, speed, conditioning" },
  { value: "beginner", label: "Beginner foundations", hint: "Build the basics" },
  { value: "general", label: "General fitness", hint: "Look & feel better" },
];

const EXPERIENCE: Choice[] = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];

const SPLITS: Choice[] = [
  { value: "", label: "Let AI decide" },
  { value: "full_body", label: "Full body" },
  { value: "upper_lower", label: "Upper / Lower" },
  { value: "push_pull_legs", label: "Push / Pull / Legs" },
  { value: "body_part", label: "Body-part split" },
];

const EQUIPMENT: Choice[] = [
  { value: "full_gym", label: "Full gym" },
  { value: "dumbbells", label: "Dumbbells + bench" },
  { value: "home_gym", label: "Home gym" },
  { value: "minimal", label: "Minimal / bands" },
  { value: "bodyweight", label: "Bodyweight only" },
];

const SESSION_LENGTHS: Choice[] = [
  { value: "", label: "Flexible" },
  { value: "30 minutes", label: "~30 min" },
  { value: "45 minutes", label: "~45 min" },
  { value: "60 minutes", label: "~60 min" },
  { value: "75+ minutes", label: "75+ min" },
];

/** Map an AI-generated program (CoachProgram-shaped weeks) into an editor draft. */
function generatedToDraft(result: GeneratedProgram): Draft {
  const description = [result.description?.trim(), result.coach_notes?.trim()]
    .filter(Boolean)
    .join("\n\n");
  return {
    id: null,
    name: result.name,
    description,
    weeks: programToWeeks({ weeks: result.weeks }),
    programAgentVersion: result.program_agent_version,
    lifecycleProgramId: result.lifecycle_program_id,
    weekRevisionId: result.week_revision_id,
    lockVersion: result.lock_version,
    requiresCoachReview: result.requires_coach_review,
    reviewReasons: result.review_reasons,
    publishRequired: result.publish_required,
  };
}

export function ProgramsPanel({
  clients,
  initialClientId,
  initialReviewClientId = null,
  initialEditorTab = null,
  onInitialReviewHandled,
  onInitialClientHandled,
  onInitialEditorTabHandled,
  onPlanReviewResolved,
  onNutritionPlanCreated,
  onOpenClientMessage,
  onClientRemoved,
}: {
  clients: CohortClient[];
  initialClientId?: string | null;
  initialReviewClientId?: string | null;
  /** Open the build editor on this step after a deep-link (e.g. Assign cardio). */
  initialEditorTab?: "workout" | "cardio" | "nutrition" | null;
  onInitialReviewHandled?: () => void;
  onInitialClientHandled?: () => void;
  onInitialEditorTabHandled?: () => void;
  onPlanReviewResolved?: () => void;
  onNutritionPlanCreated?: () => void;
  /** Jump to the client's chat thread, optionally scrolling to a message. */
  onOpenClientMessage?: (clientId: string, messageId?: string) => void;
  /** Parent should drop the client from the shared roster UI. */
  onClientRemoved?: (clientId: string) => void;
}) {
  const [step, setStep] = useState<Step>("start");
  const [brief, setBrief] = useState<Brief>(emptyBrief);

  const [draft, setDraft] = useState<Draft>({ id: null, name: "", description: "", weeks: [] });
  const [activeWeek, setActiveWeek] = useState(0);
  const [genWarnings, setGenWarnings] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [bulkResult, setBulkResult] = useState<BulkAssignResult | null>(null);
  const [lastSaveMode, setLastSaveMode] = useState<"update" | "assign" | "library" | null>(
    null,
  );
  const [homeNotice, setHomeNotice] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [savingPhase, setSavingPhase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedClientId, setSelectedClientId] = useState<string | null>(initialClientId ?? null);
  const [programTarget, setProgramTarget] = useState<ProgramTarget>(
    initialClientId ? "client" : "community",
  );
  const [loadingClient, setLoadingClient] = useState(false);
  const lastLoadedClientRef = useRef<string | null>(null);

  const [library, setLibrary] = useState<CoachProgramLibrary | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [nutritionClient, setNutritionClient] = useState<{ id: string; name: string } | null>(null);
  const [reviews, setReviews] = useState<PlanReviewCard[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [regeneratingJobId, setRegeneratingJobId] = useState<string | null>(null);
  const [generatingFromIntake, setGeneratingFromIntake] = useState(false);
  const [reviewingJobId, setReviewingJobId] = useState<string | null>(null);
  const [openingReviewJobId, setOpeningReviewJobId] = useState<string | null>(null);
  const [reviewSource, setReviewSource] = useState<ReviewSource>(null);
  const [reviewClientName, setReviewClientName] = useState<string | null>(null);
  const [showScratch, setShowScratch] = useState(false);
  const [creationMode, setCreationMode] = useState<CreationMode>(null);
  const [manualSetup, setManualSetup] = useState<ManualSetup>(emptyManualSetup);
  const [clientDeep, setClientDeep] = useState<ClientDeepDive | null>(null);
  const [clientDeepLoading, setClientDeepLoading] = useState(false);
  const [programNotes, setProgramNotes] = useState<ProgramMessageNote[]>([]);
  const [programNotesLoading, setProgramNotesLoading] = useState(false);
  const [reviewProgramLogic, setReviewProgramLogic] = useState<PlanReviewDetail["program_logic"] | null>(null);
  const [reviewClientContext, setReviewClientContext] = useState<PlanReviewDetail["client_context"] | null>(null);
  const [nutritionMarkdown, setNutritionMarkdown] = useState("");
  const [nutritionDocument, setNutritionDocument] = useState<NutritionDocument | null>(null);
  const [nutritionPlan, setNutritionPlan] = useState<Record<string, unknown> | null>(null);
  const [nutritionSkeleton, setNutritionSkeleton] = useState<PlanReviewDetail["nutrition_skeleton"]>(null);
  const [mealPlan, setMealPlan] = useState<PlanReviewDetail["meal_plan"]>(null);
  const [mealPlanDirty, setMealPlanDirty] = useState(true);
  const [mealPlanFingerprint, setMealPlanFingerprint] = useState<string | null>(null);
  const nutritionMutationVersionRef = useRef(0);
  const [editorTab, setEditorTab] = useState<"workout" | "cardio" | "nutrition">("workout");
  const pendingEditorTabRef = useRef<"workout" | "cardio" | "nutrition" | null>(
    initialEditorTab ?? null,
  );

  useEffect(() => {
    if (initialEditorTab) {
      pendingEditorTabRef.current = initialEditorTab;
    }
  }, [initialEditorTab]);

  // After a deep-link opens the build editor, land on cardio/nutrition when asked.
  useEffect(() => {
    const pending = pendingEditorTabRef.current;
    if (!pending || pending === "workout") return;
    if (step !== "build") return;
    setEditorTab(pending);
    pendingEditorTabRef.current = null;
    onInitialEditorTabHandled?.();
  }, [step, onInitialEditorTabHandled]);

  const loadLibrary = async () => {
    setLibraryLoading(true);
    setLibraryError(null);
    try {
      const data = await fetchProgramLibrary();
      setLibrary(data);
    } catch (e) {
      setLibraryError(e instanceof Error ? e.message : "Couldn't load your programs.");
    } finally {
      setLibraryLoading(false);
    }
  };

  useEffect(() => {
    void loadLibrary();
  }, []);

  const loadReviews = async (opts?: { quiet?: boolean }) => {
    // Background polls must not flip reviewsLoading — that retriggers the
    // initial-review effect and keeps re-opening the editor.
    if (!opts?.quiet) setReviewsLoading(true);
    try {
      const data = await listPlanReviews();
      setReviews(data.reviews);
    } catch {
      // Non-fatal: queue stays empty if this request fails.
    } finally {
      if (!opts?.quiet) setReviewsLoading(false);
    }
  };

  useEffect(() => {
    void loadReviews();
    const id = window.setInterval(() => {
      void loadReviews({ quiet: true });
    }, 20_000);
    const onFocus = () => {
      void loadReviews({ quiet: true });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const communitySize = clients.length;
  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? null,
    [clients, selectedClientId],
  );

  // Program message notes are best-effort: never block or error the editor.
  const loadProgramNotes = async (clientId: string) => {
    setProgramNotesLoading(true);
    try {
      const result = await getClientProgramNotes(clientId);
      // Ignore if the coach switched clients while this was in flight.
      if (lastLoadedClientRef.current === clientId) {
        setProgramNotes(result.notes ?? []);
      }
    } catch {
      if (lastLoadedClientRef.current === clientId) setProgramNotes([]);
    } finally {
      if (lastLoadedClientRef.current === clientId) setProgramNotesLoading(false);
    }
  };

  const selectClient = async (
    client: CohortClient,
    opts?: { openEditor?: boolean },
  ) => {
    lastLoadedClientRef.current = client.id;
    setProgramTarget("client");
    setSelectedClientId(client.id);
    setLoadingClient(true);
    setProgramNotes([]);
    setError(null);
    void loadProgramNotes(client.id);
    try {
      const deep = await fetchClientDeepDive(client.id);
      // Ignore if the coach switched clients while this was in flight.
      if (lastLoadedClientRef.current !== client.id) return;
      setClientDeep(deep);
      setBrief((b) => prefillBriefFromIntake({ ...b, audience: buildAudienceFromDeepDive(deep, client) }, deep));
      const existingDraft = loadExistingProgramDraft(deep, client);
      // LaunchBriefStep only needs the client/brief prefilled. Deep-links from
      // "Build program" pass openEditor so coaches land in the editor even when
      // the client has no program yet (otherwise Plans home looks like a no-op).
      if (!opts?.openEditor) return;
      const name = clientDisplayName(client);
      setDraft(existingDraft ?? blankManualDraft(`${name} program`));
      setGenWarnings([]);
      setReviewingJobId(null);
      setReviewSource(null);
      setReviewClientName(name);
      clearNutritionEditorState();
      void loadClientNutritionForEditor(client.id, name);
      setActiveWeek(0);
      setEditorTab("workout");
      setStep("build");
      setShowScratch(true);
    } catch (e) {
      if (lastLoadedClientRef.current === client.id) {
        setError(e instanceof Error ? e.message : "Couldn't load client profile.");
      }
    } finally {
      if (lastLoadedClientRef.current === client.id) setLoadingClient(false);
    }
  };

  /** Attach a client to the open editor without replacing the program draft. */
  const attachClientToEditor = async (client: CohortClient) => {
    lastLoadedClientRef.current = client.id;
    setProgramTarget("client");
    setSelectedClientId(client.id);
    setLoadingClient(true);
    setError(null);
    void loadProgramNotes(client.id);
    try {
      const deep = await fetchClientDeepDive(client.id);
      if (lastLoadedClientRef.current !== client.id) return;
      setClientDeep(deep);
      const name = clientDisplayName(client);
      setReviewClientName(name);
      clearNutritionEditorState();
      void loadClientNutritionForEditor(client.id, name);
    } catch (e) {
      if (lastLoadedClientRef.current === client.id) {
        setError(e instanceof Error ? e.message : "Couldn't load client profile.");
      }
    } finally {
      if (lastLoadedClientRef.current === client.id) setLoadingClient(false);
    }
  };

  const selectCommunity = () => {
    lastLoadedClientRef.current = null;
    setProgramTarget("community");
    setSelectedClientId(null);
    setClientDeep(null);
    setProgramNotes([]);
    setError(null);
  };

  const handledInitialClientRef = useRef<string | null>(null);
  const autoSelectedSoleClientRef = useRef(false);

  useEffect(() => {
    const id = initialClientId?.trim();
    if (id) {
      if (handledInitialClientRef.current === id) return;
      const client = clients.find((c) => c.id === id);
      if (!client) return;
      handledInitialClientRef.current = id;
      // Clear the deep-link prop immediately so roster refreshes can't re-open.
      onInitialClientHandled?.();
      void selectClient(client);
      return;
    }
    handledInitialClientRef.current = null;
    // Prefill the sole-client target once for filters — never auto-open the
    // editor (that was re-opening Brief/Edit after every save).
    if (autoSelectedSoleClientRef.current) return;
    const autoId = clients.length === 1 ? clients[0]?.id : null;
    if (!autoId) return;
    autoSelectedSoleClientRef.current = true;
    lastLoadedClientRef.current = autoId;
    setProgramTarget("client");
    setSelectedClientId(autoId);
  }, [initialClientId, clients, onInitialClientHandled]);

  const mutate = (fn: (d: Draft) => void) => {
    setDraft((prev) => {
      const next: Draft = JSON.parse(JSON.stringify(prev));
      fn(next);
      return next;
    });
  };

  // Apply an AI-proposed program into the editor's local state. Nothing is saved
  // until the coach approves/publishes through the existing paths.
  const applyAiWeeks = (weeks: ProgramWeek[]) => {
    mutate((d) => {
      d.weeks = programToWeeks({ weeks });
    });
    setActiveWeek(0);
  };

  // Start a brand-new program by importing photos/PDF of an existing plan.
  const importFromPhotos = async (files: File[]) => {
    if (!files.length || importing) return;
    setImporting(true);
    setError(null);
    setGenWarnings([]);
    setReviewingJobId(null);
    setReviewSource(null);
    try {
      const result = await importProgramFromPhotos({ files });
      setDraft({
        id: null,
        name: "Imported Program",
        description: "",
        weeks: programToWeeks({ weeks: result.proposed_weeks }),
      });
      setGenWarnings(result.warnings ?? []);
      setActiveWeek(0);
      setShowScratch(true);
      setStep("build");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't import that plan. Try clearer photos.");
    } finally {
      setImporting(false);
    }
  };

  // Heart of the launch flow: turn the coach's brief into a structured program.
  const generate = async () => {
    if (generating) return;
    if (!brief.goal) {
      setError("Pick a goal so the AI knows what to build.");
      return;
    }
    if (communitySize > 0 && programTarget === "client" && !selectedClientId) {
      setError("Pick a client to build this program for.");
      return;
    }
    setGenerating(true);
    setError(null);
    setGenWarnings([]);
    setReviewingJobId(null);
    setReviewSource(null);
    try {
      const result = await generateProgram({
        goal: brief.goal,
        audience: brief.audience.trim() || undefined,
        experience_level: brief.experience || undefined,
        days_per_week: brief.daysPerWeek,
        weeks: brief.weeks,
        split: brief.split || undefined,
        equipment: brief.equipment || undefined,
        session_length: brief.sessionLength || undefined,
        coaching_style: brief.coachingStyle.trim() || undefined,
        extra_notes: brief.extraNotes.trim() || undefined,
        instagram_handle: brief.instagram.trim().replace(/^@+/, "") || undefined,
        tiktok_handle: brief.tiktok.trim().replace(/^@+/, "") || undefined,
        program_name: brief.programName.trim() || undefined,
        client_id: programTarget === "client" ? selectedClientId || undefined : undefined,
      });
      setDraft(generatedToDraft(result));
      setGenWarnings(result.warnings ?? []);
      setActiveWeek(0);
      setEditorTab("workout");
      if (programTarget === "client" && selectedClientId) {
        const matched = clients.find((c) => c.id === selectedClientId);
        const name = matched ? clientDisplayName(matched) : "Client";
        setReviewClientName(name);
        void loadClientNutritionForEditor(selectedClientId, name);
      }
      setStep("build");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't generate the program. Try again.");
    } finally {
      setGenerating(false);
    }
  };

  const openReview = async (
    jobId: string,
    options?: { chooseSource?: boolean },
  ): Promise<boolean> => {
    setError(null);
    if (options?.chooseSource) setOpeningReviewJobId(jobId);
    try {
      const detail = await fetchPlanReview(jobId);
      setReviewingJobId(jobId);
      setReviewClientName(detail.client_name?.trim() || null);
      if (detail.client_id) {
        lastLoadedClientRef.current = detail.client_id;
        autoSelectedSoleClientRef.current = true;
      }
      setReviewProgramLogic(detail.program_logic ?? null);
      setReviewClientContext(detail.client_context ?? null);
      setNutritionMarkdown(detail.nutrition_markdown ?? "");
      setNutritionPlan(detail.nutrition_plan ?? null);
      setNutritionSkeleton(detail.nutrition_skeleton ?? null);
      setMealPlan(detail.meal_plan ?? null);
      setMealPlanDirty(Boolean(detail.meal_plan_dirty ?? true));
      setMealPlanFingerprint(detail.meal_plan_fingerprint ?? null);
      setNutritionDocument(
        resolveNutritionDocument(
          null,
          detail.nutrition_markdown ?? "",
          detail.client_name || "Client",
          detail.nutrition_plan ?? null,
        ),
      );
      setEditorTab("workout");
      setShowScratch(false);
      setProgramTarget("client");
      setSelectedClientId(detail.client_id);
      const linked = await linkDraftExercisesToCatalog({
        id: detail.program.id,
        name: detail.program.name,
        description: detail.program.description ?? "",
        weeks: programToWeeks({ weeks: detail.program.weeks }),
      });
      setDraft(linked);
      setReviewSource(options?.chooseSource ? "choose" : "agent");
      setGenWarnings([]);
      setActiveWeek(0);
      setStep(options?.chooseSource ? "start" : "build");
      setShowScratch(Boolean(options?.chooseSource));
      // Load the client's intake/onboarding context for the editor side panel.
      setClientDeep(null);
      if (detail.client_id) {
        setClientDeepLoading(true);
        fetchClientDeepDive(detail.client_id)
          .then((deep) => setClientDeep(deep))
          .catch(() => setClientDeep(null))
          .finally(() => setClientDeepLoading(false));
      }
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't open the plan.");
      return false;
    } finally {
      if (options?.chooseSource) setOpeningReviewJobId(null);
    }
  };

  const useAgentReviewDraft = () => {
    setReviewSource("agent");
    setShowScratch(false);
    setEditorTab("workout");
    setActiveWeek(0);
    setError(null);
    setStep("build");
  };

  const useScratchReviewDraft = () => {
    const name = reviewClientName?.trim() || "Client";
    const scratch = blankManualDraft(`${name} workout plan`);
    setDraft({ ...scratch, id: draft.id });
    setReviewProgramLogic(null);
    setReviewSource("scratch");
    setShowScratch(false);
    setEditorTab("workout");
    setActiveWeek(0);
    setGenWarnings([]);
    setError(null);
    setStep("build");
  };

  const returnToReviewSource = async () => {
    if (!reviewingJobId) return;
    if (
      !window.confirm(
        "Choose a different starting point? Your unsaved workout edits will be discarded.",
      )
    ) {
      return;
    }
    await openReview(reviewingJobId, { chooseSource: true });
  };

  const applyNutritionEditorState = (
    next: {
      nutrition_markdown?: string | null;
      nutrition_plan?: Record<string, unknown> | null;
      nutrition_skeleton?: PlanReviewDetail["nutrition_skeleton"];
      meal_plan?: PlanReviewDetail["meal_plan"];
      meal_plan_dirty?: boolean | null;
      meal_plan_fingerprint?: string | null;
    },
    clientName: string,
  ) => {
    setNutritionMarkdown(next.nutrition_markdown ?? "");
    setNutritionPlan(next.nutrition_plan ?? null);
    setNutritionSkeleton(next.nutrition_skeleton ?? null);
    setMealPlan(next.meal_plan ?? null);
    setMealPlanDirty(Boolean(next.meal_plan_dirty ?? true));
    setMealPlanFingerprint(next.meal_plan_fingerprint ?? null);
    setNutritionDocument(
      resolveNutritionDocument(
        null,
        next.nutrition_markdown ?? "",
        clientName,
        next.nutrition_plan ?? null,
      ),
    );
  };

  const clearNutritionEditorState = () => {
    setNutritionMarkdown("");
    setNutritionPlan(null);
    setNutritionSkeleton(null);
    setMealPlan(null);
    setMealPlanDirty(true);
    setMealPlanFingerprint(null);
    setNutritionDocument(null);
  };

  /** Leave the editor and show the Plans list — never auto-reopen Edit. */
  const returnToPlansHome = () => {
    setShowScratch(false);
    setCreationMode(null);
    setManualSetup(emptyManualSetup());
    setReviewingJobId(null);
    setReviewSource(null);
    clearNutritionEditorState();
    setEditorTab("workout");
    setBrief(emptyBrief());
    setDraft({ id: null, name: "", description: "", weeks: [] });
    setGenWarnings([]);
    setBulkResult(null);
    setLastSaveMode(null);
    setStep("start");
    setError(null);
    setClientDeep(null);
    setProgramNotes([]);
    setReviewClientName(null);
    setReviewProgramLogic(null);
    setReviewClientContext(null);
    // Block the sole-client effect from calling selectClient → build again.
    autoSelectedSoleClientRef.current = true;
    if (clients.length === 1) {
      const soleId = clients[0].id;
      setProgramTarget("client");
      setSelectedClientId(soleId);
      lastLoadedClientRef.current = soleId;
    } else {
      setProgramTarget("community");
      setSelectedClientId(null);
      lastLoadedClientRef.current = null;
    }
  };

  const resetFlow = () => {
    setHomeNotice(null);
    returnToPlansHome();
  };

  const refreshPlanReviewNutrition = async () => {
    if (!reviewingJobId) return;
    const requestVersion = nutritionMutationVersionRef.current;
    try {
      const detail = await fetchPlanReview(reviewingJobId);
      if (requestVersion !== nutritionMutationVersionRef.current) return;
      applyNutritionEditorState(detail, detail.client_name || reviewClientName || "Client");
    } catch {
      // Keep existing nutrition state if a quiet poll fails.
    }
  };

  const loadClientNutritionForEditor = async (clientId: string, clientName: string) => {
    const requestVersion = nutritionMutationVersionRef.current;
    try {
      const res = await fetchClientNutritionPlan(clientId);
      if (requestVersion !== nutritionMutationVersionRef.current) return;
      applyNutritionEditorState(res.plan, clientName);
    } catch {
      // Editor still works without a loaded nutrition plan.
    }
  };

  const persistNutritionMacro = async (
    edit: NutritionMacroEdit,
  ): Promise<NutritionAgentStateChange> => {
    nutritionMutationVersionRef.current += 1;
    try {
      let next: NutritionAgentStateChange;
      if (reviewingJobId) {
        const detail = await savePlanReview(reviewingJobId, {
          nutrition_plan: edit.nutritionPlan,
        });
        next = planReviewToAgentState(detail);
      } else {
        if (!selectedClientId) throw new Error("Choose a client before editing nutrition targets.");
        const patch: Parameters<typeof updateClientNutritionPlan>[1] = {
          [edit.key]: edit.value,
        };
        const { plan } = await updateClientNutritionPlan(selectedClientId, patch);
        next = clientPlanToAgentState(plan);
      }
      nutritionMutationVersionRef.current += 1;
      return next;
    } catch (error) {
      nutritionMutationVersionRef.current += 1;
      throw error;
    }
  };

  useEffect(() => {
    if (!mealPlanDirty) return;
    if (reviewingJobId) {
      const id = window.setInterval(() => {
        void refreshPlanReviewNutrition();
      }, 3000);
      return () => window.clearInterval(id);
    }
    if (!selectedClientId) return;
    const clientId = selectedClientId;
    const matched = clients.find((c) => c.id === clientId);
    const clientName =
      reviewClientName || (matched ? clientDisplayName(matched) : "Client");
    const id = window.setInterval(() => {
      void loadClientNutritionForEditor(clientId, clientName);
    }, 3000);
    return () => window.clearInterval(id);
  }, [reviewingJobId, mealPlanDirty, selectedClientId, reviewClientName, clients]);

  const approveReview = async () => {
    if (!reviewingJobId || saving) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      setStep("build");
      setEditorTab("workout");
      return;
    }
    if (!isMealPlanReady(mealPlanDirty, mealPlan?.days?.length ?? 0)) {
      setError("Finish the nutrition step first — wait for suggested meals to finish generating.");
      setEditorTab("nutrition");
      setStep("build");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      setSavingPhase("Saving draft…");
      await savePlanReview(reviewingJobId, {
        name: draft.name.trim(),
        description: draft.description.trim(),
        weeks: draftToWeeks(draft),
        nutrition_markdown: nutritionMarkdown.trim() || undefined,
        nutrition_plan: nutritionPlan ?? undefined,
        nutrition_skeleton: nutritionSkeleton ?? undefined,
        meal_plan: mealPlan ?? undefined,
        meal_plan_fingerprint: mealPlanFingerprint ?? undefined,
      });
      setSavingPhase("Sending Week 1 + nutrition to client…");
      await approvePlanReview(reviewingJobId);
      onPlanReviewResolved?.();
      setBulkResult(null);
      setLastSaveMode("assign");
      setStep("done");
      setReviewingJobId(null);
      setReviewSource(null);
      setReviewClientName(null);
      setEditorTab("workout");
      void loadReviews();
      void loadLibrary();
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Couldn't approve the plan.";
      if (/meal_plan_required_before_send/i.test(raw)) {
        setError("Meals aren't ready yet. Stay on Nutrition until recipes finish, then send.");
        setEditorTab("nutrition");
        setStep("build");
      } else if (/not pending review/i.test(raw)) {
        setError("This plan was already sent or left review. Refresh the queue and open it again if needed.");
        setReviewingJobId(null);
        setReviewSource(null);
        setEditorTab("workout");
        void loadReviews();
      } else {
        setError(raw);
      }
    } finally {
      setSaving(false);
      setSavingPhase(null);
    }
  };

  const regenerateReview = async (jobId: string) => {
    if (regeneratingJobId) return;
    setError(null);
    setRegeneratingJobId(jobId);
    // Let React paint the busy UI before the (often long) network call.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    const startedAt = Date.now();
    try {
      await regeneratePlanReview(jobId);
      void loadReviews();
      if (reviewingJobId === jobId) {
        await openReview(jobId);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't regenerate the plan.");
    } finally {
      const elapsed = Date.now() - startedAt;
      const minVisibleMs = 900;
      if (elapsed < minVisibleMs) {
        await new Promise((resolve) => setTimeout(resolve, minVisibleMs - elapsed));
      }
      setRegeneratingJobId(null);
    }
  };

  const generateProgramFromClientData = async () => {
    if (!selectedClientId || generatingFromIntake || regeneratingJobId) return;
    setError(null);
    try {
      if (reviewingJobId) {
        await regenerateReview(reviewingJobId);
        return;
      }
      setGeneratingFromIntake(true);
      const res = await generateClientProgramFromIntake(selectedClientId);
      void loadReviews();
      if (res.job_id) {
        await openReview(res.job_id);
      }
      setHomeNotice("Program draft generated from the client's survey — review and send when ready.");
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Couldn't generate the program.";
      if (/intake_required/i.test(raw)) {
        setError("This client hasn't completed the coaching survey yet.");
      } else {
        setError(raw);
      }
    } finally {
      setGeneratingFromIntake(false);
    }
  };

  const dismissReview = async (jobId: string) => {
    if (!window.confirm("Delete this plan from the review queue?")) {
      return;
    }
    setError(null);
    try {
      await dismissPlanReview(jobId);
      onPlanReviewResolved?.();
      if (reviewingJobId === jobId) {
        resetFlow();
      }
      void loadReviews();
      void loadLibrary();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete the plan.");
    }
  };

  const openLibraryProgram = async (programId: string) => {
    const program = findLibraryProgram(library, programId);
    if (!program) {
      setError("Couldn't find that program. Refresh and try again.");
      return;
    }
    if (!program.weeks?.length) {
      setError("This program has no workouts to edit yet.");
      return;
    }

    setError(null);
    setReviewingJobId(null);
    setReviewSource(null);
    setReviewClientName(null);
    setReviewProgramLogic(null);
    setReviewClientContext(null);
    clearNutritionEditorState();
    setGenWarnings([]);
    setBulkResult(null);
    setLastSaveMode(null);
    setEditorTab("workout");
    setActiveWeek(0);
    setDraft(coachProgramToDraft(program));
    setShowScratch(true);
    setStep("build");

    const clientId = program.client_id ? String(program.client_id) : null;
    if (clientId) {
      setProgramTarget("client");
      setSelectedClientId(clientId);
      lastLoadedClientRef.current = clientId;
      setLoadingClient(true);
      setProgramNotes([]);
      void loadProgramNotes(clientId);
      const section = library?.clients.find((row) => row.client_id === clientId);
      const clientName = section?.client_name?.trim() || "Client";
      setReviewClientName(clientName);
      void loadClientNutritionForEditor(clientId, clientName);
      try {
        const deep = await fetchClientDeepDive(clientId);
        if (lastLoadedClientRef.current === clientId) {
          setClientDeep(deep);
        }
      } catch {
        // Editor still works without deep-dive context.
      } finally {
        if (lastLoadedClientRef.current === clientId) setLoadingClient(false);
      }
    } else {
      lastLoadedClientRef.current = null;
      setProgramTarget("community");
      setSelectedClientId(null);
      setClientDeep(null);
      setProgramNotes([]);
    }
  };

  const openReviewRef = useRef(openReview);
  openReviewRef.current = openReview;
  const openLibraryProgramRef = useRef(openLibraryProgram);
  openLibraryProgramRef.current = openLibraryProgram;
  const selectClientRef = useRef(selectClient);
  selectClientRef.current = selectClient;
  const handledInitialReviewRef = useRef<string | null>(null);

  useEffect(() => {
    const clientId = initialReviewClientId?.trim();
    if (!clientId) {
      handledInitialReviewRef.current = null;
      return;
    }
    if (handledInitialReviewRef.current === clientId) {
      return;
    }
    if (reviewsLoading || libraryLoading) {
      return;
    }

    const review = reviews.find((row) => row.client_id === clientId);
    if (review) {
      // Mark + clear before the async open so roster/review refreshes can't
      // re-enter and slam the editor open again.
      handledInitialReviewRef.current = clientId;
      onInitialReviewHandled?.();
      void openReviewRef.current(review.job_id, { chooseSource: true });
      return;
    }
    // No pending review — open their latest saved program so Update program
    // still lands in the editor instead of a dead-end Plans home screen.
    const section = library?.clients.find((row) => row.client_id === clientId);
    const programId = section?.programs?.[0]?.id;
    if (programId) {
      handledInitialReviewRef.current = clientId;
      onInitialReviewHandled?.();
      void openLibraryProgramRef.current(programId);
      return;
    }
    const client = clients.find((c) => c.id === clientId);
    if (!client) {
      // Roster may still be loading the full list — wait rather than clearing
      // the deep-link and stranding the coach on Plans home.
      return;
    }
    handledInitialReviewRef.current = clientId;
    onInitialReviewHandled?.();
    void selectClientRef.current(client, { openEditor: true });
  }, [
    clients,
    initialReviewClientId,
    library,
    libraryLoading,
    onInitialReviewHandled,
    reviews,
    reviewsLoading,
  ]);

  const deleteProgram = async (programId: string, programName: string) => {
    if (!window.confirm(`Delete "${programName}"? This cannot be undone.`)) {
      return;
    }
    setError(null);
    try {
      await deleteCoachProgram(programId);
      void loadLibrary();
      void loadReviews();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete the program.");
    }
  };

  const removeClient = async (clientId: string, clientName: string) => {
    if (
      !window.confirm(
        `Remove ${clientName} from your roster? Their programs will be deleted and they will lose coaching access.`,
      )
    ) {
      return;
    }
    setError(null);
    try {
      await removeCoachClient(clientId);
      void loadLibrary();
      void loadReviews();
      onClientRemoved?.(clientId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't remove the client.");
    }
  };

  const saveExistingProgram = async () => {
    if (saving || !draft.id) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      setStep("build");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const savedName = draft.name.trim();
      const savedClient = selectedClient ? clientDisplayName(selectedClient) : null;
      await updateProgram(draft.id, {
        name: savedName,
        description: draft.description.trim(),
        weeks: draftToWeeks(draft),
        status: "active",
      });
      setBulkResult(null);
      setLastSaveMode("update");
      // Back to Plans home — do not bounce through Done→selectClient→Edit.
      returnToPlansHome();
      setHomeNotice(
        savedClient
          ? `“${savedName}” updated for ${savedClient}.`
          : `“${savedName}” has been updated.`,
      );
      void loadLibrary();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the program.");
    } finally {
      setSaving(false);
    }
  };

  // Approve the reviewed draft. With a roster, broadcast it to the community;
  // with zero clients (the from-scratch creator), save it to the library so it's
  // ready to launch (presale / invite wiring comes next).
  const publish = async () => {
    if (saving) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      setStep("build");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Program Agent V2: Publish is the explicit approve+activate switch off legacy.
      if (
        draft.programAgentVersion === 2 &&
        draft.lifecycleProgramId &&
        draft.weekRevisionId &&
        draft.lockVersion != null &&
        selectedClientId
      ) {
        await publishProgramAgentV2({
          clientId: selectedClientId,
          lifecycleProgramId: draft.lifecycleProgramId,
          weekRevisionId: draft.weekRevisionId,
          expectedProgramLockVersion: draft.lockVersion,
          acknowledgedReviewCodes: draft.reviewReasons ?? [],
        });
        setBulkResult(null);
        setLastSaveMode("assign");
        setStep("done");
        void loadLibrary();
        return;
      }
      const weeks = draftToWeeks(draft);
      if (draft.id) {
        await updateProgram(draft.id, {
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          status: "active",
        });
        setBulkResult(null);
        setLastSaveMode("update");
      } else if (selectedClientId) {
        const res = await assignTemplateBulk({
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          client_ids: [selectedClientId],
        });
        setBulkResult(res);
        setLastSaveMode("assign");
      } else if (communitySize > 0) {
        const res = await assignTemplateBulk({
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
        });
        setBulkResult(res);
        setLastSaveMode("assign");
      } else {
        const created = await createProgram({
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          is_template: true,
        });
        setDraft((d) => ({ ...d, id: created.id }));
        setBulkResult(null);
        setLastSaveMode("library");
      }
      setStep("done");
      void loadLibrary();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to publish.");
    } finally {
      setSaving(false);
    }
  };

  const publishLabel =
    draft.programAgentVersion === 2 && draft.publishRequired
      ? selectedClient
        ? `Publish & switch ${clientDisplayName(selectedClient)} to this program`
        : "Publish & use this program"
      : draft.id
        ? selectedClient
          ? `Save changes for ${clientDisplayName(selectedClient)}`
          : "Save changes"
        : programTarget === "client" && selectedClient && communitySize > 0
          ? `Approve & send to ${clientDisplayName(selectedClient)}`
          : communitySize > 0
            ? `Approve & send to all ${communitySize}`
            : "Approve & save";

  const totals = useMemo(() => countTotals(draft), [draft]);

  const editorNutritionStatus = useMemo(() => {
    if (!selectedClientId || !library) return null;
    const section = library.clients.find((row) => row.client_id === selectedClientId);
    return section?.nutrition ?? EMPTY_NUTRITION_STATUS;
  }, [library, selectedClientId]);

  const flowSection: ProgramFlowSection | null =
    step === "review"
      ? "review"
      : step === "build"
        ? "plan"
        : step === "start" && (showScratch || reviewSource === "choose")
          ? "setup"
          : null;
  const flowHasNutrition = Boolean(reviewingJobId || selectedClientId);
  const showFlowClientContext =
    step !== "build" &&
    flowSection !== null &&
    (clientDeepLoading || Boolean(clientDeep) || Boolean(reviewClientContext));

  return (
    <div className="w-full space-y-4">
      {flowSection ? (
        <ProgramFlowProgress active={flowSection} />
      ) : null}

      {showFlowClientContext ? (
        <ClientContextPanel
          deep={clientDeep}
          review={reviewClientContext}
          loading={clientDeepLoading}
          showPhotos
          className="rounded-2xl border border-border-soft bg-surface p-4 sm:p-5"
        />
      ) : null}

      {homeNotice && step === "start" && !showScratch ? (
        <div className="flex items-center justify-between gap-3 rounded-[14px] border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary">
          <span>{homeNotice}</span>
          <button
            type="button"
            onClick={() => setHomeNotice(null)}
            className="shrink-0 text-primary/70 transition hover:text-primary"
            aria-label="Dismiss"
          >
            <X size={16} />
          </button>
        </div>
      ) : null}

      {error ? (
        <div
          id="program-flow-error"
          className="scroll-mt-20 flex items-center gap-3 rounded-[14px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
        >
          <span className="shrink-0 text-red-400">!</span>
          {error}
        </div>
      ) : null}

      {step === "start" && reviewSource === "choose" && reviewingJobId ? (
        <ReviewSourceStep
          clientName={reviewClientName || "Client"}
          programName={draft.name}
          onBack={returnToPlansHome}
          onUseAgent={useAgentReviewDraft}
          onStartScratch={useScratchReviewDraft}
        />
      ) : step === "start" && !showScratch ? (
        nutritionClient ? (
          <NutritionEditorStep
            clientId={nutritionClient.id}
            clientName={nutritionClient.name}
            onBack={() => setNutritionClient(null)}
            onUpdated={() => void loadLibrary()}
            onNutritionPlanCreated={onNutritionPlanCreated}
          />
        ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3 px-0.5">
            <div className="min-w-0">
              <h2 className="text-[17px] font-semibold tracking-[-0.2px] text-text-primary">
                Coaching plans
              </h2>
              <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-text-muted">
                Workout + nutrition for each client. Templates live under
                Community.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              <input
                ref={importInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/heic,application/pdf"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = "";
                  if (files.length) void importFromPhotos(files);
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                disabled={importing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-surface px-3 py-2 text-[12.5px] font-semibold text-text-primary transition hover:border-primary/40 disabled:opacity-50"
              >
                {importing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <ImagePlus size={14} />
                )}
                {importing ? "Importing…" : "Import"}
              </button>
              <button
                type="button"
                onClick={() => {
                  resetFlow();
                  setCreationMode("fitfo");
                  setShowScratch(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-surface px-3 py-2 text-[12.5px] font-semibold text-text-primary transition hover:border-primary/40"
              >
                Draft with FitFo
              </button>
              <button
                type="button"
                onClick={() => {
                  resetFlow();
                  setCreationMode("manual");
                  setManualSetup(emptyManualSetup());
                  setShowScratch(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-[12.5px] font-bold text-black transition hover:bg-primary-bright"
              >
                <Plus size={14} strokeWidth={2.5} />
                Build
              </button>
            </div>
          </div>

          <PlanReviewQueue
            reviews={reviews}
            loading={reviewsLoading}
            regeneratingJobId={regeneratingJobId}
            openingJobId={openingReviewJobId}
            onReview={(jobId) => void openReview(jobId, { chooseSource: true })}
            onRegenerate={(jobId) => void regenerateReview(jobId)}
            onDismiss={(jobId) => void dismissReview(jobId)}
          />

          <CoachingPlansLibrary
            error={libraryError}
            library={library}
            loading={libraryLoading}
            onRetry={() => void loadLibrary()}
            onOpenProgram={(programId) => void openLibraryProgram(programId)}
            onOpenNutrition={(clientId, clientName) =>
              setNutritionClient({ id: clientId, name: clientName })
            }
            onDeleteProgram={(programId, programName) => void deleteProgram(programId, programName)}
            onRemoveClient={(clientId, clientName) => void removeClient(clientId, clientName)}
          />
        </div>
        )
      ) : step === "start" && creationMode === "manual" ? (
        <ManualSetupStep
          setup={manualSetup}
          setSetup={setManualSetup}
          clients={clients}
          selectedClientId={selectedClientId}
          programTarget={programTarget}
          loadingClient={loadingClient}
          onBack={returnToPlansHome}
          onSelectCommunity={selectCommunity}
          onFocusClientTarget={() => setProgramTarget("client")}
          onSelectClient={(client) => {
            setManualSetup((current) => ({
              ...current,
              name:
                !current.name.trim() || current.name === "New program"
                  ? `${clientDisplayName(client)} program`
                  : current.name,
            }));
            void selectClient(client);
          }}
          onContinue={() => {
            const name = manualSetup.name.trim();
            if (!name) {
              setError("Give the program a name.");
              return;
            }
            if (clients.length > 0 && programTarget === "client" && !selectedClientId) {
              setError("Choose the client this program is for.");
              return;
            }
            setDraft(
              blankManualDraft(
                name,
                manualSetup.weeks,
                manualSetup.daysPerWeek,
              ),
            );
            setGenWarnings([]);
            setReviewingJobId(null);
            setReviewSource(null);
            setActiveWeek(0);
            setEditorTab("workout");
            setError(null);
            if (programTarget === "client" && selectedClientId) {
              const client = clients.find((item) => item.id === selectedClientId);
              const clientName = client ? clientDisplayName(client) : "Client";
              setReviewClientName(clientName);
              clearNutritionEditorState();
              void loadClientNutritionForEditor(selectedClientId, clientName);
            } else {
              setReviewClientName(null);
              clearNutritionEditorState();
            }
            setStep("build");
          }}
        />
      ) : step === "start" ? (
        <LaunchBriefStep
          brief={brief}
          setBrief={setBrief}
          generating={generating}
          communitySize={communitySize}
          clients={clients}
          selectedClientId={selectedClientId}
          programTarget={programTarget}
          loadingClient={loadingClient}
          onSelectClient={(c) => void selectClient(c)}
          onSelectCommunity={selectCommunity}
          onFocusClientTarget={() => setProgramTarget("client")}
          onGenerate={() => void generate()}
        />
      ) : step === "build" ? (
        <BuildStep
          draft={draft}
          activeWeek={activeWeek}
          setActiveWeek={setActiveWeek}
          mutate={mutate}
          warnings={genWarnings}
          clientDeep={clientDeep}
          clientDeepLoading={clientDeepLoading}
          programNotes={programNotes}
          programNotesLoading={programNotesLoading}
          onOpenMessage={
            selectedClientId && onOpenClientMessage
              ? (messageId) => onOpenClientMessage(selectedClientId, messageId)
              : undefined
          }
          reviewingJobId={reviewingJobId}
          reviewSource={reviewSource}
          reviewProgramLogic={reviewProgramLogic}
          reviewClientContext={reviewClientContext}
          selectedClientId={selectedClientId}
          clients={clients}
          onAttachClient={(c) => void attachClientToEditor(c)}
          nutritionStatus={editorNutritionStatus}
          onOpenNutrition={
            reviewingJobId || selectedClientId
              ? () => setEditorTab("nutrition")
              : undefined
          }
          onApplyAiWeeks={applyAiWeeks}
          onBack={() => {
            setHomeNotice(null);
            if (reviewingJobId && reviewSource) {
              void returnToReviewSource();
              return;
            }
            if (creationMode) {
              setEditorTab("workout");
              setStep("start");
              return;
            }
            returnToPlansHome();
          }}
          onSaveExisting={
            // AI plan reviews must go through approveReview (not update_program),
            // otherwise the program activates but the Pending Review job stays open.
            reviewingJobId || !draft.id ? undefined : () => void saveExistingProgram()
          }
          onGenerateFromIntake={
            selectedClientId && step === "build" && reviewSource !== "scratch"
              ? () => void generateProgramFromClientData()
              : undefined
          }
          generatingFromIntake={generatingFromIntake || regeneratingJobId != null}
          saving={saving}
          editorTab={editorTab}
          onEditorTabChange={setEditorTab}
          showNutritionTab={Boolean(reviewingJobId || selectedClientId)}
          nutritionMarkdown={nutritionMarkdown}
          nutritionDocument={nutritionDocument}
          nutritionPlan={nutritionPlan}
          nutritionSkeleton={nutritionSkeleton}
          mealPlan={mealPlan}
          mealPlanDirty={mealPlanDirty}
          mealPlanFingerprint={mealPlanFingerprint}
          nutritionClientName={
            reviewClientName ||
            (selectedClient ? clientDisplayName(selectedClient) : "Client")
          }
          onNutritionStateChange={(next) => {
            nutritionMutationVersionRef.current += 1;
            setNutritionMarkdown(next.nutritionMarkdown);
            setNutritionPlan(next.nutritionPlan);
            setNutritionSkeleton(next.nutritionSkeleton);
            setMealPlan(next.mealPlan);
            setMealPlanDirty(next.mealPlanDirty);
            if (next.mealPlanFingerprint !== undefined) {
              setMealPlanFingerprint(next.mealPlanFingerprint ?? null);
            }
            setNutritionDocument(
              resolveNutritionDocument(
                null,
                next.nutritionMarkdown,
                reviewClientName ||
                  (selectedClient ? clientDisplayName(selectedClient) : "Client"),
                next.nutritionPlan,
              ),
            );
          }}
          onNutritionMacroPersist={persistNutritionMacro}
          onNutritionMarkdownChange={(value) => {
            setNutritionMarkdown(value);
            setNutritionDocument(
              resolveNutritionDocument(
                null,
                value,
                reviewClientName ||
                  (selectedClient ? clientDisplayName(selectedClient) : "Client"),
                nutritionPlan,
              ),
            );
          }}
          onPollNutritionRefresh={() => {
            if (reviewingJobId) {
              void refreshPlanReviewNutrition();
              return;
            }
            if (!selectedClientId) return;
            const name =
              reviewClientName ||
              (selectedClient ? clientDisplayName(selectedClient) : "Client");
            void loadClientNutritionForEditor(selectedClientId, name);
          }}
          onReview={() => {
            if (!draft.name.trim()) {
              setError("Give the program a name.");
              window.requestAnimationFrame(() =>
                document
                  .getElementById("program-flow-error")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" }),
              );
              return;
            }
            if (!hasNamedExercise(draft.weeks)) {
              setError("Add at least one exercise before reviewing this plan.");
              setEditorTab("workout");
              window.requestAnimationFrame(() =>
                document
                  .getElementById("program-flow-error")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" }),
              );
              return;
            }
            setError(null);
            setStep("review");
          }}
        />
      ) : step === "review" ? (
        <ReviewStep
          draft={draft}
          totals={totals}
          saving={saving}
          savingPhase={savingPhase}
          warnings={genWarnings}
          nutritionPlan={flowHasNutrition ? nutritionPlan : null}
          mealPlan={flowHasNutrition ? mealPlan : null}
          mealPlanDirty={flowHasNutrition ? mealPlanDirty : false}
          publishDisabled={
            Boolean(reviewingJobId) &&
            !isMealPlanReady(mealPlanDirty, mealPlan?.days?.length ?? 0)
          }
          publishLabel={
            reviewingJobId
              ? `Send Week 1 to ${selectedClient ? clientDisplayName(selectedClient) : "client"}`
              : publishLabel
          }
          onBack={() => {
            setEditorTab(flowHasNutrition ? "nutrition" : "cardio");
            setStep("build");
          }}
          onPublish={() => (reviewingJobId ? void approveReview() : void publish())}
        />
      ) : (
        <DoneStep
          communitySize={communitySize}
          clientName={selectedClient ? clientDisplayName(selectedClient) : null}
          name={draft.name}
          bulkResult={bulkResult}
          saveMode={lastSaveMode}
          onDone={resetFlow}
        />
      )}

    </div>
  );
}

function PlanReviewQueue({
  reviews,
  loading,
  regeneratingJobId,
  openingJobId,
  onReview,
  onRegenerate,
  onDismiss,
}: {
  reviews: PlanReviewCard[];
  loading: boolean;
  regeneratingJobId: string | null;
  openingJobId: string | null;
  onReview: (jobId: string) => void;
  onRegenerate: (jobId: string) => void;
  onDismiss: (jobId: string) => void;
}) {
  if (!loading && reviews.length === 0) return null;

  return (
    <section className="overflow-hidden rounded-2xl border border-primary/35 bg-primary/[0.06] shadow-[0_0_0_1px_rgba(255,90,20,0.08)]">
      <div className="border-b border-primary/20 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-black">
            Do this first
          </span>
          <h2 className="text-[15px] font-semibold text-text-primary">Needs review</h2>
          {!loading ? (
            <span className="rounded-md bg-primary/20 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-primary">
              {reviews.length}
            </span>
          ) : null}
        </div>
        <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-text-secondary">
          Open each plan, edit Week 1, then hit{" "}
          <span className="font-semibold text-text-primary">Review & send</span>.
          Later weeks unlock after the client checks in. Clients who already
          have a live plan (including ones your 2:1 partner sent) are cleared
          automatically.
        </p>
      </div>

      <div className="space-y-2 p-3 sm:p-4">
      {loading && reviews.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg border border-border-soft bg-bg/80 px-4 py-3 text-sm text-text-muted">
          <Loader2 size={16} className="animate-spin" />
          Loading review queue…
        </div>
      ) : (
        reviews.map((review) => {
            const regenerating = regeneratingJobId === review.job_id;
            const opening = openingJobId === review.job_id;
            const actionsLocked = regeneratingJobId != null || openingJobId != null;
            return (
            <div
              key={review.job_id}
              className={`relative overflow-hidden rounded-xl border border-border-soft bg-bg px-4 py-3.5 sm:px-5 ${
                regenerating
                  ? "border-primary ring-2 ring-primary/40"
                  : "border-l-[3px] border-l-primary"
              }`}
            >
              {regenerating ? (
                <div
                  className="absolute inset-0 z-10 flex items-center justify-center gap-3 bg-bg/90 backdrop-blur-[2px]"
                  role="status"
                  aria-live="polite"
                >
                  <Loader2 size={22} className="animate-spin text-primary" />
                  <div className="text-left">
                    <p className="text-sm font-semibold text-text-primary">Regenerating plan…</p>
                    <p className="text-xs text-text-muted">Building a new Week 1 draft</p>
                  </div>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-text-primary">
                  {displayClientLabel(review.client_name)}
                  {review.needs_human_review ? (
                    <span className="ml-2 rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-text-secondary">
                      Needs attention
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-xs text-text-muted">
                  {`${review.program_name} · Week 1 of ${Math.max(review.weeks, 1)} · ${review.workouts} workouts`}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={actionsLocked}
                  onClick={() => onDismiss(review.job_id)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-soft text-text-muted transition hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label={`Delete ${displayClientLabel(review.client_name)}'s plan`}
                >
                  <Trash2 size={14} />
                </button>
                <button
                  type="button"
                  disabled={actionsLocked}
                  onClick={() => onRegenerate(review.job_id)}
                  aria-busy={regenerating}
                  className={
                    regenerating
                      ? "inline-flex min-w-[10rem] items-center justify-center gap-2 rounded-[13px] bg-primary px-5 py-3 text-sm font-bold text-black shadow-[0_8px_24px_rgba(255,90,20,0.35)]"
                      : `${ghostBtn} min-w-[8.5rem] justify-center transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50`
                  }
                >
                  {regenerating ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Regenerating…
                    </>
                  ) : (
                    "Regenerate"
                  )}
                </button>
                <button
                  type="button"
                  disabled={actionsLocked}
                  onClick={() => onReview(review.job_id)}
                  className={`${primaryBtn} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {opening ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Opening…
                    </>
                  ) : (
                    "Review & send"
                  )}
                </button>
              </div>
              </div>
            </div>
            );
          })
      )}
      </div>
    </section>
  );
}

function PlanStatusOverview({
  draft,
  nutritionStatus,
  onOpenNutrition,
  onLinkClient,
  isPlanReview,
  mealPlanReady,
  onJumpToNutrition,
}: {
  draft: Draft;
  nutritionStatus: ClientNutritionStatus | null;
  onOpenNutrition?: () => void;
  onLinkClient?: () => void;
  isPlanReview: boolean;
  mealPlanReady: boolean;
  onJumpToNutrition?: () => void;
}) {
  const totals = countTotals(draft);
  const daysThisWeek = draft.weeks[0]?.workouts.length ?? 0;
  const nutritionLabel = !nutritionStatus
    ? isPlanReview
      ? mealPlanReady
        ? "Meal plan ready"
        : "Building meals…"
      : "Not included"
    : nutritionStatus.status === "meal_plan"
      ? `Meal plan · ${nutritionStatus.meal_plan_days}d`
      : nutritionStatus.status === "guidance"
        ? "Guidance ready"
        : nutritionStatus.status === "targets"
          ? "Macros set"
          : "Needs plan";
  const nutritionTone =
    nutritionStatus?.status === "none"
      ? "warn"
      : nutritionStatus || (isPlanReview && mealPlanReady)
        ? "ok"
        : "muted";

  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      <div className="rounded-xl bg-white/[0.03] px-3.5 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">
          Workout
        </p>
        <p className="mt-1.5 text-[15px] font-semibold text-text-primary">
          {totals.weeks} week{totals.weeks === 1 ? "" : "s"} · {daysThisWeek || "—"} day
          {(daysThisWeek || 0) === 1 ? "" : "s"}/wk
        </p>
        <p className="mt-1 text-[12px] text-text-secondary">
          {totals.workouts} workouts · {totals.exercises} exercises
          {draft.id ? " · Saved program" : " · Draft"}
        </p>
      </div>

      <div className="rounded-xl bg-white/[0.03] px-3.5 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">
          Nutrition
        </p>
        <p
          className={`mt-1.5 text-[15px] font-semibold ${
            nutritionTone === "warn"
              ? "text-amber-200"
              : nutritionTone === "ok"
                ? "text-text-primary"
                : "text-text-secondary"
          }`}
        >
          {nutritionLabel}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {nutritionStatus ? (
            <NutritionStatusBadge status={nutritionStatus} />
          ) : null}
          {onJumpToNutrition ? (
            <button
              type="button"
              onClick={onJumpToNutrition}
              className="text-[12px] font-medium text-primary transition hover:text-primary-bright"
            >
              Open nutrition
            </button>
          ) : onOpenNutrition ? (
            <button
              type="button"
              onClick={onOpenNutrition}
              className="text-[12px] font-medium text-primary transition hover:text-primary-bright"
            >
              {nutritionStatus?.status === "none" ? "Add nutrition" : "Edit nutrition"}
            </button>
          ) : onLinkClient ? (
            <button
              type="button"
              onClick={onLinkClient}
              className="text-[12px] font-medium text-primary transition hover:text-primary-bright"
            >
              Link a client
            </button>
          ) : (
            <p className="text-[12px] text-text-muted">Link a client to manage nutrition</p>
          )}
        </div>
      </div>
    </div>
  );
}

function CoachingPlansLibrary({
  library,
  loading,
  error,
  onRetry,
  onOpenProgram,
  onOpenNutrition,
  onDeleteProgram,
  onRemoveClient,
}: {
  library: CoachProgramLibrary | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenProgram: (programId: string) => void;
  onOpenNutrition: (clientId: string, clientName: string) => void;
  onDeleteProgram: (programId: string, programName: string) => void;
  onRemoveClient: (clientId: string, clientName: string) => void;
}) {
  const [scope, setScope] = useState<"all" | "community" | "client">("all");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => buildProgramLibraryRows(library), [library]);
  const communityCount = rows.filter((row) => row.scope === "community").length;
  const clientCount = rows.filter((row) => row.scope === "client").length;

  const filteredRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (scope === "community" && row.scope !== "community") return false;
      if (scope === "client" && row.scope !== "client") return false;
      if (!needle) return true;
      return (
        row.programName.toLowerCase().includes(needle) ||
        row.assigneeLabel.toLowerCase().includes(needle) ||
        (row.clientName ?? "").toLowerCase().includes(needle)
      );
    });
  }, [query, rows, scope]);

  return (
    <section className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
      <div className="border-b border-border-soft px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-border-soft bg-surface-muted px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-text-muted">
            Library
          </span>
          <h3 className="text-[13px] font-semibold text-text-primary">
            Saved programs
          </h3>
        </div>
      </div>

      <div className="space-y-0 p-3 sm:p-4">
      {loading && !library ? (
        <div className="flex items-center gap-3 rounded-lg border border-border-soft bg-bg px-4 py-3 text-sm text-text-muted">
          <Loader2 size={16} className="animate-spin" />
          Loading plans…
        </div>
      ) : error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-soft bg-bg px-4 py-3">
          <p className="text-sm text-red-300">{error}</p>
          <button type="button" onClick={onRetry} className={ghostBtn}>
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-border-soft bg-bg px-4 py-3 text-sm text-text-muted">
          No coaching plans yet. Use Build to create one.
        </div>
      ) : (
        <section className="overflow-hidden rounded-xl border border-border-soft bg-border-soft">
          <div className="flex border-b border-border-soft bg-surface">
            {(
              [
                ["all", "All", rows.length],
                ["community", "Community", communityCount],
                ["client", "Clients", clientCount],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setScope(key)}
                className={`flex flex-1 items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium transition ${
                  scope === key
                    ? "bg-surface-muted text-text-primary"
                    : "bg-surface text-text-muted hover:text-text-secondary"
                }`}
              >
                {label}
                <span className="tabular-nums text-text-muted">{count}</span>
              </button>
            ))}
          </div>

          <div className="border-b border-border-soft bg-surface px-4 py-2.5">
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search clients or programs"
                className="w-full rounded-md border border-border-soft bg-bg py-2 pl-8 pr-3 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary/40"
              />
            </div>
          </div>

          <div className={libraryTableScroll}>
            {filteredRows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-text-muted">No plans match this filter.</p>
            ) : (
              <table className="w-full table-fixed text-left text-sm">
                <colgroup>
                  <col className="w-[26%]" />
                  <col className="w-[18%]" />
                  <col className="w-[16%]" />
                  <col className="w-[8%]" />
                  <col className="w-[12%]" />
                  <col className="w-[20%]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-surface text-[11px] font-medium text-text-muted">
                  <tr className="border-b border-border-soft">
                    <th className="bg-surface px-4 py-3">Workout</th>
                    <th className="bg-surface px-4 py-3">Client</th>
                    <th className="bg-surface px-4 py-3">Nutrition</th>
                    <th className="hidden bg-surface px-4 py-3 sm:table-cell">Weeks</th>
                    <th className="bg-surface px-4 py-3">Status</th>
                    <th className="bg-surface px-4 py-3 text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => (
                    <tr
                      key={row.programId}
                      className="group border-b border-border-soft/60 last:border-0 hover:bg-surface-muted/40"
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onOpenProgram(row.programId)}
                          className="text-left font-medium text-text-primary transition hover:text-primary"
                        >
                          {row.programName}
                        </button>
                        <p className="mt-0.5 text-xs text-text-muted sm:hidden">
                          {row.weeks} week{row.weeks === 1 ? "" : "s"}
                          {row.createdLabel ? ` · ${row.createdLabel}` : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1">
                          <span className="text-text-secondary">{row.assigneeLabel}</span>
                          {row.clientId && row.clientName ? (
                            <button
                              type="button"
                              onClick={() => onRemoveClient(row.clientId!, row.clientName!)}
                              className="w-fit text-left text-xs text-text-muted transition hover:text-red-300"
                            >
                              Remove client
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {row.scope === "client" && row.clientId && row.clientName ? (
                          <div className="flex flex-col items-start gap-1.5">
                            <NutritionStatusBadge status={row.nutrition} />
                            <button
                              type="button"
                              onClick={() => onOpenNutrition(row.clientId!, row.clientName!)}
                              className="text-xs font-medium text-text-primary transition hover:text-primary"
                            >
                              {row.nutrition.status === "none" ? "Add nutrition" : "Edit nutrition"}
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-text-muted">—</span>
                        )}
                      </td>
                      <td className="hidden px-4 py-3 text-text-secondary sm:table-cell">{row.weeks}</td>
                      <td className="px-4 py-3">
                        <ProgramStatusBadge status={row.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProgram(row.programId)}
                            className="inline-flex items-center gap-0.5 rounded-md px-2 py-1.5 text-xs font-medium text-text-muted transition hover:bg-surface-muted hover:text-primary"
                          >
                            Open
                            <ChevronRight size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteProgram(row.programId, row.programName)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-soft text-text-muted transition hover:text-red-300"
                            aria-label={`Delete ${row.programName}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}
      </div>
    </section>
  );
}

type ProgramLibraryTableRow = {
  programId: string;
  programName: string;
  weeks: number;
  createdAt: string | null;
  createdLabel: string | null;
  status: string;
  scope: "community" | "client";
  assigneeLabel: string;
  clientId?: string;
  clientName?: string;
  nutrition: ClientNutritionStatus;
};

const EMPTY_NUTRITION_STATUS: ClientNutritionStatus = {
  has_targets: false,
  has_guidance: false,
  has_meal_plan: false,
  meal_plan_days: 0,
  status: "none",
};

function buildProgramLibraryRows(
  library: CoachProgramLibrary | null,
): ProgramLibraryTableRow[] {
  if (!library) return [];

  const rows: ProgramLibraryTableRow[] = [];

  for (const program of library.community) {
    const broadcastCount = program.client_count;
    const isBroadcast = Boolean(program.is_broadcast);
    rows.push({
      programId: program.id,
      programName: program.name,
      weeks: program.weeks?.length ?? 0,
      createdAt: program.created_at ?? null,
      createdLabel: formatProgramCreatedAt(program.created_at),
      status: program.status || "draft",
      scope: "community",
      assigneeLabel:
        isBroadcast && broadcastCount
          ? `Community · ${broadcastCount} member${broadcastCount === 1 ? "" : "s"}`
          : "Community template",
      nutrition: EMPTY_NUTRITION_STATUS,
    });
  }

  for (const section of library.clients) {
    const nutrition = section.nutrition ?? EMPTY_NUTRITION_STATUS;
    for (const program of section.programs) {
      rows.push({
        programId: program.id,
        programName: program.name,
        weeks: program.weeks?.length ?? 0,
        createdAt: program.created_at ?? null,
        createdLabel: formatProgramCreatedAt(program.created_at),
        status: program.status || "draft",
        scope: "client",
        assigneeLabel: displayClientLabel(section.client_name),
        clientId: section.client_id,
        clientName: displayClientLabel(section.client_name),
        nutrition,
      });
    }
  }

  return rows.sort((a, b) => {
    const aTime = Date.parse(a.createdAt ?? "") || 0;
    const bTime = Date.parse(b.createdAt ?? "") || 0;
    if (aTime !== bTime) return bTime - aTime;
    return a.programName.localeCompare(b.programName);
  });
}

function NutritionStatusBadge({ status }: { status: ClientNutritionStatus }) {
  const label =
    status.status === "meal_plan"
      ? `Meal plan · ${status.meal_plan_days}d`
      : status.status === "guidance"
        ? "Guidance ready"
        : status.status === "targets"
          ? "Macros set"
          : "Needs plan";
  return (
    <span className="inline-flex rounded-md border border-border-soft bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-text-secondary">
      {label}
    </span>
  );
}

function ProgramStatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  return (
    <span className="inline-flex shrink-0 rounded-md border border-border-soft bg-surface-muted px-2 py-0.5 text-[11px] font-medium capitalize text-text-secondary">
      {normalized}
    </span>
  );
}

function formatProgramCreatedAt(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function ProgramFlowProgress({ active }: { active: ProgramFlowSection }) {
  const steps: { key: ProgramFlowSection; label: string }[] = [
    { key: "setup", label: "Setup" },
    { key: "plan", label: "Full plan" },
    { key: "review", label: "Review & send" },
  ];
  const activeIndex = steps.findIndex((step) => step.key === active);

  return (
    <nav
      className="rounded-2xl border border-border-soft bg-surface px-4 py-4 sm:px-5"
      aria-label="Program progress"
    >
      <ol className="grid grid-cols-3 gap-2">
        {steps.map((step, index) => {
          const done = activeIndex > index;
          const current = active === step.key;
          return (
            <li key={step.key} aria-current={current ? "step" : undefined}>
              <span
                className={`mb-2 block h-1.5 rounded-full ${
                  done || current ? "bg-primary" : "bg-white/10"
                }`}
              />
              <span
                className={`block text-[11px] font-semibold sm:text-[12.5px] ${
                  current
                    ? "text-text-primary"
                    : done
                      ? "text-text-secondary"
                      : "text-text-muted"
                }`}
              >
                {done ? "✓ " : ""}
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function ReviewSourceStep({
  clientName,
  programName,
  onBack,
  onUseAgent,
  onStartScratch,
}: {
  clientName: string;
  programName: string;
  onBack: () => void;
  onUseAgent: () => void;
  onStartScratch: () => void;
}) {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 py-2">
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-primary">
          Start the workout plan
        </p>
        <h2
          className="mt-2 text-[28px] font-semibold tracking-[-0.5px] text-text-primary sm:text-[34px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          How do you want to build {clientName}&apos;s workouts?
        </h2>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-text-secondary">
          Both options use the same editor. You can change every exercise before anything is
          sent.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <button
          type="button"
          onClick={onUseAgent}
          className="group flex min-h-56 flex-col rounded-2xl border border-primary/45 bg-primary/[0.08] p-6 text-left transition hover:border-primary hover:bg-primary/[0.12]"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-black">
            <Sparkles size={21} />
          </span>
          <span className="mt-6 flex items-center gap-2">
            <span className="text-[18px] font-semibold text-text-primary">Use FitFo&apos;s draft</span>
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-bright">
              Recommended
            </span>
          </span>
          <span className="mt-2 text-[13.5px] leading-relaxed text-text-secondary">
            Start with {programName || "the plan"} built from the client&apos;s intake, schedule,
            equipment, and goals.
          </span>
          <span className="mt-auto pt-6 text-[13px] font-semibold text-primary">
            Review the draft
          </span>
        </button>

        <button
          type="button"
          onClick={onStartScratch}
          className="group flex min-h-56 flex-col rounded-2xl border border-border-soft bg-surface p-6 text-left transition hover:border-white/25 hover:bg-surface-muted/60"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-text-primary">
            <Plus size={21} />
          </span>
          <span className="mt-6 text-[18px] font-semibold text-text-primary">
            Build workouts from scratch
          </span>
          <span className="mt-2 text-[13.5px] leading-relaxed text-text-secondary">
            Start with an empty Week 1 and add the workout days and exercises yourself. Client
            details stay beside you.
          </span>
          <span className="mt-auto pt-6 text-[13px] font-semibold text-text-primary">
            Open a blank plan
          </span>
        </button>
      </div>

      <button type="button" onClick={onBack} className={ghostBtn}>
        <ArrowLeft size={16} /> Back to plans
      </button>
    </div>
  );
}

function ManualSetupStep({
  setup,
  setSetup,
  clients,
  selectedClientId,
  programTarget,
  loadingClient,
  onBack,
  onSelectCommunity,
  onFocusClientTarget,
  onSelectClient,
  onContinue,
}: {
  setup: ManualSetup;
  setSetup: (updater: (current: ManualSetup) => ManualSetup) => void;
  clients: CohortClient[];
  selectedClientId: string | null;
  programTarget: ProgramTarget;
  loadingClient: boolean;
  onBack: () => void;
  onSelectCommunity: () => void;
  onFocusClientTarget: () => void;
  onSelectClient: (client: CohortClient) => void;
  onContinue: () => void;
}) {
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const selectedClient = clients.find((client) => client.id === selectedClientId) ?? null;
  const needsClient = clients.length > 0 && programTarget === "client";
  const canContinue =
    Boolean(setup.name.trim()) &&
    !loadingClient &&
    (!needsClient || Boolean(selectedClientId));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 py-2">
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-primary">
          New program
        </p>
        <h2
          className="mt-2 text-[28px] font-semibold tracking-[-0.5px] text-text-primary sm:text-[34px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Set up the plan
        </h2>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-text-secondary">
          Choose who it is for and how many training days you need. The complete plan opens
          next, with every week and day visible together.
        </p>
      </div>

      <div className="space-y-6 rounded-2xl border border-border-soft bg-surface p-5 sm:p-6">
        {clients.length > 0 ? (
          <div>
            <p className="text-[13px] font-semibold text-text-primary">Who is this for?</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={loadingClient}
                onClick={onSelectCommunity}
                className={`rounded-xl border p-4 text-left transition ${
                  programTarget === "community"
                    ? "border-primary bg-primary/[0.08]"
                    : "border-border-soft bg-bg hover:border-white/25"
                } disabled:opacity-50`}
              >
                <span className="block text-[14px] font-semibold text-text-primary">
                  My community
                </span>
                <span className="mt-1 block text-[12.5px] leading-relaxed text-text-secondary">
                  Save a reusable program for more than one client.
                </span>
              </button>
              <button
                type="button"
                disabled={loadingClient}
                onClick={() => {
                  onFocusClientTarget();
                  setClientModalOpen(true);
                }}
                className={`rounded-xl border p-4 text-left transition ${
                  programTarget === "client"
                    ? "border-primary bg-primary/[0.08]"
                    : "border-border-soft bg-bg hover:border-white/25"
                } disabled:opacity-50`}
              >
                <span className="flex items-center gap-2 text-[14px] font-semibold text-text-primary">
                  {loadingClient ? <Loader2 size={14} className="animate-spin" /> : null}
                  {selectedClient && programTarget === "client"
                    ? clientDisplayName(selectedClient)
                    : "One client"}
                </span>
                <span className="mt-1 block text-[12.5px] leading-relaxed text-text-secondary">
                  Keep their intake, photos, and nutrition beside the editor.
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-border-soft bg-bg px-4 py-3">
            <p className="text-[14px] font-semibold text-text-primary">Community program</p>
            <p className="mt-1 text-[12.5px] text-text-secondary">
              You can link it to clients after you save it.
            </p>
          </div>
        )}

        <ProgramClientModal
          clients={clients}
          open={clientModalOpen}
          selectedClientId={selectedClientId}
          onClose={() => setClientModalOpen(false)}
          onSelect={(client) => {
            onSelectClient(client);
            setClientModalOpen(false);
          }}
        />

        <label className="block">
          <span className="text-[13px] font-semibold text-text-primary">Program name</span>
          <input
            autoFocus
            value={setup.name}
            onChange={(event) =>
              setSetup((current) => ({ ...current, name: event.target.value }))
            }
            placeholder="e.g. 3-day strength plan"
            className={`${fieldInput} mt-2 w-full text-[15px]`}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border-soft bg-bg p-4">
            <NumberStepper
              label="Weeks"
              value={setup.weeks}
              min={1}
              max={12}
              onChange={(weeks) =>
                setSetup((current) => ({ ...current, weeks }))
              }
            />
            <p className="mt-3 text-[12px] leading-relaxed text-text-secondary">
              Each week gets its own workouts and cardio schedule.
            </p>
          </div>
          <div className="rounded-xl border border-border-soft bg-bg p-4">
            <NumberStepper
              label="Workout days per week"
              value={setup.daysPerWeek}
              min={1}
              max={7}
              onChange={(daysPerWeek) =>
                setSetup((current) => ({ ...current, daysPerWeek }))
              }
            />
            <p className="mt-3 text-[12px] leading-relaxed text-text-secondary">
              Every day stays on the same page so the full week is easy to compare.
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className={ghostBtn}>
          <ArrowLeft size={16} /> Back to plans
        </button>
        <button
          type="button"
          disabled={!canContinue}
          onClick={onContinue}
          className={`${primaryBtn} disabled:cursor-not-allowed disabled:opacity-45`}
        >
          Open full plan
          <ArrowRight size={17} />
        </button>
      </div>
    </div>
  );
}

// ── Step 1: Launch brief wizard ────────────────────────────────────────────

const BRIEF_SCREENS = ["Goal", "Training", "Equipment", "Voice"] as const;

/** Quick seeds for the Voice step — tap to drop into the coaching style field. */
const VOICE_SEEDS = [
  "High intensity, progressive overload, form first",
  "Simple, sustainable, no fluff",
  "Mind-muscle connection + tempo cues",
  "Athlete energy — hard sets, clean reps",
] as const;

type ProgramTarget = "client" | "community";

function ProgramClientModal({
  clients,
  open,
  selectedClientId,
  onClose,
  onSelect,
}: {
  clients: CohortClient[];
  open: boolean;
  selectedClientId: string | null;
  onClose: () => void;
  onSelect: (client: CohortClient) => void;
}) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    if (!query.trim()) return clients;
    const q = query.trim().toLowerCase();
    return clients.filter((c) =>
      `${clientDisplayName(c)} ${c.email ?? ""} ${c.preferred_name ?? ""} ${c.name ?? ""}`
        .toLowerCase()
        .includes(q),
    );
  }, [clients, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-4 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="flex max-h-[min(520px,85vh)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-soft bg-surface shadow-2xl shadow-black/40"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="program-client-modal-title"
      >
        <div className="flex items-center justify-between border-b border-border-soft px-5 py-4">
          <h3 id="program-client-modal-title" className="text-[15px] font-semibold text-text-primary">
            Choose client
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="border-b border-border-soft px-4 py-3">
          <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-bg px-3 py-2.5">
            <Search size={15} className="shrink-0 text-text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or email"
              className="min-w-0 flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
            />
          </div>
        </div>

        <ul className="min-h-0 flex-1 overflow-y-auto p-2">
          {filtered.map((c) => {
            const active = c.id === selectedClientId;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onSelect(c)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition hover:bg-surface-muted ${
                    active ? "bg-primary/10" : ""
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                      active ? "bg-primary text-black" : "bg-surface-muted text-text-secondary"
                    }`}
                  >
                    {clientDisplayName(c).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium text-text-primary">
                      {clientDisplayName(c)}
                    </span>
                    {c.email ? (
                      <span className="block truncate text-[12px] text-text-muted">{c.email}</span>
                    ) : null}
                  </span>
                  {active ? <Check size={16} className="shrink-0 text-primary" strokeWidth={2.5} /> : null}
                </button>
              </li>
            );
          })}
          {filtered.length === 0 ? (
            <li className="px-4 py-10 text-center text-sm text-text-muted">No matches.</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}

function LaunchBriefStep(props: {
  brief: Brief;
  setBrief: (updater: (b: Brief) => Brief) => void;
  generating: boolean;
  communitySize: number;
  clients: CohortClient[];
  selectedClientId: string | null;
  programTarget: ProgramTarget;
  loadingClient: boolean;
  onSelectClient: (client: CohortClient) => void;
  onSelectCommunity: () => void;
  onFocusClientTarget: () => void;
  onGenerate: () => void;
}) {
  const {
    brief,
    setBrief,
    generating,
    communitySize,
    clients,
    selectedClientId,
    programTarget,
    loadingClient,
    onSelectClient,
    onSelectCommunity,
    onFocusClientTarget,
    onGenerate,
  } = props;
  const [sub, setSub] = useState(0);
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const set = <K extends keyof Brief>(key: K, value: Brief[K]) =>
    setBrief((b) => ({ ...b, [key]: value }));

  const last = BRIEF_SCREENS.length - 1;
  const canNext =
    sub !== 0 ||
    (Boolean(brief.goal) &&
      (clients.length === 0 ||
        programTarget === "community" ||
        Boolean(selectedClientId)));
  const selectedClient = clients.find((c) => c.id === selectedClientId) ?? null;
  const isCommunityProgram = programTarget === "community";
  const isClientProgram = programTarget === "client";

  const briefField =
    "w-full resize-none border-0 border-b border-border-soft bg-transparent px-0 py-2.5 text-[14px] text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary";
  const briefBtn =
    "inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-[13px] font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-40";
  const briefGhost =
    "inline-flex items-center gap-1.5 text-[13px] font-medium text-text-muted transition hover:text-text-primary disabled:opacity-30";

  const isVoiceStep = sub === last;
  const forLine =
    selectedClient && !isCommunityProgram
      ? `For ${clientDisplayName(selectedClient)}`
      : isCommunityProgram
        ? `For your whole community${communitySize > 0 ? ` · ${communitySize}` : ""}`
        : null;

  const appendVoiceSeed = (seed: string) => {
    set("coachingStyle", brief.coachingStyle.trim() ? `${brief.coachingStyle.trim()}\n${seed}` : seed);
  };

  return (
    <div
      className={`relative mx-auto flex w-full flex-col gap-8 ${
        isVoiceStep ? "max-w-2xl" : "max-w-xl"
      }`}
    >
      {isVoiceStep ? (
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-x-8 -top-10 h-56 bg-[radial-gradient(ellipse_at_top,_rgba(255,90,20,0.14)_0%,_transparent_65%)]"
        />
      ) : null}

      <div className="relative">
        {isVoiceStep ? (
          <>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary-bright">
              Creator brain
            </p>
            <h2
              className="mt-2 text-[28px] font-semibold leading-[1.15] tracking-[-0.5px] text-text-primary sm:text-[32px]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Sound like you on camera.
            </h2>
            <p className="mt-2 max-w-md text-[14px] leading-relaxed text-text-muted">
              Dump how you talk, a caption that hits, and your handles. FitFo writes the program in that voice.
            </p>
          </>
        ) : (
          <>
            <h2
              className="text-[22px] font-semibold tracking-[-0.35px] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Build your coaching program
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-text-muted">
              {forLine ? `${forLine}.` : "A few answers. FitFo drafts the weeks."}
            </p>
          </>
        )}
      </div>

      <div className="relative flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border-soft">
        {BRIEF_SCREENS.map((label, i) => {
          const active = i === sub;
          const canJump = i <= sub || (i === sub + 1 && canNext);
          return (
            <button
              key={label}
              type="button"
              disabled={!canJump}
              onClick={() => {
                if (canJump) setSub(i);
              }}
              className={`-mb-px border-b-2 pb-2.5 text-[12px] font-medium transition ${
                active
                  ? "border-primary text-text-primary"
                  : "border-transparent text-text-muted hover:text-text-secondary disabled:opacity-35"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {sub === 0 ? (
        <div className="space-y-8">
          {clients.length > 0 ? (
            <Question title="Who is this for?">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={loadingClient || generating}
                  onClick={onSelectCommunity}
                  className={`rounded-md px-3 py-1.5 text-[13px] font-medium transition ${
                    isCommunityProgram
                      ? "bg-primary/15 text-primary-bright"
                      : "text-text-muted hover:text-text-primary"
                  } disabled:opacity-50`}
                >
                  Community
                </button>
                <button
                  type="button"
                  disabled={loadingClient || generating}
                  onClick={() => {
                    onFocusClientTarget();
                    setClientModalOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition ${
                    isClientProgram
                      ? "bg-primary/15 text-primary-bright"
                      : "text-text-muted hover:text-text-primary"
                  } disabled:opacity-50`}
                >
                  {loadingClient ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : null}
                  {selectedClient && isClientProgram
                    ? clientDisplayName(selectedClient)
                    : "Client"}
                </button>
              </div>
              <ProgramClientModal
                clients={clients}
                open={clientModalOpen}
                selectedClientId={selectedClientId}
                onClose={() => setClientModalOpen(false)}
                onSelect={(c) => {
                  onSelectClient(c);
                  setClientModalOpen(false);
                }}
              />
            </Question>
          ) : null}
          <Question title="Goal">
            <ChoiceGrid
              options={GOALS}
              value={brief.goal}
              onChange={(v) => set("goal", v)}
            />
          </Question>
          {selectedClient && !isCommunityProgram && brief.audience ? (
            <Question title="Client context">
              <textarea
                value={brief.audience}
                onChange={(e) => set("audience", e.target.value)}
                rows={3}
                className={briefField}
              />
            </Question>
          ) : isCommunityProgram ? (
            <Question title="Community context">
              <textarea
                value={brief.audience}
                onChange={(e) => set("audience", e.target.value)}
                placeholder="Optional — who this community is for"
                rows={2}
                className={briefField}
              />
            </Question>
          ) : clients.length === 0 ? (
            <Question title="Who is this for?">
              <textarea
                value={brief.audience}
                onChange={(e) => set("audience", e.target.value)}
                placeholder="Optional — describe your ideal client"
                rows={2}
                className={briefField}
              />
            </Question>
          ) : null}
        </div>
      ) : sub === 1 ? (
        <div className="space-y-8">
          <Question title="Experience">
            <Chips options={EXPERIENCE} value={brief.experience} onChange={(v) => set("experience", v)} />
          </Question>
          <Question title="Schedule">
            <div className="flex flex-wrap items-end gap-6">
              <NumberStepper label="Days / week" min={1} max={7} value={brief.daysPerWeek} onChange={(n) => set("daysPerWeek", n)} />
              <NumberStepper label="Weeks" min={1} max={16} value={brief.weeks} onChange={(n) => set("weeks", n)} />
            </div>
          </Question>
          <Question title="Split">
            <Chips options={SPLITS} value={brief.split} onChange={(v) => set("split", v)} />
          </Question>
        </div>
      ) : sub === 2 ? (
        <div className="space-y-8">
          <Question title="Equipment">
            <Chips options={EQUIPMENT} value={brief.equipment} onChange={(v) => set("equipment", v)} />
          </Question>
          <Question title="Session length">
            <Chips options={SESSION_LENGTHS} value={brief.sessionLength} onChange={(v) => set("sessionLength", v)} />
          </Question>
        </div>
      ) : (
        <div className="relative space-y-9">
          <div>
            <p className="text-[12px] font-medium text-text-muted">Your handles</p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <label className="group">
                <span className="mb-1 block text-[11px] uppercase tracking-[0.12em] text-text-muted/80">
                  Instagram
                </span>
                <span className="flex items-center gap-1 border-b border-border-soft transition focus-within:border-primary">
                  <span className="text-[18px] font-semibold text-primary-bright">@</span>
                  <input
                    value={brief.instagram}
                    onChange={(e) => set("instagram", e.target.value.replace(/^@+/, ""))}
                    placeholder="yourhandle"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-full border-none bg-transparent py-2 text-[18px] font-semibold tracking-[-0.3px] text-text-primary outline-none placeholder:font-medium placeholder:text-text-muted/50"
                  />
                </span>
              </label>
              <label className="group">
                <span className="mb-1 block text-[11px] uppercase tracking-[0.12em] text-text-muted/80">
                  TikTok
                </span>
                <span className="flex items-center gap-1 border-b border-border-soft transition focus-within:border-primary">
                  <span className="text-[18px] font-semibold text-primary-bright">@</span>
                  <input
                    value={brief.tiktok}
                    onChange={(e) => set("tiktok", e.target.value.replace(/^@+/, ""))}
                    placeholder="yourhandle"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-full border-none bg-transparent py-2 text-[18px] font-semibold tracking-[-0.3px] text-text-primary outline-none placeholder:font-medium placeholder:text-text-muted/50"
                  />
                </span>
              </label>
            </div>
            <p className="mt-2 text-[12px] text-text-muted">
              Optional — we pull your content vibe when you add them.
            </p>
          </div>

          <div>
            <p className="text-[12px] font-medium text-text-muted">How you sound when you coach</p>
            <textarea
              value={brief.coachingStyle}
              onChange={(e) => set("coachingStyle", e.target.value)}
              placeholder="Talk like the caption under your best video… intensity, jokes, what you always say between sets."
              rows={4}
              className="mt-2 w-full resize-none border-0 bg-transparent px-0 py-1 text-[16px] leading-relaxed text-text-primary outline-none placeholder:text-text-muted/55"
            />
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {VOICE_SEEDS.map((seed) => (
                <button
                  key={seed}
                  type="button"
                  onClick={() => appendVoiceSeed(seed)}
                  className="text-left text-[12px] text-text-muted underline decoration-border-soft underline-offset-4 transition hover:text-primary-bright hover:decoration-primary/50"
                >
                  {seed}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[12px] font-medium text-text-muted">Paste a caption that sounds like you</p>
            <textarea
              value={brief.extraNotes}
              onChange={(e) => set("extraNotes", e.target.value)}
              placeholder="Drop a real IG/TikTok caption, script, or the method you always preach…"
              rows={4}
              className="mt-2 w-full resize-none border-0 bg-transparent px-0 py-1 text-[15px] leading-relaxed text-text-primary outline-none placeholder:text-text-muted/55"
            />
          </div>

          <div>
            <p className="text-[12px] font-medium text-text-muted">Program title</p>
            <input
              value={brief.programName}
              onChange={(e) => set("programName", e.target.value)}
              placeholder="Leave blank — we’ll name it like a drop"
              className="mt-1 w-full border-0 border-b border-border-soft bg-transparent px-0 py-2 text-[14px] text-text-primary outline-none transition placeholder:text-text-muted/55 focus:border-primary"
            />
          </div>
        </div>
      )}

      <div className="relative flex items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={() => setSub((s) => Math.max(0, s - 1))}
          disabled={sub === 0 || generating}
          className={briefGhost}
        >
          <ArrowLeft size={14} /> Back
        </button>

        {sub < last ? (
          <button
            type="button"
            onClick={() => canNext && setSub((s) => Math.min(last, s + 1))}
            disabled={!canNext}
            className={briefBtn}
          >
            Continue <ArrowRight size={15} strokeWidth={2.2} />
          </button>
        ) : (
          <button type="button" onClick={onGenerate} disabled={generating} className={briefBtn}>
            {generating ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Writing it…
              </>
            ) : (
              <>Generate in my voice</>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

function Question(props: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="text-[13px] font-medium text-text-muted">{props.title}</h3>
      {props.subtitle ? (
        <p className="mt-0.5 text-[12px] text-text-muted/80">{props.subtitle}</p>
      ) : null}
      <div className="mt-2.5">{props.children}</div>
    </div>
  );
}

function ChoiceGrid(props: {
  options: Choice[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col">
      {props.options.map((opt) => {
        const selected = opt.value === props.value;
        return (
          <button
            key={opt.value || "default"}
            type="button"
            onClick={() => props.onChange(opt.value)}
            className={`flex items-baseline justify-between gap-3 border-b border-border-soft/70 py-2.5 text-left transition last:border-b-0 ${
              selected ? "text-text-primary" : "text-text-muted hover:text-text-secondary"
            }`}
          >
            <span className={`text-[14px] ${selected ? "font-semibold" : "font-medium"}`}>
              {opt.label}
            </span>
            {opt.hint ? (
              <span className={`truncate text-[12px] ${selected ? "text-text-secondary" : "text-text-muted/70"}`}>
                {opt.hint}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function Chips(props: {
  options: Choice[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-x-1 gap-y-1">
      {props.options.map((opt) => {
        const selected = opt.value === props.value;
        return (
          <button
            key={opt.value || "default"}
            type="button"
            onClick={() => props.onChange(opt.value)}
            className={`rounded-md px-2.5 py-1.5 text-[13px] font-medium transition ${
              selected
                ? "bg-primary/15 text-primary-bright"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

const prettify = (value: string) => value.replace(/_/g, " ");

/** De-duplicate a list of bullet strings, case-insensitively, preserving order. */
function dedupeStrings(items: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const value = raw == null ? "" : String(raw).trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

type LogicAccent = "neutral" | "sky" | "amber" | "emerald";

const LOGIC_ACCENT: Record<LogicAccent, { bar: string; title: string }> = {
  neutral: { bar: "border-l-border-soft", title: "text-text-muted" },
  sky: { bar: "border-l-sky-400/70", title: "text-sky-300" },
  amber: { bar: "border-l-amber-400/70", title: "text-amber-300" },
  emerald: { bar: "border-l-emerald-400/70", title: "text-emerald-300" },
};

function LogicBox({
  title,
  accent = "neutral",
  children,
}: {
  title: string;
  accent?: LogicAccent;
  children: ReactNode;
}) {
  const a = LOGIC_ACCENT[accent];
  return (
    <div className={`rounded-[12px] border border-border-soft border-l-[3px] ${a.bar} bg-bg px-4 py-3.5`}>
      <p className={`text-[11px] font-semibold uppercase tracking-wide ${a.title}`}>{title}</p>
      <div className="mt-2.5 space-y-2">{children}</div>
    </div>
  );
}

function LogicRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap gap-x-2 text-[13px] leading-snug">
      <span className="text-text-muted">{label}:</span>
      <span className="text-text-secondary">{value}</span>
    </div>
  );
}

function ProgramLogicPanel({ logic }: { logic: NonNullable<PlanReviewDetail["program_logic"]> }) {
  const splitRows = [
    logic.base_template_name ? { label: "Base template", value: logic.base_template_name } : null,
    logic.selected_split_label || logic.selected_split
      ? { label: "Split", value: logic.selected_split_label || prettify(logic.selected_split || "") }
      : null,
    logic.goal_overlay_label || logic.goal_overlay
      ? { label: "Goal overlay", value: logic.goal_overlay_label || logic.goal_overlay || "" }
      : null,
    logic.progression_model ? { label: "Progression", value: prettify(logic.progression_model) } : null,
    logic.deload_strategy ? { label: "Deload", value: prettify(logic.deload_strategy) } : null,
    logic.native_template_days != null && logic.adapted_days != null
      ? { label: "Days / week", value: `${logic.adapted_days} (native ${logic.native_template_days})` }
      : null,
  ].filter(Boolean) as { label: string; value: string }[];

  const whySplit = logic.why_this_split || logic.match_reason || "";
  const hasCardioNutrition = Boolean(logic.cardio_guidance_summary || logic.nutrition_pairing_summary);
  // The dynamic builder used to mirror personalization into adaptations, and
  // legacy programs may still have that. Merge + de-dupe into one list.
  const adaptations = dedupeStrings([
    ...(logic.adaptation_summary ?? []),
    ...(logic.personalization_summary ?? []),
  ]);
  const injuryMods = dedupeStrings(logic.injury_modifications ?? []);
  const warnings = dedupeStrings(logic.warnings ?? []);

  return (
    <section className={`${panelCard} space-y-3.5 p-4 sm:p-5`}>
      <h3 className="text-[15px] font-semibold text-text-primary">Program logic</h3>

      {splitRows.length || whySplit ? (
        <LogicBox title="Split & progression" accent="neutral">
          {splitRows.map((r) => (
            <LogicRow key={r.label} label={r.label} value={r.value} />
          ))}
          {whySplit ? <p className="text-[13px] leading-snug text-text-secondary">{whySplit}</p> : null}
        </LogicBox>
      ) : null}

      {hasCardioNutrition ? (
        <LogicBox title="Cardio & nutrition" accent="sky">
          {logic.cardio_guidance_summary ? (
            <LogicRow label="Cardio" value={logic.cardio_guidance_summary} />
          ) : null}
          {logic.nutrition_pairing_summary ? (
            <LogicRow label="Nutrition" value={logic.nutrition_pairing_summary} />
          ) : null}
        </LogicBox>
      ) : null}

      {injuryMods.length ? (
        <LogicBox title="Injury mods" accent="amber">
          <ul className="list-disc space-y-1 pl-4 text-[13px] text-text-secondary">
            {injuryMods.map((item, i) => (
              <li key={`im-${i}`}>{item}</li>
            ))}
          </ul>
        </LogicBox>
      ) : null}

      {logic.substitutions?.length ? (
        <LogicBox title="Substitutions" accent="neutral">
          <div className="space-y-1">
            {logic.substitutions.map((s, i) => (
              <div key={`s-${i}`} className="text-[13px] leading-snug text-text-secondary">
                <span className="text-text-primary">{s.replaced}</span>
                <span className="mx-1 text-text-muted">→</span>
                <span className="text-text-primary">{s.with}</span>
                {s.day ? <span className="text-text-muted"> ({s.day})</span> : null}
                {s.reason ? <span className="text-text-muted"> — {s.reason}</span> : null}
              </div>
            ))}
          </div>
        </LogicBox>
      ) : null}

      {adaptations.length ? (
        <LogicBox title="Adaptations" accent="emerald">
          <ul className="list-disc space-y-1 pl-4 text-[13px] text-text-secondary">
            {adaptations.map((item, i) => (
              <li key={`a-${i}`}>{item}</li>
            ))}
          </ul>
        </LogicBox>
      ) : null}

      {warnings.length ? (
        <div className="space-y-1 rounded-[10px] border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[12.5px] leading-snug text-amber-200/90">
          {warnings.map((w, i) => (
            <p key={`w-${i}`}>{w}</p>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function nutritionMacroValue(plan: Record<string, unknown> | null, key: string): string {
  const raw = plan?.[key];
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.round(raw).toLocaleString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.round(n).toLocaleString();
    return raw;
  }
  return "—";
}

function NutritionMacroGrid({ plan }: { plan: Record<string, unknown> | null }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[
        { label: "Calories", value: nutritionMacroValue(plan, "calories"), suffix: "kcal" },
        { label: "Protein", value: nutritionMacroValue(plan, "protein_g"), suffix: "g" },
        { label: "Carbs", value: nutritionMacroValue(plan, "carbs_g"), suffix: "g" },
        { label: "Fat", value: nutritionMacroValue(plan, "fat_g"), suffix: "g" },
      ].map((item) => (
        <div
          key={item.label}
          className="rounded-[14px] border border-border-soft bg-surface px-4 py-3"
        >
          <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
            {item.label}
          </p>
          <p className="mt-1 text-xl font-bold text-text-primary">
            {item.value}
            {item.value !== "—" ? (
              <span className="ml-1 text-sm font-medium text-text-muted">{item.suffix}</span>
            ) : null}
          </p>
        </div>
      ))}
    </div>
  );
}

function NutritionEditorStep({
  clientId,
  clientName,
  onBack,
  onUpdated,
  onNutritionPlanCreated,
}: {
  clientId: string;
  clientName: string;
  onBack: () => void;
  onUpdated: () => void;
  onNutritionPlanCreated?: () => void;
}) {
  const [plan, setPlan] = useState<ClientNutritionPlan | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clientDeep, setClientDeep] = useState<ClientDeepDive | null>(null);
  const [clientDeepLoading, setClientDeepLoading] = useState(true);
  const hadNoPlanRef = useRef(false);
  const nutritionMutationVersionRef = useRef(0);

  const refresh = async (opts?: { quiet?: boolean }) => {
    const requestVersion = nutritionMutationVersionRef.current;
    if (!opts?.quiet) setLoading(true);
    setError(null);
    try {
      const res = await fetchClientNutritionPlan(clientId);
      if (requestVersion !== nutritionMutationVersionRef.current) return;
      setPlan(res.plan);
      setMarkdown(res.plan.nutrition_markdown ?? "");
      if (res.plan.status.status === "none") {
        hadNoPlanRef.current = true;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load nutrition plan.");
    } finally {
      if (!opts?.quiet) setLoading(false);
    }
  };

  const notifyNutritionCreated = (nextPlan: ClientNutritionPlan) => {
    if (hadNoPlanRef.current && nextPlan.status.status !== "none") {
      hadNoPlanRef.current = false;
      onNutritionPlanCreated?.();
    }
  };

  useEffect(() => {
    void refresh();
    setClientDeepLoading(true);
    void fetchClientDeepDive(clientId)
      .then(setClientDeep)
      .catch(() => setClientDeep(null))
      .finally(() => setClientDeepLoading(false));
  }, [clientId]);

  useEffect(() => {
    const shouldPoll =
      plan?.enrichment_status === "running" ||
      Boolean(plan?.meal_plan_dirty) ||
      Boolean(plan?.meal_plan_generating);
    if (!shouldPoll) return;
    const id = window.setInterval(() => {
      void refresh({ quiet: true });
    }, 3000);
    return () => window.clearInterval(id);
  }, [plan?.enrichment_status, plan?.meal_plan_dirty, plan?.meal_plan_generating, clientId]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  };

  const savePlan = async () => {
    const patch: Parameters<typeof updateClientNutritionPlan>[1] = {
      nutrition_markdown: markdown,
    };
    if (plan?.nutrition_plan) {
      for (const key of ["calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day"] as const) {
        const value = plan.nutrition_plan[key];
        if (typeof value === "number") {
          patch[key] = value;
        }
      }
    }
    const res = await updateClientNutritionPlan(clientId, patch);
    setPlan(res.plan);
    setMarkdown(res.plan.nutrition_markdown ?? markdown);
    notifyNutritionCreated(res.plan);
    setNotice("Nutrition plan saved.");
    onUpdated();
  };

  const persistMacro = async (edit: NutritionMacroEdit): Promise<NutritionAgentStateChange> => {
    nutritionMutationVersionRef.current += 1;
    try {
      const patch: Parameters<typeof updateClientNutritionPlan>[1] = {
        [edit.key]: edit.value,
      };
      const { plan: savedPlan } = await updateClientNutritionPlan(clientId, patch);
      nutritionMutationVersionRef.current += 1;
      return clientPlanToAgentState(savedPlan);
    } catch (saveError) {
      nutritionMutationVersionRef.current += 1;
      throw saveError;
    }
  };

  const enriching = plan?.enrichment_status === "running";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className={ghostBtn}>
          <ArrowLeft size={16} /> Back to nutrition
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy != null || loading}
            onClick={() =>
              void run("regenerate", async () => {
                const res = await generateClientNutritionPlan(clientId);
                setPlan(res.plan);
                setMarkdown(res.plan.nutrition_markdown ?? "");
                notifyNutritionCreated(res.plan);
                setNotice("FitFo is refining this plan from intake — edits will appear shortly.");
                onUpdated();
              })
            }
            className={ghostBtn}
          >
            {busy === "regenerate" ? <Loader2 size={16} className="animate-spin" /> : null}
            Regenerate from intake
          </button>
          <button
            type="button"
            disabled={busy != null || loading || !markdown.trim()}
            onClick={() => void run("save", savePlan)}
            className={ghostBtn}
          >
            {busy === "save" ? <Loader2 size={16} className="animate-spin" /> : null}
            Save edits
          </button>
          <button
            type="button"
            disabled={busy != null || loading || plan?.status.status === "none"}
            onClick={() =>
              void run("send", async () => {
                await savePlan();
                const res = await sendClientNutritionPlan(clientId);
                setPlan(res.plan);
                notifyNutritionCreated(res.plan);
                setNotice("Nutrition plan sent — your client will get a push notification.");
                onUpdated();
              })
            }
            className={primaryBtn}
          >
            {busy === "send" ? <Loader2 size={16} className="animate-spin" /> : null}
            Send to client
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-3 text-sm text-text-muted">
          <Loader2 size={18} className="animate-spin text-primary" />
          Loading nutrition plan…
        </div>
      ) : (
        <>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
              Nutrition plan
            </p>
            <h2
              className="mt-1 text-[28px] font-semibold leading-tight tracking-[-0.6px] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {clientName}
            </h2>
          </div>

          {error ? (
            <div className="border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          ) : null}
          {notice ? (
            <div className="border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
              {notice}
            </div>
          ) : null}

          <div className="grid w-full gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
            <NutritionAgentPanel
              mode="clientDiet"
              clientId={clientId}
              clientName={clientName}
              nutritionMarkdown={markdown}
              nutritionPlan={plan?.nutrition_plan ?? null}
              nutritionSkeleton={plan?.nutrition_skeleton ?? null}
              mealPlan={plan?.meal_plan ?? null}
              mealPlanDirty={Boolean(plan?.meal_plan_dirty ?? true)}
              mealPlanFingerprint={plan?.meal_plan_fingerprint ?? null}
              enrichmentRunning={enriching}
              onPollRefresh={() => refresh({ quiet: true })}
              onMacroPersist={persistMacro}
              onStateChange={(next) => {
                nutritionMutationVersionRef.current += 1;
                setMarkdown(next.nutritionMarkdown);
                setPlan((current) =>
                  current
                    ? {
                        ...current,
                        nutrition_markdown: next.nutritionMarkdown,
                        nutrition_plan: next.nutritionPlan ?? current.nutrition_plan,
                        nutrition_skeleton: next.nutritionSkeleton ?? current.nutrition_skeleton,
                        meal_plan: next.mealPlan ?? current.meal_plan,
                        meal_plan_dirty: next.mealPlanDirty,
                        meal_plan_fingerprint:
                          next.mealPlanFingerprint !== undefined
                            ? next.mealPlanFingerprint
                            : current.meal_plan_fingerprint,
                      }
                    : current,
                );
                onUpdated();
              }}
            />
            <ClientContextPanel
              deep={clientDeep}
              loading={clientDeepLoading}
              className="rounded-lg border border-border-soft bg-surface p-4 sm:p-5"
            />
          </div>

          {enriching ? (
            <div className="flex items-center gap-2 text-sm text-text-muted">
              <Loader2 size={16} className="animate-spin text-primary" />
              Refining nutrition plan…
            </div>
          ) : plan?.meal_plan_dirty || plan?.meal_plan_generating ? (
            <div className="flex items-center gap-2 text-sm text-text-muted">
              <Loader2 size={16} className="animate-spin text-primary" />
              Generating meal plan in the background…
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function NutritionPlanPanel({
  document,
  markdown,
  plan,
  onMarkdownChange,
  clientName = "Client",
  hideMacros = false,
}: {
  document: NutritionDocument | null;
  markdown: string;
  plan: Record<string, unknown> | null;
  onMarkdownChange: (value: string) => void;
  clientName?: string;
  hideMacros?: boolean;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const resolvedDocument = useMemo(
    () => document ?? resolveNutritionDocument(null, markdown, clientName, plan),
    [clientName, document, markdown, plan],
  );
  const hasContent = Boolean(markdown.trim() || resolvedDocument.meals.length > 0);

  return (
    <div className="space-y-4">
      {hideMacros ? null : <NutritionMacroGrid plan={plan} />}

      <div className="overflow-hidden rounded-[20px] border border-border-soft bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-border-soft/60 px-5 py-3.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">Nutrition plan</p>
            <p className="mt-1 text-sm text-text-muted">Daily meals and guidance — edit raw only if needed.</p>
          </div>
          <button
            type="button"
            onClick={() => setShowRaw((open) => !open)}
            className="shrink-0 rounded-lg border border-border-soft px-3 py-1.5 text-[12px] font-semibold text-text-secondary transition hover:text-text-primary"
          >
            {showRaw ? "Structured view" : "Edit raw"}
          </button>
        </div>

        {showRaw ? (
          <textarea
            value={markdown}
            onChange={(e) => onMarkdownChange(e.target.value)}
            placeholder="Nutrition guidance from intake…"
            rows={18}
            className="min-h-[320px] w-full resize-y border-none bg-transparent px-5 py-4 font-mono text-[13px] leading-relaxed text-text-primary outline-none placeholder:text-text-muted/60"
          />
        ) : hasContent ? (
          <div className="px-5 py-5">
            <NutritionPlanDocumentView document={resolvedDocument} />
          </div>
        ) : (
          <p className="px-5 py-8 text-center text-sm text-text-muted">No nutrition plan yet.</p>
        )}
      </div>
    </div>
  );
}

function clampCardioMinutes(raw: string): number {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return 20;
  const n = Number.parseInt(digits, 10);
  if (!Number.isFinite(n) || n <= 0) return 20;
  return Math.max(5, Math.min(180, n));
}

function CardioWeekEditor({
  week,
  weekIndex,
  fieldInput: inputClass,
  mutate,
}: {
  week: DraftWeek;
  weekIndex: number;
  fieldInput: string;
  mutate: (fn: (d: Draft) => void) => void;
}) {
  const sessions = week.cardio ?? [];
  const weeklyTarget = week.cardioTarget;
  const selected = new Set(sessions.map((s) => s.weekday));
  const seed = sessions[0];

  const [emptyModality, setEmptyModality] = useState("");
  const [emptyDuration, setEmptyDuration] = useState("20");
  const [emptyNotes, setEmptyNotes] = useState("");
  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const modality = seed?.modality ?? emptyModality;
  const durationText =
    durationDraft ?? (seed ? String(seed.duration_min) : emptyDuration);
  const notes = seed?.notes ?? emptyNotes;

  const patchAll = (patch: Partial<DraftCardioSession>) => {
    mutate((d) => {
      const list = d.weeks[weekIndex].cardio ?? [];
      if (!list.length) return;
      d.weeks[weekIndex].cardio = list.map((row) => ({
        ...row,
        ...patch,
        id: row.id,
        weekday: row.weekday,
      }));
    });
  };

  const commitDuration = () => {
    const minutes = clampCardioMinutes(durationText);
    if (seed) {
      patchAll({ duration_min: minutes });
    } else {
      setEmptyDuration(String(minutes));
    }
    setDurationDraft(null);
  };

  const toggleDay = (weekday: number) => {
    const minutes = clampCardioMinutes(durationText);
    if (selected.has(weekday) && sessions.length === 1) {
      setEmptyModality(modality);
      setEmptyDuration(String(minutes));
      setEmptyNotes(notes);
    }
    mutate((d) => {
      const list = [...(d.weeks[weekIndex].cardio ?? [])];
      const idx = list.findIndex((row) => row.weekday === weekday);
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        list.push({
          id: newCardioId(),
          weekday,
          modality,
          duration_min: minutes,
          notes,
        });
        list.sort((a, b) => a.weekday - b.weekday);
      }
      d.weeks[weekIndex].cardio = list;
    });
    setDurationDraft(null);
  };

  const clearWeek = () => {
    if (!sessions.length) return;
    setEmptyModality(modality);
    setEmptyDuration(String(clampCardioMinutes(durationText)));
    setEmptyNotes(notes);
    mutate((d) => {
      d.weeks[weekIndex].cardio = [];
    });
  };

  const minutesLabel = clampCardioMinutes(durationText);
  const daySummary =
    sessions.length === 0
      ? "No days yet"
      : `${sessions.length} day${sessions.length === 1 ? "" : "s"} · ${minutesLabel} min`;

  const selectMode = (mode: "fixed" | "weekly") => {
    mutate((d) => {
      const current = d.weeks[weekIndex];
      if (mode === "weekly") {
        current.cardio = [];
        current.cardioTarget = current.cardioTarget ?? {
          mode: "weekly_target",
          total_minutes: 150,
          recommended_modality: "Zone 2 cardio",
          recommended_session_minutes: 30,
          min_session_minutes: 20,
          max_session_minutes: 60,
          allow_client_modality: true,
          notes: "Complete this across as many sessions as you want before Sunday.",
        };
      } else {
        current.cardioTarget = undefined;
      }
    });
  };

  const patchTarget = (patch: Partial<DraftCardioTarget>) => {
    mutate((d) => {
      const target = d.weeks[weekIndex].cardioTarget;
      if (target) Object.assign(target, patch);
    });
  };

  if (weeklyTarget) {
    const numberField = (
      label: string,
      value: number,
      key: keyof Pick<DraftCardioTarget, "total_minutes" | "recommended_session_minutes" | "min_session_minutes" | "max_session_minutes">,
      placeholder: string,
    ) => (
      <label className="space-y-1.5">
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">{label}</span>
        <input
          type="number"
          min={key === "total_minutes" ? 5 : 0}
          max={key === "total_minutes" ? 1440 : 360}
          value={value || ""}
          placeholder={placeholder}
          onChange={(e) => patchTarget({ [key]: Number(e.target.value) || 0 })}
          className={`${fieldInput} w-full`}
        />
      </label>
    );
    return (
      <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="flex items-center gap-3 border-b border-border-soft/60 px-4 py-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-[12px] font-bold text-primary-bright">C</span>
          <div className="flex-1">
            <p className="text-[15px] font-semibold text-text-primary">Weekly cardio target</p>
            <p className="text-[12px] text-text-muted">Client chooses how to split {weeklyTarget.total_minutes} minutes.</p>
          </div>
        </div>
        <div className="space-y-4 px-4 py-4">
          <div>
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-text-muted">Cardio schedule</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => selectMode("fixed")} className="rounded-full bg-white/[0.06] px-4 py-2 text-[12px] font-semibold text-text-muted">Specific days</button>
              <button type="button" className="rounded-full bg-primary px-4 py-2 text-[12px] font-semibold text-black">Weekly target</button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {numberField("Weekly minutes", weeklyTarget.total_minutes, "total_minutes", "150")}
            {numberField("Recommended session", weeklyTarget.recommended_session_minutes, "recommended_session_minutes", "30")}
            {numberField("Minimum session", weeklyTarget.min_session_minutes, "min_session_minutes", "20")}
            {numberField("Maximum session", weeklyTarget.max_session_minutes, "max_session_minutes", "60")}
          </div>
          <label className="space-y-1.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">Recommended modality</span>
            <input value={weeklyTarget.recommended_modality} onChange={(e) => patchTarget({ recommended_modality: e.target.value })} placeholder="e.g. Zone 2 cardio" className={`${fieldInput} w-full`} />
          </label>
          <label className="space-y-1.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">Note for client</span>
            <textarea value={weeklyTarget.notes} onChange={(e) => patchTarget({ notes: e.target.value })} rows={2} className={`${fieldInput} w-full resize-none`} />
          </label>
          <button
            type="button"
            onClick={() => patchTarget({ allow_client_modality: !weeklyTarget.allow_client_modality })}
            className="flex items-center gap-3 text-left"
          >
            <span className={`relative h-6 w-11 rounded-full transition ${weeklyTarget.allow_client_modality ? "bg-primary" : "bg-white/10"}`}>
              <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${weeklyTarget.allow_client_modality ? "left-6" : "left-1"}`} />
            </span>
            <span className="text-[13px] font-medium text-text-secondary">Allow client to choose modality</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
      <div className="flex items-center gap-3 border-b border-border-soft/60 px-4 py-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-[12px] font-bold text-primary-bright">
          C
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-text-primary">Cardio</p>
          <p className="truncate text-[12px] text-text-muted">
            {modality.trim() || "Set modality, minutes, and which days it runs"}
          </p>
        </div>
        <span className="shrink-0 text-[12px] text-text-muted">{daySummary}</span>
        {sessions.length > 0 ? (
          <button
            type="button"
            onClick={clearWeek}
            className="text-text-muted transition hover:text-red-400"
            aria-label="Clear cardio for this week"
            title="Clear cardio for this week"
          >
            <Trash2 size={15} />
          </button>
        ) : null}
      </div>

      <div className="border-b border-border-soft/60 px-4 py-2.5">
        <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Session note
          <span className="ml-1.5 font-normal normal-case tracking-normal text-text-muted/70">
            shown with the cardio session
          </span>
        </label>
        <textarea
          value={notes}
          onChange={(e) => {
            const value = e.target.value;
            if (seed) {
              patchAll({ notes: value });
            } else {
              setEmptyNotes(value);
            }
          }}
          placeholder="e.g. Stay conversational. Incline 3.0. Finish with easy walk."
          rows={2}
          className={`${inputClass} mt-1.5 w-full resize-none text-[13px] text-text-secondary`}
        />
      </div>

      <div className="space-y-3 px-4 py-3">
        <div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-text-muted">Cardio schedule</p>
          <div className="flex gap-2">
            <button type="button" className="rounded-full bg-primary px-4 py-2 text-[12px] font-semibold text-black">Specific days</button>
            <button type="button" onClick={() => selectMode("weekly")} className="rounded-full bg-white/[0.06] px-4 py-2 text-[12px] font-semibold text-text-muted">Weekly target</button>
          </div>
        </div>
        <div className="hidden gap-2.5 border-b border-border-soft/40 pb-2 text-[10.5px] font-semibold uppercase tracking-wide text-text-muted sm:grid sm:grid-cols-[minmax(0,1.4fr)_88px]">
          <span>Modality</span>
          <span>Minutes</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1.4fr)_88px] sm:items-center">
          <label className="min-w-0 sm:contents">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-text-muted sm:hidden">
              Modality
            </span>
            <input
              value={modality}
              onChange={(e) => {
                const value = e.target.value;
                if (seed) {
                  patchAll({ modality: value });
                } else {
                  setEmptyModality(value);
                }
              }}
              placeholder="e.g. Zone 2 bike, treadmill walk"
              className={`${inputClass} w-full`}
            />
          </label>
          <label className="sm:contents">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-text-muted sm:hidden">
              Minutes
            </span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={durationText}
              onChange={(e) =>
                setDurationDraft(e.target.value.replace(/[^\d]/g, ""))
              }
              onBlur={commitDuration}
              placeholder="20"
              className={`${inputClass} w-full text-center`}
            />
          </label>
        </div>

        <div className="rounded-xl border border-border-soft/70 bg-bg/40 px-3 py-3">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
            Schedule this week
          </p>
          <div className="flex flex-wrap gap-1.5">
            {CARDIO_WEEKDAY_LABELS.map((label, weekday) => {
              const on = selected.has(weekday);
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleDay(weekday)}
                  className={`min-w-[2.75rem] rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                    on
                      ? "bg-primary text-black"
                      : "bg-white/[0.06] text-text-muted hover:bg-white/[0.1] hover:text-text-primary"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[12px] text-text-muted">
            {sessions.length === 0
              ? "Tap days to assign cardio. Leave blank to keep it off this week."
              : `Runs ${sessions
                  .map((s) => CARDIO_WEEKDAY_LABELS[s.weekday])
                  .join(", ")}.`}
          </p>
        </div>
      </div>
    </div>
  );
}

function BuildStep(props: {
  draft: Draft;
  activeWeek: number;
  setActiveWeek: (n: number) => void;
  mutate: (fn: (d: Draft) => void) => void;
  warnings: string[];
  clientDeep: ClientDeepDive | null;
  clientDeepLoading: boolean;
  programNotes: ProgramMessageNote[];
  programNotesLoading: boolean;
  onOpenMessage?: (messageId: string) => void;
  reviewingJobId: string | null;
  reviewSource: ReviewSource;
  reviewProgramLogic: PlanReviewDetail["program_logic"] | null;
  reviewClientContext: PlanReviewDetail["client_context"] | null;
  selectedClientId: string | null;
  clients: CohortClient[];
  onAttachClient?: (client: CohortClient) => void;
  nutritionStatus?: ClientNutritionStatus | null;
  onOpenNutrition?: () => void;
  onApplyAiWeeks: (weeks: ProgramWeek[]) => void;
  onBack: () => void;
  onReview: () => void;
  onSaveExisting?: () => void;
  onGenerateFromIntake?: () => void;
  generatingFromIntake?: boolean;
  saving?: boolean;
  editorTab: "workout" | "cardio" | "nutrition";
  onEditorTabChange: (tab: "workout" | "cardio" | "nutrition") => void;
  showNutritionTab: boolean;
  nutritionMarkdown: string;
  nutritionDocument: NutritionDocument | null;
  nutritionPlan: Record<string, unknown> | null;
  nutritionSkeleton?: PlanReviewDetail["nutrition_skeleton"];
  mealPlan?: PlanReviewDetail["meal_plan"];
  mealPlanDirty?: boolean;
  mealPlanFingerprint?: string | null;
  nutritionClientName: string;
  onNutritionStateChange?: (next: NutritionAgentStateChange) => void;
  onNutritionMacroPersist?: (
    edit: NutritionMacroEdit,
  ) => Promise<NutritionAgentStateChange>;
  onNutritionMarkdownChange: (value: string) => void;
  onPollNutritionRefresh?: () => void;
}) {
  const {
    draft,
    activeWeek,
    setActiveWeek,
    mutate,
    warnings,
    clientDeep,
    clientDeepLoading,
    programNotes,
    programNotesLoading,
    onOpenMessage,
    reviewingJobId,
    reviewSource,
    reviewProgramLogic,
    reviewClientContext,
    selectedClientId,
    clients,
    onAttachClient,
    nutritionStatus = null,
    onOpenNutrition,
    onApplyAiWeeks,
    onBack,
    onReview,
    onSaveExisting,
    onGenerateFromIntake,
    generatingFromIntake = false,
    saving = false,
    editorTab,
    onEditorTabChange,
    showNutritionTab,
    nutritionMarkdown,
    nutritionDocument,
    nutritionPlan,
    nutritionSkeleton,
    mealPlan,
    mealPlanDirty = true,
    mealPlanFingerprint = null,
    nutritionClientName,
    onNutritionStateChange,
    onNutritionMacroPersist,
    onNutritionMarkdownChange,
    onPollNutritionRefresh,
  } = props;
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const selectedWeekIndex = Math.min(
    activeWeek,
    Math.max(0, draft.weeks.length - 1),
  );
  const workoutsRef = useRef<HTMLElement | null>(null);
  const cardioRef = useRef<HTMLElement | null>(null);
  const nutritionRef = useRef<HTMLElement | null>(null);
  const didMountRef = useRef(false);
  const hasProgramNotes = !reviewingJobId && (programNotesLoading || programNotes.length > 0);
  const hasClientContext =
    clientDeepLoading || Boolean(clientDeep) || Boolean(reviewClientContext);
  const hasSideInfo =
    hasClientContext || hasProgramNotes || Boolean(reviewProgramLogic);
  const exerciseConflictCtx = useMemo(
    () => deriveExerciseConflictContext(clientDeep, reviewClientContext),
    [clientDeep, reviewClientContext],
  );
  const isPlanReview = Boolean(reviewingJobId);
  const isExistingProgram = Boolean(draft.id && onSaveExisting && !isPlanReview);
  const exerciseDragRef = useRef<{ wi: number; di: number; ei: number } | null>(null);

  const mealPlanReady = isMealPlanReady(
    mealPlanDirty,
    mealPlan?.days?.length ?? 0,
  );

  const scrollToSection = (tab: "workout" | "cardio" | "nutrition") => {
    if (editorTab === tab) {
      const target =
        tab === "workout"
          ? workoutsRef.current
          : tab === "cardio"
            ? cardioRef.current
            : nutritionRef.current;
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    onEditorTabChange(tab);
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (!didMountRef.current) {
        didMountRef.current = true;
        if (editorTab === "workout") return;
      }
      const target =
        editorTab === "workout"
          ? workoutsRef.current
          : editorTab === "cardio"
            ? cardioRef.current
            : nutritionRef.current;
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editorTab]);

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col">
      <div className="flex-1 space-y-3 pb-6">
        <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-border-soft/70 bg-surface-muted/25 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
              Full plan
            </p>
            <p className="mt-0.5 text-[13px] text-text-secondary">
              Every week, workout day, exercise, and cardio schedule stays visible on this page.
            </p>
          </div>
          {onGenerateFromIntake && selectedClientId ? (
            <button
              type="button"
              disabled={generatingFromIntake}
              onClick={onGenerateFromIntake}
              className={`${ghostBtn} shrink-0`}
              title="Rebuild the program from intake, check-ins, and profile data"
            >
              {generatingFromIntake ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Sparkles size={16} />
              )}
              Generate from client data
            </button>
          ) : null}
        </div>

        <div
          className={`grid items-start gap-4 ${
            hasSideInfo ? "xl:grid-cols-[minmax(0,1fr)_340px]" : ""
          }`}
        >
          <div className="order-2 min-w-0 space-y-3 xl:order-1">
            <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
              <div className="space-y-3 px-4 pb-3 pt-4 sm:px-5">
                <input
                  value={draft.name}
                  onChange={(e) => mutate((d) => void (d.name = e.target.value))}
                  placeholder="Untitled program"
                  className="w-full border-none bg-transparent text-[22px] font-semibold leading-tight tracking-[-0.4px] text-text-primary outline-none placeholder:text-text-muted/60"
                  style={{ fontFamily: "var(--font-display)" }}
                />
                <ProgramMetaChips
                  chips={parseProgramHeadline(draft.name, draft.description).chips}
                />
                <textarea
                  value={draft.description}
                  onChange={(e) => mutate((d) => void (d.description = e.target.value))}
                  placeholder="Short notes for this program…"
                  rows={2}
                  className="w-full resize-none border-none bg-transparent text-[12px] leading-relaxed text-text-muted outline-none placeholder:text-text-muted/50"
                />
                <p className="rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-2 text-[11.5px] leading-snug text-text-muted">
                  {isPlanReview
                    ? reviewSource === "scratch"
                      ? "Build Week 1 yourself. Later weeks will still unlock after check-ins."
                      : "FitFo drafted Week 1 from the client's intake. Change anything before sending."
                    : isExistingProgram
                      ? "Edit below, or ask FitFo in chat. Save when ready."
                      : "Nothing is saved or sent until you review and approve it."}
                </p>
              </div>

              {warnings.length ? (
                <div className="mx-4 mb-3 rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[13px] text-amber-200/90 sm:mx-5">
                  <ul className="list-disc space-y-1 pl-4">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="border-t border-border-soft/60 px-4 py-3 sm:px-5">
                <PlanStatusOverview
                  draft={draft}
                  nutritionStatus={nutritionStatus}
                  onOpenNutrition={
                    onOpenNutrition
                      ? () => {
                          onOpenNutrition();
                          scrollToSection("nutrition");
                        }
                      : undefined
                  }
                  onLinkClient={
                    !selectedClientId && onAttachClient && clients.length > 0
                      ? () => setClientModalOpen(true)
                      : undefined
                  }
                  isPlanReview={isPlanReview}
                  mealPlanReady={mealPlanReady}
                  onJumpToNutrition={
                    showNutritionTab ? () => scrollToSection("nutrition") : undefined
                  }
                />
              </div>
            </div>

            {onAttachClient ? (
              <ProgramClientModal
                clients={clients}
                open={clientModalOpen}
                selectedClientId={selectedClientId}
                onClose={() => setClientModalOpen(false)}
                onSelect={(c) => {
                  onAttachClient(c);
                  setClientModalOpen(false);
                }}
              />
            ) : null}

            <div className="sticky top-16 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-border-soft bg-bg/95 p-2 backdrop-blur">
              <span className="px-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                Jump to
              </span>
              {[
                { key: "workout" as const, label: "Workouts" },
                { key: "cardio" as const, label: "Cardio" },
                ...(showNutritionTab
                  ? [{ key: "nutrition" as const, label: "Nutrition" }]
                  : []),
              ].map((section) => (
                <button
                  key={section.key}
                  type="button"
                  onClick={() => scrollToSection(section.key)}
                  className="rounded-lg bg-white/[0.06] px-3 py-1.5 text-[12.5px] font-semibold text-text-secondary transition hover:bg-white/[0.1] hover:text-text-primary"
                >
                  {section.label}
                </button>
              ))}
            </div>

            <section ref={workoutsRef} className="scroll-mt-32 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3
                    className="text-[22px] font-semibold tracking-[-0.35px] text-text-primary"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    Workouts
                  </h3>
                  <p className="mt-1 text-[13px] text-text-secondary">
                    All weeks and days are shown below. Nothing is hidden behind a tab.
                  </p>
                </div>
                <div className="flex max-w-full items-center gap-2 overflow-x-auto pb-0.5">
                  {draft.weeks.map((week, weekIndex) => (
                    <button
                      key={weekIndex}
                      type="button"
                      onClick={() => {
                        setActiveWeek(weekIndex);
                        document
                          .getElementById(`program-week-${weekIndex}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      className={`shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition ${
                        weekIndex === selectedWeekIndex
                          ? "bg-primary text-black"
                          : "border border-border-soft bg-surface text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {stripEmDash(week.label) || `Week ${weekIndex + 1}`}
                    </button>
                  ))}
                  {!reviewingJobId ? (
                    <button
                      type="button"
                      onClick={() => {
                        const nextWeek = draft.weeks.length;
                        mutate((current) => {
                          current.weeks.push({
                            label: `Week ${current.weeks.length + 1}`,
                            workouts: [{ name: "Day 1", exercises: [emptyExercise()] }],
                            cardio: [],
                          });
                        });
                        setActiveWeek(nextWeek);
                        window.requestAnimationFrame(() =>
                          document
                            .getElementById(`program-week-${nextWeek}`)
                            ?.scrollIntoView({ behavior: "smooth", block: "start" }),
                        );
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-dashed border-border-soft px-3 py-1.5 text-[12.5px] font-semibold text-text-secondary transition hover:text-text-primary"
                    >
                      <Plus size={13} /> Add week
                    </button>
                  ) : null}
                </div>
              </div>

              {draft.weeks.map((week, wi) => (
                <article
                  key={wi}
                  id={`program-week-${wi}`}
                  className="scroll-mt-32 overflow-hidden rounded-2xl border border-border-soft bg-surface"
                >
                  <header className="flex flex-wrap items-center gap-3 border-b border-border-soft/70 bg-surface-muted/35 px-4 py-3 sm:px-5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-[12px] font-bold text-primary-bright">
                      {wi + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h4 className="text-[16px] font-semibold text-text-primary">
                        {stripEmDash(week.label) || `Week ${wi + 1}`}
                      </h4>
                      <p className="mt-0.5 text-[12px] text-text-secondary">
                        {week.workouts.length} workout day
                        {week.workouts.length === 1 ? "" : "s"} · cardio for this week is below
                      </p>
                    </div>
                    {draft.weeks.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => {
                          mutate((current) => void current.weeks.splice(wi, 1));
                          setActiveWeek(Math.max(0, wi - 1));
                        }}
                        className="inline-flex items-center gap-1.5 text-[12.5px] text-text-muted transition hover:text-red-400"
                      >
                        <Trash2 size={14} /> Remove week
                      </button>
                    ) : null}
                  </header>

                  <div className="space-y-4 p-3 sm:p-4">
                    {week.workouts.map((day, di) => (
                      <div
                        key={di}
                        className="overflow-hidden rounded-xl border border-border-soft bg-bg/45"
                      >
                        <div className="flex items-center gap-3 border-b border-border-soft/60 px-4 py-3">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-[12px] font-bold text-primary-bright">
                            {di + 1}
                          </span>
                          <input
                            value={day.name}
                            onChange={(event) =>
                              mutate(
                                (current) =>
                                  void (current.weeks[wi].workouts[di].name =
                                    event.target.value),
                              )
                            }
                            placeholder="Day name (e.g. Lower body)"
                            className="min-w-0 flex-1 border-none bg-transparent text-[15px] font-semibold text-text-primary outline-none"
                          />
                          <span className="shrink-0 text-[12px] text-text-muted">
                            {day.exercises.length} exercise
                            {day.exercises.length === 1 ? "" : "s"}
                          </span>
                          {week.workouts.length > 1 ? (
                            <button
                              type="button"
                              onClick={() =>
                                mutate(
                                  (current) =>
                                    void current.weeks[wi].workouts.splice(di, 1),
                                )
                              }
                              className="text-text-muted transition hover:text-red-400"
                              aria-label={`Remove ${day.name || `Day ${di + 1}`}`}
                            >
                              <Trash2 size={15} />
                            </button>
                          ) : null}
                        </div>

                        <div className="border-b border-border-soft/60 px-4 py-2.5">
                          <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                            Workout note
                            <span className="ml-1.5 font-normal normal-case tracking-normal text-text-muted/80">
                              shown before the client starts
                            </span>
                          </label>
                          <textarea
                            value={day.note ?? ""}
                            onChange={(event) =>
                              mutate(
                                (current) =>
                                  void (current.weeks[wi].workouts[di].note =
                                    event.target.value),
                              )
                            }
                            placeholder="e.g. Hit every rep with intent. Beat last week on incline press."
                            rows={2}
                            className={`${fieldInput} mt-1.5 w-full resize-none text-[13px] text-text-secondary`}
                          />
                        </div>

                        <div className="hidden gap-2.5 border-b border-border-soft/40 bg-surface-muted/20 px-4 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-text-muted sm:grid sm:grid-cols-[22px_minmax(0,1fr)_66px_66px_minmax(0,1.3fr)_30px]">
                          <span />
                          <span>Exercise</span>
                          <span>Sets</span>
                          <span>Reps</span>
                          <span>Notes</span>
                          <span />
                        </div>

                        <div className="space-y-2 px-4 py-3">
                          {day.exercises.map((exercise, ei) => {
                            const conflict = getExerciseConflictWarning(
                              exercise.name,
                              exerciseConflictCtx,
                            );
                            return (
                              <div key={ei} className="space-y-1">
                                <div
                                  onDragOver={(event) => {
                                    const drag = exerciseDragRef.current;
                                    if (!drag || drag.wi !== wi || drag.di !== di) return;
                                    event.preventDefault();
                                    if (drag.ei === ei) return;
                                    const from = drag.ei;
                                    exerciseDragRef.current = { wi, di, ei };
                                    mutate((current) => {
                                      const exercises =
                                        current.weeks[wi].workouts[di].exercises;
                                      const [moved] = exercises.splice(from, 1);
                                      exercises.splice(ei, 0, moved);
                                    });
                                  }}
                                  onDrop={(event) => event.preventDefault()}
                                  className={`grid grid-cols-1 gap-2 sm:grid-cols-[22px_minmax(0,1fr)_66px_66px_minmax(0,1.3fr)_30px] sm:items-center ${
                                    conflict
                                      ? "rounded-xl bg-red-500/5 px-2 py-1.5 ring-1 ring-red-500/35"
                                      : ""
                                  }`}
                                >
                                  <button
                                    type="button"
                                    draggable
                                    onDragStart={(event) => {
                                      exerciseDragRef.current = { wi, di, ei };
                                      event.dataTransfer.effectAllowed = "move";
                                    }}
                                    onDragEnd={() => {
                                      exerciseDragRef.current = null;
                                    }}
                                    className="hidden cursor-grab items-center justify-center text-text-muted transition hover:text-text-primary active:cursor-grabbing sm:flex"
                                    aria-label="Drag to reorder exercise"
                                    title="Drag to reorder"
                                  >
                                    <GripVertical size={15} />
                                  </button>
                                  <ExerciseCombobox
                                    value={exercise.name}
                                    posterUrl={exercise.posterUrl}
                                    className={fieldInput}
                                    onChangeText={(name) =>
                                      mutate((current) => {
                                        const target =
                                          current.weeks[wi].workouts[di].exercises[ei];
                                        target.name = name;
                                        target.exerciseId = undefined;
                                        target.posterUrl = undefined;
                                      })
                                    }
                                    onSelectExercise={(found) =>
                                      mutate((current) => {
                                        const target =
                                          current.weeks[wi].workouts[di].exercises[ei];
                                        const changed =
                                          target.name.trim() !== found.name.trim();
                                        target.name = found.name;
                                        target.exerciseId = found.id;
                                        target.posterUrl = found.poster_url ?? undefined;
                                        if (!target.sets.trim()) {
                                          target.sets = String(found.default_sets);
                                        }
                                        if (!target.reps.trim()) {
                                          target.reps = String(found.default_reps);
                                        }
                                        if (changed || !target.notes.trim()) {
                                          const cue = cueForCatalogExercise(found);
                                          if (cue) target.notes = cue;
                                        }
                                      })
                                    }
                                  />
                                  <label className="sm:contents">
                                    <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-text-muted sm:hidden">
                                      Sets
                                    </span>
                                    <input
                                      value={exercise.sets}
                                      onChange={(event) =>
                                        mutate(
                                          (current) =>
                                            void (current.weeks[wi].workouts[
                                              di
                                            ].exercises[ei].sets = event.target.value),
                                        )
                                      }
                                      placeholder="3"
                                      className={`${fieldInput} text-center`}
                                    />
                                  </label>
                                  <label className="sm:contents">
                                    <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-text-muted sm:hidden">
                                      Reps
                                    </span>
                                    <input
                                      value={exercise.reps}
                                      onChange={(event) =>
                                        mutate(
                                          (current) =>
                                            void (current.weeks[wi].workouts[
                                              di
                                            ].exercises[ei].reps = event.target.value),
                                        )
                                      }
                                      placeholder="8-10"
                                      className={`${fieldInput} text-center`}
                                    />
                                  </label>
                                  <label className="sm:contents">
                                    <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-text-muted sm:hidden">
                                      Notes
                                    </span>
                                    <input
                                      value={exercise.notes}
                                      onChange={(event) =>
                                        mutate(
                                          (current) =>
                                            void (current.weeks[wi].workouts[
                                              di
                                            ].exercises[ei].notes = event.target.value),
                                        )
                                      }
                                      placeholder="Tempo, RPE, cues…"
                                      className={`${fieldInput} text-text-secondary`}
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      mutate(
                                        (current) =>
                                          void current.weeks[wi].workouts[
                                            di
                                          ].exercises.splice(ei, 1),
                                      )
                                    }
                                    className="flex items-center justify-center text-text-muted transition hover:text-red-400"
                                    aria-label="Remove exercise"
                                  >
                                    <X size={16} />
                                  </button>
                                </div>
                                {conflict ? (
                                  <p className="flex items-start gap-1.5 pl-1 text-[12px] leading-snug text-red-300 sm:pl-7">
                                    <AlertTriangle
                                      size={13}
                                      className="mt-0.5 shrink-0 text-red-400"
                                    />
                                    <span>{conflict}</span>
                                  </p>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>

                        <div className="border-t border-border-soft/60 px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              mutate(
                                (current) =>
                                  void current.weeks[wi].workouts[
                                    di
                                  ].exercises.push(emptyExercise()),
                              )
                            }
                            className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary-bright transition hover:text-primary"
                          >
                            <Plus size={15} /> Add exercise
                          </button>
                        </div>
                      </div>
                    ))}

                    {!reviewingJobId || reviewSource === "scratch" ? (
                      <button
                        type="button"
                        onClick={() =>
                          mutate((current) => {
                            const workouts = current.weeks[wi].workouts;
                            workouts.push({
                              name: `Day ${workouts.length + 1}`,
                              exercises: [emptyExercise()],
                            });
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border-soft px-4 py-3 text-[13px] font-semibold text-text-secondary transition hover:border-white/25 hover:text-text-primary"
                      >
                        <Plus size={15} /> Add workout day
                      </button>
                    ) : null}

                    <section
                      ref={wi === 0 ? cardioRef : undefined}
                      className="scroll-mt-32 space-y-4 rounded-xl border border-border-soft bg-surface-muted/20 p-4"
                    >
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
                          Week {wi + 1} cardio
                        </p>
                        <h5 className="mt-1 text-[16px] font-semibold text-text-primary">
                          Schedule conditioning
                        </h5>
                        <p className="mt-1 text-[12.5px] leading-relaxed text-text-secondary">
                          Monday–Sunday are calendar days. They are separate from the workout
                          day numbers above.
                        </p>
                      </div>
                      <CardioWeekEditor
                        key={`${wi}-${week.label}`}
                        week={week}
                        weekIndex={wi}
                        fieldInput={fieldInput}
                        mutate={mutate}
                      />
                    </section>
                  </div>
                </article>
              ))}
            </section>

            {showNutritionTab ? (
              <section
                ref={nutritionRef}
                className="scroll-mt-32 space-y-4 rounded-2xl border border-border-soft bg-surface p-4 sm:p-5"
              >
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
                    Nutrition
                  </p>
                  <h3
                    className="mt-1 text-[22px] font-semibold tracking-[-0.35px] text-text-primary"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    Meals and targets
                  </h3>
                  <p className="mt-1 text-[13px] text-text-secondary">
                    Review the client&apos;s nutrition alongside the workout plan.
                  </p>
                </div>

                {reviewingJobId && onNutritionStateChange && onNutritionMacroPersist ? (
                  <NutritionAgentPanel
                    mode="planReview"
                    jobId={reviewingJobId}
                    clientName={nutritionClientName}
                    nutritionMarkdown={nutritionMarkdown}
                    nutritionPlan={nutritionPlan}
                    nutritionSkeleton={nutritionSkeleton ?? null}
                    mealPlan={mealPlan ?? null}
                    mealPlanDirty={mealPlanDirty}
                    mealPlanFingerprint={mealPlanFingerprint}
                    onPollRefresh={onPollNutritionRefresh}
                    onMacroPersist={onNutritionMacroPersist}
                    onStateChange={onNutritionStateChange}
                  />
                ) : selectedClientId &&
                  onNutritionStateChange &&
                  onNutritionMacroPersist ? (
                  <NutritionAgentPanel
                    mode="clientDiet"
                    clientId={selectedClientId}
                    clientName={nutritionClientName}
                    nutritionMarkdown={nutritionMarkdown}
                    nutritionPlan={nutritionPlan}
                    nutritionSkeleton={nutritionSkeleton ?? null}
                    mealPlan={mealPlan ?? null}
                    mealPlanDirty={mealPlanDirty}
                    mealPlanFingerprint={mealPlanFingerprint}
                    onPollRefresh={onPollNutritionRefresh}
                    onMacroPersist={onNutritionMacroPersist}
                    onStateChange={onNutritionStateChange}
                  />
                ) : (
                  <NutritionPlanPanel
                    clientName={nutritionClientName}
                    document={nutritionDocument}
                    markdown={nutritionMarkdown}
                    plan={nutritionPlan}
                    onMarkdownChange={onNutritionMarkdownChange}
                  />
                )}

                <div className="rounded-[12px] border border-border-soft/60 bg-surface-muted/20 px-3 py-2 text-[12px] text-text-secondary">
                  {isPlanReview
                    ? mealPlanReady
                      ? "Meals are ready to send with Week 1."
                      : "Wait for suggested meals to finish generating before you send."
                    : selectedClientId
                      ? "Macro and meal edits save to this client's nutrition plan."
                      : "Edit the underlying nutrition notes when needed."}
                </div>
              </section>
            ) : null}
          </div>

          {hasSideInfo ? (
            <aside className="order-1 space-y-3 xl:order-2 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto xl:pr-1">
              {hasClientContext ? (
                <ClientContextPanel
                  deep={clientDeep}
                  review={reviewClientContext}
                  loading={clientDeepLoading}
                  showPhotos
                  className="rounded-2xl border border-border-soft bg-surface p-4"
                />
              ) : null}
              {reviewProgramLogic ? <ProgramLogicPanel logic={reviewProgramLogic} /> : null}
              {hasProgramNotes ? (
                <ProgramMessageNotes
                  notes={programNotes}
                  loading={programNotesLoading}
                  onOpenMessage={onOpenMessage}
                />
              ) : null}
            </aside>
          ) : null}
        </div>
      </div>

      <div className="sticky bottom-0 z-30 mt-auto -mx-1 border-t border-border-soft bg-bg/95 px-1 py-3 backdrop-blur supports-[backdrop-filter]:bg-bg/85">
        <AiProgramEditBox
          variant="dock"
          source={{
            programId: reviewingJobId ? undefined : draft.id ?? undefined,
            planReviewJobId: reviewingJobId ?? undefined,
            clientId: selectedClientId,
            weeks: draftToWeeks(draft),
          }}
          onApply={onApplyAiWeeks}
        />

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={onBack}
            className={`${ghostBtn} w-full justify-center sm:w-auto`}
          >
            <ArrowLeft size={16} />
            {isPlanReview
              ? "Back to setup"
              : isExistingProgram
                ? "Back to plans"
                : "Back"}
          </button>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            {onSaveExisting ? (
              <button
                type="button"
                disabled={saving}
                onClick={onSaveExisting}
                className={`${ghostBtn} w-full justify-center disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto`}
              >
                {saving ? <Loader2 size={16} className="animate-spin" /> : null}
                Save changes
              </button>
            ) : null}
            <button
              type="button"
              disabled={saving}
              onClick={onReview}
              className={`${primaryBtn} w-full justify-center disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto`}
            >
              Review plan
              <ArrowRight size={18} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReviewStep(props: {
  draft: Draft;
  totals: { weeks: number; workouts: number; exercises: number };
  saving: boolean;
  savingPhase: string | null;
  warnings: string[];
  nutritionPlan: Record<string, unknown> | null;
  mealPlan: PlanReviewDetail["meal_plan"];
  mealPlanDirty: boolean;
  publishDisabled: boolean;
  publishLabel: string;
  onBack: () => void;
  onPublish: () => void;
}) {
  const {
    draft,
    totals,
    saving,
    savingPhase,
    warnings,
    nutritionPlan,
    mealPlan,
    mealPlanDirty,
    publishDisabled,
    publishLabel,
    onBack,
    onPublish,
  } = props;
  const headline = parseProgramHeadline(draft.name, draft.description);
  const cardioSessions = draft.weeks.reduce(
    (sum, week) => sum + week.cardio.length,
    0,
  );
  const cardioTargetWeeks = draft.weeks.filter((week) => week.cardioTarget).length;
  const mealDays = mealPlan?.days?.length ?? 0;

  return (
    <div className="flex w-full flex-col gap-8">
      <div className={`${panelCard} space-y-5`}>
        <div className="space-y-3">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
            Final review
          </p>
          <h2
            className="text-[32px] font-semibold leading-tight tracking-[-0.6px] text-text-primary sm:text-[36px]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {headline.title}
          </h2>
          <ProgramMetaChips chips={headline.chips} />
        </div>
        <div className="flex flex-wrap gap-2.5 border-t border-border-soft pt-5">
          <SummaryChip>
            <b className="text-text-primary">{totals.weeks}</b> weeks
          </SummaryChip>
          <SummaryChip>
            <b className="text-text-primary">{totals.workouts}</b> workouts
          </SummaryChip>
          <SummaryChip>
            <b className="text-text-primary">{totals.exercises}</b> exercises
          </SummaryChip>
          <SummaryChip>
            <b className="text-text-primary">{cardioSessions}</b> cardio sessions
          </SummaryChip>
          {nutritionPlan ? (
            <SummaryChip>
              <b className="text-text-primary">{mealDays}</b> meal days
            </SummaryChip>
          ) : null}
        </div>
      </div>

      {warnings.length ? (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-5 py-4 text-[13px] text-amber-100">
          <p className="font-semibold">Check these before sending</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {warnings.map((warning, index) => (
              <li key={`${warning}-${index}`}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {nutritionPlan ? (
        <section className="space-y-4 rounded-2xl border border-border-soft bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-[17px] font-semibold text-text-primary">Nutrition</h3>
              <p className="mt-1 text-[13px] text-text-secondary">
                {mealPlanDirty
                  ? "Meal suggestions are still being prepared."
                  : `${mealDays} day${mealDays === 1 ? "" : "s"} of meals ready to send.`}
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                mealPlanDirty
                  ? "bg-amber-500/15 text-amber-200"
                  : "bg-emerald-500/15 text-emerald-200"
              }`}
            >
              {mealPlanDirty ? "Preparing meals" : "Ready"}
            </span>
          </div>
          <NutritionMacroGrid plan={nutritionPlan} />
        </section>
      ) : null}

      {cardioSessions > 0 || cardioTargetWeeks > 0 ? (
        <section className="space-y-3 rounded-2xl border border-border-soft bg-surface p-5">
          <div>
            <h3 className="text-[17px] font-semibold text-text-primary">Cardio</h3>
            <p className="mt-1 text-[13px] text-text-secondary">
              {cardioSessions > 0
                ? `${cardioSessions} scheduled session${cardioSessions === 1 ? "" : "s"} across the plan.`
                : `A weekly cardio target is set for ${cardioTargetWeeks} week${cardioTargetWeeks === 1 ? "" : "s"}.`}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {draft.weeks.map((week, weekIndex) =>
              week.cardio.length || week.cardioTarget ? (
                <div
                  key={`cardio-${weekIndex}`}
                  className="rounded-xl border border-border-soft bg-bg/50 px-4 py-3"
                >
                  <p className="text-[13px] font-semibold text-text-primary">
                    {stripEmDash(week.label) || `Week ${weekIndex + 1}`}
                  </p>
                  <p className="mt-1 text-[12px] leading-relaxed text-text-secondary">
                    {week.cardio.length
                      ? week.cardio
                          .map(
                            (session) =>
                              `${CARDIO_WEEKDAY_LABELS[session.weekday]} · ${session.modality} · ${session.duration_min} min`,
                          )
                          .join(" · ")
                      : `${week.cardioTarget?.total_minutes ?? 0} minutes for the week`}
                  </p>
                </div>
              ) : null,
            )}
          </div>
        </section>
      ) : null}

      <div className="flex flex-col gap-8">
        {draft.weeks.map((w, wi) => (
          <section key={wi} className="space-y-4">
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-[13px] font-bold text-primary-bright">
                {wi + 1}
              </span>
              <h3
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {stripEmDash(w.label) || `Week ${wi + 1}`}
              </h3>
            </div>
            <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr))]">
              {w.workouts.map((day, di) => {
                const exercises = day.exercises.filter((e) => e.name.trim());
                return (
                  <div
                    key={di}
                    className="flex h-full flex-col rounded-[20px] border border-border-soft bg-surface px-5 py-5"
                  >
                    <div className="mb-4 flex items-start justify-between gap-3 border-b border-border-soft/70 pb-3">
                      <p className="text-[16px] font-semibold text-text-primary">{day.name}</p>
                      <span className="shrink-0 rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                        Day {di + 1}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col divide-y divide-border-soft/60">
                      {exercises.length === 0 ? (
                        <p className="py-2 text-[13px] italic text-text-muted">No exercises yet</p>
                      ) : (
                        exercises.map((e, ei) => (
                          <div
                            key={ei}
                            className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-[14px] font-medium text-text-primary">{e.name}</p>
                              {e.notes.trim() ? (
                                <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">
                                  {e.notes}
                                </p>
                              ) : null}
                            </div>
                            <p className="shrink-0 pt-0.5 text-[13px] font-medium tabular-nums text-text-secondary">
                              {(e.sets || "?") + " × " + (e.reps || "?")}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <div className="sticky bottom-0 -mx-1 flex items-center justify-between gap-4 border-t border-border-soft bg-bg/95 px-1 py-5 backdrop-blur">
        <button type="button" onClick={onBack} className={ghostBtn}>
          <ArrowLeft size={16} /> Back
        </button>
        <button
          type="button"
          onClick={onPublish}
          disabled={saving || publishDisabled}
          className={primaryBtn}
          title={publishDisabled ? "Wait for the meal plan to finish before sending" : undefined}
        >
          {saving ? savingPhase || "Sending…" : publishLabel}
          {!saving ? <ArrowRight size={18} strokeWidth={2.2} /> : null}
        </button>
      </div>
    </div>
  );
}

function DoneStep(props: {
  communitySize: number;
  clientName: string | null;
  name: string;
  bulkResult: BulkAssignResult | null;
  saveMode: "update" | "assign" | "library" | null;
  onDone: () => void;
}) {
  const { communitySize, clientName, name, bulkResult, saveMode, onDone } = props;
  const broadcasted = communitySize > 0;
  const sentCount = bulkResult?.assigned_count ?? 0;
  const failedCount = bulkResult?.failed_count ?? 0;
  const updatedExisting = saveMode === "update";

  return (
    <div className="flex min-h-[56vh] flex-col items-center justify-center px-4 py-10 text-center">
      <div className="mb-6 flex h-[78px] w-[78px] items-center justify-center rounded-[24px] border border-primary/30 bg-primary/15 text-primary">
        <Check size={38} strokeWidth={2.2} />
      </div>
      <h2
        className="max-w-lg text-[30px] font-semibold tracking-[-0.5px] text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {updatedExisting
          ? clientName
            ? `“${name}” updated for ${clientName}.`
            : `“${name}” has been updated.`
          : broadcasted
            ? clientName
              ? `“${name}” sent to ${clientName}.`
              : `“${name}” sent to ${sentCount} client${sentCount === 1 ? "" : "s"}.`
            : `“${name}” is ready to launch.`}
      </h2>
      <p className="mt-2.5 max-w-md text-[15px] leading-relaxed text-text-secondary">
        {updatedExisting
          ? "Their program is live in the app now. You both see the same updated workouts."
          : broadcasted
            ? clientName
              ? "Week 1 is live in their app. Later weeks unlock after check-ins."
              : `It's live in their apps now and replaced each one's previous active program.${
                  failedCount ? ` ${failedCount} couldn't be sent. Try again.` : ""
                }`
            : "Saved to your program library. Next up: create your presale page and invite your founding members."}
      </p>
      <div className="mt-8 flex justify-center">
        <button type="button" onClick={onDone} className={primaryBtn}>
          Done
        </button>
      </div>
    </div>
  );
}

function NumberStepper(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] text-text-muted">{props.label}</div>
      <div className="flex w-[96px] items-center border-b border-border-soft">
        <button
          type="button"
          onClick={() => props.onChange(clampNum(props.value - 1, props.min, props.max))}
          className="flex h-9 w-7 shrink-0 items-center justify-center text-lg leading-none text-text-muted transition hover:text-text-primary"
        >
          −
        </button>
        <input
          type="number"
          min={props.min}
          max={props.max}
          value={props.value}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10);
            if (Number.isFinite(n)) props.onChange(clampNum(n, props.min, props.max));
          }}
          className="w-0 flex-1 border-none bg-transparent text-center text-[14px] font-semibold text-text-primary outline-none"
        />
        <button
          type="button"
          onClick={() => props.onChange(clampNum(props.value + 1, props.min, props.max))}
          className="flex h-9 w-7 shrink-0 items-center justify-center text-lg leading-none text-text-muted transition hover:text-text-primary"
        >
          +
        </button>
      </div>
    </div>
  );
}

function SummaryChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-border-soft bg-surface-muted px-4 py-2 text-[13.5px] text-text-secondary">
      {children}
    </span>
  );
}

/** Split dense "A · B · C" program copy into a clean title + unique meta chips. */
function parseProgramHeadline(name: string, description = "") {
  const sep = /\s*[·•|]\s*/;
  const nameParts = name
    .split(sep)
    .map((part) => part.trim())
    .filter(Boolean);
  const title = nameParts[0] || name.trim() || "Untitled program";
  const fromName = nameParts.slice(1);
  const fromDesc = description
    .split(sep)
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/fitfo programming/i.test(part));
  const chips: string[] = [];
  for (const part of [...fromName, ...fromDesc]) {
    if (!chips.some((chip) => chip.toLowerCase() === part.toLowerCase())) {
      chips.push(part);
    }
  }
  return { title, chips };
}

function ProgramMetaChips({ chips }: { chips: string[] }) {
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <span
          key={chip}
          className="inline-flex items-center rounded-full border border-border-soft/80 bg-surface-muted/70 px-3 py-1 text-[12px] font-medium leading-none text-text-secondary"
        >
          {chip}
        </span>
      ))}
    </div>
  );
}
