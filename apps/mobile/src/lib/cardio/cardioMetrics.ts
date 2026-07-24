/**
 * Shared cardio session math: modality capability profiles, distance/pace
 * formatting, split computation, and the client-side calorie estimate.
 *
 * The calorie model mirrors apps/api/app/services/cardio_logs.py
 * (kcal ≈ MET * 3.5 * kg / 200 * minutes) so the live number the user watches
 * during a session matches what the server would compute for the same log.
 */

import type { Ionicons } from "@expo/vector-icons";

import type { CardioModality } from "../api";

export type CardioIntensity = "easy" | "moderate" | "hard";
export type DistanceUnit = "mi" | "km";

export const METERS_PER_MILE = 1609.344;
export const METERS_PER_KM = 1000;

export interface CardioModalityProfile {
  id: CardioModality;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** Outdoor activity — distance/pace/route come from GPS. */
  gps: boolean;
  /** Indoor activity where the user may still opt into GPS (e.g. "other"). */
  gpsOptional: boolean;
  /** Show speed (mph/km/h) instead of pace (min/mi) — cycling. */
  speedBased: boolean;
  /** Rowing-style stroke rate (strokes per minute). */
  strokeRate: boolean;
  /** Offer a manual distance field on the summary screen. */
  manualDistance: boolean;
}

const PROFILE_DEFAULTS = {
  gps: false,
  gpsOptional: false,
  speedBased: false,
  strokeRate: false,
  manualDistance: false,
};

export const CARDIO_MODALITY_PROFILES: CardioModalityProfile[] = [
  { ...PROFILE_DEFAULTS, id: "run", label: "Run", icon: "speedometer-outline", gps: true, manualDistance: true },
  { ...PROFILE_DEFAULTS, id: "walk", label: "Walk", icon: "walk-outline", gps: true, manualDistance: true },
  { ...PROFILE_DEFAULTS, id: "bike", label: "Bike", icon: "bicycle-outline", gps: true, speedBased: true, manualDistance: true },
  { ...PROFILE_DEFAULTS, id: "row", label: "Row", icon: "fitness-outline", strokeRate: true, manualDistance: true },
  { ...PROFILE_DEFAULTS, id: "hike", label: "Hike", icon: "map-outline", gps: true, manualDistance: true },
  { ...PROFILE_DEFAULTS, id: "elliptical", label: "Elliptical", icon: "fitness-outline", manualDistance: true },
  { ...PROFILE_DEFAULTS, id: "swim", label: "Swim", icon: "water-outline", manualDistance: true },
  { ...PROFILE_DEFAULTS, id: "stair_climber", label: "Stairs", icon: "trending-up-outline" },
  { ...PROFILE_DEFAULTS, id: "jump_rope", label: "Jump rope", icon: "flash-outline" },
  { ...PROFILE_DEFAULTS, id: "hiit", label: "HIIT", icon: "pulse-outline" },
  { ...PROFILE_DEFAULTS, id: "other", label: "Other", icon: "ellipse-outline", gpsOptional: true, manualDistance: true },
];

export function profileForModality(modality: string): CardioModalityProfile {
  const key = normalizeModalityKey(modality);
  return (
    CARDIO_MODALITY_PROFILES.find((p) => p.id === key) ??
    CARDIO_MODALITY_PROFILES[CARDIO_MODALITY_PROFILES.length - 1]
  );
}

/** Loose text → canonical modality id (mirrors the server's aliases). */
export function normalizeModalityKey(raw: string): CardioModality {
  const key = (raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const aliases: Record<string, CardioModality> = {
    running: "run",
    jog: "run",
    jogging: "run",
    treadmill: "run",
    walking: "walk",
    cycling: "bike",
    biking: "bike",
    cycle: "bike",
    spin: "bike",
    rowing: "row",
    rower: "row",
    erg: "row",
    swimming: "swim",
    hiking: "hike",
    jumprope: "jump_rope",
    jump: "jump_rope",
    stairs: "stair_climber",
    stair: "stair_climber",
    stairmaster: "stair_climber",
    stepmill: "stair_climber",
  };
  const resolved = aliases[key] ?? key;
  const known = CARDIO_MODALITY_PROFILES.some((p) => p.id === resolved);
  return known ? (resolved as CardioModality) : "other";
}

// MET values keep parity with _MET in apps/api/app/services/cardio_logs.py.
const MET: Record<CardioModality, Record<CardioIntensity, number>> = {
  run: { easy: 7.0, moderate: 9.8, hard: 11.5 },
  walk: { easy: 2.5, moderate: 3.5, hard: 4.5 },
  bike: { easy: 4.0, moderate: 6.8, hard: 10.0 },
  row: { easy: 4.8, moderate: 7.0, hard: 9.5 },
  elliptical: { easy: 4.0, moderate: 5.0, hard: 7.0 },
  swim: { easy: 5.0, moderate: 7.0, hard: 10.0 },
  hike: { easy: 4.0, moderate: 6.0, hard: 8.0 },
  jump_rope: { easy: 8.0, moderate: 10.0, hard: 12.0 },
  hiit: { easy: 6.0, moderate: 8.0, hard: 11.0 },
  stair_climber: { easy: 5.0, moderate: 7.0, hard: 9.0 },
  other: { easy: 4.0, moderate: 6.0, hard: 8.0 },
};

export function estimateCalories(args: {
  modality: string;
  activeSeconds: number;
  intensity?: CardioIntensity;
  bodyWeightLbs?: number | null;
}): number {
  const key = normalizeModalityKey(args.modality);
  const met = MET[key][args.intensity ?? "moderate"];
  const kg =
    args.bodyWeightLbs && args.bodyWeightLbs > 0
      ? args.bodyWeightLbs * 0.453592
      : 75;
  const minutes = Math.max(0, args.activeSeconds) / 60;
  const kcal = (met * 3.5 * kg) / 200 * minutes;
  return Math.max(0, Math.min(5000, Math.round(kcal)));
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function metersPerUnit(unit: DistanceUnit): number {
  return unit === "mi" ? METERS_PER_MILE : METERS_PER_KM;
}

export function metersToUnit(meters: number, unit: DistanceUnit): number {
  return meters / metersPerUnit(unit);
}

/** "0.00" | "3.42" — distance in the display unit, 2 decimals. */
export function formatDistance(meters: number, unit: DistanceUnit): string {
  return metersToUnit(Math.max(0, meters), unit).toFixed(2);
}

/** Seconds → "MM:SS" or "H:MM:SS". */
export function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Pace seconds-per-unit → "8:42". Returns "--:--" when not moving. */
export function formatPace(secPerUnit: number | null): string {
  if (
    secPerUnit == null ||
    !Number.isFinite(secPerUnit) ||
    secPerUnit <= 0 ||
    secPerUnit > 3600
  ) {
    return "--:--";
  }
  const m = Math.floor(secPerUnit / 60);
  const s = Math.round(secPerUnit % 60);
  if (s === 60) return `${m + 1}:00`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Meters/sec → pace in seconds per display unit, or null when idle. */
export function paceSecPerUnit(
  speedMps: number | null,
  unit: DistanceUnit,
): number | null {
  if (speedMps == null || !Number.isFinite(speedMps) || speedMps < 0.35) {
    return null;
  }
  return metersPerUnit(unit) / speedMps;
}

/** Meters/sec → "14.2" mph or km/h for speed-based modalities. */
export function formatSpeed(speedMps: number | null, unit: DistanceUnit): string {
  if (speedMps == null || !Number.isFinite(speedMps) || speedMps <= 0) {
    return "0.0";
  }
  const perHour = (speedMps * 3600) / metersPerUnit(unit);
  return perHour.toFixed(1);
}

export function speedUnitLabel(unit: DistanceUnit): string {
  return unit === "mi" ? "mph" : "km/h";
}

export function paceUnitLabel(unit: DistanceUnit): string {
  return unit === "mi" ? "/mi" : "/km";
}

export interface CardioSplit {
  /** 1-based mile/km number. */
  unit: number;
  /** Active seconds spent inside this split. */
  durationSec: number;
}

/** Average pace across the whole session, seconds per display unit. */
export function averagePaceSecPerUnit(
  distanceMeters: number,
  activeSeconds: number,
  unit: DistanceUnit,
): number | null {
  if (distanceMeters < 15 || activeSeconds <= 0) return null;
  return activeSeconds / metersToUnit(distanceMeters, unit);
}

/**
 * Downsample a route to at most `maxPoints` [lat, lng] pairs (5-decimal ≈ 1m
 * precision) for persistence — keeps payloads small on long sessions.
 */
export function compactRoute(
  points: ReadonlyArray<{ lat: number; lng: number }>,
  maxPoints = 600,
): Array<[number, number]> {
  if (!points.length) return [];
  const step = Math.max(1, Math.ceil(points.length / maxPoints));
  const out: Array<[number, number]> = [];
  for (let i = 0; i < points.length; i += step) {
    const p = points[i];
    out.push([Number(p.lat.toFixed(5)), Number(p.lng.toFixed(5))]);
  }
  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (!tail || tail[0] !== Number(last.lat.toFixed(5)) || tail[1] !== Number(last.lng.toFixed(5))) {
    out.push([Number(last.lat.toFixed(5)), Number(last.lng.toFixed(5))]);
  }
  return out;
}
