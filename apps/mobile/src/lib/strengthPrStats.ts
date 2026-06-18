import type { StrPoint } from "./strengthAnalytics";

export type ExercisePrStats = {
  latest: StrPoint;
  lifetimePoint: StrPoint;
  sessionCount: number;
  growthPct: number;
  isNewPr: boolean;
  isFirstLog: boolean;
  prDeltaLbs: number;
  lifetimeE1rm: number;
};

export function buildExercisePrStats(points: StrPoint[]): ExercisePrStats | null {
  if (points.length === 0) {
    return null;
  }

  const latest = points[points.length - 1];
  const e1rms = points.map((point) => point.e1rm);
  const lifetimeE1rm = Math.max(...e1rms);
  const lifetimePoint =
    points.reduce((best, point) => (point.e1rm >= best.e1rm ? point : best)) ??
    latest;
  const previousBestE1rm =
    points.length > 1 ? Math.max(...e1rms.slice(0, -1)) : 0;
  const isFirstLog = points.length === 1;
  const isNewPr =
    latest.e1rm >= lifetimeE1rm - 0.05 &&
    (isFirstLog || latest.e1rm > previousBestE1rm + 0.05);
  const firstE1rm = e1rms[0];
  const growthPct =
    firstE1rm > 0 ? ((latest.e1rm - firstE1rm) / firstE1rm) * 100 : 0;
  const prDeltaLbs =
    isNewPr && !isFirstLog
      ? Math.max(0, Math.round(latest.weight - previousBestWeight(points)))
      : 0;

  return {
    latest,
    lifetimePoint,
    sessionCount: points.length,
    growthPct,
    isNewPr,
    isFirstLog,
    prDeltaLbs,
    lifetimeE1rm,
  };
}

function previousBestWeight(points: StrPoint[]): number {
  if (points.length < 2) {
    return 0;
  }

  const previousPoints = points.slice(0, -1);
  const bestPoint = previousPoints.reduce((best, point) =>
    point.e1rm >= best.e1rm ? point : best,
  );
  return bestPoint.weight;
}
