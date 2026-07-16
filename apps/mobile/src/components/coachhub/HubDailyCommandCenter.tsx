import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { ClientDailyDashboard } from "../../lib/api";
import {
  COACHING_PAGE,
  coachingCardBorder,
  createCoachingPageStyles,
} from "../coaching/coachingTabStyles";

export type DailyDashboardActionKey =
  | "start_workout"
  | "continue_workout"
  | "log_meal"
  | "finish_protein"
  | "complete_checkin"
  | "review_updated_plan"
  | "on_track"
  | string;

interface HubDailyCommandCenterProps {
  themeMode: ThemeMode;
  dashboard: ClientDailyDashboard | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onAction: (key: DailyDashboardActionKey) => void;
  onOpenPlan: () => void;
}

function pctLabel(progress: number): string {
  return `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
}

export function HubDailyCommandCenter({
  themeMode,
  dashboard,
  loading,
  error,
  onRetry,
  onAction,
  onOpenPlan,
}: HubDailyCommandCenterProps) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = createStyles(themeMode);
  const c = theme.colors;

  if (loading && !dashboard) {
    return (
      <View style={[shared.card, s.block, s.centered]}>
        <ActivityIndicator color={c.primary} />
        <Text style={s.muted}>Loading today’s coaching…</Text>
      </View>
    );
  }

  if (error && !dashboard) {
    return (
      <View style={[shared.card, s.block]}>
        <Text style={s.sectionTitle}>Today</Text>
        <Text style={s.muted}>{error}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={({ pressed }) => [s.secondaryBtn, pressed ? s.pressed : null]}
        >
          <Text style={s.secondaryBtnText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (!dashboard?.available || !dashboard.linked) {
    return (
      <View style={[shared.card, s.block]}>
        <Text style={s.sectionTitle}>Today</Text>
        <Text style={s.muted}>
          Your daily coaching dashboard will appear once your coach link is ready.
        </Text>
      </View>
    );
  }

  const header = dashboard.header;
  const today = dashboard.today_workout;
  const targets = dashboard.daily_targets;
  const action = dashboard.next_action;
  const weekly = dashboard.weekly_progress;
  const weekLabel =
    header?.current_week != null
      ? header.total_weeks
        ? `Week ${header.current_week} of ${header.total_weeks}`
        : `Week ${header.current_week}`
      : null;

  return (
    <View style={s.stack}>
      <View style={[shared.card, s.block]}>
        <Text style={s.eyebrow}>Daily coaching</Text>
        {header?.program_name ? (
          <Text style={s.programName} numberOfLines={1}>
            {header.program_name}
          </Text>
        ) : (
          <Text style={s.programName}>Your coaching</Text>
        )}
        <View style={s.metaRow}>
          {weekLabel ? <Text style={s.metaChip}>{weekLabel}</Text> : null}
          {header?.phase ? (
            <Text style={s.metaChip} numberOfLines={1}>
              {header.phase}
            </Text>
          ) : null}
        </View>
        {header?.primary_goal ? (
          <Text style={s.goal} numberOfLines={2}>
            Goal · {header.primary_goal}
          </Text>
        ) : (
          <Text style={s.muted}>Primary goal unavailable</Text>
        )}
        {header?.latest_coach_update?.preview ? (
          <View style={s.updateBox}>
            <Text style={s.updateLabel}>Coach update</Text>
            <Text style={s.updateBody} numberOfLines={3}>
              {header.latest_coach_update.preview}
            </Text>
          </View>
        ) : null}
        {header?.latest_review?.coach_feedback ? (
          <View style={s.updateBox}>
            <Text style={s.updateLabel}>Weekly review ready</Text>
            <Text style={s.updateBody} numberOfLines={4}>
              {String(header.latest_review.coach_feedback)}
            </Text>
            {header.latest_review.coach_adjustments?.changes_made ? (
              <Text style={s.muted} numberOfLines={2}>
                Changed: {String(header.latest_review.coach_adjustments.changes_made)}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>

      <View style={[shared.card, s.block]}>
        <View style={s.rowBetween}>
          <Text style={s.sectionTitle}>Today’s workout</Text>
          <Pressable onPress={onOpenPlan} hitSlop={8}>
            <Text style={s.link}>Full plan</Text>
          </Pressable>
        </View>
        {today?.state === "unavailable" ? (
          <Text style={s.muted}>No training plan available yet.</Text>
        ) : today?.state === "rest" ? (
          <>
            <Text style={s.cardTitle}>{today.workout?.name || "Rest day"}</Text>
            <Text style={s.muted}>Recovery day — focus on steps, food, and sleep.</Text>
          </>
        ) : today?.state === "completed" ? (
          <>
            <Text style={s.cardTitle}>{today.workout?.name || "Workout"}</Text>
            <View style={s.completeRow}>
              <Ionicons name="checkmark-circle" size={18} color={c.success} />
              <Text style={s.completeText}>Completed</Text>
            </View>
          </>
        ) : (
          <>
            <Text style={s.cardTitle}>{today?.workout?.name || "Workout"}</Text>
            {today?.workout?.exercise_count != null ? (
              <Text style={s.muted}>{today.workout.exercise_count} exercises</Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => onAction(today?.state === "continue" ? "continue_workout" : "start_workout")}
              style={({ pressed }) => [s.primaryBtn, pressed ? s.pressed : null]}
            >
              <Text style={s.primaryBtnText}>
                {today?.state === "continue" ? "Continue workout" : "Start workout"}
              </Text>
            </Pressable>
          </>
        )}
      </View>

      <View style={[shared.card, s.block]}>
        <Text style={s.sectionTitle}>Daily targets</Text>
        {!targets.available ? (
          <Text style={s.muted}>
            {targets.reason === "error"
              ? "Couldn’t load today’s targets."
              : "Nutrition targets aren’t set yet."}
          </Text>
        ) : (
          <View style={s.targetList}>
            {targets.items.map((item) => (
              <View key={item.key} style={s.targetRow}>
                <View style={s.targetCopy}>
                  <Text style={s.targetName}>{labelForTarget(item.key)}</Text>
                  <Text style={s.targetMeta}>
                    {item.current} / {item.target} {item.unit}
                  </Text>
                </View>
                <View style={s.targetRight}>
                  <Text style={[s.targetPct, item.on_track ? s.onTrack : s.offTrack]}>
                    {pctLabel(item.progress)}
                  </Text>
                  <Text style={s.trackState}>{item.on_track ? "On track" : "Behind"}</Text>
                </View>
                <View style={s.barTrack}>
                  <View
                    style={[
                      s.barFill,
                      {
                        width: `${Math.round(Math.min(1, item.progress) * 100)}%`,
                        backgroundColor: item.on_track ? c.success : c.primary,
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        )}
      </View>

      {action ? (
        <Pressable
          accessibilityRole="button"
          disabled={action.key === "on_track"}
          onPress={() => onAction(action.key)}
          style={({ pressed }) => [
            shared.card,
            s.block,
            s.nextAction,
            action.key !== "on_track" && pressed ? s.pressed : null,
          ]}
        >
          <View style={s.nextCopy}>
            <Text style={s.eyebrow}>Next action</Text>
            <Text style={s.cardTitle}>{action.label}</Text>
            {action.subtitle ? (
              <Text style={s.muted} numberOfLines={2}>
                {action.subtitle}
              </Text>
            ) : null}
          </View>
          {action.key !== "on_track" ? (
            <Ionicons name="arrow-forward" size={18} color={c.primary} />
          ) : (
            <Ionicons name="checkmark-circle" size={20} color={c.success} />
          )}
        </Pressable>
      ) : null}

      <View style={[shared.card, s.block]}>
        <Text style={s.sectionTitle}>Weekly progress</Text>
        {!weekly ? (
          <Text style={s.muted}>Weekly progress unavailable.</Text>
        ) : (
          <View style={s.weeklyGrid}>
            <Stat
              label="Workouts"
              value={
                weekly.workouts?.available
                  ? `${weekly.workouts.completed ?? 0}/${weekly.workouts.planned ?? 0}`
                  : "—"
              }
              themeMode={themeMode}
            />
            <Stat
              label="Nutrition"
              value={
                weekly.nutrition_adherence_pct != null
                  ? `${weekly.nutrition_adherence_pct}%`
                  : "—"
              }
              themeMode={themeMode}
            />
            <Stat
              label="Avg steps"
              value={weekly.avg_steps != null ? Math.round(weekly.avg_steps).toLocaleString() : "—"}
              themeMode={themeMode}
            />
            <Stat
              label="Weight"
              value={
                weekly.latest_weight_lbs != null
                  ? `${weekly.latest_weight_lbs}${
                      weekly.weight_trend?.delta_lbs != null
                        ? ` (${weekly.weight_trend.delta_lbs > 0 ? "+" : ""}${weekly.weight_trend.delta_lbs})`
                        : ""
                    }`
                  : "—"
              }
              themeMode={themeMode}
            />
            <Stat
              label="Check-in"
              value={
                weekly.checkin?.submitted
                  ? "Submitted"
                  : weekly.checkin?.due
                    ? weekly.checkin.days_left != null
                      ? `Due · ${weekly.checkin.days_left}d`
                      : "Due"
                    : weekly.checkin?.label || "—"
              }
              themeMode={themeMode}
            />
          </View>
        )}
      </View>

      <Text style={s.communityDivider}>Coach & community</Text>
    </View>
  );
}

function labelForTarget(key: string): string {
  switch (key) {
    case "calories":
      return "Calories";
    case "protein":
      return "Protein";
    case "steps":
      return "Steps";
    case "water":
      return "Water";
    case "cardio":
      return "Cardio";
    default:
      return key;
  }
}

function Stat({
  label,
  value,
  themeMode,
}: {
  label: string;
  value: string;
  themeMode: ThemeMode;
}) {
  const s = createStyles(themeMode);
  return (
    <View style={s.stat}>
      <Text style={s.statLabel}>{label}</Text>
      <Text style={s.statValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    stack: { gap: COACHING_PAGE.gap },
    block: {
      gap: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: coachingCardBorder(theme),
    },
    centered: { alignItems: "center", paddingVertical: 20, gap: 10 },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.primary,
    },
    programName: {
      fontFamily: F.bold,
      fontSize: 20,
      lineHeight: 24,
      color: c.textPrimary,
      letterSpacing: -0.4,
    },
    metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    metaChip: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textSecondary,
      backgroundColor: c.surfaceMuted,
      overflow: "hidden",
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
    },
    goal: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
    },
    updateBox: {
      marginTop: 4,
      padding: 10,
      borderRadius: 10,
      backgroundColor: c.surfaceMuted,
      gap: 4,
    },
    updateLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      color: c.textMuted,
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    updateBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textPrimary,
    },
    sectionTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    cardTitle: {
      fontFamily: F.bold,
      fontSize: 17,
      color: c.textPrimary,
    },
    muted: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
    },
    rowBetween: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    link: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.primary,
    },
    primaryBtn: {
      marginTop: 4,
      backgroundColor: c.primary,
      borderRadius: COACHING_PAGE.btnRadius,
      paddingVertical: 12,
      alignItems: "center",
    },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: "#FFFFFF",
    },
    secondaryBtn: {
      marginTop: 6,
      alignSelf: "flex-start",
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: c.surfaceMuted,
    },
    secondaryBtnText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textPrimary,
    },
    completeRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    completeText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.success,
    },
    targetList: { gap: 12 },
    targetRow: { gap: 4 },
    targetCopy: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "baseline",
      gap: 8,
    },
    targetName: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textPrimary,
    },
    targetMeta: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textSecondary,
    },
    targetRight: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    targetPct: {
      fontFamily: F.bold,
      fontSize: 12,
    },
    onTrack: { color: c.success },
    offTrack: { color: c.primary },
    trackState: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
    },
    barTrack: {
      height: 6,
      borderRadius: 999,
      backgroundColor: c.track,
      overflow: "hidden",
    },
    barFill: {
      height: "100%",
      borderRadius: 999,
    },
    nextAction: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    nextCopy: { flex: 1, gap: 4 },
    weeklyGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    stat: {
      width: "47%",
      flexGrow: 1,
      backgroundColor: c.surfaceMuted,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 10,
      gap: 2,
    },
    statLabel: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
    },
    statValue: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    communityDivider: {
      marginTop: 4,
      marginBottom: 2,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    pressed: { opacity: 0.86 },
  });
}
