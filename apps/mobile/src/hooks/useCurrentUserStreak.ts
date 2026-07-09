import { useMemo } from "react";

import { resolveCurrentUserLeaderboardEntry } from "../lib/leaderboardCurrentUser";
import { getStreakDays } from "../lib/stats";
import { USE_DEV_MOCK_DATA } from "../lib/devMockData";
import type { CompletedWorkoutRecord } from "../types";
import { useLeaderboard } from "./useLeaderboard";

export interface CurrentUserStreakState {
  streakDays: number;
  /** True while waiting on the authoritative server streak row. */
  isLoading: boolean;
}

/**
 * Signed-in user's workout streak. The server value (profile timezone bucketed
 * streak_leaderboard RPC) is authoritative and matches the leaderboard rank.
 * Local getStreakDays() is only used before the board loads or when signed out.
 */
export function useCurrentUserStreak(
  accessToken: string | null,
  completedWorkouts: CompletedWorkoutRecord[],
  userId?: string | null,
): CurrentUserStreakState {
  const { data, isLoading } = useLeaderboard(accessToken, "streak");

  const localStreak = useMemo(
    () => getStreakDays(completedWorkouts),
    [completedWorkouts],
  );

  const serverEntry = useMemo(
    () => resolveCurrentUserLeaderboardEntry(data, userId),
    [data, userId],
  );

  if (USE_DEV_MOCK_DATA) {
    return { streakDays: localStreak, isLoading: false };
  }

  if (serverEntry != null) {
    return {
      streakDays: serverEntry.current_streak_days,
      isLoading: false,
    };
  }

  if (accessToken && isLoading) {
    return { streakDays: 0, isLoading: true };
  }

  return { streakDays: localStreak, isLoading: false };
}
