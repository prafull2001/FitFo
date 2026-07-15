import type { LeaderboardEntry, LeaderboardResponse } from "../types";

/** Resolve the signed-in user's streak row from a leaderboard payload. */
export function resolveCurrentUserLeaderboardEntry(
  data: LeaderboardResponse | null | undefined,
  userId?: string | null,
): LeaderboardEntry | null {
  if (!data) {
    return null;
  }

  const entries = Array.isArray(data.entries) ? data.entries : [];
  const pinned = data.current_user_entry ?? null;

  // Prefer the dedicated out-of-top-list row — reliable when rank > limit.
  if (userId && pinned?.user_id === userId) {
    return pinned;
  }
  if (pinned?.is_current_user) {
    return pinned;
  }

  if (userId) {
    const matched = entries.find((entry) => entry.user_id === userId);
    if (matched) {
      return matched;
    }
  }

  return (
    entries.find((entry) => entry.is_current_user) ??
    pinned ??
    null
  );
}
