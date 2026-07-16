import { describe, expect, it } from "vitest";

import {
  chronological,
  coverPhotoUrl,
  historyPhotos,
  latestWeight,
  recentPhotoWeeks,
  sinceStartDelta,
  sparklineGeometry,
  weeksIn,
  weightSeries,
} from "./checkInHistory";
import type { WeeklyCheckInHistoryItem } from "./api";

const rec = (
  over: Partial<WeeklyCheckInHistoryItem> = {},
): WeeklyCheckInHistoryItem => ({
  id: "c1",
  weight: null,
  photo_urls: [],
  week_start_date: "2026-01-05",
  submitted_at: "2026-01-05T10:00:00Z",
  ...over,
});

// Newest-first, the shape the API returns.
const history: WeeklyCheckInHistoryItem[] = [
  rec({ id: "w4", weight: 181.2, week_start_date: "2026-01-26", submitted_at: "2026-01-26T10:00:00Z", photo_urls: [{ url: "f4", angle: "front" }, { url: "s4", angle: "side" }, { url: "b4", angle: "back" }] }),
  rec({ id: "w3", weight: 182.6, week_start_date: "2026-01-19", submitted_at: "2026-01-19T10:00:00Z", photo_urls: [{ url: "f3", angle: "front" }] }),
  rec({ id: "w2", weight: 183.0, week_start_date: "2026-01-12", submitted_at: "2026-01-12T10:00:00Z", photo_urls: [] }),
  rec({ id: "w1", weight: 184.0, week_start_date: "2026-01-05", submitted_at: "2026-01-05T10:00:00Z", photo_urls: ["legacy-url"] }),
];

describe("historyPhotos / coverPhotoUrl", () => {
  it("normalizes string and object photo entries", () => {
    expect(historyPhotos({ photo_urls: ["a", { url: "b", angle: "side" }, { url: "", angle: "front" }] })).toEqual([
      { url: "a", angle: null },
      { url: "b", angle: "side" },
    ]);
  });

  it("prefers the front photo as the cover, else the first", () => {
    expect(coverPhotoUrl(history[0])).toBe("f4");
    expect(coverPhotoUrl({ photo_urls: ["only"] })).toBe("only");
    expect(coverPhotoUrl({ photo_urls: [] })).toBeNull();
  });
});

describe("chronological / weightSeries", () => {
  it("orders oldest → newest", () => {
    expect(chronological(history).map((r) => r.id)).toEqual(["w1", "w2", "w3", "w4"]);
  });

  it("returns weights oldest → newest, skipping null weights", () => {
    expect(weightSeries([rec({ weight: null }), ...history]).map((p) => p.weight)).toEqual([
      184.0, 183.0, 182.6, 181.2,
    ]);
  });
});

describe("latestWeight / sinceStartDelta / weeksIn", () => {
  it("reads the most recent weight", () => {
    expect(latestWeight(history)).toBe(181.2);
    expect(latestWeight([])).toBeNull();
  });

  it("computes the change from first to latest weight", () => {
    expect(sinceStartDelta(history)).toBe(-2.8);
  });

  it("needs at least two weights for a delta", () => {
    expect(sinceStartDelta([rec({ weight: 180 })])).toBeNull();
    expect(sinceStartDelta([])).toBeNull();
  });

  it("counts records as weeks in", () => {
    expect(weeksIn(history)).toBe(4);
  });
});

describe("recentPhotoWeeks", () => {
  it("returns weeks with photos, newest first, numbered from the first check-in", () => {
    const weeks = recentPhotoWeeks(history);
    expect(weeks.map((w) => w.id)).toEqual(["w4", "w3", "w1"]); // w2 has no photos
    expect(weeks.map((w) => w.weekNumber)).toEqual([4, 3, 1]);
    expect(weeks[0]).toMatchObject({ photoCount: 3, coverUrl: "f4" });
  });

  it("caps to the requested maximum", () => {
    expect(recentPhotoWeeks(history, 2).map((w) => w.id)).toEqual(["w4", "w3"]);
  });
});

describe("sparklineGeometry", () => {
  it("needs at least two points", () => {
    expect(sparklineGeometry([180])).toBeNull();
    expect(sparklineGeometry([])).toBeNull();
  });

  it("maps values into the box with higher values placed higher", () => {
    const geo = sparklineGeometry([184, 181.2], { width: 104, height: 52, padding: 6 });
    expect(geo).not.toBeNull();
    // First point (higher weight) sits at the top pad; last (lower) at the bottom.
    expect(geo!.line.startsWith("M6,6")).toBe(true);
    expect(geo!.lastY).toBe(46);
    expect(geo!.area.endsWith("Z")).toBe(true);
  });
});
