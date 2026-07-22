import { SLOT_KEYS, type CustomFood, type SlotState } from "@/lib/demoMeals";
import type { DemoConfig, PlannedDay } from "@/lib/demoProgram";

/**
 * The member's session, kept alive across a trip out of the app and back.
 *
 * Buying the meal plan happens on its own page, so the app unmounts and comes
 * back. Without this the member would land on the intake again with their
 * program, their edits and their logged day gone, which is not what leaving a
 * screen for thirty seconds does on a phone.
 *
 * sessionStorage rather than localStorage on purpose: it is per tab, so two
 * people on one machine never see each other's session, and a fresh tab always
 * starts clean at the intake.
 *
 * Anything unreadable, from another version, or the wrong shape is treated as
 * no session at all. A bad value must never leave someone staring at a blank
 * app: the worst it can cost is answering the intake again.
 */

export type LoggedCardio = { type: string; minutes: string; intensity: string };

/** Which membership the member tapped on the offer page, if any. */
export type DemoOffer = "coaching-3mo" | "coaching-monthly" | "community";

const OFFERS: readonly DemoOffer[] = ["coaching-3mo", "coaching-monthly", "community"];

export const isDemoOffer = (v: unknown): v is DemoOffer =>
  typeof v === "string" && (OFFERS as readonly string[]).includes(v);

/** One set of an in-progress workout, exactly as it sits in the tracker. */
export type ActiveWorkoutSet = {
  loggedWeight: string;
  loggedReps: string;
  rir: string;
  completed: boolean;
  skipped: boolean;
  target: number;
};

export type ActiveWorkoutExercise = {
  name: string;
  weight: number;
  repLo: number;
  repHi: number;
  restSeconds: number;
  last: { weight: number; reps: number } | null;
  sets: ActiveWorkoutSet[];
};

/**
 * A workout the member is in the middle of. Saved set by set, so a reload
 * mid-session puts them back exactly where they were with everything they
 * logged still logged.
 */
export type ActiveWorkout = {
  dayName: string;
  /** Epoch ms when the session started; the clock picks back up from it. */
  startedAt: number;
  exercises: ActiveWorkoutExercise[];
};

export type WorkoutSummaryExercise = {
  name: string;
  setsLogged: number;
  topWeight: number;
  topReps: number;
};

/** What a finished workout leaves behind for the profile's history. */
export type WorkoutSummary = {
  name: string;
  setsLogged: number;
  totalVolume: number;
  durationSec: number;
  exercises: WorkoutSummaryExercise[];
};

export type DemoSession = {
  version: number;
  /** The membership this session was started for. Absent on direct visits. */
  offer?: DemoOffer;
  /** What the intake produced. */
  config: DemoConfig;
  /** The member's program, including anything they renamed or edited. */
  program: PlannedDay[];
  planReady: boolean;
  /** When the coaches' build lands (epoch ms). Absent when nothing is owed. */
  planDueAt?: number;
  /** Week availability, Mon..Sun, and the option they picked against it. */
  available: boolean[];
  weekChoice: { key: string; id: string } | null;
  /** The add-on, and whether the coaches had finished writing it. */
  mealPlanOn: boolean;
  mealPlanReady: boolean;
  /** When the written meals land (epoch ms). Absent when nothing is owed. */
  mealDueAt?: number;
  /** What they have done since: the checklist and the day's log. */
  workoutDone: boolean;
  checkinDone: boolean;
  deloadFlagged: boolean;
  slots: SlotState[];
  custom: CustomFood[];
  cardio: LoggedCardio | null;
  /** The workout in flight, if a session is mid-way. */
  activeWorkout: ActiveWorkout | null;
  /** Every workout finished this session, newest last. */
  completedWorkouts: WorkoutSummary[];
};

const KEY = "fitfo.demo.session";
const VERSION = 2;

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isArrOf = <T>(v: unknown, each: (x: unknown) => x is T): v is T[] =>
  Array.isArray(v) && v.every(each);

const isExercise = (v: unknown): boolean =>
  isRec(v) &&
  isStr(v.name) &&
  isNum(v.sets) &&
  isNum(v.repLo) &&
  isNum(v.repHi) &&
  isNum(v.weight);

const isPlannedDay = (v: unknown): v is PlannedDay =>
  isRec(v) && isStr(v.name) && Array.isArray(v.exercises) && v.exercises.every(isExercise);

const isTargets = (v: unknown): boolean =>
  isRec(v) &&
  isNum(v.kcal) &&
  isNum(v.p) &&
  isNum(v.c) &&
  isNum(v.f) &&
  isNum(v.weeklyPct);

const isDietary = (v: unknown): boolean =>
  isRec(v) &&
  isArrOf(v.patterns, isStr) &&
  isArrOf(v.allergens, isStr) &&
  isArrOf(v.dislikes, isStr);

const isConfig = (v: unknown): v is DemoConfig =>
  isRec(v) &&
  isStr(v.programName) &&
  isStr(v.splitKey) &&
  isNum(v.preferredDays) &&
  isTargets(v.targets) &&
  isStr(v.goal) &&
  isNum(v.weightLb) &&
  isDietary(v.dietary) &&
  isBool(v.pending);

const isSlot = (v: unknown): v is SlotState => isRec(v) && isNum(v.idx) && isBool(v.logged);

const isCustomFood = (v: unknown): v is CustomFood =>
  isRec(v) &&
  isStr(v.id) &&
  isStr(v.nm) &&
  isNum(v.kcal) &&
  isNum(v.p) &&
  isNum(v.c) &&
  isNum(v.f) &&
  isStr(v.at) &&
  (v.day === undefined || isNum(v.day)) &&
  (v.detail === undefined || isStr(v.detail));

const isCardio = (v: unknown): v is LoggedCardio =>
  isRec(v) && isStr(v.type) && isStr(v.minutes) && isStr(v.intensity);

const isWeekChoice = (v: unknown): v is { key: string; id: string } =>
  isRec(v) && isStr(v.key) && isStr(v.id);

const isLastSet = (v: unknown): v is { weight: number; reps: number } =>
  isRec(v) && isNum(v.weight) && isNum(v.reps);

const isActiveSet = (v: unknown): v is ActiveWorkoutSet =>
  isRec(v) &&
  isStr(v.loggedWeight) &&
  isStr(v.loggedReps) &&
  isStr(v.rir) &&
  isBool(v.completed) &&
  isBool(v.skipped) &&
  isNum(v.target);

const isActiveExercise = (v: unknown): v is ActiveWorkoutExercise =>
  isRec(v) &&
  isStr(v.name) &&
  isNum(v.weight) &&
  isNum(v.repLo) &&
  isNum(v.repHi) &&
  isNum(v.restSeconds) &&
  (v.last === null || isLastSet(v.last)) &&
  isArrOf(v.sets, isActiveSet) &&
  v.sets.length > 0;

const isActiveWorkout = (v: unknown): v is ActiveWorkout =>
  isRec(v) &&
  isStr(v.dayName) &&
  isNum(v.startedAt) &&
  isArrOf(v.exercises, isActiveExercise) &&
  v.exercises.length > 0;

const isSummaryExercise = (v: unknown): v is WorkoutSummaryExercise =>
  isRec(v) &&
  isStr(v.name) &&
  isNum(v.setsLogged) &&
  isNum(v.topWeight) &&
  isNum(v.topReps);

const isWorkoutSummary = (v: unknown): v is WorkoutSummary =>
  isRec(v) &&
  isStr(v.name) &&
  isNum(v.setsLogged) &&
  isNum(v.totalVolume) &&
  isNum(v.durationSec) &&
  isArrOf(v.exercises, isSummaryExercise);

function isDemoSession(v: unknown): v is DemoSession {
  return (
    isRec(v) &&
    v.version === VERSION &&
    (v.offer === undefined || isDemoOffer(v.offer)) &&
    isConfig(v.config) &&
    isArrOf(v.program, isPlannedDay) &&
    v.program.length > 0 &&
    isBool(v.planReady) &&
    (v.planDueAt === undefined || isNum(v.planDueAt)) &&
    (v.mealDueAt === undefined || isNum(v.mealDueAt)) &&
    isArrOf(v.available, isBool) &&
    v.available.length === 7 &&
    (v.weekChoice === null || isWeekChoice(v.weekChoice)) &&
    isBool(v.mealPlanOn) &&
    isBool(v.mealPlanReady) &&
    isBool(v.workoutDone) &&
    isBool(v.checkinDone) &&
    isBool(v.deloadFlagged) &&
    isArrOf(v.slots, isSlot) &&
    v.slots.length === SLOT_KEYS.length &&
    isArrOf(v.custom, isCustomFood) &&
    (v.cardio === null || isCardio(v.cardio)) &&
    (v.activeWorkout === null || isActiveWorkout(v.activeWorkout)) &&
    isArrOf(v.completedWorkouts, isWorkoutSummary)
  );
}

/** The session for this tab, or null for anyone starting fresh. */
export function readDemoSession(): DemoSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isDemoSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Saved on every change, so a trip out of the app can never cost anything. */
export function writeDemoSession(session: Omit<DemoSession, "version">): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ version: VERSION, ...session }));
  } catch {
    // A full or blocked store is not worth breaking the app over.
  }
}
