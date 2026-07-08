import type { ActiveExercisePreview } from "../types";
import { isWeightBasedExercise } from "./warmUpCalculator";

export type PlateUnit = "lb" | "kg";

export const STANDARD_PLATES_LB = [45, 35, 25, 10, 5, 2.5] as const;
export const STANDARD_PLATES_KG = [25, 20, 15, 10, 5, 2.5, 1.25] as const;

export const DEFAULT_BAR_WEIGHT_LB = 45;
export const DEFAULT_BAR_WEIGHT_KG = 20;

export interface PlateSideSelection {
  plate: number;
  count: number;
}

export interface PlateLoadingOption {
  id: string;
  label: string;
  platesPerSide: number[];
  perSideTotal: number;
  totalWeight: number;
}

export interface PlateCalculatorResult {
  perSideTarget: number;
  achievable: boolean;
  options: PlateLoadingOption[];
  message?: string;
}

export function getStandardPlates(unit: PlateUnit): readonly number[] {
  return unit === "kg" ? STANDARD_PLATES_KG : STANDARD_PLATES_LB;
}

export function getDefaultBarWeight(unit: PlateUnit): number {
  return unit === "kg" ? DEFAULT_BAR_WEIGHT_KG : DEFAULT_BAR_WEIGHT_LB;
}

export function formatPlateWeight(value: number, unit: PlateUnit): string {
  const rounded = Number(value.toFixed(2));
  const display = Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(1)));
  return `${display} ${unit}`;
}

export function formatPlatesPerSide(plates: readonly number[]): string {
  if (plates.length === 0) {
    return "Bar only";
  }
  return plates
    .slice()
    .sort((left, right) => right - left)
    .join(" + ");
}

export function isPlateLoadedExercise(exercise: ActiveExercisePreview | null | undefined): boolean {
  if (!exercise || !isWeightBasedExercise(exercise)) {
    return false;
  }

  const name = exercise.name.toLowerCase();
  if (
    name.includes("dumbbell") ||
    name.includes("db ") ||
    name.includes("kettlebell") ||
    name.includes("cable") ||
    name.includes("band") ||
    name.includes("bodyweight") ||
    name.includes("push-up") ||
    name.includes("pushup") ||
    name.includes("pull-up") ||
    name.includes("pullup") ||
    name.includes("chin-up") ||
    name.includes("machine fly") ||
    name.includes("pec deck") ||
    name.includes("lat pulldown") ||
    name.includes("selectorized")
  ) {
    return false;
  }

  return (
    name.includes("barbell") ||
    name.includes("(bb)") ||
    /\bbb\b/.test(name) ||
    name.includes("smith") ||
    name.includes("leg press") ||
    name.includes("hack squat") ||
    name.includes("pendulum") ||
    name.includes("t-bar") ||
    name.includes("bench press") ||
    name.includes("squat") ||
    name.includes("deadlift") ||
    name.includes("overhead press") ||
    name.includes("hip thrust") ||
    name.includes("row") ||
    name.includes("rack pull") ||
    name.includes("good morning") ||
    name.includes("glute bridge") ||
    name.includes("calf raise") && name.includes("machine")
  );
}

function nearlyEqual(left: number, right: number, epsilon = 0.001): boolean {
  return Math.abs(left - right) <= epsilon;
}

function normalizePlateList(plates: readonly number[]): string {
  return plates
    .slice()
    .sort((left, right) => right - left)
    .join("|");
}

function greedyPlatesPerSide(
  perSideTarget: number,
  plates: readonly number[],
): number[] | null {
  let remaining = perSideTarget;
  const result: number[] = [];

  for (const plate of plates) {
    while (remaining + 0.001 >= plate) {
      result.push(plate);
      remaining -= plate;
    }
  }

  return nearlyEqual(remaining, 0) ? result : null;
}

function fewestPlatesSearch(
  perSideTarget: number,
  plates: readonly number[],
): number[] | null {
  let best: number[] | null = null;

  const visit = (index: number, remaining: number, current: number[]) => {
    if (nearlyEqual(remaining, 0)) {
      if (!best || current.length < best.length) {
        best = [...current];
      }
      return;
    }
    if (index >= plates.length) {
      return;
    }

    const plate = plates[index];
    const maxCount = Math.floor((remaining + 0.001) / plate);
    for (let count = maxCount; count >= 0; count -= 1) {
      const next = Array.from({ length: count }, () => plate);
      visit(index + 1, remaining - plate * count, [...current, ...next]);
    }
  };

  visit(0, perSideTarget, []);
  return best;
}

function spreadPlatesSearch(
  perSideTarget: number,
  plates: readonly number[],
): number[] | null {
  let best: number[] | null = null;

  const visit = (index: number, remaining: number, current: number[]) => {
    if (nearlyEqual(remaining, 0)) {
      if (!best || current.length > best.length) {
        best = [...current];
      }
      return;
    }
    if (index >= plates.length) {
      return;
    }

    const plate = plates[index];
    const maxCount = Math.floor((remaining + 0.001) / plate);
    for (let count = 0; count <= maxCount; count += 1) {
      const next = Array.from({ length: count }, () => plate);
      visit(index + 1, remaining - plate * count, [...current, ...next]);
    }
  };

  visit(0, perSideTarget, []);
  return best;
}

function balancedPlatesSearch(
  perSideTarget: number,
  plates: readonly number[],
): number[] | null {
  let best: number[] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  const visit = (index: number, remaining: number, current: number[]) => {
    if (nearlyEqual(remaining, 0)) {
      const largePlateCount = current.filter((plate) => plate >= (plates[1] ?? plates[0])).length;
      const score = current.length * 10 + largePlateCount * 3;
      if (score < bestScore) {
        best = [...current];
        bestScore = score;
      }
      return;
    }
    if (index >= plates.length) {
      return;
    }

    const plate = plates[index];
    const maxCount = Math.floor((remaining + 0.001) / plate);
    for (let count = maxCount; count >= 0; count -= 1) {
      const next = Array.from({ length: count }, () => plate);
      visit(index + 1, remaining - plate * count, [...current, ...next]);
    }
  };

  visit(0, perSideTarget, []);
  return best;
}

function buildOption(
  id: string,
  label: string,
  platesPerSide: number[],
  barWeight: number,
): PlateLoadingOption {
  const perSideTotal = platesPerSide.reduce((sum, plate) => sum + plate, 0);
  return {
    id,
    label,
    platesPerSide,
    perSideTotal,
    totalWeight: barWeight + perSideTotal * 2,
  };
}

export function calculatePlateLoadOptions(input: {
  totalWeight: number;
  barWeight: number;
  unit: PlateUnit;
}): PlateCalculatorResult {
  const plates = getStandardPlates(input.unit);
  const perSideTarget = (input.totalWeight - input.barWeight) / 2;

  if (perSideTarget < -0.001) {
    return {
      perSideTarget: 0,
      achievable: false,
      options: [],
      message: "Total weight must be at least the bar weight.",
    };
  }

  if (nearlyEqual(perSideTarget, 0)) {
    return {
      perSideTarget: 0,
      achievable: true,
      options: [
        buildOption("bar-only", "Bar only", [], input.barWeight),
      ],
    };
  }

  const candidates = [
    { id: "fewest", label: "Fewest plates", plates: fewestPlatesSearch(perSideTarget, plates) },
    { id: "balanced", label: "Balanced mix", plates: balancedPlatesSearch(perSideTarget, plates) },
    { id: "spread", label: "More plates", plates: spreadPlatesSearch(perSideTarget, plates) },
    { id: "greedy", label: "Standard gym load", plates: greedyPlatesPerSide(perSideTarget, plates) },
  ];

  const seen = new Set<string>();
  const options: PlateLoadingOption[] = [];

  for (const candidate of candidates) {
    if (!candidate.plates) {
      continue;
    }
    const key = normalizePlateList(candidate.plates);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    options.push(buildOption(candidate.id, candidate.label, candidate.plates, input.barWeight));
    if (options.length >= 3) {
      break;
    }
  }

  return {
    perSideTarget,
    achievable: options.length > 0,
    options,
    message:
      options.length === 0
        ? `Can't make ${formatPlateWeight(perSideTarget, input.unit)} per side with standard plates.`
        : undefined,
  };
}

export function calculateTotalFromPlateSelection(input: {
  barWeight: number;
  selections: readonly PlateSideSelection[];
}): number {
  const perSide = input.selections.reduce(
    (sum, selection) => sum + selection.plate * selection.count,
    0,
  );
  return input.barWeight + perSide * 2;
}

export function parsePositiveNumber(value: string): number | null {
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
