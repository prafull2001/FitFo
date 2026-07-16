/**
 * Pure derivations over a client's weekly check-in history, used by the
 * Check-in Hub (weight trend, "since start" delta, weeks-in count, and the
 * recent progress-photo grid). Kept side-effect free so the maths can be
 * unit-tested without rendering.
 */

import type { WeeklyCheckInHistoryItem, WeeklyCheckInPhoto } from "./api";

export type PhotoAngle = "front" | "side" | "back";

export interface HistoryPhoto {
  url: string;
  angle: PhotoAngle | null;
}

export interface WeightPoint {
  /** ISO date this weight was recorded (week_start_date, else submitted_at). */
  date: string;
  weight: number;
}

export interface HubPhotoWeek {
  id: string;
  /** 1-based ordinal ("Week 5"), counting from the client's first check-in. */
  weekNumber: number;
  dateLabel: string;
  photoCount: number;
  /** Preferred cover image (front angle, else first photo). */
  coverUrl: string | null;
}

export interface SparklineGeometry {
  /** Poly-line through the points, e.g. "M4,8 L18,13 …". */
  line: string;
  /** Closed area beneath the line for the gradient fill. */
  area: string;
  lastX: number;
  lastY: number;
}

type HistoryLike = Pick<
  WeeklyCheckInHistoryItem,
  "id" | "weight" | "photo_urls" | "week_start_date" | "submitted_at"
>;

/** Normalize a record's mixed photo list into `{ url, angle }` entries. */
export function historyPhotos(item: {
  photo_urls?: Array<string | WeeklyCheckInPhoto> | null;
}): HistoryPhoto[] {
  const raw = item.photo_urls;
  if (!Array.isArray(raw)) return [];
  const out: HistoryPhoto[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const url = entry.trim();
      if (url) out.push({ url, angle: null });
      continue;
    }
    if (entry && typeof entry === "object") {
      const url = String(entry.url ?? "").trim();
      if (!url) continue;
      const angle = entry.angle;
      const normAngle =
        angle === "front" || angle === "side" || angle === "back" ? angle : null;
      out.push({ url, angle: normAngle });
    }
  }
  return out;
}

/** Cover image for a record: the front photo if present, else the first. */
export function coverPhotoUrl(item: {
  photo_urls?: Array<string | WeeklyCheckInPhoto> | null;
}): string | null {
  const photos = historyPhotos(item);
  if (photos.length === 0) return null;
  const front = photos.find((p) => p.angle === "front");
  return (front ?? photos[0]).url;
}

function recordTime(item: HistoryLike): number {
  const raw = item.submitted_at || item.week_start_date || "";
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** History sorted oldest → newest (stable on time). */
export function chronological<T extends HistoryLike>(history: T[]): T[] {
  return [...history].sort((a, b) => recordTime(a) - recordTime(b));
}

/**
 * Weight measurements oldest → newest, dropping records without a weight.
 */
export function weightSeries(history: HistoryLike[]): WeightPoint[] {
  return chronological(history)
    .filter((r) => typeof r.weight === "number" && Number.isFinite(r.weight))
    .map((r) => ({
      date: String(r.week_start_date || r.submitted_at || ""),
      weight: r.weight as number,
    }));
}

/** Most recent recorded weight, or null when none exists. */
export function latestWeight(history: HistoryLike[]): number | null {
  const series = weightSeries(history);
  return series.length ? series[series.length - 1].weight : null;
}

/**
 * Change from the first recorded weight to the latest. Positive = gained,
 * negative = lost. Null when fewer than two weights exist.
 */
export function sinceStartDelta(history: HistoryLike[]): number | null {
  const series = weightSeries(history);
  if (series.length < 2) return null;
  const delta = series[series.length - 1].weight - series[0].weight;
  // Avoid -0 and trim floating noise to one decimal.
  return Math.round(delta * 10) / 10 || 0;
}

/** Number of submitted check-ins on record. */
export function weeksIn(history: HistoryLike[]): number {
  return history.length;
}

/**
 * The `max` most recent records that have at least one photo, newest first,
 * each tagged with its 1-based week number (counted from the first check-in).
 */
export function recentPhotoWeeks(
  history: HistoryLike[],
  max = 4,
): HubPhotoWeek[] {
  const ordered = chronological(history);
  const withNumbers = ordered.map((record, index) => ({
    record,
    weekNumber: index + 1,
  }));
  return withNumbers
    .filter(({ record }) => historyPhotos(record).length > 0)
    .reverse()
    .slice(0, max)
    .map(({ record, weekNumber }) => ({
      id: String(record.id),
      weekNumber,
      dateLabel: formatShortDate(record.week_start_date || record.submitted_at),
      photoCount: historyPhotos(record).length,
      coverUrl: coverPhotoUrl(record),
    }));
}

/** "Mar 3" style short date; empty string when unparseable. */
export function formatShortDate(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(date);
  } catch {
    return "";
  }
}

/**
 * Map a series of values to an SVG poly-line + closed area within a box.
 * Returns null when there are fewer than two points to draw a line.
 */
export function sparklineGeometry(
  values: number[],
  opts: { width: number; height: number; padding?: number } = {
    width: 104,
    height: 52,
  },
): SparklineGeometry | null {
  if (values.length < 2) return null;
  const { width, height } = opts;
  const pad = opts.padding ?? 6;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const points = values.map((v, i) => {
    const x = pad + (values.length === 1 ? 0 : (i / (values.length - 1)) * innerW);
    // Invert Y so higher values sit higher on screen.
    const y = pad + (1 - (v - min) / span) * innerH;
    return { x: round(x), y: round(y) };
  });
  const line = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`)
    .join(" ");
  const first = points[0];
  const last = points[points.length - 1];
  const area = `${line} L${last.x},${round(height)} L${first.x},${round(height)} Z`;
  return { line, area, lastX: last.x, lastY: last.y };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
