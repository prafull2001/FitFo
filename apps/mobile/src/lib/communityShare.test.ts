import { describe, expect, it } from "vitest";

import type { CommunityPost } from "./community";
import { buildCommunityPostShareText } from "./communityShare";

function post(overrides: Partial<CommunityPost> = {}): CommunityPost {
  return {
    id: "p1",
    kind: "win",
    body: null,
    media_urls: [],
    workout_summary: null,
    pinned: false,
    status: "visible",
    author: {
      profile_id: "u1",
      name: "Sofia Reyes",
      handle: "sofia",
      avatar_url: null,
      role: "member",
      verified: false,
    },
    reaction_counts: { fire: 0, flex: 0, clap: 0 },
    reaction_count: 0,
    my_reactions: [],
    comment_count: 0,
    created_at: "2026-07-30T12:00:00Z",
    ...overrides,
  } as CommunityPost;
}

describe("buildCommunityPostShareText", () => {
  it("leads with a PR headline and includes the chip", () => {
    const text = buildCommunityPostShareText(
      post({
        workout_summary: {
          title: "Push Day",
          duration_min: 45,
          volume: 8540,
          pr: "Bench Press 185 lb × 5",
        },
      }),
    );
    expect(text).toContain("Sofia just hit a PR on Fitfo 🏅");
    expect(text).toContain("Push Day · 45 min · 8,540 lb moved · PR: Bench Press 185 lb × 5");
    expect(text.endsWith("fitfo.app")).toBe(true);
  });

  it("uses the streak headline when there is no PR", () => {
    const text = buildCommunityPostShareText(
      post({ workout_summary: { title: "Leg Day", streak: 12 } }),
    );
    expect(text).toContain("12-day streak on Fitfo 🔥");
  });

  it("prefers the author's own words when a body exists", () => {
    const text = buildCommunityPostShareText(
      post({ body: "Finally benched two plates!" }),
    );
    expect(text.split("\n")[0]).toBe("Finally benched two plates!");
  });

  it("handles cardio summaries", () => {
    const text = buildCommunityPostShareText(
      post({
        workout_summary: {
          title: "Morning Run",
          cardio_distance_mi: 3.1,
          cardio_pace_label: "9:15 /mi",
        },
      }),
    );
    expect(text).toContain("3.1 mi · 9:15 /mi");
  });

  it("survives a post with no summary at all", () => {
    const text = buildCommunityPostShareText(post());
    expect(text).toContain("just logged a workout on Fitfo ✅");
    expect(text.endsWith("fitfo.app")).toBe(true);
  });
});
