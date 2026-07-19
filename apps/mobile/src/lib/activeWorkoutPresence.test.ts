import { describe, expect, it } from "vitest";

import {
  compareLiveLeaderboardByCompletion,
  sortLiveLeaderboardEntries,
} from "./activeWorkoutPresence";

describe("live leaderboard completion sort", () => {
  it("ranks athletes closest to finishing first", () => {
    const sorted = sortLiveLeaderboardEntries([
      {
        rank: 1,
        user_id: "a",
        completed_set_count: 2,
        total_set_count: 20,
        elapsed_seconds: 600,
      },
      {
        rank: 2,
        user_id: "b",
        completed_set_count: 18,
        total_set_count: 20,
        elapsed_seconds: 3000,
      },
      {
        rank: 3,
        user_id: "c",
        completed_set_count: 9,
        total_set_count: 12,
        elapsed_seconds: 1200,
      },
    ]);

    expect(sorted.map((entry) => entry.user_id)).toEqual(["b", "c", "a"]);
    expect(sorted.map((entry) => entry.rank)).toEqual([1, 2, 3]);
  });

  it("breaks ties by remaining sets then elapsed time", () => {
    expect(
      compareLiveLeaderboardByCompletion(
        {
          user_id: "a",
          completed_set_count: 10,
          total_set_count: 12,
          elapsed_seconds: 900,
        },
        {
          user_id: "b",
          completed_set_count: 10,
          total_set_count: 12,
          elapsed_seconds: 600,
        },
      ),
    ).toBeGreaterThan(0);
  });
});
