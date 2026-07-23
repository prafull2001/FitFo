import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: (key: string, value: string) => {
      storage.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      storage.delete(key);
      return Promise.resolve();
    },
  },
}));

describe("restOverlayPreference", () => {
  beforeEach(() => {
    storage.clear();
    vi.resetModules();
  });

  it("defaults to showing the full-screen overlay", async () => {
    const { readHideFullScreenRestOverlay } = await import("./restOverlayPreference");
    await expect(readHideFullScreenRestOverlay()).resolves.toBe(false);
  });

  it("persists hiding the full-screen overlay", async () => {
    const mod = await import("./restOverlayPreference");
    await mod.setHideFullScreenRestOverlay(true);
    await expect(mod.readHideFullScreenRestOverlay()).resolves.toBe(true);
    await mod.setHideFullScreenRestOverlay(false);
    await expect(mod.readHideFullScreenRestOverlay()).resolves.toBe(false);
  });
});
