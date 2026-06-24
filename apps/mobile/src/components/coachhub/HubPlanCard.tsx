import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { formatPlanEta, type PlanCardState } from "../../lib/coachHub";

interface HubPlanCardProps {
  themeMode: ThemeMode;
  state: PlanCardState;
  /** Open the plan detail (this week's sessions + nutrition). */
  onViewPlan: () => void;
  /** Re-fetch the hub payload while the plan is being built. */
  onCheckStatus: () => void;
}

/**
 * Top-of-hub "Your Plan" card. Mirrors the building / training-plan states from
 * the Coaching Hub design, driven by the member's real plan + program data.
 * Renders nothing when there is no plan to show yet.
 */
export function HubPlanCard({ themeMode, state, onViewPlan, onCheckStatus }: HubPlanCardProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const c = theme.colors;

  if (state.kind === "none") {
    return null;
  }

  if (state.kind === "building") {
    const eta = formatPlanEta(state.expectedAt);
    return (
      <View style={[s.card, s.cardBuilding]}>
        <View style={s.headerRow}>
          <View style={s.iconWrap}>
            <Ionicons name="hourglass-outline" size={20} color={c.primary} />
          </View>
          <Badge themeMode={themeMode} label="In progress" tone="due" />
        </View>
        <Text style={s.title}>{state.revision ? "Updating your plan" : "Building your plan"}</Text>
        <Text style={s.body}>
          Your coach is putting together your workouts and nutrition. This usually takes 24–48 hours
          — check back soon and it'll appear right here.
        </Text>
        {eta ? (
          <View style={s.etaRow}>
            <View style={s.etaDot} />
            <Text style={s.etaText}>Expected by {eta}</Text>
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={onCheckStatus}
          style={({ pressed }) => [s.textBtn, pressed ? s.pressed : null]}
        >
          <Ionicons name="refresh" size={16} color={c.primary} />
          <Text style={s.textBtnLabel}>Check status</Text>
        </Pressable>
      </View>
    );
  }

  if (state.kind === "failed") {
    return (
      <View style={s.card}>
        <View style={s.headerRow}>
          <View style={s.iconWrap}>
            <Ionicons name="alert-circle-outline" size={20} color={c.primary} />
          </View>
        </View>
        <Text style={s.title}>Plan needs attention</Text>
        <Text style={s.body}>
          We hit a snag preparing your plan. Your coaching team has been notified — tap to retry.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onCheckStatus}
          style={({ pressed }) => [s.textBtn, pressed ? s.pressed : null]}
        >
          <Ionicons name="refresh" size={16} color={c.primary} />
          <Text style={s.textBtnLabel}>Refresh</Text>
        </Pressable>
      </View>
    );
  }

  // ready
  const { progress, nutritionReady } = state;
  const hasProgram = Boolean(progress);
  const badgeLabel = progress ? `Week ${progress.weekNumber} of ${progress.totalWeeks}` : "Plan ready";
  const body = progress
    ? `${progress.programName}, built by your coach. ${progress.sessionsDoneThisWeek} of ${progress.sessionsThisWeek} session${progress.sessionsThisWeek === 1 ? "" : "s"} done this week.`
    : nutritionReady
      ? "Your workouts are scheduled and your nutrition plan is ready to view."
      : "Your coaching plan is ready to view.";

  return (
    <View style={s.card}>
      <View style={s.headerRow}>
        <View style={s.iconWrap}>
          <Ionicons name="barbell-outline" size={20} color={c.primary} />
        </View>
        <Badge themeMode={themeMode} label={badgeLabel} tone="neutral" />
      </View>
      <Text style={s.title}>{hasProgram ? "Your Training Plan" : "Your Coaching Plan"}</Text>
      <Text style={s.body}>{body}</Text>

      {progress && progress.sessionsThisWeek > 0 ? (
        <View style={s.progressRow}>
          <View style={s.progressTrack}>
            <LinearGradient
              colors={[c.primary, c.primaryBright]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[s.progressFill, { width: `${Math.max(progress.progressPct, 4)}%` }]}
            />
          </View>
          <Text style={s.progressPct}>{progress.progressPct}%</Text>
        </View>
      ) : null}

      <View style={s.ctaRow}>
        <Pressable
          accessibilityRole="button"
          onPress={onViewPlan}
          style={({ pressed }) => [s.primaryBtn, pressed ? s.pressed : null]}
        >
          <Text style={s.primaryBtnText}>View plan →</Text>
        </Pressable>
        {hasProgram ? (
          <Pressable
            accessibilityRole="button"
            onPress={onViewPlan}
            style={({ pressed }) => [s.secondaryBtn, pressed ? s.pressed : null]}
          >
            <Text style={s.secondaryBtnText}>Today's session</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function Badge({
  themeMode,
  label,
  tone,
}: {
  themeMode: ThemeMode;
  label: string;
  tone: "neutral" | "due";
}) {
  const s = createStyles(themeMode);
  return (
    <View style={[s.badge, tone === "due" ? s.badgeDue : s.badgeNeutral]}>
      <Text style={[s.badgeText, tone === "due" ? s.badgeTextDue : null]}>{label}</Text>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 18,
      gap: 10,
    },
    cardBuilding: {
      borderColor: mode === "dark" ? "rgba(255,111,34,0.38)" : "rgba(71,88,240,0.32)",
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    title: { fontFamily: F.display, fontSize: 19, color: c.textPrimary },
    body: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary },
    etaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 9,
      marginTop: 4,
      paddingVertical: 11,
      paddingHorizontal: 13,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
    },
    etaDot: { width: 8, height: 8, borderRadius: 999, backgroundColor: c.primaryBright },
    etaText: { fontFamily: F.semiBold, fontSize: 12.5, color: c.textSecondary },
    progressRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 },
    progressTrack: {
      flex: 1,
      height: 7,
      borderRadius: 999,
      backgroundColor: c.surfaceStrong,
      overflow: "hidden",
    },
    progressFill: { height: "100%", borderRadius: 999 },
    progressPct: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    ctaRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 6 },
    primaryBtn: {
      backgroundColor: c.primary,
      paddingVertical: 12,
      paddingHorizontal: 18,
      borderRadius: 999,
      alignItems: "center",
    },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    secondaryBtn: { paddingVertical: 12, paddingHorizontal: 6 },
    secondaryBtnText: { fontFamily: F.semiBold, fontSize: 14, color: c.primary },
    textBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      alignSelf: "flex-start",
      paddingVertical: 6,
      marginTop: 2,
    },
    textBtnLabel: { fontFamily: F.bold, fontSize: 14, color: c.primary },
    pressed: { opacity: 0.85 },
    badge: {
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 999,
    },
    badgeNeutral: { backgroundColor: c.surfaceMuted },
    badgeDue: { backgroundColor: mode === "dark" ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.12)" },
    badgeText: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textSecondary,
    },
    badgeTextDue: { color: c.primaryBright },
  });
}
