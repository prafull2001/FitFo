import type {
  BodyProgressGoalRecord,
  BodyProgressMetric,
  BodyWaistEntryRecord,
  BodyWeightEntryRecord,
} from "../types";
import { lbsToKg, type WeightUnit } from "./measurementUnits";

export const BODY_MEASUREMENT_CHECKIN_INTERVAL = 15;

export interface MetricTrendPoint {
  recordedAt: string;
  value: number;
}

export interface MetricTrendSeries {
  points: MetricTrendPoint[];
  current: number | null;
  delta30d: number | null;
}

export interface GoalProgress {
  metric: BodyProgressMetric;
  current: number | null;
  target: number;
  /** 0–1 progress toward goal. */
  ratio: number;
  label: string;
  remainingLabel: string | null;
}

export function computeBmi(weightLbs: number, heightInches: number): number {
  if (heightInches <= 0 || weightLbs <= 0) {
    return 0;
  }
  return (weightLbs / (heightInches * heightInches)) * 703;
}

export function formatWeightLbs(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return "—";
  }
  return value % 1 === 0 ? String(value) : value.toFixed(1);
}

export function formatWaistIn(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return "—";
  }
  return value % 1 === 0 ? String(value) : value.toFixed(1);
}

export function formatBmi(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return "—";
  }
  return value.toFixed(1);
}

function sortByRecordedAt<T extends { recorded_at: string }>(rows: T[] | null | undefined): T[] {
  return [...(rows ?? [])].sort(
    (left, right) =>
      new Date(left.recorded_at).getTime() - new Date(right.recorded_at).getTime(),
  );
}

function deltaOverDays(points: MetricTrendPoint[], days: number): number | null {
  if (points.length < 2) {
    return null;
  }
  const latest = points[points.length - 1];
  const cutoff = new Date(latest.recordedAt).getTime() - days * 24 * 60 * 60 * 1000;
  const baseline = [...points]
    .reverse()
    .find((point) => new Date(point.recordedAt).getTime() <= cutoff);
  if (!baseline) {
    return null;
  }
  return latest.value - baseline.value;
}

export function buildWeightTrendSeries(
  entries: BodyWeightEntryRecord[] | null | undefined,
): MetricTrendSeries {
  const points = sortByRecordedAt(entries).map((entry) => ({
    recordedAt: entry.recorded_at,
    value: entry.weight_lbs,
  }));
  const current = points.length ? points[points.length - 1].value : null;
  return {
    points,
    current,
    delta30d: deltaOverDays(points, 30),
  };
}

/**
 * Convert a lbs-based weight series into the athlete's display unit.
 * MetricTrendSeries only has `points` — never read a non-existent `values` field
 * (that crashed kg users on Body Progress in 3.0.6).
 */
export function toDisplayWeightSeries(
  series: MetricTrendSeries | null | undefined,
  unit: WeightUnit,
): MetricTrendSeries {
  const points = series?.points ?? [];
  const current = series?.current ?? null;
  const delta30d = series?.delta30d ?? null;
  if (unit === "lb") {
    return { points, current, delta30d };
  }
  const toDisplay = (lbs: number) => Number(lbsToKg(lbs).toFixed(1));
  return {
    points: points.map((point) => ({
      ...point,
      value: toDisplay(point.value),
    })),
    current: current == null ? null : toDisplay(current),
    delta30d: delta30d == null ? null : toDisplay(delta30d),
  };
}

export function buildWaistTrendSeries(
  entries: BodyWaistEntryRecord[],
): MetricTrendSeries {
  const points = sortByRecordedAt(entries).map((entry) => ({
    recordedAt: entry.recorded_at,
    value: entry.waist_in,
  }));
  const current = points.length ? points[points.length - 1].value : null;
  return {
    points,
    current,
    delta30d: deltaOverDays(points, 30),
  };
}

export function buildBmiTrendSeries(
  weightEntries: BodyWeightEntryRecord[] | null | undefined,
  heightInches: number | null | undefined,
): MetricTrendSeries {
  if (!heightInches || heightInches <= 0) {
    return { points: [], current: null, delta30d: null };
  }
  const points = sortByRecordedAt(weightEntries).map((entry) => ({
    recordedAt: entry.recorded_at,
    value: computeBmi(entry.weight_lbs, heightInches),
  }));
  const current = points.length ? points[points.length - 1].value : null;
  return {
    points,
    current,
    delta30d: deltaOverDays(points, 30),
  };
}

export function getGoalByMetric(
  goals: BodyProgressGoalRecord[] | null | undefined,
  metric: BodyProgressMetric,
): BodyProgressGoalRecord | null {
  return (goals ?? []).find((goal) => goal.metric === metric) ?? null;
}

export function buildGoalProgress(
  metric: BodyProgressMetric,
  current: number | null,
  goal: BodyProgressGoalRecord | null,
): GoalProgress | null {
  if (!goal) {
    return null;
  }

  const target = goal.target_value;
  if (current == null) {
    return {
      metric,
      current: null,
      target,
      ratio: 0,
      label: metricLabel(metric),
      remainingLabel: `Target ${formatMetricValue(metric, target)}`,
    };
  }

  const remaining = Math.abs(current - target);
  const progressWindow =
    metric === "bmi" ? 4 : metric === "waist" ? 5 : 25;
  const ratio =
    remaining < 0.1 ? 1 : Math.min(1, Math.max(0, 1 - remaining / progressWindow));

  const remainingLabel =
    remaining < 0.1
      ? "Goal reached"
      : `${formatMetricValue(metric, remaining)} to go`;

  return {
    metric,
    current,
    target,
    ratio,
    label: metricLabel(metric),
    remainingLabel,
  };
}

function metricLabel(metric: BodyProgressMetric): string {
  switch (metric) {
    case "weight":
      return "Weight";
    case "waist":
      return "Waist";
    case "bmi":
      return "BMI";
  }
}

export function formatMetricValue(
  metric: BodyProgressMetric,
  value: number,
): string {
  switch (metric) {
    case "weight":
      return `${formatWeightLbs(value)} lbs`;
    case "waist":
      return `${formatWaistIn(value)} in`;
    case "bmi":
      return formatBmi(value);
  }
}

export function metricUnit(metric: BodyProgressMetric): string {
  switch (metric) {
    case "weight":
      return "lbs";
    case "waist":
      return "in";
    case "bmi":
      return "";
  }
}

export function workoutsUntilNextCheckin(completedWorkouts: number): number {
  if (completedWorkouts <= 0) {
    return BODY_MEASUREMENT_CHECKIN_INTERVAL;
  }
  const remainder = completedWorkouts % BODY_MEASUREMENT_CHECKIN_INTERVAL;
  return remainder === 0
    ? BODY_MEASUREMENT_CHECKIN_INTERVAL
    : BODY_MEASUREMENT_CHECKIN_INTERVAL - remainder;
}

export function qualifiesForBodyMeasurementCheckin(
  completedWorkouts: number,
  isPro: boolean,
): boolean {
  return (
    isPro &&
    completedWorkouts > 0 &&
    completedWorkouts % BODY_MEASUREMENT_CHECKIN_INTERVAL === 0
  );
}

export function buildChartTicks(values: number[]): number[] {
  if (!values.length) {
    return [];
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || max * 0.1 || 1;
  const step = Math.max(span / 3, 0.5);
  const base = Math.floor(min / step) * step;
  return [base, base + step, base + step * 2, base + step * 3];
}
