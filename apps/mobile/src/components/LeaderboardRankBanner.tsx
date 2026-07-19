import { useMemo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useLeaderboard } from "../hooks/useLeaderboard";
import { resolveCurrentUserLeaderboardEntry } from "../lib/leaderboardCurrentUser";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord, LeaderboardEntry, LeaderboardResponse } from "../types";

function formatRankLabel(entry: LeaderboardEntry | null): string | null {
  if (!entry || entry.rank <= 0) {
    return null;
  }
  return `#${entry.rank.toLocaleString()}`;
}

function formatScoreDetail(
  entry: LeaderboardEntry | null,
  isLoading: boolean,
): string | null {
  if (isLoading || !entry) {
    return null;
  }
  const score = entry.fitfo_score ?? 0;
  if (score > 0) {
    return `${score.toLocaleString()} FitFo score`;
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
  onPress,
  themeMode = "dark",
  userId = null,
}: LeaderboardRankBannerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { data, isLoading } = useLeaderboard(accessToken, "score");

  const entry = useMemo(
    () =>
      resolveCurrentUserLeaderboardEntry(data as LeaderboardResponse | null, userId),
    [data, userId],
  );
  const rankLabel = formatRankLabel(entry);
  const scoreDetail = formatScoreDetail(entry, isLoading);
  const hasRank = rankLabel != null;

  return (
    <Pressable
      accessibilityHint="Opens the FitFo Score leaderboard"
      accessibilityLabel={
        isLoading
          ? "Your FitFo rank, loading"
          : hasRank
            ? scoreDetail
              ? `Your current rank, ${rankLabel}, ${scoreDetail}`
              : `Your current rank, ${rankLabel}`
            : "Your FitFo rank, not ranked yet"
      }
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.banner, pressed ? styles.bannerPressed : null]}
    >
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>Your FitFo rank</Text>
        {isLoading ? (
          <ActivityIndicator color={theme.colors.primaryBright} size="small" />
        ) : hasRank ? (
          <View style={styles.rankRow}>
            <Text style={styles.rankLabel}>{rankLabel}</Text>
            {scoreDetail ? (
              <>
                <Text style={styles.rankDivider}>·</Text>
                <Text style={styles.streakDetail}>{scoreDetail}</Text>
              </>
            ) : null}
          </View>
        ) : (
          <Text style={styles.rankPlaceholder}>Finish a workout to join</Text>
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
    rankPlaceholder: {
      color: isDark ? theme.colors.textMuted : theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      lineHeight: 18,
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
