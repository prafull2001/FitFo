import { describe, expect, it } from "vitest";

import { followupView, isWebinarFollowupMetadata } from "./webinarFollowup";

const base = {
  type: "webinar_followup" as const,
  campaign_id: "c1",
  recipient_id: "r1",
  live_session_id: "s1",
};

describe("isWebinarFollowupMetadata", () => {
  it("recognizes follow-up metadata by type, not text", () => {
    expect(isWebinarFollowupMetadata({ ...base, state: "awaiting_response" })).toBe(true);
    expect(isWebinarFollowupMetadata(undefined)).toBe(false);
    expect(isWebinarFollowupMetadata({ foo: "bar" })).toBe(false);
    // A plain message whose text says "interested" is NOT a structured response.
    expect(isWebinarFollowupMetadata({ note: "I'm interested" })).toBe(false);
  });
});

describe("followupView", () => {
  it("awaiting shows both response buttons", () => {
    const view = followupView({ ...base, state: "awaiting_response" });
    expect(view.kind).toBe("awaiting");
    if (view.kind === "awaiting") {
      expect(view.actions.map((a) => a.id)).toEqual(["interested", "not_interested"]);
    }
  });

  it("interested shows the View coaching CTA", () => {
    const view = followupView({
      ...base,
      state: "interested",
      offer_action: { id: "view_coaching", label: "View coaching" },
    });
    expect(view.kind).toBe("interested");
    if (view.kind === "interested") {
      expect(view.cta.label).toBe("View coaching");
    }
  });

  it("not_interested renders no active buttons", () => {
    expect(followupView({ ...base, state: "not_interested" })).toEqual({
      kind: "not_interested",
    });
  });

  it("non-follow-up messages render nothing", () => {
    expect(followupView(undefined)).toEqual({ kind: "none" });
    expect(followupView({ type: "other" } as never)).toEqual({ kind: "none" });
  });
});
