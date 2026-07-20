import { describe, expect, it, vi } from "vitest";

import { commitNutritionMacroChange, parseNutritionMacroDraft } from "./nutritionMacroCommit";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("manual nutrition macro commits", () => {
  it("persists 2500 before applying dirty state that can start recipe polling", async () => {
    const saved = deferred<{ calories: number; mealPlanDirty: boolean }>();
    const events: string[] = [];
    const persist = vi.fn(async (edit) => {
      events.push(`persist:${edit.nutritionPlan.calories}`);
      return saved.promise;
    });
    const apply = vi.fn((result) => {
      events.push(`apply:${result.calories}`);
    });

    const pending = commitNutritionMacroChange({
      key: "calories",
      raw: "2500",
      currentPlan: { calories: 2600, protein_g: 150 },
      persist,
      apply,
    });

    expect(events).toEqual(["persist:2500"]);
    expect(apply).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledWith({
      key: "calories",
      value: 2500,
      nutritionPlan: { calories: 2500, protein_g: 150 },
    });

    saved.resolve({ calories: 2500, mealPlanDirty: true });
    await expect(pending).resolves.toBe(2500);
    expect(events).toEqual(["persist:2500", "apply:2500"]);
  });

  it("does not apply optimistic state when persistence fails", async () => {
    const apply = vi.fn();
    await expect(
      commitNutritionMacroChange({
        key: "calories",
        raw: "2500",
        currentPlan: { calories: 2600 },
        persist: async () => {
          throw new Error("save failed");
        },
        apply,
      }),
    ).rejects.toThrow("save failed");
    expect(apply).not.toHaveBeenCalled();
  });

  it("enforces the API range before attempting a save", () => {
    expect(() => parseNutritionMacroDraft("calories", "499")).toThrow(
      "Calories must be between 500 and 20,000.",
    );
    expect(parseNutritionMacroDraft("fat_g", "45g")).toBe(45);
  });
});
