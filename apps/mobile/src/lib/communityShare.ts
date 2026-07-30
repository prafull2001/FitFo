/**
 * Share text for a community feed post — the outward-facing version of a win.
 *
 * Same design bar as the daily share card (dailyShareCard.ts): instantly
 * understandable to someone who has never opened FitFo, no writing required,
 * safe to drop into any group chat. Pure module so it stays vitest-testable.
 */

import type { CommunityPost } from "./community";

export function buildCommunityPostShareText(post: CommunityPost): string {
  const w = post.workout_summary ?? null;
  const firstName =
    post.author?.name?.trim().split(/\s+/)[0] || "A FitFo member";

  const lines: string[] = [];
  const body = (post.body ?? "").trim();
  if (body) {
    lines.push(body);
  } else if (w?.pr) {
    lines.push(`${firstName} just hit a PR on Fitfo 🏅`);
  } else if ((w?.streak ?? 0) > 1) {
    lines.push(`${firstName} is on a ${w?.streak}-day streak on Fitfo 🔥`);
  } else {
    lines.push(`${firstName} just logged a workout on Fitfo ✅`);
  }

  const bits: string[] = [];
  if (w?.title) {
    bits.push(w.title);
  }
  if (w?.duration_min && w.duration_min > 0) {
    bits.push(`${Math.round(w.duration_min)} min`);
  }
  if (w?.volume && w.volume > 0) {
    bits.push(`${Math.round(w.volume).toLocaleString("en-US")} lb moved`);
  }
  if (w?.cardio_distance_mi && w.cardio_distance_mi > 0) {
    bits.push(`${w.cardio_distance_mi} mi`);
  }
  if (w?.cardio_pace_label) {
    bits.push(w.cardio_pace_label);
  }
  if (w?.pr) {
    bits.push(`PR: ${w.pr}`);
  }
  if (bits.length > 0) {
    lines.push(bits.join(" · "));
  }

  lines.push("fitfo.app");
  return lines.join("\n");
}
