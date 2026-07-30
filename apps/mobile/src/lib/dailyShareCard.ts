/**
 * The daily share text — FitFo's version of the Wordle emoji grid.
 *
 * Design goals (straight from the community-feed research): zero writing
 * required, no risk of embarrassment, and instantly understandable to someone
 * who has never opened FitFo, so it can be dropped into a group chat as
 * daily proof-of-work. Pure module (no react-native imports) so it stays
 * vitest-testable like communityWins/workoutShareStats.
 */

import type { WorkoutShareStats } from "./workoutShareStats";

export interface DailyShareTextOptions {
  streakDays?: number;
}

export function buildDailyShareText(
  stats: WorkoutShareStats,
  { streakDays = 0 }: DailyShareTextOptions = {},
): string {
  const lines: string[] = [];

  lines.push(streakDays > 0 ? `Fitfo · Day ${streakDays} 🔥` : "Fitfo ✅");

  const title = stats.title.trim() || "Workout";
  lines.push(`${title} · ${stats.durationLabel}`);

  const workLine = [stats.volumeLabel, stats.setsLabel]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" · ");
  if (workLine) {
    lines.push(workLine);
  }

  if (stats.hasPersonalRecord && stats.topLift) {
    const prWord = stats.prCount > 1 ? `${stats.prCount} PRs` : "PR";
    lines.push(`🏅 ${prWord} · ${stats.topLift.exerciseName} ${stats.topLift.label}`);
  } else if (stats.topLift) {
    lines.push(`Top set · ${stats.topLift.exerciseName} ${stats.topLift.label}`);
  }

  lines.push("fitfo.app");
  return lines.join("\n");
}
