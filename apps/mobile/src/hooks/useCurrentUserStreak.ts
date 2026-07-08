import { useMemo } from "react";

import { getStreakDays } from "../lib/stats";
import { USE_DEV_MOCK_DATA } from "../lib/devMockData";
import type {
  CompletedWorkoutRecord,
  LeaderboardEntry,
  LeaderboardResponse,
} from "../types";
import { useLeaderboard } from "./useLeaderboard";

function resolveCurrentUserEntry(
  data: LeaderboardResponse | null,
  userId?: string | null,
): LeaderboardEntry | null {
  if (!data) {
    return null;
  }
  if (userId) {
    const matched = data.entries.find((entry) => entry.user_id === userId);
    if (matched) {
      return matched;
    }
    if (data.current_user_entry?.user_id === userId) {
      return data.current_user_entry;
    }
  }
  return (
    data.entries.find((entry) => entry.is_current_user) ??
    data.current_user_entry ??
    null
  );
}

/**
 * Single source of truth for the signed-in user's streak. The server streak
 * (streak_leaderboard, bucketed by the profile timezone) is authoritative and
 * is what drives the leaderboard rank, so every surface should show it. We fall
 * back to the on-device calculation only before the leaderboard has loaded or
 * when the user has no ranked row yet, so the number never renders blank.
 */
export function useCurrentUserStreak(
  accessToken: string | null,
  completedWorkouts: CompletedWorkoutRecord[],
  userId?: string | null,
): number {
  const { data } = useLeaderboard(accessToken, "streak");

  const localStreak = useMemo(
    () => getStreakDays(completedWorkouts),
    [completedWorkouts],
  );

  const serverStreak = useMemo(() => {
    const entry = resolveCurrentUserEntry(
      data as LeaderboardResponse | null,
      userId,
    );
    return entry ? entry.current_streak_days : null;
  }, [data, userId]);

  if (USE_DEV_MOCK_DATA) {
    return localStreak;
  }
  return serverStreak ?? localStreak;
}
