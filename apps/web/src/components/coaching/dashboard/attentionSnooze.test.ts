import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ATTENTION_SNOOZE_TTL_MS,
  loadSnoozedAttentionIds,
  snoozeAttentionIds,
} from "./attentionSnooze";

describe("attentionSnooze", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persists snoozed ids and reloads them", () => {
    const now = 1_000_000;
    snoozeAttentionIds("coach-1", ["billing-a", "inactive-b"], now);
    const loaded = loadSnoozedAttentionIds("coach-1", now + 1000);
    expect(loaded.has("billing-a")).toBe(true);
    expect(loaded.has("inactive-b")).toBe(true);
  });

  it("expires snoozes after TTL", () => {
    const now = 1_000_000;
    snoozeAttentionIds("coach-1", ["billing-a"], now);
    const loaded = loadSnoozedAttentionIds(
      "coach-1",
      now + ATTENTION_SNOOZE_TTL_MS + 1,
    );
    expect(loaded.has("billing-a")).toBe(false);
  });

  it("scopes snoozes per coach", () => {
    const now = 1_000_000;
    snoozeAttentionIds("coach-1", ["item-1"], now);
    expect(loadSnoozedAttentionIds("coach-2", now).has("item-1")).toBe(false);
  });
});
