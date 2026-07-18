import { describe, expect, it } from "vitest";

import {
  formatPrImprovement,
  parsePrLift,
  rankTopPrPosts,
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
  } = {},
): RankablePrPost {
  return {
    id,
    kind: opts.kind ?? "pr",
    workout_summary: {
      volume: opts.volume ?? 10_000,
      pr,
      pr_delta_lbs: opts.pr_delta_lbs,
      pr_prior_lbs: opts.pr_prior_lbs,
    },
    created_at: opts.created_at ?? "2026-07-18T12:00:00.000Z",
  };
}

describe("parsePrLift", () => {
  it("parses lb x reps", () => {
    expect(parsePrLift("Sldls 135 lb x 6")).toEqual({
      weightLbs: 135,
      reps: 6,
    });
  });

  it("parses multiplication sign", () => {
    expect(parsePrLift("Bench 100 kg × 3")?.weightLbs).toBeCloseTo(
      100 * 2.20462262,
      4,
    );
  });
});

describe("rankTopPrPosts", () => {
  it("ranks by pounds improved, not absolute weight", () => {
    const posts = [
      // Heavy absolute load, tiny jump
      prPost("heavy", "Deadlift 405 lb x 1", {
        pr_delta_lbs: 5,
        pr_prior_lbs: 400,
      }),
      // Lighter load, huge jump
      prPost("jump", "Calf Raise 140 kg x 12", {
        pr_delta_lbs: 66,
        pr_prior_lbs: 242,
      }),
      prPost("mid", "Bench 225 lb x 3", {
        pr_delta_lbs: 20,
        pr_prior_lbs: 205,
      }),
      prPost("small", "Curl 50 lb x 8", {
        pr_delta_lbs: 2.5,
        pr_prior_lbs: 47.5,
      }),
      {
        id: "e",
        kind: "win",
        workout_summary: { volume: 20_000 },
        created_at: "2026-07-18T12:00:00.000Z",
      },
    ];
    const top = rankTopPrPosts(posts, 3);
    expect(top.map((p) => p.id)).toEqual(["jump", "mid", "heavy"]);
  });

  it("breaks ties with percent improvement then recency", () => {
    const posts = [
      prPost("flat", "Squat 200 lb x 5", {
        pr_delta_lbs: 10,
        pr_prior_lbs: 190,
        created_at: "2026-07-18T10:00:00.000Z",
      }),
      prPost("pct", "Row 60 lb x 8", {
        pr_delta_lbs: 10,
        pr_prior_lbs: 50,
        created_at: "2026-07-18T09:00:00.000Z",
      }),
    ];
    expect(rankTopPrPosts(posts, 2).map((p) => p.id)).toEqual(["pct", "flat"]);
  });
});

describe("splitWinsFeedWithTopPrs", () => {
  it("pins top improved PRs and removes them from the feed", () => {
    const posts = [
      prPost("weak", "Curl 50 lb x 8", {
        pr_delta_lbs: 2,
        pr_prior_lbs: 48,
        created_at: "2026-07-18T14:00:00.000Z",
      }),
      prPost("strong", "Deadlift 405 lb x 2", {
        pr_delta_lbs: 45,
        pr_prior_lbs: 360,
        created_at: "2026-07-18T10:00:00.000Z",
      }),
      prPost("mid", "Bench 185 lb x 5", {
        pr_delta_lbs: 15,
        pr_prior_lbs: 170,
        created_at: "2026-07-18T13:00:00.000Z",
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

  it("formats kg when preferred", () => {
    expect(
      formatPrImprovement(
        prPost("a", "Calf 140 kg x 12", {
          pr_delta_lbs: 22.0462262,
          pr_prior_lbs: 286,
        }),
        { preferKg: true },
      ),
    ).toBe("+10 kg");
  });
});
