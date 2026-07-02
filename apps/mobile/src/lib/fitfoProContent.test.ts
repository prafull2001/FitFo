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

  it("prioritizes spotlight features first", () => {
    const ordered = orderFeatureCards(["coach", "imports"]);
    expect(ordered[0]?.id).toBe("imports");
    expect(ordered[1]?.id).toBe("coach");
    expect(ordered).toHaveLength(PRO_FEATURE_CARDS.length);
  });
});
