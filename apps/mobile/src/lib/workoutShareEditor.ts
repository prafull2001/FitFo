import type { WorkoutShareStats } from "./workoutShareStats";
import type { ShareFieldId } from "./workoutShareTemplates";

export type ShareElementKey = ShareFieldId | "brand" | "main" | `custom:${string}`;

export interface ShareElementOffset {
  x: number;
  y: number;
}

export interface ShareCustomElement {
  id: string;
  text: string;
  x: number;
  y: number;
}

export interface ShareCardCustomization {
  textOverrides: Partial<Record<ShareFieldId, string>>;
  offsets: Partial<Record<ShareElementKey, ShareElementOffset>>;
  customElements: ShareCustomElement[];
}

export function createEmptyShareCustomization(): ShareCardCustomization {
  return {
    textOverrides: {},
    offsets: {},
    customElements: [],
  };
}

export function createShareCustomElement(): ShareCustomElement {
  return {
    id: `custom-${Date.now()}`,
    text: "Your text",
    x: 0.28,
    y: 0.52,
  };
}

export function getShareElementOffset(
  customization: ShareCardCustomization | undefined,
  elementId: ShareElementKey,
): ShareElementOffset {
  return customization?.offsets?.[elementId] ?? { x: 0, y: 0 };
}

export function getShareFieldText(
  field: ShareFieldId,
  stats: WorkoutShareStats,
  customization: ShareCardCustomization | undefined,
  fallback: string,
): string {
  const override = customization?.textOverrides?.[field];
  if (override != null && override.trim().length > 0) {
    return override;
  }

  switch (field) {
    case "duration":
      return stats.durationLabel;
    case "volume":
      return stats.volumeLabel ?? "—";
    case "sets":
      return stats.setsLabel.replace(/\s+sets?$/i, "");
    case "calories":
      return stats.caloriesLabel?.replace(/\s+cal$/i, "") ?? "—";
    case "title":
      return stats.title || "Workout";
    case "username":
      return fallback;
    case "prBadge":
      return `${stats.prCount} PR${stats.prCount === 1 ? "" : "s"}`;
    case "exerciseCount":
      return fallback;
    default:
      return fallback;
  }
}

export function isShareElementKey(value: string | null | undefined): value is ShareElementKey {
  if (!value) {
    return false;
  }
  if (value.startsWith("custom:")) {
    return true;
  }
  return (
    value === "brand" ||
    value === "main" ||
    value === "title" ||
    value === "duration" ||
    value === "volume" ||
    value === "sets" ||
    value === "exerciseCount" ||
    value === "exercises" ||
    value === "topLift" ||
    value === "prBadge" ||
    value === "calories" ||
    value === "username"
  );
}
