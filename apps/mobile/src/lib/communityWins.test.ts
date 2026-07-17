import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createCommunityPost,
  storage,
  listSessionWeightPrs,
  findSessionRepPr,
} = vi.hoisted(() => {
  const map = new Map<string, string>();
  return {
    createCommunityPost: vi.fn(async () => ({ id: "post-1" })),
    listSessionWeightPrs: vi.fn(() => []),
    findSessionRepPr: vi.fn(() => null),
    storage: {
      getItem: vi.fn(async (key: string) => map.get(key) ?? null),
      setItem: vi.fn(async (key: string, value: string) => {
        map.set(key, value);
      }),
      clear: () => map.clear(),
    },
  };
});

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: storage,
}));

vi.mock("./community", () => ({
  createCommunityPost,
}));

vi.mock("./workoutProgressInsights", () => ({
  listSessionWeightPrs,
  findSessionRepPr,
  formatRepPrMessage: () => "",
  formatWeightPrMessage: (pr: { exerciseName: string }) => `New PR: ${pr.exerciseName}`,
  getWorkoutComparisonKey: () => null,
}));

vi.mock("./fitfo", () => ({
  getCompletedWorkoutVolume: () => 0,
}));

import { shareSessionWinsToCommunity } from "./communityWins";

describe("shareSessionWinsToCommunity streak posts", () => {
  beforeEach(() => {
    storage.clear();
    createCommunityPost.mockClear();
    listSessionWeightPrs.mockReturnValue([]);
    findSessionRepPr.mockReturnValue(null);
  });

  it("posts a streak milestone even without PRs", async () => {
    const kind = await shareSessionWinsToCommunity({
      accessToken: "tok",
      userId: "user-1",
      session: { id: "s1", title: "Push", exercises: [] } as never,
      completed: { id: "w1", title: "Push", exercises: [] } as never,
      liftSnapshots: [],
      priorWorkouts: [],
      streakDays: 7,
      durationSec: 3600,
    });

    expect(kind).toBe("win");
    expect(createCommunityPost).toHaveBeenCalledTimes(1);
    expect(createCommunityPost).toHaveBeenCalledWith(
      "tok",
      expect.objectContaining({
        channel: "wins",
        kind: "win",
        body: expect.stringContaining("7-day streak"),
        workout_summary: expect.objectContaining({ streak: 7 }),
        seed_key: expect.stringMatching(/^auto_win:user-1:streak:\d{4}-\d{2}-\d{2}:7$/),
      }),
    );
  });

  it("does not double-post the same streak milestone the same day", async () => {
    const input = {
      accessToken: "tok",
      session: { id: "s1", title: "Push", exercises: [] } as never,
      completed: { id: "w1", title: "Push", exercises: [] } as never,
      liftSnapshots: [],
      priorWorkouts: [],
      streakDays: 3,
      durationSec: 1800,
    };

    await shareSessionWinsToCommunity(input);
    await shareSessionWinsToCommunity({
      ...input,
      completed: { id: "w2", title: "Pull", exercises: [] } as never,
    });

    expect(createCommunityPost).toHaveBeenCalledTimes(1);
  });

  it("skips non-milestone streak lengths", async () => {
    const kind = await shareSessionWinsToCommunity({
      accessToken: "tok",
      session: { id: "s1", title: "Push", exercises: [] } as never,
      completed: { id: "w1", title: "Push", exercises: [] } as never,
      liftSnapshots: [],
      priorWorkouts: [],
      streakDays: 4,
      durationSec: 1800,
    });

    expect(kind).toBeNull();
    expect(createCommunityPost).not.toHaveBeenCalled();
  });

  it("posts only one card when PR and streak milestone fire together", async () => {
    listSessionWeightPrs.mockReturnValue([
      {
        exerciseName: "Bench Press",
        displayWeight: 225,
        weightUnit: "lb",
        reps: 3,
        priorMaxWeightLbs: 205,
      },
    ]);

    const kind = await shareSessionWinsToCommunity({
      accessToken: "tok",
      userId: "user-1",
      session: { id: "s1", title: "Push", exercises: [{ name: "Bench" }] } as never,
      completed: { id: "w1", title: "Push", exercises: [] } as never,
      liftSnapshots: [],
      priorWorkouts: [],
      streakDays: 3,
      durationSec: 3600,
    });

    expect(kind).toBe("pr");
    expect(createCommunityPost).toHaveBeenCalledTimes(1);
    expect(createCommunityPost).toHaveBeenCalledWith(
      "tok",
      expect.objectContaining({
        kind: "pr",
        workout_summary: expect.objectContaining({ streak: 3 }),
        seed_key: "auto_win:user-1:w1",
      }),
    );
  });
});
