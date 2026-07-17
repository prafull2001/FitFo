import { describe, expect, it } from "vitest";

import {
  getProPitch,
  orderFeatureCards,
  PRO_FEATURE_CARDS,
} from "./fitfoProContent";

describe("fitfoProContent", () => {
  it("returns contextual pitch for import limit", () => {
    const pitch = getProPitch("import_limit");
    expect(pitch.title).toContain("import");
    expect(pitch.spotlightIds).toContain("imports");
  });

  it("returns contextual pitch for workout exercise limit", () => {
    const pitch = getProPitch("exercise_limit");
    expect(pitch.subtitle).toContain("15");
    expect(pitch.spotlightIds).toContain("structure");
  });

  it("returns contextual pitch for custom exercises", () => {
    const pitch = getProPitch("custom_exercise");
    expect(pitch.title.toLowerCase()).toContain("custom");
    expect(pitch.subtitle).toContain("4");
    expect(pitch.spotlightIds).toContain("library");
  });

  it("returns contextual pitch for calendar sync", () => {
    const pitch = getProPitch("calendar_sync");
    expect(pitch.title.toLowerCase()).toContain("calendar");
    expect(pitch.spotlightIds).toContain("programs");
  });

  it("prioritizes spotlight features first", () => {
    const ordered = orderFeatureCards(["coach", "imports"]);
    expect(ordered[0]?.id).toBe("imports");
    expect(ordered[1]?.id).toBe("coach");
    expect(ordered).toHaveLength(PRO_FEATURE_CARDS.length);
  });

  it("includes nutrition tracking on the Pro feature list", () => {
    expect(PRO_FEATURE_CARDS.some((card) => card.id === "nutrition")).toBe(true);
    const pitch = getProPitch("nutrition");
    expect(pitch.spotlightIds).toContain("nutrition");
    expect(pitch.title.toLowerCase()).toContain("nutrition");
  });
});
