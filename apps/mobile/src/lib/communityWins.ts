/**
 * Auto-share workout PRs / notable wins / streak milestones into Community → Wins.
 * Best-effort — never blocks finishing a workout.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  createCommunityPost,
  type PostKind,
  type WorkoutSummary,
} from "./community";
import { getCompletedWorkoutVolume } from "./fitfo";
import {
  findSessionRepPr,
  formatRepPrMessage,
  formatWeightPrMessage,
  getWorkoutComparisonKey,
  listSessionWeightPrs,
  type SessionWeightPrDetail,
} from "./workoutProgressInsights";
import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";

const POSTED_KEY_PREFIX = "fitfo.community.auto_win.";
/** Celebrate early consistency, then the usual milestones. */
const STREAK_MILESTONES = new Set([3, 5, 7, 10, 14, 21, 30, 50, 75, 100]);

function formatPrChip(detail: SessionWeightPrDetail): string {
  const unit = detail.weightUnit ?? "lb";
  const weight =
    unit === "kg"
      ? Math.round(detail.displayWeight * 10) / 10
      : Math.round(detail.displayWeight);
  const weightLabel = unit === "kg" ? `${weight}kg` : `${weight} lb`;
  const reps = detail.reps > 0 ? ` x ${detail.reps}` : "";
  return `${detail.exerciseName} ${weightLabel}${reps}`.trim();
}

function weightPrLbs(detail: SessionWeightPrDetail): number {
  const unit = detail.weightUnit ?? "lb";
  if (unit === "kg") {
    return detail.displayWeight * 2.20462262;
  }
  return detail.displayWeight;
}

/** Prefer the PR with the biggest jump over prior max (not heaviest lift). */
function bestImprovementPr(
  weightPrs: SessionWeightPrDetail[],
): SessionWeightPrDetail | null {
  let best: SessionWeightPrDetail | null = null;
  let bestDelta = 0;
  for (const pr of weightPrs) {
    const prior = pr.priorMaxWeightLbs;
    if (!(prior > 0)) continue;
    const delta = weightPrLbs(pr) - prior;
    if (delta > bestDelta) {
      bestDelta = delta;
      best = pr;
    }
  }
  return best;
}

function buildPrBody(weightPrs: SessionWeightPrDetail[], repPrMessage: string | null): string {
  if (weightPrs.length === 1 && !repPrMessage) {
    return formatWeightPrMessage(weightPrs[0]);
  }

  const lines: string[] = [];
  if (weightPrs.length > 0) {
    lines.push(
      weightPrs.length === 1 ? "New PR 💪" : `${weightPrs.length} new PRs 💪`,
    );
    for (const pr of weightPrs.slice(0, 5)) {
      const unit = pr.weightUnit ?? "lb";
      const weight =
        unit === "kg"
          ? Math.round(pr.displayWeight * 10) / 10
          : Math.round(pr.displayWeight);
      const reps = pr.reps > 0 ? ` x ${pr.reps}` : "";
      lines.push(`• ${pr.exerciseName}: ${weight} ${unit}${reps}`);
    }
  }
  if (repPrMessage) {
    if (lines.length) lines.push("");
    lines.push(repPrMessage);
  }
  return lines.join("\n").trim();
}

function findVolumeWin(args: {
  completed: CompletedWorkoutRecord;
  priorWorkouts: readonly CompletedWorkoutRecord[];
}): { body: string; volume: number } | null {
  const key = getWorkoutComparisonKey(args.completed);
  if (!key) return null;

  const volume = getCompletedWorkoutVolume(args.completed.exercises ?? []);
  if (volume < 1000) return null;

  let priorBest = 0;
  for (const workout of args.priorWorkouts) {
    if (workout.id === args.completed.id) continue;
    if (getWorkoutComparisonKey(workout) !== key) continue;
    priorBest = Math.max(
      priorBest,
      getCompletedWorkoutVolume(workout.exercises ?? []),
    );
  }

  if (priorBest <= 0 || volume <= priorBest) return null;
  const deltaPct = Math.round(((volume - priorBest) / priorBest) * 100);
  if (deltaPct < 5) return null;

  const title = (args.completed.title || "this workout").trim();
  return {
    volume,
    body: `Volume PR on ${title}: ${Math.round(volume).toLocaleString()} lb moved — ${deltaPct}% above your previous best.`,
  };
}

function utcDateKey(d = new Date()): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function alreadyPosted(key: string): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(`${POSTED_KEY_PREFIX}${key}`);
    return Boolean(value);
  } catch {
    return false;
  }
}

async function markPosted(key: string): Promise<void> {
  try {
    await AsyncStorage.setItem(
      `${POSTED_KEY_PREFIX}${key}`,
      new Date().toISOString(),
    );
  } catch {
    // non-fatal
  }
}

function buildWorkoutSummary(args: {
  completed: CompletedWorkoutRecord;
  session: ActiveSessionPreview;
  durationSec: number;
  streakDays: number;
  prChip?: string;
  featuredPr?: SessionWeightPrDetail | null;
}): WorkoutSummary {
  const durationMin =
    args.durationSec > 0
      ? Math.max(1, Math.round(args.durationSec / 60))
      : undefined;
  const volume = getCompletedWorkoutVolume(args.completed.exercises ?? []);
  const summary: WorkoutSummary = {
    title: args.completed.title ?? args.session.title ?? undefined,
    duration_min: durationMin,
    volume: volume > 0 ? Math.round(volume) : undefined,
    streak: args.streakDays > 0 ? args.streakDays : undefined,
    pr: args.prChip,
    completed_workout_id: args.completed.id || undefined,
  };
  const featured = args.featuredPr;
  if (featured && featured.priorMaxWeightLbs > 0) {
    const delta = weightPrLbs(featured) - featured.priorMaxWeightLbs;
    if (delta > 0) {
      summary.pr_delta_lbs = Math.round(delta * 10) / 10;
      summary.pr_prior_lbs = Math.round(featured.priorMaxWeightLbs * 10) / 10;
    }
  }
  return summary;
}

export type AutoCommunityWinInput = {
  accessToken: string;
  /** Profile id for server-aligned seed keys (dedupe with API auto-wins). */
  userId?: string | null;
  session: ActiveSessionPreview;
  completed: CompletedWorkoutRecord;
  /** Lift snapshots from *before* this workout was saved. */
  liftSnapshots: readonly LiftLatestSetSnapshot[];
  priorWorkouts: readonly CompletedWorkoutRecord[];
  streakDays: number;
  durationSec: number;
};

/**
 * Detect PRs / notable wins / streak milestones from a finished session and
 * post to Wins. One session → one card: streak is folded into the PR/volume
 * post when both fire (streak still posts alone on milestone-only days).
 * Returns the primary post kind when something was shared, otherwise null.
 */
export async function shareSessionWinsToCommunity(
  input: AutoCommunityWinInput,
): Promise<PostKind | null> {
  const workoutId = input.completed.id?.trim();
  if (!workoutId || workoutId.startsWith("optimistic-")) {
    return null;
  }

  const exercises = (input.session.exercises ?? []) as ActiveExercisePreview[];
  // Only celebrate beating an existing record — first-ever logs aren't Wins posts.
  const weightPrs = listSessionWeightPrs(exercises, input.liftSnapshots).filter(
    (pr) => pr.priorMaxWeightLbs > 0,
  );
  const repPr = findSessionRepPr(
    exercises,
    input.priorWorkouts,
    input.liftSnapshots,
  );
  const meaningfulRepPr =
    repPr && repPr.priorMaxReps > 0 ? repPr : null;
  const volumeWin = findVolumeWin({
    completed: input.completed,
    priorWorkouts: input.priorWorkouts,
  });

  const hasPr = weightPrs.length > 0 || Boolean(meaningfulRepPr);
  const streakMilestone = STREAK_MILESTONES.has(input.streakDays)
    ? input.streakDays
    : null;
  const streakKey =
    streakMilestone != null
      ? `streak.${utcDateKey()}.${streakMilestone}`
      : null;

  let postedKind: PostKind | null = null;

  // 1) PR / volume — once per workout (includes streak on the same card).
  if ((hasPr || volumeWin) && !(await alreadyPosted(workoutId))) {
    let kind: PostKind = "win";
    let body = "";
    let prChip: string | undefined;

    let featuredPr: SessionWeightPrDetail | null = null;
    if (hasPr) {
      kind = "pr";
      body = buildPrBody(
        weightPrs,
        meaningfulRepPr ? formatRepPrMessage(meaningfulRepPr) : null,
      );
      featuredPr = bestImprovementPr(weightPrs);
      prChip = featuredPr
        ? formatPrChip(featuredPr)
        : meaningfulRepPr
          ? `${meaningfulRepPr.exerciseName} ${meaningfulRepPr.reps} reps`
          : undefined;
    } else if (volumeWin) {
      kind = "win";
      body = volumeWin.body;
    }

    if (body.trim()) {
      try {
        const profileId = input.userId?.trim();
        await createCommunityPost(input.accessToken, {
          channel: "wins",
          kind,
          body,
          workout_summary: buildWorkoutSummary({
            completed: input.completed,
            session: input.session,
            durationSec: input.durationSec,
            streakDays: input.streakDays,
            prChip,
            featuredPr,
          }),
          seed_key: profileId
            ? `auto_win:${profileId}:${workoutId}`
            : undefined,
        });
        await markPosted(workoutId);
        // Don't also post a separate streak card for this milestone day.
        if (streakKey) {
          await markPosted(streakKey);
        }
        postedKind = kind;
      } catch {
        // Feed may be unavailable — silent. Server auto-wins still run on save.
      }
    }
  }

  // 2) Streak-only — when this session had no PR/volume win to attach to.
  // (Cardio sessions share through shareCardioWinToCommunity below.)
  if (streakMilestone != null && streakKey && postedKind == null) {
    if (!(await alreadyPosted(streakKey))) {
      const body =
        streakMilestone === 3
          ? "3-day streak. Showing up is the hard part — keep stacking days."
          : `${streakMilestone}-day streak locked in. Consistency is the win.`;
      try {
        const profileId = input.userId?.trim();
        await createCommunityPost(input.accessToken, {
          channel: "wins",
          kind: "win",
          body,
          workout_summary: buildWorkoutSummary({
            completed: input.completed,
            session: input.session,
            durationSec: input.durationSec,
            streakDays: streakMilestone,
          }),
          seed_key: profileId
            ? `auto_win:${profileId}:streak:${utcDateKey()}:${streakMilestone}`
            : undefined,
        });
        await markPosted(streakKey);
        postedKind = "win";
      } catch {
        // Feed may be unavailable — silent. Server auto-wins still run on save.
      }
    }
  }

  return postedKind;
}

/* ------------------------------------------------------------------ */
/* Cardio → feed                                                       */
/* ------------------------------------------------------------------ */

function formatCardioDuration(durationSec: number): string {
  const total = Math.max(0, Math.round(durationSec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** "9:15 /mi" from elapsed seconds over miles. */
function formatPacePerMile(durationSec: number, miles: number): string | null {
  if (!(miles > 0) || !(durationSec > 0)) {
    return null;
  }
  const paceSec = durationSec / miles;
  if (!Number.isFinite(paceSec) || paceSec <= 0 || paceSec > 60 * 60) {
    return null;
  }
  const mins = Math.floor(paceSec / 60);
  const secs = Math.round(paceSec % 60);
  const carried = secs === 60;
  return `${carried ? mins + 1 : mins}:${String(carried ? 0 : secs).padStart(2, "0")} /mi`;
}

export type CardioCommunityWinInput = {
  accessToken: string;
  /** Profile id for server-aligned seed keys. */
  userId?: string | null;
  /** Real (non-optimistic) completed workout id for this cardio session. */
  completedWorkoutId: string;
  /** Display title, e.g. "Outdoor Run" / "Incline Walk". */
  title: string;
  /** Normalized modality key, e.g. "run", "bike", "incline_walk". */
  modality: string;
  durationSec: number;
  distanceMi?: number | null;
  streakDays: number;
  /** "gps" | "timer" | "quick" — GPS efforts get the richer card copy. */
  source?: string | null;
  /**
   * Athlete's previous longest distance (miles) for this modality — when the
   * new session beats it, the card upgrades to a PR post.
   */
  priorLongestMi?: number | null;
};

/**
 * Share a finished cardio session to the Wins feed — the cardio counterpart of
 * shareSessionWinsToCommunity, so runs and rides celebrate the same way lifts
 * do. Skips tiny sessions (< 1 mi and < 15 min) to keep the feed high-signal.
 * Best-effort: never throws.
 */
export async function shareCardioWinToCommunity(
  input: CardioCommunityWinInput,
): Promise<boolean> {
  const workoutId = input.completedWorkoutId?.trim();
  if (!workoutId || workoutId.startsWith("optimistic-")) {
    return false;
  }

  const minutes = Math.round(input.durationSec / 60);
  const miles = input.distanceMi ?? 0;
  const hasDistance = miles >= 1;
  if (!hasDistance && minutes < 15) {
    return false;
  }
  if (await alreadyPosted(workoutId)) {
    return false;
  }

  const title = input.title.trim() || "Cardio";
  const distanceLabel = hasDistance
    ? `${miles >= 10 ? miles.toFixed(1) : (Math.round(miles * 100) / 100).toString()} mi`
    : null;
  const paceLabel = hasDistance
    ? formatPacePerMile(input.durationSec, miles)
    : null;

  // Distance PR: beat the previous longest for this modality by any margin
  // (requires a real prior — a first-ever session isn't a record).
  const priorLongest = input.priorLongestMi ?? 0;
  const isDistancePr = hasDistance && priorLongest > 0 && miles > priorLongest;

  const baseLine = distanceLabel
    ? `${title}: ${distanceLabel} in ${formatCardioDuration(input.durationSec)}${
        paceLabel ? ` (${paceLabel})` : ""
      }.`
    : `${title}: ${minutes} min in the bank.`;
  const body = isDistancePr
    ? `Longest ${title.toLowerCase()} yet 🏆 ${baseLine}`
    : baseLine;

  const summary: WorkoutSummary = {
    title,
    duration_min: Math.max(1, minutes),
    streak: input.streakDays > 0 ? input.streakDays : undefined,
    completed_workout_id: workoutId,
    cardio_modality: input.modality || undefined,
    cardio_distance_mi: hasDistance
      ? Math.round(miles * 100) / 100
      : undefined,
    cardio_pace_label: paceLabel ?? undefined,
  };
  if (isDistancePr && distanceLabel) {
    summary.pr = `Longest: ${distanceLabel}`;
  }

  try {
    const profileId = input.userId?.trim();
    await createCommunityPost(input.accessToken, {
      channel: "wins",
      kind: isDistancePr ? "pr" : "win",
      body,
      workout_summary: summary,
      seed_key: profileId ? `auto_cardio:${profileId}:${workoutId}` : undefined,
    });
    await markPosted(workoutId);
    return true;
  } catch {
    // Feed may be unavailable — silent, same contract as the strength path.
    return false;
  }
}
