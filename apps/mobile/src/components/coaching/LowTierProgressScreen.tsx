import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { listDailyCheckins, type DailyCheckinHistoryItem } from "../../lib/api";
import { buildWeightTrendSeries, formatWeightLbs } from "../../lib/bodyProgress";
import type { MetricTrendPoint } from "../../lib/bodyProgress";
import { HubScreenHeader } from "../coachhub/HubScreenHeader";

export interface LowTierProgressScreenProps {
  accessToken: string;
  themeMode?: ThemeMode;
  onBack: () => void;
}

function formatDay(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/**
 * Member-facing review of everything they've logged in the daily check-in —
 * weight trend plus a dated history of weight, steps, and readiness (and any
 * progress photos). Pure read of already-persisted coaching_daily_checkins, so
 * nothing they enter is ever lost after the day rolls over.
 */
export function LowTierProgressScreen({
  accessToken,
  themeMode = "dark",
  onBack,
}: LowTierProgressScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<DailyCheckinHistoryItem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listDailyCheckins(accessToken, 120);
      setItems(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t load your check-ins.");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const weightSeries = useMemo(() => {
    const entries = items
      .filter((row) => row.weight != null && Number(row.weight) > 0)
      .map((row) => ({ recorded_at: row.date, weight_lbs: Number(row.weight) }));
    return buildWeightTrendSeries(entries);
  }, [items]);

  // History is newest-first; a check-in is anything with real data on it.
  const logged = useMemo(
    () =>
      items.filter(
        (row) =>
          row.weight != null ||
          row.daily_steps != null ||
          row.sleep_hours != null ||
          row.hunger != null ||
          row.soreness != null ||
          (row.photo_urls?.length ?? 0) > 0,
      ),
    [items],
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <HubScreenHeader themeMode={themeMode} title="Your progress" onBack={onBack} />
      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.body,
            { paddingBottom: Math.max(insets.bottom, 16) + 24 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {error ? <Text style={styles.error}>{error}</Text> : null}

          <View style={styles.card}>
            <View style={styles.cardHead}>
              <Text style={styles.cardTitle}>Weight</Text>
              {weightSeries.current != null && weightSeries.delta30d != null ? (
                <Text
                  style={[
                    styles.delta,
                    {
                      color:
                        weightSeries.delta30d <= 0
                          ? theme.colors.success
                          : theme.colors.primary,
                    },
                  ]}
                >
                  {weightSeries.delta30d > 0 ? "+" : ""}
                  {formatWeightLbs(weightSeries.delta30d)} lb · 30d
                </Text>
              ) : null}
            </View>
            {weightSeries.current != null ? (
              <Text style={styles.current}>
                {formatWeightLbs(weightSeries.current)} <Text style={styles.currentUnit}>lb</Text>
              </Text>
            ) : (
              <Text style={styles.hint}>No weight logged yet.</Text>
            )}
            {weightSeries.points.length >= 2 ? (
              <Sparkline
                points={weightSeries.points}
                color={theme.colors.primary}
                track={theme.colors.surfaceMuted}
              />
            ) : null}
          </View>

          <Text style={styles.sectionTitle}>Check-in history</Text>
          {logged.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.hint}>
                Your daily check-ins will show up here so you can track your progress over
                time.
              </Text>
            </View>
          ) : (
            logged.map((row) => {
              const photos = (row.photo_urls ?? []).filter(
                (p) => (p.kind ?? "photo") !== "video" && p.url,
              );
              return (
                <View key={row.id ?? row.date} style={styles.card}>
                  <View style={styles.cardHead}>
                    <Text style={styles.dayLabel}>{formatDay(row.date)}</Text>
                    {row.weight != null ? (
                      <Text style={styles.dayWeight}>{formatWeightLbs(Number(row.weight))} lb</Text>
                    ) : null}
                  </View>
                  <View style={styles.statRow}>
                    <Stat styles={styles} label="Steps" value={row.daily_steps != null ? String(row.daily_steps) : "—"} />
                    <Stat styles={styles} label="Sleep" value={row.sleep_hours != null ? `${row.sleep_hours}h` : "—"} />
                    <Stat styles={styles} label="Hunger" value={row.hunger != null ? `${row.hunger}/5` : "—"} />
                    <Stat styles={styles} label="Soreness" value={row.soreness != null ? `${row.soreness}/5` : "—"} />
                  </View>
                  {photos.length > 0 ? (
                    <View style={styles.photoRow}>
                      {photos.slice(0, 3).map((p, i) => (
                        <Image
                          key={`${row.id ?? row.date}-${i}`}
                          source={{ uri: p.url }}
                          style={styles.photo}
                        />
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
}

function Stat({
  styles,
  label,
  value,
}: {
  styles: ReturnType<typeof createStyles>;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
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
  const recent = points.slice(-21);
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
  row: { flexDirection: "row", alignItems: "flex-end", gap: 3, height: 60, marginTop: 12 },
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
    root: { flex: 1 },
    centered: { flex: 1, alignItems: "center", justifyContent: "center" },
    body: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
    error: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.error,
    },
    card: {
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    cardHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    cardTitle: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
    delta: { fontFamily: F.bold, fontSize: 12 },
    current: {
      marginTop: 6,
      fontFamily: F.bold,
      fontSize: 30,
      letterSpacing: -0.6,
      color: theme.colors.textPrimary,
    },
    currentUnit: { fontFamily: F.medium, fontSize: 16, color: theme.colors.textMuted },
    hint: {
      marginTop: 6,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.textMuted,
    },
    sectionTitle: {
      marginTop: 6,
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.textPrimary,
    },
    dayLabel: { fontFamily: F.bold, fontSize: 14, color: theme.colors.textPrimary },
    dayWeight: { fontFamily: F.bold, fontSize: 14, color: theme.colors.primary },
    statRow: {
      flexDirection: "row",
      marginTop: 12,
      gap: 8,
    },
    stat: { flex: 1 },
    statValue: { fontFamily: F.bold, fontSize: 16, color: theme.colors.textPrimary },
    statLabel: { marginTop: 2, fontFamily: F.medium, fontSize: 11, color: theme.colors.textMuted },
    photoRow: { flexDirection: "row", gap: 8, marginTop: 12 },
    photo: {
      width: 64,
      height: 84,
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceMuted,
    },
  });
