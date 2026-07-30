import { describe, expect, it, vi } from "vitest";

vi.mock("./creatorWorkouts", () => {
  const jacob = {
    id: "jacob",
    name: "Jacob",
    specialty: "Hypertrophy",
    handle: "@jacoboestreichercoaching",
    avatar: 1,
    accent: "#FF6F22",
    profileUrls: ["https://www.tiktok.com/@jacoboestreichercoaching"],
    workouts: [
      {
        id: "jacob-push",
        title: "Jacob's Push Day",
        description: "Push",
        plan: {
          title: "Jacob's Push Day",
          workout_type: "strength",
          muscle_groups: [],
          equipment: [],
          blocks: [],
          notes: null,
        },
        sourceUrl: "https://www.tiktok.com/@jacoboestreichercoaching",
      },
    ],
  };
  const nuno = {
    id: "nuno",
    name: "Nuno",
    specialty: "Athletic",
    handle: "@nunoliftz",
    avatar: 2,
    accent: "#16C2A3",
    profileUrls: ["https://www.tiktok.com/@nunoliftz"],
    workouts: [],
  };

  return {
    CREATOR_WORKOUT_CATALOG: [jacob, nuno],
    formatCreatorHandle: (handle: string) =>
      handle.startsWith("@") ? handle : `@${handle}`,
    getCreatorWorkoutCatalog: (id: string) =>
      id === "jacob" ? jacob : id === "nuno" ? nuno : null,
  };
});

import {
  buildRestBrowseClips,
  extractTikTokVideoId,
  getRestBrowseCreators,
  mergeRestBrowseCreators,
  tikTokPlayerEmbedUrl,
} from "./restBrowseCreators";
import type { CreatorWorkoutCatalog } from "./creatorWorkouts";

describe("restBrowseCreators", () => {
  it("extracts TikTok video ids from canonical URLs", () => {
    expect(
      extractTikTokVideoId(
        "https://www.tiktok.com/@jacoboestreichercoaching/video/7400000000000000001",
      ),
    ).toBe("7400000000000000001");
    expect(extractTikTokVideoId("https://www.tiktok.com/@nunoliftz")).toBeNull();
  });

  it("builds a muted autoplay TikTok player URL", () => {
    const url = tikTokPlayerEmbedUrl("123", true);
    expect(url).toContain("https://www.tiktok.com/player/v1/123?");
    expect(url).toContain("autoplay=1");
    expect(url).toContain("loop=1");
  });

  it("keeps Jacob → Nuno → Jesse rest order", () => {
    const roster = getRestBrowseCreators();
    expect(roster.map((creator) => creator.id)).toEqual([
      "jacob",
      "nuno",
      "jesse",
    ]);
  });

  it("prefers live workouts with playable TikTok sources", () => {
    const live: CreatorWorkoutCatalog[] = [
      {
        id: "jacob",
        name: "Jacob Live",
        specialty: "Hypertrophy",
        handle: "@jacoboestreichercoaching",
        avatar: 1,
        profileUrls: ["https://www.tiktok.com/@jacoboestreichercoaching"],
        workouts: [
          {
            id: "live-push",
            title: "Live Push",
            description: "From library",
            plan: {
              title: "Live Push",
              workout_type: "strength",
              muscle_groups: [],
              equipment: [],
              blocks: [],
              notes: null,
            },
            sourceUrl:
              "https://www.tiktok.com/@jacoboestreichercoaching/video/111",
            thumbnailUrl: "https://cdn.example/thumb.jpg",
          },
        ],
      },
    ];

    const merged = mergeRestBrowseCreators(live);
    const clips = buildRestBrowseClips(merged);
    const jacobClip = clips.find((clip) => clip.creator.id === "jacob");

    expect(jacobClip?.title).toBe("Live Push");
    expect(jacobClip?.tikTokVideoId).toBe("111");
    expect(jacobClip?.thumbnailUrl).toBe("https://cdn.example/thumb.jpg");
    expect(clips.some((clip) => clip.creator.id === "jesse")).toBe(true);
  });
});
