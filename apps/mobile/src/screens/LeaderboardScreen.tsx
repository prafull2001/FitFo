import { useMemo } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { getBrandAccent } from "../components/WorkoutCard";
import { useLeaderboard } from "../hooks/useLeaderboard";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { LeaderboardEntry } from "../types";

interface LeaderboardScreenProps {
  accessToken: string | null;
  onBack: () => void;
  themeMode?: ThemeMode;
}

const MEDAL_COLORS = ["#E8B923", "#B8BFC8", "#C4884A"] as const;
const FLAME_COLOR = "#FF6F22";

function displayName(entry: LeaderboardEntry): string {
  const name = entry.full_name?.trim() || entry.username?.trim();
  return name || "Member";
}

function initialsFor(entry: LeaderboardEntry): string {
  const name = displayName(entry);
  const parts = name.replace(/^@/, "").split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return "?";
  }
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return `${first}${last}`.toUpperCase();
}

function streakDetailLine(entry: LeaderboardEntry): string {
  const workouts = `${entry.total_workouts} workout${
    entry.total_workouts === 1 ? "" : "s"
  }`;
  if (entry.longest_streak_days > entry.current_streak_days) {
    return `Best ${entry.longest_streak_days} days · ${workouts}`;
  }
  return workouts;
}

function entryByRank(
  entries: LeaderboardEntry[],
  rank: number,
): LeaderboardEntry | null {
  return entries.find((entry) => entry.rank === rank) ?? null;
}

function resolveCurrentUser(
  entries: LeaderboardEntry[],
  pinned: LeaderboardEntry | null | undefined,
): LeaderboardEntry | null {
  return (
    entries.find((entry) => entry.is_current_user) ??
    pinned ??
    null
  );
}

function buildAllRanked(
  entries: LeaderboardEntry[],
  pinned: LeaderboardEntry | null | undefined,
): LeaderboardEntry[] {
  const merged = [...entries];
  if (pinned && !merged.some((entry) => entry.user_id === pinned.user_id)) {
    merged.push(pinned);
  }
  return merged.sort((a, b) => a.rank - b.rank);
}

function competitiveHeadline(
  user: LeaderboardEntry,
  allRanked: LeaderboardEntry[],
): { title: string; detail: string } {
  if (user.current_streak_days <= 0) {
    return {
      title: "Start your streak today",
      detail: "Complete a workout to join the board.",
    };
  }

  if (user.rank === 1) {
    const challenger = entryByRank(allRanked, 2);
    if (!challenger || challenger.current_streak_days <= 0) {
      return {
        title: "You're #1",
        detail: "Train today to keep the top spot.",
      };
    }
    const cushion = user.current_streak_days - challenger.current_streak_days;
    if (cushion <= 0) {
      return {
        title: "You're #1 — barely",
        detail: `${displayName(challenger)} is tied on streak. Outlast them.`,
      };
    }
    return {
      title: "You're #1",
      detail: `${cushion} day${cushion === 1 ? "" : "s"} ahead of ${displayName(challenger)}.`,
    };
  }

  const leader = entryByRank(allRanked, 1);
  const above = entryByRank(allRanked, user.rank - 1);
  const gapToAbove =
    above != null ? Math.max(0, above.current_streak_days - user.current_streak_days) : 0;
  const gapToLeader =
    leader != null
      ? Math.max(0, leader.current_streak_days - user.current_streak_days)
      : 0;

  if (gapToAbove === 0 && above) {
    return {
      title: `Rank #${user.rank} — tied with ${displayName(above)}`,
      detail: "Keep your streak alive to break the tie.",
    };
  }

  if (gapToAbove === 1 && above) {
    return {
      title: `Rank #${user.rank}`,
      detail: `One more day catches ${displayName(above)}.`,
    };
  }

  if (above && gapToAbove > 0) {
    return {
      title: `Rank #${user.rank}`,
      detail: `${gapToAbove} days behind ${displayName(above)}.`,
    };
  }

  if (leader && gapToLeader > 0) {
    return {
      title: `Rank #${user.rank}`,
      detail: `${gapToLeader} days behind the leader.`,
    };
  }

  return {
    title: `Rank #${user.rank}`,
    detail: "Don't miss today — streaks reset after a rest day.",
  };
}

function Avatar({
  entry,
  size,
  theme,
  ringColor,
}: {
  entry: LeaderboardEntry;
  size: number;
  theme: ReturnType<typeof getTheme>;
  ringColor?: string;
}) {
  const radius = size / 2;
  const image = entry.avatar_url ? (
    <Image
      source={{ uri: entry.avatar_url }}
      style={{ width: size, height: size, borderRadius: radius }}
    />
  ) : (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.colors.surfaceMuted,
      }}
    >
      <Text
        translate={false}
        style={{
          color: theme.colors.textSecondary,
          fontFamily: F.medium,
          fontSize: Math.round(size * 0.34),
        }}
      >
        {initialsFor(entry)}
      </Text>
    </View>
  );

  if (!ringColor) {
    return image;
  }

  return (
    <View
      style={{
        borderRadius: radius + 3,
        borderWidth: 2,
        borderColor: ringColor,
        padding: 2,
      }}
    >
      {image}
    </View>
  );
}

function StreakBadge({
  days,
  large = false,
  accent,
}: {
  days: number;
  large?: boolean;
  accent: string;
}) {
  const active = days > 0;
  return (
    <View style={badgeStyles.wrap}>
      <Ionicons
        color={active ? FLAME_COLOR : "#888"}
        name={active ? "flame" : "flame-outline"}
        size={large ? 16 : 14}
      />
      <Text
        translate={false}
        style={[
          badgeStyles.days,
          large ? badgeStyles.daysLarge : null,
          { color: active ? accent : "#888" },
        ]}
      >
        {days}
      </Text>
      <Text style={[badgeStyles.label, large ? badgeStyles.labelLarge : null]}>
        {days === 1 ? "day" : "days"}
      </Text>
    </View>
  );
}

const badgeStyles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    flexDirection: "row",
    gap: 3,
  },
  days: {
    fontFamily: F.bold,
    fontSize: 15,
  },
  daysLarge: {
    fontSize: 20,
  },
  label: {
    color: "#888",
    fontFamily: F.regular,
    fontSize: 11,
    marginBottom: 1,
  },
  labelLarge: {
    fontSize: 12,
  },
});

function PodiumCard({
  entry,
  theme,
  styles,
  accent,
}: {
  entry: LeaderboardEntry;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  accent: string;
}) {
  const medal = MEDAL_COLORS[entry.rank - 1];
  return (
    <View style={styles.podiumCard}>
      <Text style={[styles.podiumRank, { color: medal }]} translate={false}>
        #{entry.rank}
      </Text>
      <Avatar
        entry={entry}
        ringColor={medal}
        size={entry.rank === 1 ? 52 : 44}
        theme={theme}
      />
      <Text numberOfLines={1} style={styles.podiumName} translate={false}>
        {displayName(entry)}
        {entry.is_current_user ? " · You" : ""}
      </Text>
      <StreakBadge accent={accent} days={entry.current_streak_days} large />
    </View>
  );
}

function LeaderboardRow({
  entry,
  showDivider,
  theme,
  styles,
  accent,
}: {
  entry: LeaderboardEntry;
  showDivider: boolean;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  accent: string;
}) {
  const medal = entry.rank <= 3 ? MEDAL_COLORS[entry.rank - 1] : undefined;
  return (
    <View
      style={[
        styles.row,
        showDivider ? styles.rowDivider : null,
        entry.is_current_user ? styles.rowCurrentUser : null,
        entry.rank <= 3 ? styles.rowTop : null,
      ]}
    >
      <Text
        style={[styles.rowRank, medal ? { color: medal } : null]}
        translate={false}
      >
        {entry.rank}
      </Text>
      <Avatar entry={entry} size={40} theme={theme} />
      <View style={styles.rowInfo}>
        <Text numberOfLines={1} style={styles.rowName} translate={false}>
          {displayName(entry)}
          {entry.is_current_user ? " · You" : ""}
        </Text>
        <Text numberOfLines={1} style={styles.rowDetail} translate={false}>
          {streakDetailLine(entry)}
        </Text>
      </View>
      <StreakBadge accent={accent} days={entry.current_streak_days} />
    </View>
  );
}

export function LeaderboardScreen({
  accessToken,
  onBack,
  themeMode = "dark",
}: LeaderboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);

  const { data, isLoading, error, refresh } = useLeaderboard(accessToken);

  const entries = data?.entries ?? [];
  const pinnedUser = data?.current_user_entry ?? null;
  const allRanked = useMemo(
    () => buildAllRanked(entries, pinnedUser),
    [entries, pinnedUser],
  );
  const currentUser = useMemo(
    () => resolveCurrentUser(entries, pinnedUser),
    [entries, pinnedUser],
  );
  const podium = entries.slice(0, 3);
  const showPodium = podium.length >= 3;
  const listEntries = showPodium ? entries.slice(3) : entries;
  const showPinnedUser =
    pinnedUser && !entries.some((entry) => entry.user_id === pinnedUser.user_id);
  const headline = currentUser
    ? competitiveHeadline(currentUser, allRanked)
    : null;

  const podiumOrder = useMemo(
    () => (showPodium ? [podium[1], podium[0], podium[2]] : []),
    [podium, showPodium],
  );

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [
            styles.backButton,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons
            color={theme.colors.textPrimary}
            name="chevron-back"
            size={22}
          />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>Streak leaderboard</Text>
          <Text style={styles.subtitle}>Who keeps showing up</Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            colors={[accent]}
            onRefresh={refresh}
            refreshing={false}
            tintColor={accent}
          />
        }
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        {isLoading ? (
          <View style={styles.stateWrap}>
            <ActivityIndicator color={accent} size="small" />
            <Text style={styles.stateText}>Loading…</Text>
          </View>
        ) : error ? (
          <View style={styles.stateWrap}>
            <Ionicons
              color={theme.colors.textMuted}
              name="cloud-offline-outline"
              size={24}
            />
            <Text style={styles.stateText} translate={false}>
              {error}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={refresh}
              style={({ pressed }) => [
                styles.retryButton,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text style={styles.retryLabel}>Try again</Text>
            </Pressable>
          </View>
        ) : entries.length === 0 ? (
          <View style={styles.stateWrap}>
            <Text style={styles.stateText}>
              No streaks yet. Finish a workout today to claim the top spot.
            </Text>
          </View>
        ) : (
          <>
            {currentUser && headline ? (
              <View style={[styles.heroCard, { borderColor: accent }]}>
                <View style={styles.heroTop}>
                  <View>
                    <Text style={styles.heroTitle} translate={false}>
                      {headline.title}
                    </Text>
                    <Text style={styles.heroDetail} translate={false}>
                      {headline.detail}
                    </Text>
                  </View>
                  <StreakBadge
                    accent={accent}
                    days={currentUser.current_streak_days}
                    large
                  />
                </View>
                <Text style={styles.heroFoot} translate={false}>
                  Rank #{currentUser.rank} · {currentUser.total_workouts} total
                  workouts
                </Text>
              </View>
            ) : null}

            {showPodium ? (
              <View style={styles.podiumRow}>
                {podiumOrder.map((entry) => (
                  <PodiumCard
                    key={entry.user_id}
                    accent={accent}
                    entry={entry}
                    styles={styles}
                    theme={theme}
                  />
                ))}
              </View>
            ) : null}

            {listEntries.length > 0 ? (
              <View style={styles.listCard}>
                {listEntries.map((entry, index) => (
                  <LeaderboardRow
                    key={entry.user_id}
                    accent={accent}
                    entry={entry}
                    showDivider={index > 0}
                    styles={styles}
                    theme={theme}
                  />
                ))}
              </View>
            ) : null}

            {showPinnedUser && pinnedUser ? (
              <View style={styles.pinnedSection}>
                <Text style={styles.pinnedLabel}>Your rank</Text>
                <View style={styles.listCard}>
                  <LeaderboardRow
                    accent={accent}
                    entry={pinnedUser}
                    showDivider={false}
                    styles={styles}
                    theme={theme}
                  />
                </View>
              </View>
            ) : null}

            <Text style={styles.footNote}>
              Ranked by active streak, then best streak, then total workouts.
              Miss a day and your streak resets.
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 12,
    },
    backButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    titleBlock: {
      flex: 1,
      alignItems: "center",
    },
    headerSpacer: {
      width: 38,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      marginTop: 2,
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingBottom: 48,
    },
    stateWrap: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 56,
      paddingHorizontal: 24,
    },
    stateText: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      textAlign: "center",
      lineHeight: 20,
    },
    retryButton: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      paddingHorizontal: 16,
      paddingVertical: 8,
      marginTop: 4,
    },
    retryLabel: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
    },
    heroCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 14,
      marginBottom: 16,
      gap: 10,
    },
    heroTop: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 12,
      justifyContent: "space-between",
    },
    heroTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    heroDetail: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      marginTop: 4,
      maxWidth: 220,
    },
    heroFoot: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
    },
    podiumRow: {
      alignItems: "flex-end",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
      marginBottom: 16,
    },
    podiumCard: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      flex: 1,
      gap: 6,
      paddingBottom: 12,
      paddingHorizontal: 6,
      paddingTop: 10,
    },
    podiumRank: {
      fontFamily: F.bold,
      fontSize: 12,
    },
    podiumName: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 12,
      maxWidth: "100%",
      textAlign: "center",
    },
    listCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    rowTop: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    rowCurrentUser: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    rowRank: {
      width: 24,
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 14,
      textAlign: "center",
    },
    rowInfo: {
      flex: 1,
      minWidth: 0,
    },
    rowName: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
    },
    rowDetail: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      marginTop: 2,
    },
    pinnedSection: {
      marginTop: 16,
      gap: 8,
    },
    pinnedLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      paddingHorizontal: 2,
    },
    footNote: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      textAlign: "center",
      lineHeight: 17,
      marginTop: 16,
    },
    pressed: {
      opacity: 0.75,
    },
  });
}
