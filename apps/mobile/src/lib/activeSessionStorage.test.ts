import AsyncStorage from "@react-native-async-storage/async-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  adoptParentPreservingLocalDrafts,
  clearStoredActiveSession,
  getActiveSessionSetCounts,
  getStoredActiveSession,
  invalidateActiveSessionWrites,
  mergeIncompleteSetDrafts,
  mergeLoggedSetState,
  normalizeActiveSession,
  shouldAcceptParentExerciseSnapshot,
  storeActiveSession,
} from "./activeSessionStorage";

vi.mock("@react-native-async-storage/async-storage", () => {
  const store = new Map<string, string>();
  return {
    default: {
      setItem: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      getItem: vi.fn(async (key: string) => store.get(key) ?? null),
      removeItem: vi.fn(async (key: string) => {
        store.delete(key);
      }),
      __store: store,
    },
  };
});

const storage = AsyncStorage as typeof AsyncStorage & {
  __store: Map<string, string>;
};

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

  it("accepts sessions with a missing description", () => {
    const normalized = normalizeActiveSession({
      title: "Pull",
      startedAt: 1_700_000_000_000,
      exercises: [],
    });
    expect(normalized).not.toBeNull();
    expect(normalized?.description).toBe("");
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

describe("shouldAcceptParentExerciseSnapshot", () => {
  it("keeps local in-progress edits when logged counts are equal", () => {
    // Parent echo / stale restore with the same completed count must not wipe
    // typed weight, reps, or per-set unit toggles (lb ↔ kg).
    expect(
      shouldAcceptParentExerciseSnapshot(
        [
          {
            name: "Bench",
            sets: [{ completed: false, loggedWeight: "90", weightUnit: "kg" }],
          },
        ] as never,
        [
          {
            name: "Bench",
            sets: [{ completed: false, loggedWeight: "", weightUnit: "lb" }],
          },
        ] as never,
      ),
    ).toBe(false);
  });

  it("accepts parent when it has strictly more logged sets", () => {
    expect(
      shouldAcceptParentExerciseSnapshot(
        [
          {
            name: "Bench",
            sets: [
              { completed: true, loggedWeight: "90" },
              { completed: false, loggedWeight: "9" },
            ],
          },
        ] as never,
        [
          {
            name: "Bench",
            sets: [
              { completed: true, loggedWeight: "90" },
              { completed: true, loggedWeight: "95" },
            ],
          },
        ] as never,
      ),
    ).toBe(true);
  });
});

describe("mergeLoggedSetState drafts", () => {
  it("keeps local typed weight when parent echo is still empty", () => {
    const merged = mergeLoggedSetState(
      [
        {
          id: "ex-1",
          name: "Bench",
          sets: [
            {
              id: "s-1",
              completed: false,
              skipped: false,
              loggedWeight: "135",
              loggedReps: "8",
              weightUnit: "lb",
            },
          ],
        },
      ] as never,
      [
        {
          id: "ex-1",
          name: "Bench",
          sets: [
            {
              id: "s-1",
              completed: false,
              skipped: false,
              loggedWeight: "",
              loggedReps: "",
              weightUnit: "lb",
            },
          ],
        },
      ] as never,
    );

    expect(merged?.[0]?.sets[0]?.loggedWeight).toBe("135");
    expect(merged?.[0]?.sets[0]?.loggedReps).toBe("8");
  });

  it("adopts a newly logged parent set without wiping another set's draft", () => {
    const merged = mergeLoggedSetState(
      [
        {
          id: "ex-1",
          name: "Bench",
          sets: [
            {
              id: "s-1",
              completed: false,
              skipped: false,
              loggedWeight: "",
              loggedReps: "",
            },
            {
              id: "s-2",
              completed: false,
              skipped: false,
              loggedWeight: "140",
              loggedReps: "6",
            },
          ],
        },
      ] as never,
      [
        {
          id: "ex-1",
          name: "Bench",
          sets: [
            {
              id: "s-1",
              completed: true,
              skipped: false,
              loggedWeight: "135",
              loggedReps: "8",
            },
            {
              id: "s-2",
              completed: false,
              skipped: false,
              loggedWeight: "",
              loggedReps: "",
            },
          ],
        },
      ] as never,
    );

    expect(merged?.[0]?.sets[0]?.completed).toBe(true);
    expect(merged?.[0]?.sets[0]?.loggedWeight).toBe("135");
    expect(merged?.[0]?.sets[1]?.loggedWeight).toBe("140");
    expect(merged?.[0]?.sets[1]?.loggedReps).toBe("6");
  });
});

describe("adoptParentPreservingLocalDrafts", () => {
  it("copies open-set drafts onto matching parent set ids", () => {
    const adopted = adoptParentPreservingLocalDrafts(
      [
        {
          id: "ex-1",
          name: "Bench",
          sets: [
            {
              id: "s-1",
              completed: false,
              skipped: false,
              loggedWeight: "95",
              loggedReps: "5",
              weightUnit: "kg",
            },
          ],
        },
      ] as never,
      [
        {
          id: "ex-1",
          name: "Bench",
          sets: [
            {
              id: "s-1",
              completed: false,
              skipped: false,
              loggedWeight: "",
              loggedReps: "",
              weightUnit: "lb",
            },
            {
              id: "s-2",
              completed: false,
              skipped: false,
              loggedWeight: "",
              loggedReps: "",
              weightUnit: "lb",
            },
          ],
        },
      ] as never,
    );

    expect(adopted[0]?.sets).toHaveLength(2);
    expect(adopted[0]?.sets[0]?.loggedWeight).toBe("95");
    expect(adopted[0]?.sets[0]?.loggedReps).toBe("5");
    expect(adopted[0]?.sets[0]?.weightUnit).toBe("kg");
  });
});

describe("mergeIncompleteSetDrafts", () => {
  it("prefers non-empty local fields", () => {
    expect(
      mergeIncompleteSetDrafts(
        {
          id: "s-1",
          loggedWeight: "225",
          loggedReps: "",
          weightUnit: "lb",
        } as never,
        {
          id: "s-1",
          loggedWeight: "",
          loggedReps: "3",
          weightUnit: "kg",
        } as never,
      ),
    ).toMatchObject({
      loggedWeight: "225",
      loggedReps: "3",
      weightUnit: "lb",
    });
  });
});

describe("store/get/clear active session", () => {
  beforeEach(() => {
    storage.__store.clear();
    vi.clearAllMocks();
  });

  it("round-trips a session", async () => {
    const session = {
      title: "Legs",
      description: "",
      startedAt: 1_700_000_000_000,
      exercises: [
        {
          id: "1",
          name: "Squat",
          sets: [{ completed: true, skipped: false }],
        },
      ],
    } as never;

    await storeActiveSession("user-1", session);
    const restored = await getStoredActiveSession("user-1");
    expect(restored?.title).toBe("Legs");
    expect(restored?.exercises[0].sets).toHaveLength(1);
  });

  it("does not resurrect a session after clear mid-write", async () => {
    const session = {
      title: "Arms",
      description: "",
      startedAt: 1_700_000_000_100,
      exercises: [],
    } as never;

    let releaseWrite: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });

    vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (key, value) => {
      await gate;
      storage.__store.set(key, value);
    });

    const writePromise = storeActiveSession("user-2", session);
    await clearStoredActiveSession("user-2");
    releaseWrite?.();
    await writePromise;

    expect(await getStoredActiveSession("user-2")).toBeNull();
  });

  it("invalidate bumps generation without requiring clear", () => {
    expect(invalidateActiveSessionWrites("user-3")).toBeGreaterThan(0);
  });
});
