import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Pressable, ScrollView } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Circle } from "react-native-svg";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type {
  ClientDailyDashboard,
  CoachingHubCoach,
  DailyDashboardTarget,
} from "../../lib/api";
import { fetchClientDailyDashboard } from "../../lib/api";
import type { CoachingProgram, CoachingProgramCardioSession } from "../../types";
import { resolveCoachingWorkoutToStart } from "../../lib/coachingProgramPlan";
import { HubCoachHeader } from "./HubCoachHeader";
import { ScheduledCallCard } from "./ScheduledCallCard";
import { formatIntakeGoal } from "../../lib/coachIntakeDisplay";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

interface TodayScreenProps {
  themeMode: ThemeMode;
  accessToken: string;
  coachId: string | null;
  /** Refresh the dashboard when the tab becomes visible. */
  active: boolean;
  greetingName?: string | null;
  hubCoach?: CoachingHubCoach | null;
  hubCommunityName?: string | null;
  /** True when the member's coach has an active livestream. */
  coachIsLive?: boolean;
  program: CoachingProgram | null;
  currentWeek: number | null;
  clientId: string | null;
  onStartCoachingWorkout?: (args: {
    workout: import("../../types").CoachingProgramWorkout;
    weekNumber: number;
    program: CoachingProgram;
    clientId: string;
  }) => void;
  onPreviewCoachingWorkout?: (args: {
    workout: import("../../types").CoachingProgramWorkout;
    weekNumber: number;
    program: CoachingProgram;
    lockedUntil?: string | null;
  }) => void;
  onStartCardio?: (session: CoachingProgramCardioSession, weekNumber: number) => void;
  onOpenPlan: () => void;
  /** Check-in card + coach header route into the Coach tab. */
  onOpenCoach: () => void;
  /** Opens Fuel for meal logging. */
  onOpenNutrition?: () => void;
}

function greetingForNow(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const RING_SIZE = 82;
const RING_STROKE = 8;
const RING_R = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_R;
const RING_CENTER = RING_SIZE / 2;

const TARGET_ORDER: DailyDashboardTarget["key"][] = ["calories", "protein", "steps"];

function ringColor(key: string, theme: ReturnType<typeof getTheme>): string {
  switch (key) {
    case "protein":
      return theme.colors.success;
    case "steps":
      return theme.colors.primaryLight;
    default:
      return theme.colors.primary;
  }
}

function targetLabel(key: string): string {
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

function formatTargetValue(item: DailyDashboardTarget): string {
  const fmt = (n: number) =>
    item.key === "steps" && n >= 1000
      ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`
      : `${Math.round(n)}`;
  const unit = item.key === "steps" || item.key === "calories" ? "" : item.unit;
  return `${fmt(item.current)}/${fmt(item.target)}${unit}`;
}

export function TodayScreen({
  themeMode,
  accessToken,
  coachId,
  active,
  greetingName,
  hubCoach = null,
  hubCommunityName = null,
  coachIsLive = false,
  program,
  currentWeek,
  clientId,
  onStartCoachingWorkout,
  onPreviewCoachingWorkout,
  onStartCardio,
  onOpenPlan,
  onOpenCoach,
  onOpenNutrition,
}: TodayScreenProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(theme), [theme]);

  const [dashboard, setDashboard] = useState<ClientDailyDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accessToken.trim() || !coachId) {
      setDashboard(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchClientDailyDashboard(accessToken, coachId);
      setDashboard(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t load today’s coaching.");
    } finally {
      setLoading(false);
    }
  }, [accessToken, coachId]);

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh when the tab regains focus.
  useEffect(() => {
    if (active) void loadRef.current();
  }, [active]);

  const previewLockedWorkout = useCallback(() => {
    const focus = dashboard?.today_workout;
    if (focus?.state !== "locked") {
      onOpenPlan();
      return;
    }
    const resolved = resolveCoachingWorkoutToStart({
      program,
      weekNumber: focus?.week_number ?? currentWeek ?? 1,
      day: focus?.day ?? null,
    });
    if (!resolved || !program || !onPreviewCoachingWorkout) {
      onOpenPlan();
      return;
    }
    onPreviewCoachingWorkout({
      workout: resolved.workout,
      weekNumber: resolved.weekNumber,
      program,
      lockedUntil: focus.available_on ?? null,
    });
  }, [
    program,
    dashboard,
    currentWeek,
    onPreviewCoachingWorkout,
    onOpenPlan,
  ]);

  const startHeroAction = useCallback(() => {
    const focus = dashboard?.today_workout;
    const kind = focus?.kind ?? "workout";
    if (kind === "cardio" || (focus?.state === "ready" && focus?.cardio?.modality)) {
      const cardio = focus?.cardio;
      const weekNumber = focus?.week_number ?? currentWeek ?? 1;
      if (cardio?.modality && onStartCardio) {
        const session: CoachingProgramCardioSession = {
          id: String(cardio.id || "").trim() || `cardio-${cardio.weekday ?? 0}`,
          weekday: Number(cardio.weekday ?? 0),
          modality: String(cardio.modality),
          duration_min: Number(cardio.duration_min || 20),
          notes: cardio.notes ?? undefined,
        };
        onStartCardio(session, weekNumber);
        return;
      }
    }
    if (focus?.state === "locked") {
      previewLockedWorkout();
      return;
    }
    if (kind === "recovery" || focus?.state === "rest") {
      if (onOpenNutrition) {
        onOpenNutrition();
        return;
      }
      onOpenPlan();
      return;
    }
    const resolved = resolveCoachingWorkoutToStart({
      program,
      weekNumber: focus?.week_number ?? currentWeek ?? 1,
      day: focus?.day ?? null,
    });
    if (!resolved || !program || !clientId || !onStartCoachingWorkout) {
      onOpenPlan();
      return;
    }
    onStartCoachingWorkout({
      workout: resolved.workout,
      weekNumber: resolved.weekNumber,
      program,
      clientId,
    });
  }, [
    program,
    dashboard,
    currentWeek,
    clientId,
    onStartCoachingWorkout,
    onStartCardio,
    onOpenNutrition,
    onOpenPlan,
    previewLockedWorkout,
  ]);

  const header = dashboard?.header ?? null;
  const today = dashboard?.today_workout ?? null;
  const weekly = dashboard?.weekly_progress ?? null;

  const subtitle = useMemo(() => {
    if (!header) return null;
    const parts: string[] = [];
    if (header.current_week != null) {
      parts.push(
        header.total_weeks
          ? `Week ${header.current_week} of ${header.total_weeks}`
          : `Week ${header.current_week}`,
      );
    }
    if (header.program_name) parts.push(header.program_name);
    else if (header.primary_goal) {
      parts.push(formatIntakeGoal(header.primary_goal) ?? header.primary_goal);
    }
    return parts.length ? parts.join(" · ") : null;
  }, [header]);

  const rings = useMemo(() => {
    const items = dashboard?.daily_targets?.available
      ? dashboard.daily_targets.items
      : [];
    const byKey = new Map(items.map((item) => [item.key, item]));
    const ordered = TARGET_ORDER.map((key) => byKey.get(key)).filter(
      (item): item is DailyDashboardTarget => Boolean(item),
    );
    // Fall back to whatever targets exist if the preferred three aren't set.
    const chosen = ordered.length ? ordered : items.slice(0, 3);
    return chosen.slice(0, 3);
  }, [dashboard]);

  const checkin = weekly?.checkin ?? null;
  const checkinLabel = checkin?.submitted
    ? "Submitted"
    : checkin?.days_left != null
      ? `Due in ${checkin.days_left} day${checkin.days_left === 1 ? "" : "s"}`
      : checkin?.due
        ? "Due now"
        : checkin?.label || "Up to date";

  return (
    <ScrollView
      style={s.container}
      contentContainerStyle={s.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Greeting */}
      <View style={s.greetingRow}>
        <View style={s.greetingCopy}>
          <Text style={s.greeting} numberOfLines={1}>
            {greetingName ? `${greetingForNow()}, ${greetingName}` : greetingForNow()}
          </Text>
          {subtitle ? (
            <Text style={s.greetingSub} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      {hubCoach ? (
        <HubCoachHeader
          coach={hubCoach}
          themeMode={themeMode}
          communityName={hubCommunityName}
          isLive={coachIsLive}
          onPress={onOpenCoach}
          onMessagePress={onOpenCoach}
        />
      ) : null}

      <ScheduledCallCard
        accessToken={accessToken}
        active={active}
        coachId={coachId}
        coachName={hubCoach?.name ?? null}
        themeMode={themeMode}
      />

      {/* HERO — do this now */}
      <HeroCard
        theme={theme}
        themeMode={themeMode}
        today={today}
        loading={loading && !dashboard}
        onStart={startHeroAction}
        onPreview={previewLockedWorkout}
        onOpenPlan={onOpenPlan}
        onOpenNutrition={onOpenNutrition}
      />

      {/* Macro rings */}
      {loading && !dashboard ? (
        <View style={[s.ringRow, s.ringRowLoading]}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : rings.length ? (
        <Pressable
          accessibilityRole={onOpenNutrition ? "button" : undefined}
          disabled={!onOpenNutrition}
          onPress={onOpenNutrition}
          style={s.ringRow}
        >
          {rings.map((item) => (
            <View key={item.key} style={s.ringCard}>
              <Ring
                progress={item.progress}
                color={ringColor(item.key, theme)}
                theme={theme}
              />
              <View style={s.ringCopy}>
                <Text style={s.ringLabel}>{targetLabel(item.key)}</Text>
                <Text style={s.ringValue} numberOfLines={1}>
                  {formatTargetValue(item)}
                </Text>
              </View>
            </View>
          ))}
        </Pressable>
      ) : null}

      {/* Week snapshot + check-in */}
      <View style={s.bottomRow}>
        <View style={s.weekCard}>
          <Text style={s.weekTitle}>This week</Text>
          <WeekStat
            theme={theme}
            label="Workouts"
            value={
              weekly?.workouts?.available
                ? `${weekly.workouts.completed ?? 0} / ${weekly.workouts.planned ?? 0}`
                : "None yet"
            }
            empty={!weekly?.workouts?.available}
          />
          <WeekStat
            theme={theme}
            label="Nutrition"
            value={
              weekly?.nutrition_adherence_pct != null
                ? `${weekly.nutrition_adherence_pct}%`
                : "No logs"
            }
            empty={weekly?.nutrition_adherence_pct == null}
            valueColor={
              weekly?.nutrition_adherence_pct != null
                ? theme.colors.success
                : undefined
            }
          />
          <WeekStat
            theme={theme}
            label="Weight"
            value={
              weekly?.latest_weight_lbs != null
                ? `${weekly.latest_weight_lbs}`
                : "Not logged"
            }
            empty={weekly?.latest_weight_lbs == null}
            trend={
              weekly?.weight_trend?.delta_lbs != null
                ? weekly.weight_trend.delta_lbs
                : null
            }
          />
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={onOpenCoach}
          style={({ pressed }) => [s.checkinCard, pressed ? s.pressed : null]}
        >
          <View style={s.checkinIcon}>
            <Ionicons name="checkmark-done" size={17} color={theme.colors.primary} />
          </View>
          <View style={s.checkinCopy}>
            <Text style={s.checkinTitle}>Weekly check-in</Text>
            <Text style={s.checkinMeta} numberOfLines={1}>
              {checkinLabel}
            </Text>
          </View>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function HeroCard({
  theme,
  themeMode,
  today,
  loading,
  onStart,
  onPreview,
  onOpenPlan,
  onOpenNutrition,
}: {
  theme: ReturnType<typeof getTheme>;
  themeMode: ThemeMode;
  today: ClientDailyDashboard["today_workout"];
  loading: boolean;
  onStart: () => void;
  onPreview: () => void;
  onOpenPlan: () => void;
  onOpenNutrition?: () => void;
}) {
  const s = createStyles(theme);
  const gradient: [string, string, string] =
    themeMode === "dark"
      ? ["#FF8A42", "#FF6F22", "#DD5310"]
      : ["#6B76F6", "#4758F0", "#3A48D6"];
  const state = today?.state;
  const kind = today?.kind ?? (state === "rest" ? "recovery" : "workout");
  const isCardio = kind === "cardio" || Boolean(today?.cardio?.modality && state === "ready");
  const name = today?.workout?.name?.trim();
  const exerciseCount = today?.workout?.exercise_count ?? null;
  const focus = today?.workout?.focus?.trim();
  const cardioMins = today?.cardio?.duration_min;

  const subtitle = isCardio
    ? [cardioMins != null ? `${cardioMins} min` : null, focus || null]
        .filter(Boolean)
        .join(" · ")
    : [exerciseCount != null ? `${exerciseCount} exercises` : null, focus || null]
        .filter(Boolean)
        .join(" · ");

  const isRest = state === "rest" || kind === "recovery";
  const isDone = state === "completed" && !isCardio;
  const isLocked = state === "locked";
  const isUnavailable = state === "unavailable" || (!today && !loading);

  const availableLabel = (() => {
    const raw = today?.available_on;
    if (!raw) return null;
    const when = new Date(`${String(raw).slice(0, 10)}T12:00:00`);
    if (Number.isNaN(when.getTime())) return null;
    return when.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  })();

  const primaryLabel = isUnavailable
    ? "Open plan"
    : isLocked
      ? "Preview workout"
      : isCardio
        ? "Start cardio"
        : isRest
          ? onOpenNutrition
            ? "Log macros"
            : "View plan"
          : "Start workout";

  const primaryAction = isUnavailable
    ? onOpenPlan
    : isLocked
      ? onPreview
      : isRest && onOpenNutrition
        ? onOpenNutrition
        : isRest
          ? onOpenPlan
          : onStart;

  return (
    <LinearGradient
      colors={gradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[s.hero, isLocked ? s.heroLocked : null]}
    >
      <View style={s.heroGlow} pointerEvents="none" />
      <Text style={s.heroEyebrow}>
        {isDone
          ? "Completed today"
          : isLocked
            ? availableLabel
              ? `Can't start until ${availableLabel}`
              : "Not today"
            : isRest
              ? "Recovery"
              : "Do this now"}
      </Text>
      <Text style={s.heroTitle} numberOfLines={1}>
        {loading
          ? "Loading…"
          : isUnavailable
            ? "No plan yet"
            : name || (isRest ? "Rest & recover" : isCardio ? "Cardio" : "Your workout")}
      </Text>
      <Text style={s.heroSub} numberOfLines={1}>
        {isUnavailable
          ? "Your coach is preparing your plan"
          : isLocked
            ? availableLabel
              ? `Scheduled for ${availableLabel}`
              : "This session unlocks on its scheduled day"
            : isRest
              ? "Recover today. Log food and stay active"
              : subtitle || "Tap to begin"}
      </Text>
      {isDone ? (
        <View style={s.heroDoneRow}>
          <Ionicons name="checkmark-circle" size={20} color="#FFFFFF" />
          <Text style={s.heroDoneText}>Nice work. See you tomorrow</Text>
        </View>
      ) : (
        <View style={s.heroActions}>
          <Pressable
            accessibilityRole="button"
            onPress={primaryAction}
            style={({ pressed }) => [
              s.heroPrimary,
              pressed ? s.pressed : null,
            ]}
          >
            <Text style={s.heroPrimaryText}>
              {primaryLabel}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open plan"
            onPress={onOpenPlan}
            style={({ pressed }) => [s.heroArrow, pressed ? s.pressed : null]}
          >
            <Ionicons name="arrow-forward" size={22} color="#FFFFFF" />
          </Pressable>
        </View>
      )}
    </LinearGradient>
  );
}

function Ring({
  progress,
  color,
  theme,
}: {
  progress: number;
  color: string;
  theme: ReturnType<typeof getTheme>;
}) {
  const s = createStyles(theme);
  const clamped = Math.max(0, Math.min(1, progress));
  const offset = RING_CIRCUMFERENCE * (1 - clamped);
  return (
    <View style={s.ring}>
      <Svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
        <Circle
          cx={RING_CENTER}
          cy={RING_CENTER}
          r={RING_R}
          fill="none"
          stroke={theme.colors.track}
          strokeWidth={RING_STROKE}
        />
        <Circle
          cx={RING_CENTER}
          cy={RING_CENTER}
          r={RING_R}
          fill="none"
          stroke={color}
          strokeWidth={RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${RING_CENTER} ${RING_CENTER})`}
        />
      </Svg>
      <View style={s.ringCenter} pointerEvents="none">
        <Text style={s.ringPct}>{Math.round(clamped * 100)}%</Text>
      </View>
    </View>
  );
}

function WeekStat({
  theme,
  label,
  value,
  valueColor,
  trend,
  empty = false,
}: {
  theme: ReturnType<typeof getTheme>;
  label: string;
  value: string;
  valueColor?: string;
  trend?: number | null;
  empty?: boolean;
}) {
  const s = createStyles(theme);
  return (
    <View style={s.weekStat}>
      <Text style={s.weekStatLabel}>{label}</Text>
      <Text
        style={[
          s.weekStatValue,
          empty ? s.weekStatValueEmpty : null,
          valueColor ? { color: valueColor } : null,
        ]}
        numberOfLines={1}
      >
        {value}
        {!empty && trend != null && trend !== 0 ? (
          <Text
            style={{
              color: trend < 0 ? theme.colors.success : theme.colors.textSecondary,
            }}
          >
            {"  "}
            {trend > 0 ? "+" : ""}
            {trend}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop + 2,
      paddingBottom: COACHING_PAGE.scrollBottom,
      gap: 14,
    },
    greetingRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    greetingCopy: { flex: 1, minWidth: 0, paddingTop: 2 },
    greeting: {
      fontFamily: F.bold,
      fontSize: 26,
      lineHeight: 32,
      letterSpacing: -0.6,
      color: c.textPrimary,
    },
    greetingSub: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 19,
      color: c.textMuted,
      marginTop: 3,
    },
    // Hero
    hero: {
      borderRadius: 22,
      padding: 20,
      overflow: "hidden",
    },
    heroLocked: {
      opacity: 0.92,
    },
    heroGlow: {
      position: "absolute",
      right: -30,
      top: -30,
      width: 160,
      height: 160,
      borderRadius: 80,
      backgroundColor: "rgba(255,255,255,0.10)",
    },
    heroEyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: "uppercase",
      color: "rgba(255,255,255,0.85)",
    },
    heroTitle: {
      fontFamily: F.black,
      fontSize: 28,
      letterSpacing: -0.6,
      color: "#FFFFFF",
      marginTop: 7,
      marginBottom: 4,
    },
    heroSub: {
      fontFamily: F.medium,
      fontSize: 14,
      color: "rgba(255,255,255,0.9)",
      marginBottom: 14,
    },
    heroActions: { flexDirection: "row", alignItems: "center", gap: 10 },
    heroPrimary: {
      flex: 1,
      backgroundColor: "#FFFFFF",
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: "center",
    },
    heroPrimaryLocked: {
      backgroundColor: "rgba(255,255,255,0.22)",
    },
    heroPrimaryText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.mode === "dark" ? "#DD5310" : "#3A48D6",
    },
    heroPrimaryTextLocked: {
      color: "#FFFFFF",
    },
    heroArrow: {
      width: 50,
      height: 50,
      borderRadius: 14,
      backgroundColor: "rgba(255,255,255,0.2)",
      alignItems: "center",
      justifyContent: "center",
    },
    heroDoneRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 2,
    },
    heroDoneText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: "#FFFFFF",
    },
    // Rings
    ringRow: { flexDirection: "row", gap: 10 },
    ringRowLoading: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 28,
    },
    ringCard: {
      flex: 1,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      borderRadius: 18,
      paddingVertical: 16,
      paddingHorizontal: 8,
      alignItems: "center",
      gap: 9,
    },
    ring: { width: RING_SIZE, height: RING_SIZE },
    ringCenter: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
    },
    ringPct: {
      fontFamily: F.bold,
      fontSize: 17,
      color: c.textPrimary,
    },
    ringCopy: { alignItems: "center", gap: 1 },
    ringLabel: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textPrimary,
    },
    ringValue: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
    // Bottom row
    bottomRow: { flexDirection: "row", gap: 8 },
    weekCard: {
      flex: 1.4,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      borderRadius: 14,
      padding: 12,
      gap: 8,
    },
    weekTitle: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.textPrimary,
    },
    weekStat: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "baseline",
    },
    weekStatLabel: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
    },
    weekStatValue: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.textPrimary,
    },
    weekStatValueEmpty: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
    },
    checkinCard: {
      flex: 1,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark" ? "rgba(255,111,34,0.42)" : "rgba(71,88,240,0.28)",
      borderRadius: 14,
      padding: 12,
      justifyContent: "space-between",
      gap: 10,
    },
    checkinIcon: {
      width: 30,
      height: 30,
      borderRadius: 9,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255,111,34,0.2)" : "rgba(71,88,240,0.14)",
      alignItems: "center",
      justifyContent: "center",
    },
    checkinCopy: { gap: 2 },
    checkinTitle: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textPrimary,
    },
    checkinMeta: {
      fontFamily: F.bold,
      fontSize: 11,
      color: c.primaryBright,
    },
    pressed: { opacity: 0.85 },
  });
}
