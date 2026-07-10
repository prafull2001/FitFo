import { describe, expect, it } from "vitest";

import { resolveCurrentUserStreakDays } from "../lib/currentUserStreak";
import type { LeaderboardResponse } from "../types";

function entry(
  overrides: Partial<LeaderboardResponse["entries"][number]> &
    Pick<LeaderboardResponse["entries"][number], "user_id">,
): LeaderboardResponse["entries"][number] {
  return {
    rank: 1,
    username: "member",
    full_name: "Member",
    avatar_url: null,
    current_streak_days: 0,
    longest_streak_days: 0,
    total_workouts: 0,
    is_current_user: false,
    last_workout_id: null,
    last_workout_title: null,
    last_workout_completed_at: null,
    last_workout_exercise_count: null,
    ...overrides,
  };
}

describe("resolveCurrentUserStreakDays", () => {
  const viewerId = "viewer-1";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const twoDayWorkouts = [
    {
      id: "1",
      completed_at: today.toISOString(),
      exercises: [],
    },
    {
      id: "2",
      completed_at: yesterday.toISOString(),
      exercises: [],
    },
  ] as never;

  it("prefers the higher of server and local streak counts", () => {
    const data: LeaderboardResponse = {
      entries: [],
      current_user_entry: entry({
        user_id: viewerId,
        is_current_user: true,
        current_streak_days: 1,
      }),
      total_participants: 1,
      total_users: 1,
    };

    expect(
      resolveCurrentUserStreakDays({
        accessToken: "token",
        completedWorkouts: twoDayWorkouts,
        leaderboardData: data,
        userId: viewerId,
      }).streakDays,
    ).toBe(2);
  });

  it("uses the server streak when it is ahead of local history", () => {
    const data: LeaderboardResponse = {
      entries: [],
      current_user_entry: entry({
        user_id: viewerId,
        is_current_user: true,
        current_streak_days: 5,
      }),
      total_participants: 1,
      total_users: 1,
    };

    expect(
      resolveCurrentUserStreakDays({
        accessToken: "token",
        completedWorkouts: twoDayWorkouts,
        leaderboardData: data,
        userId: viewerId,
      }).streakDays,
    ).toBe(5);
  });

  it("falls back to local streak when the server row is missing", () => {
    expect(
      resolveCurrentUserStreakDays({
        accessToken: null,
        completedWorkouts: twoDayWorkouts,
        leaderboardData: null,
        userId: viewerId,
      }).streakDays,
    ).toBe(2);
  });
});
