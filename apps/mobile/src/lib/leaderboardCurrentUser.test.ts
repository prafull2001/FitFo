import { describe, expect, it } from "vitest";

import { resolveCurrentUserLeaderboardEntry } from "./leaderboardCurrentUser";
import type { LeaderboardEntry, LeaderboardResponse } from "../types";

function entry(
  overrides: Partial<LeaderboardEntry> & Pick<LeaderboardEntry, "user_id" | "rank">,
): LeaderboardEntry {
  return {
    username: "user",
    full_name: "User",
    avatar_url: null,
    current_streak_days: 0,
    longest_streak_days: 0,
    fitfo_score: 0,
    total_workouts: 0,
    is_current_user: false,
    is_live: false,
    ...overrides,
  };
}

describe("resolveCurrentUserLeaderboardEntry", () => {
  it("prefers current_user_entry when the viewer ranks outside the top list", () => {
    const viewerId = "viewer-id";
    const data: LeaderboardResponse = {
      entries: [
        entry({ user_id: "leader", rank: 1, current_streak_days: 50 }),
      ],
      current_user_entry: entry({
        user_id: viewerId,
        rank: 106,
        current_streak_days: 2,
        is_current_user: true,
      }),
      total_participants: 200,
      total_users: 200,
    };

    expect(resolveCurrentUserLeaderboardEntry(data, viewerId)?.current_streak_days).toBe(
      2,
    );
  });
});
