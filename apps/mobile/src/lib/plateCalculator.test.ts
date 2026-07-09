import { describe, expect, it } from "vitest";

import {
  calculatePlateLoadOptions,
  calculateTotalFromPlateSelection,
  formatPlatesPerSide,
  isPlateLoadedExercise,
} from "./plateCalculator";
import type { ActiveExercisePreview } from "../types";

describe("calculatePlateLoadOptions", () => {
  it("returns bar-only when total equals bar weight", () => {
    const result = calculatePlateLoadOptions({
      totalWeight: 45,
      barWeight: 45,
      unit: "lb",
    });

    expect(result.achievable).toBe(true);
    expect(result.options).toHaveLength(1);
    expect(result.options[0]?.platesPerSide).toEqual([]);
  });

  it("builds up to two distinct loading options for a barbell total", () => {
    const result = calculatePlateLoadOptions({
      totalWeight: 225,
      barWeight: 45,
      unit: "lb",
    });

    expect(result.achievable).toBe(true);
    expect(result.options.length).toBeGreaterThan(0);
    expect(result.options.length).toBeLessThanOrEqual(2);
    expect(result.options[0]?.label).toBe("Fewest plates");
    expect(result.options[0]?.totalWeight).toBe(225);
    expect(formatPlatesPerSide(result.options[0]?.platesPerSide ?? [])).toContain("45");
  });

  it("returns fewest and alternate configs sorted by plate count", () => {
    const result = calculatePlateLoadOptions({
      totalWeight: 90,
      barWeight: 45,
      unit: "lb",
    });

    expect(result.options).toHaveLength(2);
    expect(result.options[0]?.label).toBe("Fewest plates");
    expect(result.options[1]?.label).toBe("Alternate config");
    expect(formatPlatesPerSide(result.options[0]?.platesPerSide ?? [])).toBe("2×10 + 2.5");
    expect(result.options[0]?.platesPerSide.length).toBeLessThan(
      result.options[1]?.platesPerSide.length ?? 0,
    );
  });

  it("groups repeated plates when formatting per-side loads", () => {
    expect(formatPlatesPerSide([2.5, 2.5, 2.5, 2.5, 2.5])).toBe("5×2.5");
    expect(formatPlatesPerSide([10, 10, 2.5])).toBe("2×10 + 2.5");
  });

  it("reports unachievable totals that do not land on plate increments", () => {
    const result = calculatePlateLoadOptions({
      totalWeight: 102,
      barWeight: 45,
      unit: "lb",
    });

    expect(result.achievable).toBe(false);
    expect(result.options).toHaveLength(0);
  });
});

describe("calculateTotalFromPlateSelection", () => {
  it("doubles per-side plates and adds the bar", () => {
    const total = calculateTotalFromPlateSelection({
      barWeight: 45,
      selections: [
        { plate: 45, count: 1 },
        { plate: 25, count: 1 },
      ],
    });

    expect(total).toBe(185);
  });
});

describe("isPlateLoadedExercise", () => {
  it("detects barbell and leg press style movements", () => {
    const barbell: ActiveExercisePreview = {
      id: "1",
      name: "Bench Press (Barbell)",
      subtitle: "",
      blockName: null,
      notes: null,
      restSeconds: 90,
      sets: [
        {
          id: "s1",
          label: "Set 1",
          targetReps: 5,
          targetDurationSec: null,
          loggedWeight: "",
          loggedReps: "",
          completed: false,
        },
      ],
    };

    const dumbbell: ActiveExercisePreview = {
      ...barbell,
      id: "2",
      name: "Incline Dumbbell Press",
    };

    expect(isPlateLoadedExercise(barbell)).toBe(true);
    expect(isPlateLoadedExercise(dumbbell)).toBe(false);
  });
});
