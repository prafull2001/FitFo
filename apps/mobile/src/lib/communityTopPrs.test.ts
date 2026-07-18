import { describe, expect, it } from "vitest";

import {
  formatPrImprovement,
  parsePrLift,
  rankTopPrPosts,
  resolvePrChip,
  splitWinsFeedWithTopPrs,
  type RankablePrPost,
} from "./communityTopPrs";

function prPost(
  id: string,
  pr: string,
  opts: {
    volume?: number;
    created_at?: string;
    kind?: string;
    pr_delta_lbs?: number;
    pr_prior_lbs?: number;
    body?: string;
  } = {},
): RankablePrPost {
  return {
    id,
    kind: opts.kind ?? "pr",
    body: opts.body ?? null,
    workout_summary: {
      volume: opts.volume ?? 10_000,
      pr,
      pr_delta_lbs: opts.pr_delta_lbs,
      pr_prior_lbs: opts.pr_prior_lbs,
    },
    created_at: opts.created_at ?? "2026-07-18T12:00:00.000Z",
  };
}

describe("resolvePrChip", () => {
  it("uses workout_summary.pr when present", () => {
    expect(resolvePrChip(prPost("a", "Bench 225 lb x 3"))).toBe(
      "Bench 225 lb x 3",
    );
  });

  it("falls back to New PR body line", () => {
    expect(
      resolvePrChip({
        id: "a",
        kind: "pr",
        body: "New PR: Sldls 135 lb x 6",
        created_at: "2026-07-18T12:00:00.000Z",
        workout_summary: { pr: "" },
      }),
    ).toBe("Sldls 135 lb x 6");
  });

  it("returns null when nothing usable", () => {
    expect(
      resolvePrChip({
        id: "a",
        kind: "pr",
        body: "Keep going",
        created_at: "2026-07-18T12:00:00.000Z",
        workout_summary: {},
      }),
    ).toBeNull();
  });
});

describe("parsePrLift", () => {
  it("parses lb x reps", () => {
    expect(parsePrLift("Sldls 135 lb x 6")).toEqual({
      weightLbs: 135,
      reps: 6,
    });
  });
});

describe("rankTopPrPosts", () => {
  it("ranks by pounds improved, not absolute weight", () => {
    const posts = [
      prPost("heavy", "Deadlift 405 lb x 1", {
        pr_delta_lbs: 5,
        pr_prior_lbs: 400,
      }),
      prPost("jump", "Calf Raise 140 kg x 12", {
        pr_delta_lbs: 66,
        pr_prior_lbs: 242,
      }),
      prPost("mid", "Bench 225 lb x 3", {
        pr_delta_lbs: 20,
        pr_prior_lbs: 205,
      }),
    ];
    expect(rankTopPrPosts(posts, 3).map((p) => p.id)).toEqual([
      "jump",
      "mid",
      "heavy",
    ]);
  });

  it("falls back to recent PR chips when no deltas exist yet", () => {
    const posts = [
      prPost("old", "Curl 40 lb x 12", {
        created_at: "2026-07-18T10:00:00.000Z",
      }),
      prPost("new", "Sldls 135 lb x 6", {
        created_at: "2026-07-18T14:00:00.000Z",
      }),
      prPost("mid", "Bench 185 lb x 5", {
        created_at: "2026-07-18T12:00:00.000Z",
      }),
      {
        id: "blank",
        kind: "pr",
        body: null,
        workout_summary: { pr: "   " },
        created_at: "2026-07-18T15:00:00.000Z",
      },
    ];
    expect(rankTopPrPosts(posts, 3).map((p) => p.id)).toEqual([
      "new",
      "mid",
      "old",
    ]);
  });
});

describe("splitWinsFeedWithTopPrs", () => {
  it("pins top improved PRs and removes them from the feed", () => {
    const posts = [
      prPost("weak", "Curl 50 lb x 8", {
        pr_delta_lbs: 2,
        pr_prior_lbs: 48,
      }),
      prPost("strong", "Deadlift 405 lb x 2", {
        pr_delta_lbs: 45,
        pr_prior_lbs: 360,
      }),
      prPost("mid", "Bench 185 lb x 5", {
        pr_delta_lbs: 15,
        pr_prior_lbs: 170,
      }),
    ];
    const { topPrs, feed } = splitWinsFeedWithTopPrs(posts, 2);
    expect(topPrs.map((p) => p.id)).toEqual(["strong", "mid"]);
    expect(feed.map((p) => p.id)).toEqual(["weak"]);
  });
});

describe("formatPrImprovement", () => {
  it("formats pounds gained", () => {
    expect(
      formatPrImprovement(
        prPost("a", "Bench 225 lb x 3", {
          pr_delta_lbs: 15,
          pr_prior_lbs: 210,
        }),
      ),
    ).toBe("+15 lb");
  });
});
