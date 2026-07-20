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
  | "start_cardio"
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
        <Text style={s.cardTitle}>Today</Text>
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
        <Text style={s.cardTitle}>Today</Text>
        <Text style={s.muted}>
          Your daily coaching dashboard will appear once your coach link is ready.
        </Text>
      </View>
    );
  }

  const action = dashboard.next_action;

  return (
    <View style={s.stack}>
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
            <Text style={s.eyebrow}>Next</Text>
            <Text style={s.cardTitle} numberOfLines={2}>
              {action.label}
            </Text>
            {action.subtitle?.trim() ? (
              <Text style={s.muted} numberOfLines={1}>
                {action.subtitle.trim()}
              </Text>
            ) : null}
          </View>
          {action.key !== "on_track" ? (
            <Ionicons name="arrow-forward" size={18} color={c.primary} />
          ) : (
            <Ionicons name="checkmark-circle" size={20} color={c.success} />
          )}
        </Pressable>
      ) : (
        <View style={[shared.card, s.block]}>
          <Text style={s.eyebrow}>Next</Text>
          <Text style={s.muted}>You’re clear for now.</Text>
        </View>
      )}

      <View style={s.footerRow}>
        <Text style={s.communityDivider}>Coach & community</Text>
        <Pressable onPress={onOpenPlan} hitSlop={8}>
          <Text style={s.link}>Plan</Text>
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    stack: { gap: 12 },
    block: {
      gap: 6,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: coachingCardBorder(theme),
      paddingVertical: 16,
    },
    centered: { alignItems: "center", paddingVertical: 20, gap: 10 },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.primary,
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
    link: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.primary,
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 2,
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
    nextAction: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    nextCopy: { flex: 1, gap: 4 },
    communityDivider: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    pressed: { opacity: 0.86 },
  });
}
