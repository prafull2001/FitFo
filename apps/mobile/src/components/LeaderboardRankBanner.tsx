import { useMemo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useLeaderboard } from "../hooks/useLeaderboard";
import { getTheme, type ThemeMode } from "../theme";
import type { LeaderboardEntry, LeaderboardResponse } from "../types";

function resolveCurrentUserEntry(
  data: LeaderboardResponse | null,
  userId?: string | null,
): LeaderboardEntry | null {
  if (!data) {
    return null;
  }
  if (userId) {
    const matched = data.entries.find((entry) => entry.user_id === userId);
    if (matched) {
      return matched;
    }
    if (data.current_user_entry?.user_id === userId) {
      return data.current_user_entry;
    }
  }
  return (
    data.entries.find((entry) => entry.is_current_user) ??
    data.current_user_entry ??
    null
  );
}

function formatRankLabel(entry: LeaderboardEntry | null, isLoading: boolean): string {
  if (isLoading) {
    return "—";
  }
  if (!entry || entry.rank <= 0) {
    return "—";
  }
  return `#${entry.rank.toLocaleString()}`;
}

function formatStreakDetail(entry: LeaderboardEntry | null, isLoading: boolean): string | null {
  if (isLoading || !entry) {
    return null;
  }
  const days = entry.current_streak_days;
  if (days > 0) {
    return `${days}-day streak`;
  }
  return null;
}

interface LeaderboardRankBannerProps {
  accessToken?: string | null;
  onPress: () => void;
  themeMode?: ThemeMode;
  userId?: string | null;
}

export function LeaderboardRankBanner({
  accessToken = null,
  onPress,
  themeMode = "dark",
  userId = null,
}: LeaderboardRankBannerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { data, isLoading } = useLeaderboard(accessToken, "streak");

  const entry = useMemo(
    () => resolveCurrentUserEntry(data as LeaderboardResponse | null, userId),
    [data, userId],
  );
  const rankLabel = formatRankLabel(entry, isLoading);
  const streakDetail = formatStreakDetail(entry, isLoading);

  return (
    <Pressable
      accessibilityHint="Opens the full streak leaderboard"
      accessibilityLabel={
        streakDetail
          ? `Your current rank, ${rankLabel}, ${streakDetail}`
          : `Your current rank, ${rankLabel}`
      }
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.banner, pressed ? styles.bannerPressed : null]}
    >
      <View style={styles.iconWrap}>
        <Ionicons
          color={theme.mode === "dark" ? "#150803" : "#FFFFFF"}
          name="flame"
          size={20}
        />
      </View>

      <View style={styles.copy}>
        <Text style={styles.eyebrow}>Your FitFo rank</Text>
        {isLoading ? (
          <ActivityIndicator color={theme.colors.primaryBright} size="small" />
        ) : (
          <View style={styles.rankRow}>
            <Text style={styles.rankLabel}>{rankLabel}</Text>
            {streakDetail ? (
              <>
                <Text style={styles.rankDivider}>·</Text>
                <Text style={styles.streakDetail}>{streakDetail}</Text>
              </>
            ) : null}
          </View>
        )}
      </View>

      <Ionicons color={theme.colors.textPrimary} name="chevron-forward" size={18} />
    </Pressable>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const isDark = theme.mode === "dark";

  return StyleSheet.create({
    banner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 13,
      backgroundColor: isDark ? "#1A1A1A" : theme.colors.surface,
      borderWidth: 1.5,
      borderColor: isDark ? "rgba(255, 111, 34, 0.42)" : theme.colors.border,
      ...theme.shadows.softCard,
    },
    bannerPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.992 }],
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    copy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    eyebrow: {
      color: theme.colors.primaryBright,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.3,
      textTransform: "uppercase",
    },
    rankRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    rankLabel: {
      color: isDark ? "#FFFFFF" : theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
      lineHeight: 24,
    },
    rankDivider: {
      color: isDark ? "rgba(255, 248, 245, 0.42)" : theme.colors.textMuted,
      fontSize: 15,
      lineHeight: 24,
      fontWeight: "700",
    },
    streakDetail: {
      color: isDark ? theme.colors.textSecondary : theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      lineHeight: 24,
    },
  });
}
