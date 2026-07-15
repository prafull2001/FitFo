import { describe, expect, it } from "vitest";

import {
  getActiveSessionSetCounts,
  normalizeActiveSession,
} from "./activeSessionStorage";

describe("normalizeActiveSession", () => {
  it("fills missing exercise sets with empty arrays", () => {
    const normalized = normalizeActiveSession({
      title: "Push Day",
      description: "Chest focus",
      startedAt: 1_700_000_000_000,
      exercises: [{ name: "Bench Press" }, { name: "Fly", sets: [{ completed: true }] }],
    });

    expect(normalized).not.toBeNull();
    expect(normalized?.exercises).toHaveLength(2);
    expect(normalized?.exercises[0].sets).toEqual([]);
    expect(normalized?.exercises[1].sets).toHaveLength(1);
  });

  it("rejects sessions without required fields", () => {
    expect(normalizeActiveSession(null)).toBeNull();
    expect(normalizeActiveSession({ title: "x" })).toBeNull();
  });
});

describe("getActiveSessionSetCounts", () => {
  it("counts totals without throwing when sets are missing", () => {
    expect(
      getActiveSessionSetCounts([
        { name: "Squat", sets: [{ completed: true }, { completed: false }] },
        { name: "Broken" },
      ] as never),
    ).toEqual({ total: 2, logged: 1 });
  });
});
