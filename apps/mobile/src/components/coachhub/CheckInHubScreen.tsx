import { ScrollView, StyleSheet, Pressable, View } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Path, Stop } from "react-native-svg";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { checkInBadgeLabel, checkInFrequencyLabel } from "../../lib/coachHub";
import {
  latestWeight,
  recentPhotoWeeks,
  sinceStartDelta,
  sparklineGeometry,
  weeksIn,
  weightSeries,
} from "../../lib/checkInHistory";
import type { WeeklyCheckInHistoryItem, WeeklyCheckInStatus } from "../../lib/api";

interface CheckInHubScreenProps {
  themeMode: ThemeMode;
  status: WeeklyCheckInStatus | null;
  history: WeeklyCheckInHistoryItem[];
  onStart: () => void;
  onSeeAllPhotos?: () => void;
  bottomInset?: number;
}

const SPARK_W = 104;
const SPARK_H = 52;

export function CheckInHubScreen({
  themeMode,
  status,
  history,
  onStart,
  onSeeAllPhotos,
  bottomInset = 0,
}: CheckInHubScreenProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const s = createStyles(themeMode);

  const submitted = status?.submitted_this_period ?? status?.submitted_this_week ?? false;
  const intervalDays = status?.interval_days ?? 7;
  const daysLeft = status?.days_left ?? null;
  const cadence = intervalDays === 7 ? "Weekly" : checkInFrequencyLabel(intervalDays);
  const mondayOnly = status?.full_checkin_monday_only ?? intervalDays === 7;
  const openToday = status?.full_checkin_open ?? status?.can_submit_new ?? true;
  const canStart = !submitted && (status?.can_submit_new ?? openToday);
  const nextOpenRaw = status?.next_full_checkin_date || status?.next_opens_at || null;
  const nextOpenLabel = (() => {
    if (!nextOpenRaw) return null;
    const d = new Date(nextOpenRaw);
    if (!Number.isFinite(d.getTime())) return null;
    return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  })();

  const done = weeksIn(history);
  const kicker = submitted
    ? "ALL CAUGHT UP"
    : !openToday && mondayOnly
      ? "OPENS MONDAYS"
      : done === 0
        ? "YOUR FIRST CHECK-IN"
        : `READY FOR WEEK ${done + 1}?`;

  const dueLabel = checkInBadgeLabel({
    submittedThisWeek: false,
    daysLeft,
    intervalDays,
  });
  const metaLine = submitted
    ? daysLeft != null && daysLeft > 0
      ? `Checked in · next opens in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}`
      : "Checked in for this period"
    : !openToday && mondayOnly
      ? "Full questionnaire + photos open on Mondays"
      : `${dueLabel} · about a minute · photos + weight`;

  const weight = latestWeight(history);
  const delta = sinceStartDelta(history);
  const series = weightSeries(history).map((p) => p.weight);
  const spark = sparklineGeometry(series, { width: SPARK_W, height: SPARK_H, padding: 6 });
  const gained = delta != null && delta > 0;
  const deltaColor = delta != null && delta < 0 ? c.success : c.textSecondary;

  const photoWeeks = recentPhotoWeeks(history, 4);

  return (
    <ScrollView
      style={s.scroll}
      contentContainerStyle={[s.content, { paddingBottom: 28 + bottomInset }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Gradient hero CTA */}
      <LinearGradient
        colors={[c.primaryBright, c.primary]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={s.hero}
      >
        <View style={s.heroTopRow}>
          <View style={s.heroIcon}>
            <Ionicons name={submitted ? "checkmark" : "camera"} size={22} color="#fff" />
          </View>
          <View style={s.heroTitleWrap}>
            <Text style={s.heroKicker}>{kicker}</Text>
            <Text style={s.heroTitle}>{cadence} check-in</Text>
          </View>
        </View>
        <Text style={s.heroMeta}>{metaLine}</Text>
        {canStart ? (
          <Pressable onPress={onStart} style={s.heroBtn} accessibilityRole="button">
            <Text style={s.heroBtnText}>Start check-in</Text>
            <Ionicons name="arrow-forward" size={16} color="#fff" />
          </Pressable>
        ) : (
          <View style={[s.heroBtn, s.heroBtnDisabled]} accessibilityRole="text">
            <Text style={s.heroBtnTextDisabled}>
              {submitted
                ? "Checked in"
                : !openToday && mondayOnly
                  ? nextOpenLabel
                    ? `Opens ${nextOpenLabel}`
                    : "Opens Mondays"
                  : "Not available yet"}
            </Text>
          </View>
        )}
      </LinearGradient>

      {/* Weight card */}
      {weight != null ? (
        <View style={[s.card, s.weightCard]}>
          <View style={s.weightLeft}>
            <Text style={s.cardLabel}>WEIGHT</Text>
            <View style={s.weightValueRow}>
              <Text style={s.weightValue}>{formatWeight(weight)}</Text>
              <Text style={s.weightUnit}>lbs</Text>
            </View>
            {delta != null ? (
              <View style={s.deltaRow}>
                <Ionicons
                  name={gained ? "trending-up" : "trending-down"}
                  size={13}
                  color={deltaColor}
                />
                <Text style={[s.deltaValue, { color: deltaColor }]}>
                  {delta < 0 ? "−" : "+"}
                  {Math.abs(delta)} lbs
                </Text>
                <Text style={s.deltaSince}>since start</Text>
              </View>
            ) : (
              <Text style={s.deltaSince}>Your starting point</Text>
            )}
          </View>
          {spark ? (
            <Svg width={SPARK_W} height={SPARK_H} style={s.spark}>
              <Defs>
                <SvgGradient id="wg" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={c.primary} stopOpacity={0.22} />
                  <Stop offset="1" stopColor={c.primary} stopOpacity={0} />
                </SvgGradient>
              </Defs>
              <Path d={spark.area} fill="url(#wg)" />
              <Path
                d={spark.line}
                fill="none"
                stroke={c.primary}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Circle
                cx={spark.lastX}
                cy={spark.lastY}
                r={4}
                fill={c.primary}
                stroke={c.background}
                strokeWidth={2}
              />
            </Svg>
          ) : null}
        </View>
      ) : null}

      {/* Progress photos */}
      {photoWeeks.length > 0 ? (
        <View style={s.card}>
          <View style={s.photoHeader}>
            <Text style={s.cardLabel}>PROGRESS PHOTOS</Text>
            {onSeeAllPhotos ? (
              <Pressable onPress={onSeeAllPhotos} hitSlop={8}>
                <Text style={s.seeAll}>See all</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={s.photoGrid}>
            {photoWeeks.map((week) => (
              <View key={week.id} style={s.photoTile}>
                {week.coverUrl ? (
                  <Image
                    source={{ uri: week.coverUrl }}
                    style={s.photoImage}
                    contentFit="cover"
                    transition={150}
                  />
                ) : (
                  <View style={[s.photoImage, s.photoImageEmpty]}>
                    <Ionicons name="image-outline" size={22} color={c.textMuted} />
                  </View>
                )}
                <View style={s.photoOverlay} pointerEvents="none">
                  <Text style={s.photoWeek}>Week {week.weekNumber}</Text>
                  <Text style={s.photoMeta}>
                    {week.dateLabel ? `${week.dateLabel} · ` : ""}
                    {week.photoCount} {week.photoCount === 1 ? "photo" : "photos"}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

function formatWeight(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    scroll: { flex: 1 },
    content: { paddingHorizontal: 16, paddingTop: 16, gap: 14 },

    hero: {
      borderRadius: 16,
      padding: 18,
      gap: 14,
      ...theme.shadows.primary,
    },
    heroTopRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    heroIcon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      backgroundColor: "rgba(255,255,255,0.18)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.28)",
      alignItems: "center",
      justifyContent: "center",
    },
    heroTitleWrap: { flex: 1, gap: 2 },
    heroKicker: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      color: "rgba(255,255,255,0.82)",
    },
    heroTitle: {
      fontFamily: F.display,
      fontSize: 22,
      lineHeight: 24,
      color: "#fff",
    },
    heroMeta: {
      fontFamily: F.medium,
      fontSize: 13,
      color: "rgba(255,255,255,0.82)",
    },
    heroBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: mode === "dark" ? "#1a1208" : "rgba(15,15,20,0.85)",
      borderRadius: 10,
      paddingVertical: 12,
    },
    heroBtnDisabled: {
      backgroundColor: "rgba(255,255,255,0.16)",
    },
    heroBtnText: { fontFamily: F.bold, fontSize: 15, color: "#fff" },
    heroBtnTextDisabled: {
      fontFamily: F.bold,
      fontSize: 15,
      color: "rgba(255,255,255,0.88)",
    },

    card: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: 14,
      padding: 14,
      ...theme.shadows.card,
    },
    cardLabel: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.15,
      color: c.primary,
    },

    // The weight card lays the label/value column beside the sparkline.
    weightCard: { flexDirection: "row", alignItems: "center", gap: 12 },
    weightLeft: { flex: 1, gap: 3 },
    weightValueRow: { flexDirection: "row", alignItems: "flex-end", gap: 5 },
    weightValue: {
      fontFamily: F.display,
      fontSize: 26,
      lineHeight: 28,
      letterSpacing: -0.8,
      color: c.textPrimary,
    },
    weightUnit: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
      paddingBottom: 2,
    },
    deltaRow: { flexDirection: "row", alignItems: "center", gap: 4 },
    deltaValue: { fontFamily: F.bold, fontSize: 12 },
    deltaSince: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    spark: { flexShrink: 0, alignSelf: "center" },

    photoHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    seeAll: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    photoTile: {
      width: "48%",
      flexGrow: 1,
      flexBasis: "46%",
      aspectRatio: 1,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: c.surfaceMuted,
    },
    photoImage: { width: "100%", height: "100%" },
    photoImageEmpty: { alignItems: "center", justifyContent: "center" },
    photoOverlay: {
      position: "absolute",
      left: 8,
      bottom: 8,
      right: 8,
    },
    photoWeek: {
      fontFamily: F.bold,
      fontSize: 13,
      color: "#fff",
      textShadowColor: "rgba(0,0,0,0.6)",
      textShadowRadius: 4,
      textShadowOffset: { width: 0, height: 1 },
    },
    photoMeta: {
      fontFamily: F.medium,
      fontSize: 10,
      color: "rgba(255,255,255,0.85)",
      textShadowColor: "rgba(0,0,0,0.6)",
      textShadowRadius: 4,
      textShadowOffset: { width: 0, height: 1 },
    },
  });
}
