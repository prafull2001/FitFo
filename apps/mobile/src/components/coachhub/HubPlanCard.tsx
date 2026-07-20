import { StyleSheet, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { type PlanCardState, type PlanProgressSummary } from "../../lib/coachHub";
import { parseProgramHeadline } from "../../lib/coachProgramsShared";
import {
  coachingCardGlowColors,
  COACHING_PAGE,
  createCoachingPageStyles,
} from "../coaching/coachingTabStyles";

interface HubPlanCardProps {
  themeMode: ThemeMode;
  state: PlanCardState;
  /** Week/session progress shown on the card when available. */
  progress?: PlanProgressSummary | null;
  /** Coach name shown while the plan is being built/updated. */
  coachName?: string | null;
  onViewPlan: () => void;
}

export function HubPlanCard({
  themeMode,
  state,
  progress = null,
  onViewPlan,
}: HubPlanCardProps) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = createStyles(themeMode);
  const c = theme.colors;

  if (state.kind === "none") {
    return null;
  }

  if (state.kind === "failed") {
    return (
      <View style={[shared.card, s.emptyPlanCard]}>
        <View style={[s.topRow, s.topRowCentered]}>
          <View style={s.iconEmpty}>
            <Ionicons color={c.textMuted} name="document-text-outline" size={18} />
          </View>
          <View style={s.copy}>
            <Text style={s.emptyTitle}>No plan yet</Text>
          </View>
        </View>
      </View>
    );
  }

  const isBuilding = state.kind === "building";
  const planTitle = isBuilding
    ? state.revision
      ? "Updating your plan"
      : "Building your plan"
    : "Your plan";
  const cardProgress = state.kind === "ready" ? state.progress : progress;
  const weekPct =
    cardProgress && cardProgress.totalWeeks > 0
      ? Math.round((cardProgress.weekNumber / cardProgress.totalWeeks) * 100)
      : null;
  const barPct = cardProgress?.progressPct ?? weekPct ?? 0;

  return (
    <View style={[shared.card, s.planCard]}>
      <LinearGradient
        colors={coachingCardGlowColors(themeMode)}
        pointerEvents="none"
        start={{ x: 1, y: 0 }}
        end={{ x: 0.3, y: 1 }}
        style={StyleSheet.absoluteFillObject}
      />

      <View style={[s.topRow, isBuilding ? s.topRowBuilding : null]}>
        <View style={s.icon}>
          <Ionicons
            color={modeIconColor(themeMode)}
            name={isBuilding ? "hourglass-outline" : "barbell-outline"}
            size={19}
          />
        </View>
        <View style={s.copy}>
          {isBuilding ? (
            <View style={s.titleRow}>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                numberOfLines={1}
                style={[s.title, s.titleBuilding]}
              >
                {planTitle}
              </Text>
              <Badge
                themeMode={themeMode}
                label="In progress"
                tone="due"
              />
            </View>
          ) : (
            <>
              <Text style={s.title}>{planTitle}</Text>
              {cardProgress ? (
                <Text style={s.meta} numberOfLines={2}>
                  {parseProgramHeadline(cardProgress.programName).title}
                </Text>
              ) : null}
            </>
          )}
        </View>
        {!isBuilding ? (
          <Badge
            themeMode={themeMode}
            label={cardProgress ? `Week ${cardProgress.weekNumber}` : "Ready"}
            tone="neutral"
          />
        ) : null}
      </View>

      {cardProgress ? (
        <View style={s.progressBlock}>
          <View style={s.progressLabels}>
            <Text style={s.progressLabel}>
              Week {cardProgress.weekNumber} of {cardProgress.totalWeeks}
            </Text>
            <Text style={s.progressPct}>{barPct}%</Text>
          </View>
          <View style={s.progressTrack}>
            <LinearGradient
              colors={[c.primary, c.primaryBright]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[s.progressFill, { width: `${Math.max(barPct, 3)}%` }]}
            />
          </View>
        </View>
      ) : null}

      {!isBuilding ? (
        <Pressable
          accessibilityRole="button"
          onPress={onViewPlan}
          style={({ pressed }) => [shared.primaryBtn, s.cta, pressed ? s.pressed : null]}
        >
          <Text style={shared.primaryBtnText}>View plan</Text>
          <Ionicons color={c.surface} name="arrow-forward" size={16} />
        </Pressable>
      ) : null}
    </View>
  );
}

function modeIconColor(mode: ThemeMode): string {
  return mode === "dark" ? "#1a1208" : "#fff";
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
  const shared = createCoachingPageStyles(getTheme(themeMode));
  const s = createStyles(themeMode);
  return (
    <View style={[shared.pill, tone === "due" ? s.badgeDue : s.badgeNeutral, s.badge]}>
      <Text style={[shared.pillText, tone === "due" ? s.pillTextDue : s.pillTextNeutral]}>{label}</Text>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    planCard: {
      gap: COACHING_PAGE.gap,
      paddingVertical: COACHING_PAGE.cardPad,
      paddingHorizontal: COACHING_PAGE.cardPad,
    },
    topRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: COACHING_PAGE.gap,
    },
    topRowBuilding: {
      alignItems: "center",
    },
    topRowCentered: {
      alignItems: "center",
    },
    copy: { flex: 1, gap: 3, paddingTop: 1, minWidth: 0 },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minWidth: 0,
    },
    icon: {
      width: COACHING_PAGE.iconSize,
      height: COACHING_PAGE.iconSize,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    emptyPlanCard: {
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.04)" : c.surfaceMuted,
      borderColor: c.borderSoft,
      shadowOpacity: 0,
      elevation: 0,
    },
    iconEmpty: {
      width: COACHING_PAGE.iconSize,
      height: COACHING_PAGE.iconSize,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    emptyTitle: {
      fontFamily: F.medium,
      fontSize: 15,
      letterSpacing: -0.2,
      color: c.textSecondary,
    },
    title: {
      fontFamily: F.semiBold,
      fontSize: 18,
      letterSpacing: -0.4,
      color: c.textPrimary,
    },
    titleBuilding: {
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
      fontSize: 16,
      letterSpacing: -0.3,
    },
    meta: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
    },
    progressBlock: { gap: 8 },
    progressLabels: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    progressLabel: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
    },
    progressPct: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.primary,
    },
    progressTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(18,18,18,0.08)",
      overflow: "hidden",
    },
    progressFill: { height: "100%", borderRadius: 999 },
    cta: { alignSelf: "flex-end" },
    pressed: { opacity: 0.88 },
    badge: { flexShrink: 0 },
    badgeNeutral: {},
    badgeDue: {
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.12)",
    },
    pillTextDue: { color: c.primaryBright, textTransform: "none", letterSpacing: 0 },
    pillTextNeutral: { textTransform: "none", letterSpacing: 0 },
  });
}
