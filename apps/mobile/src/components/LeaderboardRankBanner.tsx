import { useMemo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useCurrentUserStreak } from "../hooks/useCurrentUserStreak";
import { useLeaderboard } from "../hooks/useLeaderboard";
import { resolveCurrentUserLeaderboardEntry } from "../lib/leaderboardCurrentUser";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, LeaderboardEntry, LeaderboardResponse } from "../types";

function formatRankLabel(entry: LeaderboardEntry | null, isLoading: boolean): string {
  if (isLoading) {
    return "—";
  }
  if (!entry || entry.rank <= 0) {
    return "—";
  }
  return `#${entry.rank.toLocaleString()}`;
}

function formatStreakDetail(
  streakDays: number,
  isLoading: boolean,
): string | null {
  if (isLoading) {
    return null;
  }
  if (streakDays > 0) {
    return `${streakDays}-day streak`;
  }
  return null;
}

interface LeaderboardRankBannerProps {
  accessToken?: string | null;
  completedWorkouts?: CompletedWorkoutRecord[];
  onPress: () => void;
  themeMode?: ThemeMode;
  userId?: string | null;
}

export function LeaderboardRankBanner({
  accessToken = null,
  completedWorkouts = [],
  onPress,
  themeMode = "dark",
  userId = null,
}: LeaderboardRankBannerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { data, isLoading: rankLoading } = useLeaderboard(accessToken, "streak");
  const { streakDays, isLoading: streakLoading } = useCurrentUserStreak(
    accessToken,
    completedWorkouts,
    userId,
  );

  const entry = useMemo(
    () =>
      resolveCurrentUserLeaderboardEntry(data as LeaderboardResponse | null, userId),
    [data, userId],
  );
  const isLoading = rankLoading || streakLoading;
  const rankLabel = formatRankLabel(entry, rankLoading);
  const streakDetail = formatStreakDetail(streakDays, isLoading);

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
