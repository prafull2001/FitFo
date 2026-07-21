import type { ClientDeepDive, CohortClient } from "./coachApi";
import type { GeneratedProgram, ProgramWeek } from "./coachApi";
import { formatIntakeGoal } from "./coachIntakeDisplay";

export type ProgramTarget = "community" | "client";
export type ProgramsStep = "start" | "build" | "review" | "done";

export interface ProgramChoice {
  value: string;
  label: string;
  hint?: string;
}

export interface ProgramBrief {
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

export interface DraftExercise {
  name: string;
  sets: string;
  reps: string;
  notes: string;
}

export interface DraftWorkout {
  name: string;
  exercises: DraftExercise[];
}

export interface DraftCardioSession {
  id: string;
  weekday: number;
  modality: string;
  durationMin: string;
  notes: string;
}
export interface DraftCardioTarget {
  totalMinutes: string;
  recommendedModality: string;
  recommendedSessionMinutes: string;
  minSessionMinutes: string;
  maxSessionMinutes: string;
  allowClientModality: boolean;
  notes: string;
}

export interface DraftWeek {
  label: string;
  workouts: DraftWorkout[];
  cardio: DraftCardioSession[];
  cardioTarget?: DraftCardioTarget;
}

export interface ProgramDraft {
  id: string | null;
  name: string;
  description: string;
  weeks: DraftWeek[];
}

export const BRIEF_SCREENS = ["Goal", "Training", "Equipment", "Your voice"] as const;

export const PROGRAM_GOALS: ProgramChoice[] = [
  { value: "muscle_gain", label: "Muscle gain", hint: "Hypertrophy & size" },
  { value: "fat_loss", label: "Fat loss", hint: "Lean out, keep muscle" },
  { value: "strength", label: "Strength", hint: "Get strong on the big lifts" },
  { value: "athlete", label: "Athletic performance", hint: "Power, speed, conditioning" },
  { value: "beginner", label: "Beginner foundations", hint: "Build the basics" },
  { value: "general", label: "General fitness", hint: "Look & feel better" },
];

export const PROGRAM_EXPERIENCE: ProgramChoice[] = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];

export const PROGRAM_SPLITS: ProgramChoice[] = [
  { value: "", label: "Let AI decide" },
  { value: "full_body", label: "Full body" },
  { value: "upper_lower", label: "Upper / Lower" },
  { value: "push_pull_legs", label: "Push / Pull / Legs" },
  { value: "body_part", label: "Body-part split" },
];

export const PROGRAM_EQUIPMENT: ProgramChoice[] = [
  { value: "full_gym", label: "Full gym" },
  { value: "dumbbells", label: "Dumbbells + bench" },
  { value: "home_gym", label: "Home gym" },
  { value: "minimal", label: "Minimal / bands" },
  { value: "bodyweight", label: "Bodyweight only" },
];

export const PROGRAM_SESSION_LENGTHS: ProgramChoice[] = [
  { value: "", label: "Flexible" },
  { value: "30 minutes", label: "~30 min" },
  { value: "45 minutes", label: "~45 min" },
  { value: "60 minutes", label: "~60 min" },
  { value: "75+ minutes", label: "75+ min" },
];

export function emptyProgramBrief(): ProgramBrief {
  return {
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
  };
}

export function emptyProgramDraft(): ProgramDraft {
  return { id: null, name: "", description: "", weeks: [] };
}

export function emptyDraftExercise(): DraftExercise {
  return { name: "", sets: "", reps: "", notes: "" };
}

export function clientDisplayName(c: {
  preferred_name?: string | null;
  name?: string | null;
  email?: string | null;
}): string {
  return c.preferred_name?.trim() || c.name?.trim() || c.email?.trim() || "Client";
}

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function mapIntakeGoal(primary?: string | null): string {
  const g = (primary || "").toLowerCase();
  if (g.includes("muscle") || g.includes("hypertrophy") || g.includes("gain")) return "muscle_gain";
  if (g.includes("fat") || g.includes("loss") || g.includes("recomp") || g.includes("lean")) return "fat_loss";
  if (g.includes("strength")) return "strength";
  if (g.includes("athlete") || g.includes("sport") || g.includes("performance")) return "athlete";
  if (g.includes("beginner") || g.includes("foundation")) return "beginner";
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

export function buildAudienceFromDeepDive(d: ClientDeepDive, c: CohortClient): string {
  const intake = d.intake as Record<string, unknown> | null | undefined;
  const parts: string[] = [clientDisplayName(c)];
  if (intake?.primary_goal) {
    const goal =
      formatIntakeGoal(String(intake.primary_goal)) ??
      String(intake.primary_goal).replace(/[_-]+/g, " ");
    parts.push(`Primary goal: ${goal}`);
  }
  if (intake?.motivation) parts.push(String(intake.motivation));
  const extra = intake?.extra as { goal_detail?: string } | undefined;
  if (extra?.goal_detail) parts.push(String(extra.goal_detail));
  if (intake?.injuries) parts.push(`Limitations: ${String(intake.injuries)}`);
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

export function prefillBriefFromIntake(brief: ProgramBrief, d: ClientDeepDive): ProgramBrief {
  const intake = d.intake as Record<string, unknown> | null | undefined;
  if (!intake) return brief;
  const next = { ...brief };
  const mappedGoal = mapIntakeGoal(intake.primary_goal as string | undefined);
  if (mappedGoal) next.goal = mappedGoal;
  if (intake.experience_level) next.experience = String(intake.experience_level);
  if (intake.sessions_per_week) next.daysPerWeek = clampNum(Number(intake.sessions_per_week), 1, 7);
  next.equipment = mapIntakeEquipment(
    intake.equipment ??
      (d.mobile?.onboarding as { available_equipment?: unknown } | undefined)?.available_equipment,
  );
  if (intake.time_per_session) next.sessionLength = mapSessionLength(Number(intake.time_per_session));
  const onboarding = d.mobile?.onboarding as { training_split?: string } | undefined;
  const mappedSplit = mapOnboardingSplit(onboarding?.training_split);
  if (mappedSplit) next.split = mappedSplit;
  const extra = intake.extra as { extra_notes?: string } | undefined;
  const notes = [extra?.extra_notes, intake.injuries ? `Injuries: ${intake.injuries}` : null].filter(Boolean);
  if (notes.length) next.extraNotes = notes.join("\n");
  return next;
}

export function stripEmDash(text: string): string {
  return text.replace(/\s*—\s*/g, " ").replace(/\s+/g, " ").trim();
}

/** Split dense "Goal · Split · …" copy into a clean title + unique meta chips. */
export function parseProgramHeadline(name: string, description = "") {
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

export function programToDraftWeeks(weeks: ProgramWeek[] | undefined | null): DraftWeek[] {
  return (weeks ?? [])
    .filter((w) => (w.workouts ?? []).length > 0 || (w.cardio ?? []).length > 0 || Boolean(w.cardio_target))
    .map((w, wi) => ({
    label: stripEmDash(w.label || `Week ${w.week ?? wi + 1}`),
    workouts: (w.workouts ?? []).map((d, di) => ({
      name: d.name || `Day ${d.day ?? di + 1}`,
      exercises: (d.exercises ?? []).map((e) => ({
        name: e.name ?? "",
        sets: e.sets ?? "",
        reps: e.reps ?? "",
        notes: e.notes ?? "",
      })),
    })),
    cardio: (w.cardio ?? [])
      .filter((session) => session && Number.isFinite(Number(session.weekday)))
      .map((session, ci) => ({
        id: String(session.id || `cardio-${wi}-${ci}`),
        weekday: Math.max(0, Math.min(6, Number(session.weekday))),
        modality: String(session.modality || ""),
        durationMin: String(Math.max(5, Math.min(180, Number(session.duration_min) || 20))),
        notes: String(session.notes || ""),
      })),
    cardioTarget: w.cardio_target?.mode === "weekly_target" ? {
      totalMinutes: String(Math.max(5, Number(w.cardio_target.total_minutes) || 150)),
      recommendedModality: String(w.cardio_target.recommended_modality || ""),
      recommendedSessionMinutes: String(Math.max(5, Number(w.cardio_target.recommended_session_minutes) || 30)),
      minSessionMinutes: String(Math.max(0, Number(w.cardio_target.min_session_minutes) || 0)),
      maxSessionMinutes: String(Math.max(0, Number(w.cardio_target.max_session_minutes) || 0)),
      allowClientModality: Boolean(w.cardio_target.allow_client_modality),
      notes: String(w.cardio_target.notes || ""),
    } : undefined,
  }));
}

export function generatedToDraft(result: GeneratedProgram): ProgramDraft {
  const description = [result.description?.trim(), result.coach_notes?.trim()].filter(Boolean).join("\n\n");
  return {
    id: null,
    name: result.name,
    description,
    weeks: programToDraftWeeks(result.weeks),
  };
}

export function draftToWeeks(draft: ProgramDraft): ProgramWeek[] {
  return draft.weeks.map((w, wi) => ({
    week: wi + 1,
    label: w.label.trim() || `Week ${wi + 1}`,
    workouts: w.workouts.map((day, di) => ({
      day: di + 1,
      name: day.name.trim() || `Day ${di + 1}`,
      exercises: day.exercises
        .filter((e) => e.name.trim())
        .map((e) => ({
          name: e.name.trim(),
          sets: e.sets.trim(),
          reps: e.reps.trim(),
          notes: e.notes.trim(),
        })),
    })),
    ...(w.cardio.length
      ? {
          cardio: w.cardio
            .filter((session) => session.modality.trim())
            .map((session, ci) => ({
              id: session.id || `cardio-${wi}-${ci}`,
              weekday: Math.max(0, Math.min(6, session.weekday)),
              modality: session.modality.trim(),
              duration_min: Math.max(
                5,
                Math.min(180, Number.parseInt(session.durationMin, 10) || 20),
              ),
              ...(session.notes.trim() ? { notes: session.notes.trim() } : {}),
            })),
        }
      : {}),
    ...(w.cardioTarget ? { cardio_target: {
      mode: "weekly_target" as const,
      total_minutes: Math.max(5, Math.min(1440, Number(w.cardioTarget.totalMinutes) || 150)),
      recommended_modality: w.cardioTarget.recommendedModality.trim() || undefined,
      recommended_session_minutes: Math.max(5, Math.min(180, Number(w.cardioTarget.recommendedSessionMinutes) || 30)),
      min_session_minutes: Math.max(0, Math.min(180, Number(w.cardioTarget.minSessionMinutes) || 0)) || undefined,
      max_session_minutes: Math.max(0, Math.min(360, Number(w.cardioTarget.maxSessionMinutes) || 0)) || undefined,
      allow_client_modality: w.cardioTarget.allowClientModality,
      notes: w.cardioTarget.notes.trim() || undefined,
    }} : {}),
  }));
}

export function countDraftTotals(draft: ProgramDraft): {
  weeks: number;
  workouts: number;
  exercises: number;
} {
  let workouts = 0;
  let exercises = 0;
  for (const w of draft.weeks) {
    workouts += w.workouts.length;
    for (const day of w.workouts) exercises += day.exercises.filter((e) => e.name.trim()).length;
  }
  return { weeks: draft.weeks.length, workouts, exercises };
}

export function formatProgramCreatedAt(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function goalLabel(value: string): string {
  return PROGRAM_GOALS.find((g) => g.value === value)?.label ?? value.replace(/_/g, " ");
}
