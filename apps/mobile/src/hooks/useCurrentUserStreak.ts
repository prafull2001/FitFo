import { useMemo } from "react";

import { resolveCurrentUserStreakDays } from "../lib/currentUserStreak";
import type { CompletedWorkoutRecord, LeaderboardResponse } from "../types";
import { useLeaderboard } from "./useLeaderboard";

export type {
  CurrentUserStreakState,
  ResolveCurrentUserStreakArgs,
} from "../lib/currentUserStreak";
export { resolveCurrentUserStreakDays } from "../lib/currentUserStreak";

/**
 * Signed-in user's workout streak. Uses {@link resolveCurrentUserStreakDays} so
 * profile, leaderboard, celebration, and rank banner stay in sync.
 */
export function useCurrentUserStreak(
  accessToken: string | null,
  completedWorkouts: CompletedWorkoutRecord[],
  userId?: string | null,
) {
  const { data, isLoading } = useLeaderboard(accessToken, "streak");

  return useMemo(
    () =>
      resolveCurrentUserStreakDays({
        accessToken,
        completedWorkouts,
        leaderboardData: data as LeaderboardResponse | null,
        userId,
        isLoading,
      }),
    [accessToken, completedWorkouts, data, isLoading, userId],
  );
}
