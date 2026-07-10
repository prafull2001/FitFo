import { resolveCurrentUserLeaderboardEntry } from "./leaderboardCurrentUser";
import { getStreakDays } from "./stats";
import { USE_DEV_MOCK_DATA } from "./devMockData";
import type { CompletedWorkoutRecord, LeaderboardResponse } from "../types";

export interface CurrentUserStreakState {
  streakDays: number;
  /** True while waiting on the authoritative server streak row. */
  isLoading: boolean;
}

export interface ResolveCurrentUserStreakArgs {
  accessToken: string | null;
  completedWorkouts: CompletedWorkoutRecord[];
  leaderboardData: LeaderboardResponse | null | undefined;
  userId?: string | null;
  isLoading?: boolean;
}

/**
 * Single source of truth for the signed-in user's streak count.
 *
 * Server streak (profile timezone via streak_leaderboard RPC) drives rank.
 * Local getStreakDays() fills gaps before the board loads, when signed out,
 * and when device workouts are ahead of a stale cache (same-day completion).
 */
export function resolveCurrentUserStreakDays(
  args: ResolveCurrentUserStreakArgs,
): CurrentUserStreakState {
  const {
    accessToken,
    completedWorkouts,
    leaderboardData,
    userId,
    isLoading = false,
  } = args;

  const localStreak = getStreakDays(completedWorkouts);

  if (USE_DEV_MOCK_DATA) {
    return { streakDays: localStreak, isLoading: false };
  }

  const serverEntry = resolveCurrentUserLeaderboardEntry(leaderboardData, userId);

  if (serverEntry != null) {
    return {
      streakDays: Math.max(serverEntry.current_streak_days, localStreak),
      isLoading: false,
    };
  }

  if (accessToken && isLoading) {
    return { streakDays: 0, isLoading: true };
  }

  return { streakDays: localStreak, isLoading: false };
}
