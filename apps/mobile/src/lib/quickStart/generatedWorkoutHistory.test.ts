import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storage.set(key, value);
    }),
  },
}));

import {
  getQuickStartWorkoutHistoryStorageKey,
  readGeneratedWorkoutHistory,
  recordGeneratedWorkoutSignature,
} from "./generatedWorkoutHistory";

describe("generated Quick Start workout history", () => {
  beforeEach(() => {
    storage.clear();
  });

  it("is scoped to the current user and keeps a signature's latest acceptance", async () => {
    await recordGeneratedWorkoutSignature("user-a", "push:a|b|c", 100);
    await recordGeneratedWorkoutSignature("user-a", "push:a|b|c", 300);
    await recordGeneratedWorkoutSignature("user-b", "pull:a|b|c", 200);

    await expect(readGeneratedWorkoutHistory("user-a")).resolves.toEqual([
      { signature: "push:a|b|c", acceptedAt: 300 },
    ]);
    await expect(readGeneratedWorkoutHistory("user-b")).resolves.toEqual([
      { signature: "pull:a|b|c", acceptedAt: 200 },
    ]);
  });

  it("recovers safely from malformed local data", async () => {
    storage.set(getQuickStartWorkoutHistoryStorageKey("user-a"), "not-json");
    await expect(readGeneratedWorkoutHistory("user-a")).resolves.toEqual([]);
  });
});
