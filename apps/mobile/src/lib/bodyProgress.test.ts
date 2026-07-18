import {
  BODY_MEASUREMENT_CHECKIN_INTERVAL,
  buildBmiTrendSeries,
  buildGoalProgress,
  buildWaistTrendSeries,
  buildWeightTrendSeries,
  computeBmi,
  formatBmi,
  formatMetricValue,
  formatWaistIn,
  formatWeightLbs,
  getGoalByMetric,
  metricUnit,
  qualifiesForBodyMeasurementCheckin,
  toDisplayWeightSeries,
  workoutsUntilNextCheckin,
} from "./bodyProgress";

describe("bodyProgress", () => {
  it("computes BMI from weight and height", () => {
    expect(computeBmi(180, 70)).toBeCloseTo(25.8, 1);
  });

  it("builds weight trend with current and delta", () => {
    const series = buildWeightTrendSeries([
      {
        id: "1",
        user_id: "u",
        weight_lbs: 190,
        source: "manual",
        recorded_at: "2026-01-01T00:00:00.000Z",
        created_at: null,
        updated_at: null,
      },
      {
        id: "2",
        user_id: "u",
        weight_lbs: 185,
        source: "manual",
        recorded_at: "2026-02-01T00:00:00.000Z",
        created_at: null,
        updated_at: null,
      },
    ]);
    expect(series.current).toBe(185);
    expect(series.points).toHaveLength(2);
  });

  it("converts weight series to kg without reading a values field", () => {
    // Regression: 3.0.6 crashed kg users with
    // `Cannot read property 'map' of undefined` on activeSeriesLbs.values.map.
    const series = buildWeightTrendSeries([
      {
        id: "1",
        user_id: "u",
        weight_lbs: 220.5,
        source: "manual",
        recorded_at: "2026-01-01T00:00:00.000Z",
        created_at: null,
        updated_at: null,
      },
    ]);
    const display = toDisplayWeightSeries(series, "kg");
    expect(display.points).toHaveLength(1);
    expect(display.current).toBeCloseTo(100, 0);
    expect(toDisplayWeightSeries(undefined, "kg").points).toEqual([]);
  });

  it("builds BMI trend when height is available", () => {
    const series = buildBmiTrendSeries(
      [
        {
          id: "1",
          user_id: "u",
          weight_lbs: 180,
          source: "manual",
          recorded_at: "2026-01-01T00:00:00.000Z",
          created_at: null,
          updated_at: null,
        },
      ],
      70,
    );
    expect(series.current).toBeCloseTo(25.8, 1);
  });

  it("calculates goal progress for waist reduction", () => {
    const progress = buildGoalProgress("waist", 34, {
      id: "g1",
      user_id: "u",
      metric: "waist",
      target_value: 32,
      created_at: null,
      updated_at: null,
    });
    expect(progress?.target).toBe(32);
    expect(progress?.ratio).not.toBeNull();
  });

  it("qualifies check-in every 15 workouts for Pro users", () => {
    expect(qualifiesForBodyMeasurementCheckin(14, true)).toBe(false);
    expect(qualifiesForBodyMeasurementCheckin(15, true)).toBe(true);
    expect(qualifiesForBodyMeasurementCheckin(15, false)).toBe(false);
  });

  it("counts workouts until next check-in", () => {
    expect(workoutsUntilNextCheckin(0)).toBe(BODY_MEASUREMENT_CHECKIN_INTERVAL);
    expect(workoutsUntilNextCheckin(14)).toBe(1);
    expect(workoutsUntilNextCheckin(15)).toBe(BODY_MEASUREMENT_CHECKIN_INTERVAL);
  });

  it("formats metric values with units", () => {
    expect(formatMetricValue("weight", 180)).toBe("180 lbs");
    expect(formatMetricValue("waist", 32.5)).toBe("32.5 in");
    expect(formatMetricValue("bmi", 24.2)).toBe("24.2");
    expect(formatWeightLbs(180.5)).toBe("180.5");
    expect(formatWaistIn(32)).toBe("32");
    expect(formatBmi(24.21)).toBe("24.2");
    expect(metricUnit("weight")).toBe("lbs");
  });

  it("finds goal by metric", () => {
    const goal = getGoalByMetric(
      [
        {
          id: "g1",
          user_id: "u",
          metric: "weight",
          target_value: 175,
          created_at: null,
          updated_at: null,
        },
      ],
      "weight",
    );
    expect(goal?.target_value).toBe(175);
  });

  it("builds waist trend series", () => {
    const series = buildWaistTrendSeries([
      {
        id: "1",
        user_id: "u",
        waist_in: 34,
        source: "manual",
        recorded_at: "2026-01-01T00:00:00.000Z",
        created_at: null,
        updated_at: null,
      },
    ]);
    expect(series.current).toBe(34);
  });
});
