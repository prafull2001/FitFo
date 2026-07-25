import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { listDailyCheckins } from "../../lib/api";
import { buildWeightTrendSeries, formatWeightLbs } from "../../lib/bodyProgress";
import type { MetricTrendPoint } from "../../lib/bodyProgress";

export interface WeightProgressCardProps {
  accessToken: string;
  themeMode?: ThemeMode;
  /** Bump to force a reload (e.g. after the member logs a daily check-in). */
  refreshKey?: number;
  /** Tapping the card opens the full review/history screen. */
  onPress?: () => void;
}

/**
 * Low-tier members log their weight in the daily check-in but had nowhere to
 * see it back. This card is that place: latest weight, 30-day change, and a
 * compact sparkline of their trend.
 */
export function WeightProgressCard({
  accessToken,
  themeMode = "dark",
  refreshKey = 0,
  onPress,
}: WeightProgressCardProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [points, setPoints] = useState<MetricTrendPoint[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [delta30d, setDelta30d] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    if (!accessToken) return;
    try {
      // Low-tier weight is logged in the daily check-in (coaching_daily_checkins),
      // not body_weight_entries — read the same source so the trend actually
      // reflects what the member entered.
      const history = await listDailyCheckins(accessToken, 120);
      const entries = history
        .filter((row) => row.weight != null && Number(row.weight) > 0)
        .map((row) => ({
          recorded_at: row.date,
          weight_lbs: Number(row.weight),
        }));
      const series = buildWeightTrendSeries(entries);
      setPoints(series.points);
      setCurrent(series.current);
      setDelta30d(series.delta30d);
    } catch {
      // Non-fatal — a member with no logged weight yet just sees the empty state.
    } finally {
      setLoaded(true);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const hasData = current != null;
  const trending = points.length >= 2;

  const inner = (
    <>
      <View style={styles.head}>
        <Text style={styles.title}>Weight</Text>
        {hasData && delta30d != null ? (
          <Text
            style={[
              styles.delta,
              { color: delta30d <= 0 ? theme.colors.success : theme.colors.primary },
            ]}
          >
            {delta30d > 0 ? "+" : ""}
            {formatWeightLbs(delta30d)} lb · 30d
          </Text>
        ) : null}
      </View>

      {hasData ? (
        <>
          <Text style={styles.current}>
            {formatWeightLbs(current)} <Text style={styles.currentUnit}>lb</Text>
          </Text>
          {trending ? (
            <>
              <Sparkline
                points={points}
                color={theme.colors.primary}
                track={theme.colors.surfaceMuted}
              />
              <View style={styles.capsRow}>
                <Text style={styles.cap}>{formatWeightLbs(points[0]?.value)} lb</Text>
                <Text style={styles.cap}>
                  {formatWeightLbs(points[points.length - 1]?.value)} lb
                </Text>
              </View>
            </>
          ) : (
            <Text style={styles.hint}>
              Log your weight again in the daily check-in to start your trend.
            </Text>
          )}
        </>
      ) : (
        <Text style={styles.hint}>
          {loaded
            ? "Log your weight in the daily check-in and it’ll show up here."
            : "Loading your weight…"}
        </Text>
      )}
      {onPress ? <Text style={styles.viewAll}>View all check-ins ›</Text> : null}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="View your check-in history"
        onPress={onPress}
        style={({ pressed }) => [styles.card, pressed ? styles.cardPressed : null]}
      >
        {inner}
      </Pressable>
    );
  }
  return <View style={styles.card}>{inner}</View>;
}

function Sparkline({
  points,
  color,
  track,
}: {
  points: MetricTrendPoint[];
  color: string;
  track: string;
}) {
  const recent = points.slice(-14);
  const values = recent.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return (
    <View style={sparkStyles.row}>
      {recent.map((p, i) => {
        const ratio = (p.value - min) / span;
        const heightPct = 12 + ratio * 88;
        return (
          <View key={`${p.recordedAt}-${i}`} style={[sparkStyles.barTrack, { backgroundColor: track }]}>
            <View style={[sparkStyles.barFill, { height: `${heightPct}%`, backgroundColor: color }]} />
          </View>
        );
      })}
    </View>
  );
}

const sparkStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-end", gap: 4, height: 56, marginTop: 12 },
  barTrack: {
    flex: 1,
    height: "100%",
    borderRadius: 4,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  barFill: { width: "100%", borderRadius: 4 },
});

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    cardPressed: { opacity: 0.85 },
    viewAll: {
      marginTop: 12,
      fontFamily: F.bold,
      fontSize: 12,
      color: theme.colors.primary,
    },
    head: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
    delta: { fontFamily: F.bold, fontSize: 12 },
    current: {
      marginTop: 6,
      fontFamily: F.bold,
      fontSize: 30,
      letterSpacing: -0.6,
      color: theme.colors.textPrimary,
    },
    currentUnit: { fontFamily: F.medium, fontSize: 16, color: theme.colors.textMuted },
    capsRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 6,
    },
    cap: { fontFamily: F.medium, fontSize: 11, color: theme.colors.textMuted },
    hint: {
      marginTop: 8,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.textMuted,
    },
  });
