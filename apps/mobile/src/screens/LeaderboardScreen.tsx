import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  View,
  type TextStyle,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { useBottomSheetDrag } from "../components/HubQuickAccessModal";
import { UserProfileSheet } from "../components/UserProfileSheet";
import { CreateChallengeSheet } from "../components/challenges/CreateChallengeSheet";
import { ChallengesPanel } from "../components/challenges/ChallengesPanel";
import { ChallengeDashboardModal } from "../components/challenges/ChallengeDashboardModal";
import { FriendHubSheet } from "../components/friends/FriendHubSheet";
import { FriendActionButtons } from "../components/friends/FriendActionButtons";
import { getBrandAccent } from "../components/WorkoutCard";
import { useChallenges } from "../hooks/useChallenges";
import { useFriendRequests } from "../hooks/useFriendRequests";
import { useLeaderboard, refreshStreakLeaderboard } from "../hooks/useLeaderboard";
import { fetchFriendsStreakLeaderboard, fetchReferralSummary, type ReferralSummary } from "../lib/api";
import { formatElapsedDuration, formatLiveExerciseDetail, interpolateLiveElapsedSeconds } from "../lib/activeWorkoutPresence";
import { resolveLiveHopInPreview } from "../lib/liveHopIn";
import { resolvePublicAvatarUrl } from "../lib/avatarUrl";
import { useFriends } from "../hooks/useFriends";
import { F } from "../lib/fonts";
import { useCurrentUserStreak } from "../hooks/useCurrentUserStreak";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CompletedWorkoutRecord,
  LeaderboardEntry,
  LeaderboardMode,
  LeaderboardResponse,
  LeaderboardScope,
  LiveWorkoutLeaderboardEntry,
  LiveWorkoutLeaderboardResponse,
  LiveHopInResponse,
} from "../types";

interface LeaderboardScreenProps {
  accessToken: string | null;
  userId?: string | null;
  completedWorkouts?: readonly CompletedWorkoutRecord[];
  onClose?: () => void;
  themeMode?: ThemeMode;
  showOnLiveLeaderboard?: boolean;
  onShowOnLiveLeaderboardChange?: (visible: boolean) => void | Promise<void>;
  onHopInWorkout?: (payload: LiveHopInResponse) => void | Promise<void>;
}

const MEDAL_COLORS = ["#E8B923", "#B8BFC8", "#C4884A"] as const;
const FLAME_COLOR = "#FF6F22";
const LIVE_COLOR = "#22C55E";
const INVITE_BUTTON_INK = "#1A0A02";
const LEADERBOARD_TOP_TIER_SIZE = 1_000;
const LEADERBOARD_DISPLAY_LIMIT = 10;
const LEADERBOARD_COMMUNITY_SIZE = 20_000;
const TOTAL_USERS_POLL_MS = 15_000;
const LIVE_BOARD_POLL_MS = 5_000;

function LiveUserCountBadge({
  accessibilityLabel,
  baseBackgroundColor,
  baseBorderColor,
  chipStyle,
  liveColor,
  textLiveStyle,
  textStyle,
  value,
}: {
  accessibilityLabel: string;
  baseBackgroundColor: string;
  baseBorderColor: string;
  chipStyle: object;
  liveColor: string;
  textLiveStyle: TextStyle;
  textStyle: TextStyle;
  value: number;
}) {
  const [displayValue, setDisplayValue] = useState(0);
  const [isTicking, setIsTicking] = useState(false);
  const frameRef = useRef<number | null>(null);
  const displayedRef = useRef(0);
  const pulse = useRef(new Animated.Value(0.4)).current;
  const flash = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 900,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  useEffect(() => {
    const target = Math.max(0, Math.round(value));
    const from = displayedRef.current;
    if (from === target) {
      return;
    }

    if (target > from) {
      setIsTicking(true);
      flash.setValue(0);
      Animated.sequence([
        Animated.timing(flash, {
          toValue: 1,
          duration: 160,
          useNativeDriver: false,
        }),
        Animated.timing(flash, {
          toValue: 0,
          duration: 640,
          useNativeDriver: false,
        }),
      ]).start();
    }

    const durationMs = Math.min(1400, Math.max(500, Math.abs(target - from) * 16));
    const startedAt = Date.now();

    const tick = () => {
      const progress = Math.min((Date.now() - startedAt) / durationMs, 1);
      const eased = 1 - (1 - progress) ** 3;
      const next = Math.round(from + (target - from) * eased);
      displayedRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        displayedRef.current = target;
        setDisplayValue(target);
        setIsTicking(false);
      }
    };

    frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current != null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, [flash, value]);

  const dotScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.82, 1.18],
  });
  const chipBorderColor = flash.interpolate({
    inputRange: [0, 1],
    outputRange: [baseBorderColor, liveColor],
  });
  const chipBackgroundColor = flash.interpolate({
    inputRange: [0, 1],
    outputRange: [baseBackgroundColor, "rgba(34, 197, 94, 0.12)"],
  });

  return (
    <Animated.View
      style={[
        chipStyle,
        {
          borderColor: chipBorderColor,
          backgroundColor: chipBackgroundColor,
        },
      ]}
    >
      <Animated.View
        style={[
          stylesInline.liveDot,
          {
            backgroundColor: liveColor,
            opacity: pulse,
            transform: [{ scale: dotScale }],
          },
        ]}
      />
      <Text
        accessibilityLabel={accessibilityLabel}
        numberOfLines={1}
        style={[textStyle, isTicking ? textLiveStyle : null]}
        translate={false}
      >
        {displayValue.toLocaleString()}
      </Text>
    </Animated.View>
  );
}

const stylesInline = StyleSheet.create({
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
});

type ProfileEntry = {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  is_current_user?: boolean;
};

function displayName(entry: ProfileEntry): string {
  const username = entry.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  const fullName = entry.full_name?.trim();
  return fullName || "Member";
}

/** Shorter list label when full_name would crowd the live row. */
function compactDisplayName(entry: ProfileEntry): string {
  const username = entry.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  const fullName = entry.full_name?.trim();
  if (!fullName) {
    return "Member";
  }
  const parts = fullName.split(/\s+/).filter(Boolean);
  if (parts.length <= 2) {
    return fullName;
  }
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

function initialsFor(entry: ProfileEntry): string {
  const username = entry.username?.trim();
  if (username) {
    const clean = username.replace(/^@/, "");
    if (clean.length >= 2) {
      return clean.slice(0, 2).toUpperCase();
    }
    return (clean[0] ?? "?").toUpperCase();
  }
  const name = entry.full_name?.trim() || "Member";
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return "?";
  }
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return `${first}${last}`.toUpperCase();
}

function displayStreakDays(
  entry: LeaderboardEntry,
  ownStreakDays: number,
): number {
  return entry.is_current_user ? ownStreakDays : entry.current_streak_days;
}

function streakDetailLine(
  entry: LeaderboardEntry,
  ownStreakDays: number,
): string {
  const currentStreak = displayStreakDays(entry, ownStreakDays);
  const lastTitle = entry.last_workout_title?.trim();
  if (lastTitle) {
    const when = formatRelativeCompletedAt(entry.last_workout_completed_at);
    return when ? `Last: ${lastTitle} · ${when}` : `Last: ${lastTitle}`;
  }
  const workouts = `${entry.total_workouts} workout${
    entry.total_workouts === 1 ? "" : "s"
  }`;
  if (entry.longest_streak_days > currentStreak) {
    return `Best ${entry.longest_streak_days} days · ${workouts}`;
  }
  return workouts;
}

function formatCompletedAt(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatRelativeCompletedAt(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const diffMs = Date.now() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) {
    return "Today";
  }
  if (diffDays === 1) {
    return "Yesterday";
  }
  if (diffDays < 7) {
    return `${diffDays} days ago`;
  }
  return formatCompletedAt(iso);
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
  userId?: string | null,
): LeaderboardEntry | null {
  if (userId) {
    if (pinned?.user_id === userId) {
      return pinned;
    }
    const matchedEntry = entries.find((entry) => entry.user_id === userId);
    if (matchedEntry) {
      return matchedEntry;
    }
  }

  if (pinned?.is_current_user) {
    return pinned;
  }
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

function isTopTierRank(rank: number): boolean {
  return rank > 0 && rank <= LEADERBOARD_TOP_TIER_SIZE;
}

function formatRankLabel(rank: number): string {
  if (isTopTierRank(rank)) {
    return `Rank #${rank.toLocaleString()} of ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()}`;
  }
  return `Part of ${LEADERBOARD_COMMUNITY_SIZE.toLocaleString()}`;
}

function buildRankHeroContent(
  user: LeaderboardEntry | null,
  allRanked: LeaderboardEntry[],
  topEntries: LeaderboardEntry[],
  ownStreakDays: number,
  localWorkoutCount: number,
): {
  title: string;
  detail: string;
  streakDays: number;
  interactive: boolean;
} {
  if (user && isTopTierRank(user.rank)) {
    const headline = competitiveHeadline(user, allRanked, ownStreakDays);
    return {
      title: formatRankLabel(user.rank),
      detail: headline.detail,
      streakDays: ownStreakDays,
      interactive: true,
    };
  }

  if (user && user.rank > LEADERBOARD_TOP_TIER_SIZE) {
    const spotsOutside = user.rank - LEADERBOARD_TOP_TIER_SIZE;
    const leader = entryByRank(allRanked, 1);
    const gapToLeader =
      leader != null
        ? Math.max(0, leader.current_streak_days - ownStreakDays)
        : 0;
    return {
      title: `Rank #${user.rank.toLocaleString()}`,
      detail:
        gapToLeader > 0
          ? `${spotsOutside.toLocaleString()} spots outside the top 1,000 · ${gapToLeader} day${gapToLeader === 1 ? "" : "s"} behind #1`
          : `${spotsOutside.toLocaleString()} spots outside the top 1,000`,
      streakDays: ownStreakDays,
      interactive: true,
    };
  }

  const streakDays = ownStreakDays;
  const workoutCount = user?.total_workouts ?? localWorkoutCount;
  const weakestTopTen = topEntries[topEntries.length - 1] ?? null;

  if (workoutCount <= 0) {
    return {
      title: "Outside the top 1,000",
      detail: "Finish your first workout to start climbing.",
      streakDays: 0,
      interactive: Boolean(user),
    };
  }

  if (streakDays <= 0) {
    return {
      title: "Outside the top 1,000",
      detail: "Train today to start a streak and break in.",
      streakDays: 0,
      interactive: Boolean(user),
    };
  }

  const floorStreak = Math.max(1, weakestTopTen?.current_streak_days ?? 1);
  const streakGap = Math.max(1, floorStreak - streakDays + 1);

  return {
    title: "Outside the top 1,000",
    detail: `${streakGap} streak day${streakGap === 1 ? "" : "s"} to go · you're at ${streakDays}`,
    streakDays,
    interactive: Boolean(user),
  };
}

function buildFriendsRankHeroContent(
  user: LeaderboardEntry | null,
  allRanked: LeaderboardEntry[],
  ownStreakDays: number,
): {
  title: string;
  detail: string;
  streakDays: number;
  interactive: boolean;
} {
  const boardSize = allRanked.length;

  if (!user || boardSize <= 1) {
    return {
      title: "No friends ranked yet",
      detail: "Invite friends to start competing.",
      streakDays: Math.max(0, ownStreakDays),
      interactive: Boolean(user),
    };
  }

  const title = `#${user.rank.toLocaleString()} of ${boardSize.toLocaleString()} friends`;

  if (ownStreakDays <= 0) {
    return {
      title,
      detail: "Train today to restart your streak.",
      streakDays: 0,
      interactive: true,
    };
  }

  if (user.rank === 1) {
    const challenger = entryByRank(allRanked, 2);
    const cushion = challenger
      ? ownStreakDays - challenger.current_streak_days
      : 0;
    return {
      title,
      detail:
        challenger && cushion > 0
          ? `${cushion} day${cushion === 1 ? "" : "s"} ahead of ${displayName(challenger)}.`
          : "Keep training to hold the top spot.",
      streakDays: ownStreakDays,
      interactive: true,
    };
  }

  const above = entryByRank(allRanked, user.rank - 1);
  const gapToAbove = above
    ? Math.max(0, above.current_streak_days - ownStreakDays)
    : 0;
  return {
    title,
    detail:
      above && gapToAbove > 0
        ? `${gapToAbove} day${gapToAbove === 1 ? "" : "s"} behind ${displayName(above)}.`
        : "Keep your streak alive to climb.",
    streakDays: ownStreakDays,
    interactive: true,
  };
}

function competitiveHeadline(
  user: LeaderboardEntry,
  allRanked: LeaderboardEntry[],
  ownStreakDays: number,
): { title: string; detail: string } {
  const streak = ownStreakDays;
  if (streak <= 0) {
    return {
      title: formatRankLabel(user.rank),
      detail: "Train today to restart your streak.",
    };
  }

  if (user.rank === 1) {
    const challenger = entryByRank(allRanked, 2);
    if (!challenger || challenger.current_streak_days <= 0) {
      return {
        title: formatRankLabel(user.rank),
        detail: "Train today to keep the top spot.",
      };
    }
    const cushion = streak - challenger.current_streak_days;
    if (cushion <= 0) {
      return {
        title: `${formatRankLabel(user.rank)} — tied with ${displayName(challenger)}`,
        detail: "Outlast them to keep #1.",
      };
    }
    return {
      title: formatRankLabel(user.rank),
      detail: `${cushion} day${cushion === 1 ? "" : "s"} ahead of ${displayName(challenger)}.`,
    };
  }

  const leader = entryByRank(allRanked, 1);
  const above = entryByRank(allRanked, user.rank - 1);
  const gapToAbove =
    above != null ? Math.max(0, above.current_streak_days - streak) : 0;
  const gapToLeader =
    leader != null ? Math.max(0, leader.current_streak_days - streak) : 0;

  if (gapToAbove === 0 && above) {
    return {
      title: `${formatRankLabel(user.rank)} — tied with ${displayName(above)}`,
      detail: isTopTierRank(user.rank)
        ? "Keep your streak alive to break the tie."
        : `We only rank the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()} streaks. Climb in to get a rank.`,
    };
  }

  if (gapToAbove === 1 && above) {
    return {
      title: formatRankLabel(user.rank),
      detail: isTopTierRank(user.rank)
        ? `One more day catches ${displayName(above)}.`
        : `We only rank the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()} streaks. Build yours to break in.`,
    };
  }

  if (above && gapToAbove > 0) {
    return {
      title: formatRankLabel(user.rank),
      detail: isTopTierRank(user.rank)
        ? `${gapToAbove} days behind ${displayName(above)}.`
        : `${gapToLeader} days behind the leader. Only the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()} streaks are ranked.`,
    };
  }

  if (leader && gapToLeader > 0) {
    return {
      title: formatRankLabel(user.rank),
      detail: isTopTierRank(user.rank)
        ? `${gapToLeader} days behind the leader.`
        : `${gapToLeader} days behind the leader. Only the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()} streaks are ranked.`,
    };
  }

  return {
    title: formatRankLabel(user.rank),
    detail: isTopTierRank(user.rank)
      ? "Don't miss today — streaks reset after a rest day."
      : `We only rank the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()} streaks. Keep training to break in.`,
  };
}

function Avatar({
  entry,
  size,
  theme,
  ringColor,
}: {
  entry: ProfileEntry;
  size: number;
  theme: ReturnType<typeof getTheme>;
  ringColor?: string;
}) {
  const radius = size / 2;
  const [imageFailed, setImageFailed] = useState(false);
  const resolvedUrl = resolvePublicAvatarUrl(entry.avatar_url);
  const showImage = Boolean(resolvedUrl) && !imageFailed;

  const placeholder = (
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

  const image = showImage ? (
    <Image
      onError={() => setImageFailed(true)}
      source={{ uri: resolvedUrl }}
      style={{ width: size, height: size, borderRadius: radius }}
    />
  ) : (
    placeholder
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
    </View>
  );
}

function LiveBadge({ paused = false }: { paused?: boolean }) {
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (paused) {
      pulse.setValue(1);
      return;
    }

    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.25,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 650,
          useNativeDriver: true,
        }),
      ]),
    );

    animation.start();
    return () => animation.stop();
  }, [paused, pulse]);

  return (
    <View
      style={[
        badgeStyles.liveWrap,
        {
          backgroundColor: paused ? "rgba(148, 163, 184, 0.18)" : LIVE_COLOR,
        },
      ]}
    >
      <Animated.View
        style={[
          badgeStyles.liveDot,
          {
            backgroundColor: paused ? "#94A3B8" : "#FFFFFF",
            opacity: paused ? 1 : pulse,
          },
        ]}
      />
      <Animated.Text
        style={[
          badgeStyles.liveLabel,
          {
            color: paused ? "#94A3B8" : "#FFFFFF",
            opacity: paused ? 1 : pulse,
          },
        ]}
        translate={false}
      >
        {paused ? "Paused" : "Live"}
      </Animated.Text>
    </View>
  );
}

function LeaderboardToolbar({
  scope,
  mode,
  onScopeChange,
  onModeChange,
  theme,
}: {
  scope: LeaderboardScope;
  mode: LeaderboardMode;
  onScopeChange: (scope: LeaderboardScope) => void;
  onModeChange: (mode: LeaderboardMode) => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const scopeTabs: {
    key: LeaderboardScope;
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
  }[] = [
    { key: "global", icon: "globe-outline", label: "Global leaderboard" },
    { key: "friends", icon: "people-outline", label: "Friends leaderboard" },
  ];
  const modeTabs: { key: LeaderboardMode; label: string }[] = [
    { key: "streak", label: "Streak" },
    { key: "live", label: "Live" },
  ];

  return (
    <View style={styles.toolbarRow}>
      <View style={styles.scopeGroup}>
        {scopeTabs.map((tab) => {
          const active = tab.key === scope;
          return (
            <Pressable
              key={tab.key}
              accessibilityLabel={tab.label}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onScopeChange(tab.key)}
              style={({ pressed }) => [
                styles.scopeTab,
                active ? styles.scopeTabActive : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Ionicons
                color={active ? theme.colors.textPrimary : theme.colors.textMuted}
                name={tab.icon}
                size={16}
              />
            </Pressable>
          );
        })}
      </View>
      {scope === "global" ? (
        <View style={styles.modeGroup}>
          {modeTabs.map((tab) => {
            const active = tab.key === mode;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onModeChange(tab.key)}
                style={({ pressed }) => [
                  styles.modeTab,
                  active ? styles.modeTabActive : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.modeTabLabel,
                    active ? styles.modeTabLabelActive : null,
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function LiveLeaderboardVisibilityRow({
  enabled,
  onChange,
  busy = false,
  theme,
}: {
  enabled: boolean;
  onChange: (visible: boolean) => void;
  busy?: boolean;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.liveVisibilityRow}>
      <View style={styles.liveVisibilityCopy}>
        <Text style={styles.liveVisibilityTitle}>Show on live board</Text>
        <Text style={styles.liveVisibilityBody}>
          Others can see you while training.
        </Text>
      </View>
      <Switch
        accessibilityHint="Controls whether others can see you on the live workout leaderboard."
        accessibilityLabel="Show on live workout board"
        accessibilityRole="switch"
        disabled={busy}
        ios_backgroundColor={theme.colors.track}
        onValueChange={onChange}
        thumbColor={theme.mode === "dark" ? theme.colors.surfaceStrong : "#FFFFFF"}
        trackColor={{
          false: theme.colors.track,
          true:
            theme.mode === "dark"
              ? theme.colors.primary
              : theme.colors.primaryBright,
        }}
        value={enabled}
      />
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
  liveWrap: {
    alignItems: "center",
    borderRadius: 999,
    flexDirection: "row",
    flexShrink: 0,
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  liveDot: {
    borderRadius: 999,
    height: 6,
    width: 6,
  },
  liveLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
});

function PodiumCard({
  entry,
  onPress,
  theme,
  styles,
  accent,
  ownStreakDays,
}: {
  entry: LeaderboardEntry;
  onPress: (entry: LeaderboardEntry) => void;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  accent: string;
  ownStreakDays: number;
}) {
  const medal = MEDAL_COLORS[entry.rank - 1];
  return (
    <Pressable
      accessibilityHint="View streak and last workout"
      accessibilityRole="button"
      onPress={() => onPress(entry)}
      style={({ pressed }) => [
        styles.podiumCard,
        pressed ? styles.pressed : null,
      ]}
    >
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
      <StreakBadge
        accent={accent}
        days={displayStreakDays(entry, ownStreakDays)}
        large
      />
    </Pressable>
  );
}

function LeaderboardRow({
  entry,
  onPress,
  showDivider,
  theme,
  styles,
  accent,
  ownStreakDays,
}: {
  entry: LeaderboardEntry;
  onPress: (entry: LeaderboardEntry) => void;
  showDivider: boolean;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  accent: string;
  ownStreakDays: number;
}) {
  const medal = entry.rank <= 3 ? MEDAL_COLORS[entry.rank - 1] : undefined;
  return (
    <Pressable
      accessibilityHint="View streak and last workout"
      accessibilityRole="button"
      onPress={() => onPress(entry)}
      style={({ pressed }) => [
        styles.row,
        showDivider ? styles.rowDivider : null,
        entry.is_current_user ? styles.rowCurrentUser : null,
        entry.rank <= 3 ? styles.rowTop : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <Text
        numberOfLines={1}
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
          {streakDetailLine(entry, ownStreakDays)}
        </Text>
      </View>
      {entry.is_live ? <LiveBadge /> : null}
      <StreakBadge
        accent={accent}
        days={displayStreakDays(entry, ownStreakDays)}
      />
      <Ionicons
        color={theme.colors.textMuted}
        name="chevron-forward"
        size={16}
      />
    </Pressable>
  );
}

function liveDetailLine(
  entry: LiveWorkoutLeaderboardEntry,
  elapsedSeconds?: number,
): string {
  const elapsed = formatElapsedDuration(elapsedSeconds ?? entry.elapsed_seconds ?? 0);
  const exerciseDetail = formatLiveExerciseDetail(entry);
  const title = entry.workout_title?.trim();
  const genericTitle =
    !title || title.toLowerCase() === "workout" || title.toLowerCase() === "training";
  if (exerciseDetail) {
    return [exerciseDetail, elapsed].filter(Boolean).join(" · ");
  }
  if (genericTitle) {
    return elapsed;
  }
  return [title, elapsed].filter(Boolean).join(" · ");
}

function LiveLeaderboardRow({
  entry,
  onPress,
  showDivider,
  variant = "default",
  elapsedSeconds,
  theme,
  styles,
}: {
  entry: LiveWorkoutLeaderboardEntry;
  onPress: (entry: LiveWorkoutLeaderboardEntry) => void;
  showDivider: boolean;
  variant?: "default" | "friend";
  elapsedSeconds?: number;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
}) {
  const totalSets = entry.total_set_count ?? 0;
  const doneSets = entry.completed_set_count ?? 0;
  const progress = totalSets > 0 ? doneSets / totalSets : 0;

  return (
    <Pressable
      accessibilityHint="View live workout details"
      accessibilityRole="button"
      onPress={() => onPress(entry)}
      style={({ pressed }) => [
        styles.row,
        showDivider ? styles.rowDivider : null,
        entry.is_current_user ? styles.rowCurrentUser : null,
        pressed ? styles.pressed : null,
      ]}
    >
      {variant === "friend" ? (
        <View style={styles.rowFriendRank}>
          <Ionicons
            color={theme.colors.textMuted}
            name="people-outline"
            size={15}
          />
        </View>
      ) : (
        <Text numberOfLines={1} style={styles.rowRank} translate={false}>
          {entry.rank}
        </Text>
      )}
      <Avatar entry={entry} size={40} theme={theme} />
      <View style={styles.rowInfo}>
        <Text numberOfLines={1} style={styles.rowName} translate={false}>
          {compactDisplayName(entry)}
          {entry.is_current_user ? " · You" : ""}
        </Text>
        <Text numberOfLines={1} style={styles.rowDetail} translate={false}>
          {liveDetailLine(entry, elapsedSeconds)}
        </Text>
        {totalSets > 0 ? (
          <View style={styles.liveProgressTrack}>
            <View
              style={[
                styles.liveProgressFill,
                { width: `${Math.max(0, Math.min(progress, 1)) * 100}%` },
              ]}
            />
          </View>
        ) : null}
      </View>
      <LiveBadge paused={entry.is_paused} />
      <Ionicons
        color={theme.mode === "dark" ? "rgba(255, 255, 255, 0.52)" : theme.colors.textMuted}
        name="chevron-forward"
        size={16}
      />
    </Pressable>
  );
}

function LeaderboardUserSheet({
  entry,
  onClose,
  theme,
  accent,
  ownStreakDays,
  accessToken,
  viewerUserId = null,
  onFriendMutated,
  onOpenProfile,
  onChallengePress,
}: {
  entry: LeaderboardEntry | null;
  onClose: () => void;
  theme: ReturnType<typeof getTheme>;
  accent: string;
  ownStreakDays: number;
  accessToken?: string | null;
  viewerUserId?: string | null;
  onFriendMutated?: () => void;
  onOpenProfile?: (entry: LeaderboardEntry) => void;
  onChallengePress?: (entry: LeaderboardEntry) => void;
}) {
  const styles = createStyles(theme);
  const visible = entry != null;
  const lastTitle = entry?.last_workout_title?.trim();
  const exerciseCount = entry?.last_workout_exercise_count ?? 0;
  const showFriendActions = Boolean(entry && !entry.is_current_user && accessToken);

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.sheetBackdrop}>
        <Pressable
          accessibilityLabel="Close profile"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        {entry ? (
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Pressable
                accessibilityLabel="View full profile"
                accessibilityRole="button"
                disabled={!onOpenProfile}
                onPress={() => onOpenProfile?.(entry)}
                style={({ pressed }) => [
                  styles.sheetHeaderMain,
                  pressed && onOpenProfile ? styles.pressed : null,
                ]}
              >
                <Avatar entry={entry} size={56} theme={theme} />
                <View style={styles.sheetHeaderInfo}>
                  <Text numberOfLines={1} style={styles.sheetName} translate={false}>
                    {displayName(entry)}
                    {entry.is_current_user ? " · You" : ""}
                  </Text>
                  <Text style={styles.sheetRank} translate={false}>
                    {formatRankLabel(entry.rank)}
                    {onOpenProfile ? " · View profile" : ""}
                  </Text>
                </View>
                {onOpenProfile ? (
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="chevron-forward"
                    size={16}
                  />
                ) : null}
              </Pressable>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.sheetCloseButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Ionicons
                  color={theme.colors.textSecondary}
                  name="close"
                  size={20}
                />
              </Pressable>
            </View>

            {showFriendActions && entry ? (
              <FriendActionButtons
                accessToken={accessToken ?? null}
                accentColor={accent}
                onChallengePress={
                  onChallengePress ? () => onChallengePress(entry) : undefined
                }
                onMutated={onFriendMutated}
                theme={theme}
                userId={entry.user_id}
                viewerUserId={viewerUserId}
              />
            ) : null}

            <View style={styles.sheetStatsRow}>
              <View style={styles.sheetStat}>
                <StreakBadge
                  accent={accent}
                  days={displayStreakDays(entry, ownStreakDays)}
                  large
                />
                <Text style={styles.sheetStatLabel}>Active streak</Text>
              </View>
              <View style={styles.sheetStat}>
                <Text style={styles.sheetStatValue} translate={false}>
                  {entry.longest_streak_days}
                </Text>
                <Text style={styles.sheetStatLabel}>Best streak</Text>
              </View>
              <View style={styles.sheetStat}>
                <Text style={styles.sheetStatValue} translate={false}>
                  {entry.total_workouts}
                </Text>
                <Text style={styles.sheetStatLabel}>Workouts</Text>
              </View>
            </View>

            <View style={styles.sheetSection}>
              <Text style={styles.sheetSectionTitle}>Last workout completed</Text>
              {lastTitle ? (
                <View style={styles.lastWorkoutCard}>
                  <View style={styles.lastWorkoutIconWrap}>
                    <Ionicons color={accent} name="barbell-outline" size={18} />
                  </View>
                  <View style={styles.lastWorkoutInfo}>
                    <Text numberOfLines={2} style={styles.lastWorkoutTitle} translate={false}>
                      {lastTitle}
                    </Text>
                    <Text style={styles.lastWorkoutMeta} translate={false}>
                      {formatRelativeCompletedAt(entry.last_workout_completed_at)}
                      {entry.last_workout_completed_at
                        ? ` · ${formatCompletedAt(entry.last_workout_completed_at)}`
                        : ""}
                    </Text>
                    {exerciseCount > 0 ? (
                      <Text style={styles.lastWorkoutMeta} translate={false}>
                        {exerciseCount} exercise{exerciseCount === 1 ? "" : "s"}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ) : (
                <Text style={styles.sheetEmptyText}>
                  No completed workouts yet.
                </Text>
              )}
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function LiveUserSheet({
  entry,
  onClose,
  theme,
  accent,
  accessToken,
  viewerUserId = null,
  onFriendMutated,
  onOpenProfile,
  onChallengePress,
  onHopInWorkout,
  elapsedSeconds,
}: {
  entry: LiveWorkoutLeaderboardEntry | null;
  onClose: () => void;
  theme: ReturnType<typeof getTheme>;
  accent: string;
  accessToken?: string | null;
  viewerUserId?: string | null;
  onFriendMutated?: () => void;
  onOpenProfile?: (entry: LiveWorkoutLeaderboardEntry) => void;
  onChallengePress?: (entry: LiveWorkoutLeaderboardEntry) => void;
  onHopInWorkout?: (payload: LiveHopInResponse) => void | Promise<void>;
  elapsedSeconds?: number;
}) {
  const styles = createStyles(theme);
  const visible = entry != null;
  const showFriendActions = Boolean(entry && !entry.is_current_user && accessToken);
  const canOpenProfile = Boolean(entry && !entry.is_current_user && onOpenProfile);
  const [hopInBusy, setHopInBusy] = useState(false);
  const [hopInError, setHopInError] = useState<string | null>(null);
  const exerciseDetail = entry ? formatLiveExerciseDetail(entry) : null;

  const handleHopIn = async () => {
    if (!entry || !accessToken || !onHopInWorkout) {
      return;
    }
    setHopInBusy(true);
    setHopInError(null);
    try {
      const preview = await resolveLiveHopInPreview(
        accessToken,
        entry.user_id,
        entry.workout_title,
      );
      if (!preview.can_hop_in || !preview.workout_plan) {
        setHopInError("We couldn't match their workout yet. Try again in a moment.");
        return;
      }
      await onHopInWorkout(preview);
      onClose();
    } catch (error) {
      setHopInError(
        error instanceof Error ? error.message : "Unable to hop in right now.",
      );
    } finally {
      setHopInBusy(false);
    }
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.sheetBackdrop}>
        <Pressable
          accessibilityLabel="Close profile"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        {entry ? (
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Pressable
                accessibilityLabel="View full profile"
                accessibilityRole="button"
                disabled={!canOpenProfile}
                onPress={() => onOpenProfile?.(entry)}
                style={({ pressed }) => [
                  styles.sheetHeaderMain,
                  pressed && canOpenProfile ? styles.pressed : null,
                ]}
              >
                <Avatar entry={entry} size={56} theme={theme} />
                <View style={styles.sheetHeaderInfo}>
                  <View style={styles.rowTitleLine}>
                    <Text numberOfLines={1} style={styles.sheetName} translate={false}>
                      {displayName(entry)}
                      {entry.is_current_user ? " · You" : ""}
                    </Text>
                    <LiveBadge paused={entry.is_paused} />
                  </View>
                  <Text numberOfLines={1} style={styles.sheetRank} translate={false}>
                    Rank #{entry.rank} ·{" "}
                    {formatElapsedDuration(elapsedSeconds ?? entry.elapsed_seconds ?? 0)} in session
                  </Text>
                </View>
                {canOpenProfile ? (
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="chevron-forward"
                    size={16}
                  />
                ) : null}
              </Pressable>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.sheetCloseButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Ionicons
                  color={theme.colors.textSecondary}
                  name="close"
                  size={20}
                />
              </Pressable>
            </View>

            {showFriendActions ? (
              <FriendActionButtons
                accessToken={accessToken ?? null}
                accentColor={accent}
                onChallengePress={
                  onChallengePress && entry
                    ? () => onChallengePress(entry)
                    : undefined
                }
                onMutated={onFriendMutated}
                theme={theme}
                userId={entry.user_id}
                viewerUserId={viewerUserId}
              />
            ) : null}

            <View style={styles.sheetSection}>
              <Text style={styles.sheetSectionTitle}>Workout in progress</Text>
              <View style={styles.lastWorkoutCard}>
                <View style={styles.lastWorkoutIconWrap}>
                  <Ionicons color={accent} name="barbell-outline" size={18} />
                </View>
                <View style={styles.lastWorkoutInfo}>
                  <Text numberOfLines={2} style={styles.lastWorkoutTitle} translate={false}>
                    {entry.workout_title}
                  </Text>
                  <Text style={styles.lastWorkoutMeta} translate={false}>
                    Started {formatCompletedAt(entry.started_at)}
                  </Text>
                  {(entry.total_set_count ?? 0) > 0 ? (
                    <Text style={styles.lastWorkoutMeta} translate={false}>
                      {entry.completed_set_count ?? 0}/{entry.total_set_count} sets
                      complete
                    </Text>
                  ) : null}
                  {(entry.exercise_count ?? 0) > 0 ? (
                    <Text style={styles.lastWorkoutMeta} translate={false}>
                      {entry.exercise_count} exercise
                      {entry.exercise_count === 1 ? "" : "s"}
                    </Text>
                  ) : null}
                  {exerciseDetail ? (
                    <Text style={styles.lastWorkoutMeta} translate={false}>
                      Now: {exerciseDetail}
                    </Text>
                  ) : null}
                </View>
              </View>
              {!entry.is_current_user && accessToken && onHopInWorkout ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    disabled={hopInBusy}
                    onPress={() => void handleHopIn()}
                    style={({ pressed }) => [
                      styles.hopInButton,
                      pressed ? styles.pressed : null,
                      hopInBusy ? styles.pressed : null,
                    ]}
                  >
                    <Ionicons color="#FFFFFF" name="flash-outline" size={16} />
                    <Text style={styles.hopInButtonText}>
                      {hopInBusy ? "Loading workout..." : "Hop in"}
                    </Text>
                  </Pressable>
                  {hopInError ? (
                    <Text style={styles.hopInMeta}>{hopInError}</Text>
                  ) : (
                    <Text style={styles.hopInMeta}>
                      Start the same workout they're doing right now.
                    </Text>
                  )}
                </>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export function LeaderboardScreen({
  accessToken,
  userId = null,
  completedWorkouts = [],
  onClose,
  themeMode = "dark",
  showOnLiveLeaderboard = true,
  onShowOnLiveLeaderboardChange,
  onHopInWorkout,
}: LeaderboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const [scope, setScope] = useState<LeaderboardScope>("global");
  const [mode, setMode] = useState<LeaderboardMode>("streak");

  const { data, isLoading, error, refresh } = useLeaderboard(
    accessToken,
    scope === "global" ? mode : "streak",
  );
  const { data: streakMeta } = useLeaderboard(accessToken, "streak");
  const [friendsBoard, setFriendsBoard] = useState<LeaderboardResponse | null>(null);
  const [friendsBoardLoading, setFriendsBoardLoading] = useState(false);
  const [friendsBoardError, setFriendsBoardError] = useState<string | null>(null);
  const [friendHubVisible, setFriendHubVisible] = useState(false);
  const [friendHubBusy, setFriendHubBusy] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<LeaderboardEntry | null>(null);
  const [selectedLiveEntry, setSelectedLiveEntry] =
    useState<LiveWorkoutLeaderboardEntry | null>(null);
  const [liveFetchedAtMs, setLiveFetchedAtMs] = useState(() => Date.now());
  const [, setLiveTick] = useState(0);
  const { friendIds, friends, removeFriendEntry, refresh: refreshFriends } =
    useFriends(accessToken);
  const {
    incoming,
    outgoing,
    pendingCount,
    isLoading: requestsLoading,
    acceptRequest,
    declineRequest,
    cancelRequest,
    refresh: refreshRequests,
  } = useFriendRequests(accessToken);
  const {
    challenges: socialChallenges,
    hostedCount: challengeHostedCount,
    createLimit: challengeCreateLimit,
    canCreate: canCreateChallenge,
    isLoading: socialChallengesLoading,
    error: socialChallengesError,
    isMutating: socialChallengesMutating,
    refresh: refreshSocialChallenges,
    create: createSocialChallenge,
    accept: acceptSocialChallenge,
    decline: declineSocialChallenge,
  } = useChallenges(accessToken);
  const [dashboardChallengeId, setDashboardChallengeId] = useState<string | null>(
    null,
  );
  const [createChallengeVisible, setCreateChallengeVisible] = useState(false);
  const [challengeFriendId, setChallengeFriendId] = useState<string | null>(null);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [referralSummary, setReferralSummary] = useState<ReferralSummary | null>(null);
  const [isSharingInvite, setIsSharingInvite] = useState(false);
  const [liveVisibilityBusy, setLiveVisibilityBusy] = useState(false);
  const sheetDrag = useBottomSheetDrag();

  const streakData =
    scope === "global" && mode === "streak" && data
      ? (data as LeaderboardResponse)
      : null;
  const liveData =
    scope === "global" && mode === "live" && data
      ? (data as LiveWorkoutLeaderboardResponse)
      : null;

  const streakBoard =
    scope === "friends"
      ? friendsBoard
      : streakData ?? (streakMeta as LeaderboardResponse | null);
  const entries = streakBoard?.entries ?? [];
  const pinnedUser = streakBoard?.current_user_entry ?? null;
  const liveEntries = liveData?.entries ?? [];
  const liveFriendEntries = useMemo(
    () => liveEntries.filter((entry) => friendIds.has(entry.user_id)),
    [friendIds, liveEntries],
  );
  const liveFriendIds = useMemo(
    () => new Set(liveFriendEntries.map((entry) => entry.user_id)),
    [liveFriendEntries],
  );
  const liveGlobalEntries = useMemo(
    () =>
      liveFriendEntries.length > 0
        ? liveEntries.filter((entry) => !liveFriendIds.has(entry.user_id))
        : liveEntries,
    [liveEntries, liveFriendEntries.length, liveFriendIds],
  );
  const pinnedLiveUser = liveData?.current_user_entry ?? null;
  const allRanked = useMemo(
    () => buildAllRanked(entries, pinnedUser),
    [entries, pinnedUser],
  );
  const currentUser = useMemo(
    () => resolveCurrentUser(entries, pinnedUser, userId),
    [entries, pinnedUser, userId],
  );
  const topEntries = useMemo(
    () => entries.slice(0, LEADERBOARD_DISPLAY_LIMIT),
    [entries],
  );
  const podium = topEntries.slice(0, 3);
  const showPodium = podium.length >= 3;
  const listEntries = showPodium ? topEntries.slice(3) : topEntries;
  const showPinnedUser =
    pinnedUser &&
    !topEntries.some((entry) => entry.user_id === pinnedUser.user_id);
  const { streakDays: ownStreakDays } = useCurrentUserStreak(
    accessToken,
    completedWorkouts,
    userId,
  );
  const rankHero = useMemo(
    () =>
      scope === "friends"
        ? buildFriendsRankHeroContent(currentUser, allRanked, ownStreakDays)
        : buildRankHeroContent(
            currentUser,
            allRanked,
            topEntries,
            ownStreakDays,
            completedWorkouts.length,
          ),
    [
      allRanked,
      completedWorkouts.length,
      currentUser,
      ownStreakDays,
      scope,
      topEntries,
    ],
  );
  const totalUsers = Math.max(
    0,
    (streakMeta as LeaderboardResponse | null)?.total_users ?? 0,
  );

  const podiumOrder = useMemo(
    () => (showPodium ? [podium[1], podium[0], podium[2]] : []),
    [podium, showPodium],
  );

  useEffect(() => {
    if (!accessToken) {
      return;
    }
    refreshStreakLeaderboard(accessToken);
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) {
      setReferralSummary(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const summary = await fetchReferralSummary(accessToken);
        if (!cancelled) {
          setReferralSummary(summary);
        }
      } catch {
        // Share still works with a generic message.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken || scope !== "friends") {
      return;
    }
    let cancelled = false;
    setFriendsBoardLoading(true);
    setFriendsBoardError(null);
    void fetchFriendsStreakLeaderboard(accessToken, { limit: LEADERBOARD_DISPLAY_LIMIT })
      .then((result) => {
        if (!cancelled) {
          setFriendsBoard(result);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFriendsBoardError(
            err instanceof Error ? err.message : "Failed to load friends leaderboard.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setFriendsBoardLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, scope, friends.length, incoming.length, streakMeta]);

  const refreshFriendsBoard = useCallback(() => {
    if (!accessToken || scope !== "friends") {
      return;
    }
    setFriendsBoardLoading(true);
    void fetchFriendsStreakLeaderboard(accessToken, { limit: LEADERBOARD_DISPLAY_LIMIT })
      .then(setFriendsBoard)
      .catch((err) => {
        setFriendsBoardError(
          err instanceof Error ? err.message : "Failed to load friends leaderboard.",
        );
      })
      .finally(() => setFriendsBoardLoading(false));
  }, [accessToken, scope]);

  const handleFriendMutated = useCallback(() => {
    refreshFriends();
    refreshRequests();
    if (scope === "friends") {
      refreshFriendsBoard();
    }
  }, [refreshFriends, refreshFriendsBoard, refreshRequests, scope]);

  const openChallengeForFriend = useCallback((friendUserId: string) => {
    setChallengeFriendId(friendUserId);
    setCreateChallengeVisible(true);
    setSelectedEntry(null);
    setSelectedLiveEntry(null);
    setProfileUserId(null);
  }, []);

  const handleLiveVisibilityChange = useCallback(
    (visible: boolean) => {
      if (!onShowOnLiveLeaderboardChange || liveVisibilityBusy) {
        return;
      }
      setLiveVisibilityBusy(true);
      void Promise.resolve(onShowOnLiveLeaderboardChange(visible))
        .catch((error) => {
          const message =
            error instanceof Error
              ? error.message
              : "Couldn't update live workout visibility.";
          Alert.alert("Live workout", message);
        })
        .finally(() => setLiveVisibilityBusy(false));
    },
    [liveVisibilityBusy, onShowOnLiveLeaderboardChange],
  );

  const onInviteFriends = useCallback(async () => {
    if (isSharingInvite) {
      return;
    }
    setIsSharingInvite(true);
    const message = referralSummary
      ? `Think you can beat my streak? Join me on the Fitfo leaderboard — use my code ${referralSummary.code} and we both get a free month of Pro. ${referralSummary.link}`
      : "Join me on the Fitfo leaderboard and compete on workout streaks. https://fitfo.app";
    try {
      await Share.share(
        referralSummary?.link ? { message, url: referralSummary.link } : { message },
      );
    } catch {
      // User dismissed the share sheet.
    } finally {
      setIsSharingInvite(false);
    }
  }, [isSharingInvite, referralSummary]);

  useEffect(() => {
    if (mode !== "live") {
      return;
    }
    setLiveFetchedAtMs(Date.now());
  }, [data, mode]);

  useEffect(() => {
    if (mode !== "live") {
      return;
    }
    const intervalId = setInterval(() => {
      setLiveTick((value) => value + 1);
    }, 1_000);
    return () => clearInterval(intervalId);
  }, [mode]);

  const resolveLiveElapsed = useCallback(
    (entry: LiveWorkoutLeaderboardEntry) =>
      interpolateLiveElapsedSeconds(entry, liveFetchedAtMs),
    [liveFetchedAtMs],
  );

  useEffect(() => {
    const intervalId = setInterval(() => {
      refreshStreakLeaderboard(accessToken);
    }, TOTAL_USERS_POLL_MS);
    return () => clearInterval(intervalId);
  }, [accessToken]);

  useEffect(() => {
    if (mode !== "live") {
      return;
    }
    const intervalId = setInterval(() => {
      refresh();
    }, LIVE_BOARD_POLL_MS);
    return () => clearInterval(intervalId);
  }, [mode, refresh]);

  return (
    <View style={styles.container}>
      <View {...(sheetDrag?.panHandlers ?? {})} style={styles.sheetDragZone}>
        <View style={styles.headerRow}>
          {onClose ? (
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [
                styles.headerSideSpacer,
                styles.headerCloseButton,
                pressed ? styles.pressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textPrimary} name="close" size={22} />
            </Pressable>
          ) : (
            <View style={styles.headerSideSpacer} />
          )}
          <View style={styles.titleBlock}>
            <Text style={styles.title}>Leaderboard</Text>
          </View>
          <View style={styles.headerStatSlot}>
            {scope === "friends" ? (
              <Pressable
                accessibilityLabel="Manage friends and requests"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setFriendHubVisible(true)}
                style={({ pressed }) => [
                  styles.friendHubButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Ionicons color={theme.colors.textPrimary} name="people-outline" size={22} />
                {pendingCount > 0 ? (
                  <View style={[styles.friendHubBadge, { backgroundColor: accent }]}>
                    <Text style={styles.friendHubBadgeText} translate={false}>
                      {pendingCount}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            ) : (
              <LiveUserCountBadge
                accessibilityLabel={`${totalUsers.toLocaleString()} total users`}
                baseBackgroundColor={
                  theme.mode === "dark"
                    ? "rgba(255, 255, 255, 0.06)"
                    : "rgba(20, 32, 85, 0.06)"
                }
                baseBorderColor={
                  theme.mode === "dark"
                    ? "rgba(255, 255, 255, 0.12)"
                    : "rgba(20, 32, 85, 0.12)"
                }
                chipStyle={styles.headerStatChip}
                liveColor={LIVE_COLOR}
                textLiveStyle={styles.headerStatTextLive}
                textStyle={styles.headerStatText}
                value={totalUsers}
              />
            )}
          </View>
        </View>
      </View>

      <LeaderboardToolbar
        mode={mode}
        onModeChange={setMode}
        onScopeChange={setScope}
        scope={scope}
        theme={theme}
      />

      {scope === "global" && mode === "live" && accessToken ? (
        <LiveLeaderboardVisibilityRow
          busy={liveVisibilityBusy}
          enabled={showOnLiveLeaderboard}
          onChange={handleLiveVisibilityChange}
          theme={theme}
        />
      ) : null}

      {scope === "friends" && accessToken ? (
        <Pressable
          accessibilityLabel="Invite friends to compete"
          accessibilityRole="button"
          disabled={isSharingInvite}
          onPress={() => {
            void onInviteFriends();
          }}
          style={({ pressed }) => [
            styles.inviteButton,
            pressed ? styles.pressed : null,
            isSharingInvite ? styles.inviteButtonDisabled : null,
          ]}
        >
          {isSharingInvite ? (
            <ActivityIndicator color={INVITE_BUTTON_INK} size="small" />
          ) : (
            <Ionicons color={INVITE_BUTTON_INK} name="person-add-outline" size={18} />
          )}
          <Text style={styles.inviteButtonLabel}>Invite friends to compete</Text>
          <Ionicons color={INVITE_BUTTON_INK} name="share-outline" size={16} />
        </Pressable>
      ) : null}

      {(scope === "global" ? mode === "streak" : true) &&
      streakBoard &&
      !(scope === "global" ? error : friendsBoardError) &&
      accessToken ? (
        rankHero.interactive && currentUser ? (
          <Pressable
            accessibilityHint="View your streak and last workout"
            accessibilityRole="button"
            onPress={() => setSelectedEntry(currentUser)}
            style={({ pressed }) => [
              styles.heroCard,
              styles.heroCardPinned,
              { borderColor: accent },
              pressed ? styles.pressed : null,
            ]}
          >
            <View style={styles.heroTop}>
              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle} translate={false}>
                  {rankHero.title}
                </Text>
                <Text style={styles.heroDetail} translate={false}>
                  {rankHero.detail}
                </Text>
              </View>
              {rankHero.streakDays > 0 ? (
                <StreakBadge
                  accent={accent}
                  days={rankHero.streakDays}
                  large
                />
              ) : null}
            </View>
          </Pressable>
        ) : (
          <View
            style={[
              styles.heroCard,
              styles.heroCardPinned,
              { borderColor: accent },
            ]}
          >
            <View style={styles.heroTop}>
              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle} translate={false}>
                  {rankHero.title}
                </Text>
                <Text style={styles.heroDetail} translate={false}>
                  {rankHero.detail}
                </Text>
              </View>
              {rankHero.streakDays > 0 ? (
                <StreakBadge
                  accent={accent}
                  days={rankHero.streakDays}
                  large
                />
              ) : null}
            </View>
          </View>
        )
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          scope === "friends" ? (
            <RefreshControl
              colors={[accent]}
              onRefresh={() => {
                refreshFriendsBoard();
                refreshRequests();
                refreshFriends();
                void refreshSocialChallenges();
              }}
              refreshing={friendsBoardLoading}
              tintColor={accent}
            />
          ) : (
          <RefreshControl
            colors={[accent]}
            onRefresh={refresh}
            refreshing={false}
            tintColor={accent}
          />
          )
        }
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        {scope === "friends" ? (
          friendsBoardLoading && !friendsBoard ? (
            <View style={styles.stateWrap}>
              <ActivityIndicator color={accent} size="small" />
              <Text style={styles.stateText}>Loading friends leaderboard…</Text>
            </View>
          ) : friendsBoardError ? (
            <View style={styles.stateWrap}>
              <Text style={styles.stateText} translate={false}>
                {friendsBoardError}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={refreshFriendsBoard}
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
                Add friends to compete on a private streak board. Send requests from
                the global tab or invite people to join FitFo.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setFriendHubVisible(true)}
                style={({ pressed }) => [
                  styles.retryButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Text style={styles.retryLabel}>Manage friends</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {showPodium ? (
                <View style={styles.podiumRow}>
                  {podiumOrder.map((entry) => (
                    <PodiumCard
                      key={entry.user_id}
                      accent={accent}
                      entry={entry}
                      onPress={setSelectedEntry}
                      ownStreakDays={ownStreakDays}
                      styles={styles}
                      theme={theme}
                    />
                  ))}
                </View>
              ) : null}
              <View style={styles.listCard}>
                {listEntries.map((entry, index) => (
                  <LeaderboardRow
                    key={entry.user_id}
                    accent={accent}
                    entry={entry}
                    onPress={setSelectedEntry}
                    ownStreakDays={ownStreakDays}
                    showDivider={index > 0}
                    styles={styles}
                    theme={theme}
                  />
                ))}
              </View>
              {showPinnedUser ? (
                <View style={styles.pinnedSection}>
                  <Text style={styles.pinnedLabel}>Your FitFo rank</Text>
                  <View style={styles.listCard}>
                    <LeaderboardRow
                      accent={accent}
                      entry={pinnedUser}
                      onPress={setSelectedEntry}
                      ownStreakDays={ownStreakDays}
                      showDivider={false}
                      styles={styles}
                      theme={theme}
                    />
                  </View>
                </View>
              ) : null}
              <Text style={styles.footNote}>
                Friends leaderboard ranks everyone you are connected with.
              </Text>
              <View style={styles.challengesSection}>
                <ChallengesPanel
                  canCreate={canCreateChallenge}
                  challenges={socialChallenges}
                  createLimit={challengeCreateLimit}
                  error={socialChallengesError}
                  hostedCount={challengeHostedCount}
                  isLoading={socialChallengesLoading}
                  isMutating={socialChallengesMutating}
                  onAccept={(challengeId) => {
                    void acceptSocialChallenge(challengeId);
                  }}
                  onCreatePress={() => {
                    setChallengeFriendId(null);
                    setCreateChallengeVisible(true);
                  }}
                  onDecline={(challengeId) => {
                    void declineSocialChallenge(challengeId);
                  }}
                  onOpenChallenge={(challengeId) =>
                    setDashboardChallengeId(challengeId)
                  }
                  onRefresh={() => {
                    void refreshSocialChallenges();
                  }}
                  themeMode={themeMode}
                  viewerUserId={userId}
                />
              </View>
            </>
          )
        ) : isLoading ? (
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
        ) : scope === "global" && mode === "live" ? (
          liveEntries.length === 0 ? (
            <View style={styles.stateWrap}>
              <Text style={styles.stateText}>
                No one is working out right now. Start a session to show up here.
              </Text>
            </View>
          ) : (
            <>
              <View style={styles.listCard}>
                {liveFriendEntries.length > 0 ? (
                  <>
                    <View style={styles.liveSectionHeader}>
                      <Text style={styles.liveSectionLabel}>
                        Friends training now
                      </Text>
                    </View>
                    {liveFriendEntries.map((entry, index) => (
                      <LiveLeaderboardRow
                        key={`friend-${entry.user_id}`}
                        entry={entry}
                        elapsedSeconds={resolveLiveElapsed(entry)}
                        onPress={setSelectedLiveEntry}
                        showDivider={index > 0}
                        styles={styles}
                        theme={theme}
                        variant="friend"
                      />
                    ))}
                    {liveGlobalEntries.length > 0 ? (
                      <View style={styles.liveSectionDivider} />
                    ) : null}
                  </>
                ) : null}
                {liveGlobalEntries.length > 0 ? (
                  <>
                    {liveFriendEntries.length > 0 ? (
                      <View style={styles.liveSectionHeader}>
                        <Text style={styles.liveSectionLabel}>Everyone live</Text>
                      </View>
                    ) : null}
                    {liveGlobalEntries.map((entry, index) => (
                      <LiveLeaderboardRow
                        key={entry.user_id}
                        entry={entry}
                        elapsedSeconds={resolveLiveElapsed(entry)}
                        onPress={setSelectedLiveEntry}
                        showDivider={index > 0}
                        styles={styles}
                        theme={theme}
                      />
                    ))}
                  </>
                ) : null}
              </View>
              {pinnedLiveUser &&
              !liveEntries.some((entry) => entry.user_id === pinnedLiveUser.user_id) ? (
                <View style={styles.pinnedSection}>
                  <Text style={styles.pinnedLabel}>Your live workout</Text>
                  <View style={styles.listCard}>
                    <LiveLeaderboardRow
                      entry={pinnedLiveUser}
                      elapsedSeconds={resolveLiveElapsed(pinnedLiveUser)}
                      onPress={setSelectedLiveEntry}
                      showDivider={false}
                      styles={styles}
                      theme={theme}
                    />
                  </View>
                </View>
              ) : null}
              <Text style={styles.footNote}>
                Live athletes send a heartbeat while mid-workout.
              </Text>
            </>
          )
        ) : entries.length === 0 ? (
          <View style={styles.stateWrap}>
            <Text style={styles.stateText}>
              No streaks yet. Finish a workout today to claim the top spot.
            </Text>
          </View>
        ) : (
          <>
            {showPodium ? (
              <View style={styles.podiumRow}>
                {podiumOrder.map((entry) => (
                  <PodiumCard
                    key={entry.user_id}
                    accent={accent}
                    entry={entry}
                    ownStreakDays={ownStreakDays}
                    onPress={setSelectedEntry}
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
                    ownStreakDays={ownStreakDays}
                    onPress={setSelectedEntry}
                    showDivider={index > 0}
                    styles={styles}
                    theme={theme}
                  />
                ))}
              </View>
            ) : null}

            {showPinnedUser && pinnedUser ? (
              <View style={styles.pinnedSection}>
                <Text style={styles.pinnedLabel}>Your FitFo rank</Text>
                <View style={styles.listCard}>
                  <LeaderboardRow
                    accent={accent}
                    entry={pinnedUser}
                    ownStreakDays={ownStreakDays}
                    onPress={setSelectedEntry}
                    showDivider={false}
                    styles={styles}
                    theme={theme}
                  />
                </View>
              </View>
            ) : null}

            <Text style={styles.footNote}>
              We only rank the top 1,000 streaks. Miss a day and your streak resets.
            </Text>
          </>
        )}
      </ScrollView>

      <LeaderboardUserSheet
        accent={accent}
        accessToken={accessToken}
        entry={selectedEntry}
        onChallengePress={accessToken ? (entry) => openChallengeForFriend(entry.user_id) : undefined}
        onFriendMutated={handleFriendMutated}
        ownStreakDays={ownStreakDays}
        onClose={() => setSelectedEntry(null)}
        onOpenProfile={
          accessToken
            ? (entry) => {
                setSelectedEntry(null);
                setProfileUserId(entry.user_id);
              }
            : undefined
        }
        theme={theme}
        viewerUserId={userId}
      />
      <LiveUserSheet
        accent={accent}
        accessToken={accessToken}
        entry={selectedLiveEntry}
        elapsedSeconds={
          selectedLiveEntry ? resolveLiveElapsed(selectedLiveEntry) : undefined
        }
        onChallengePress={accessToken ? (entry) => openChallengeForFriend(entry.user_id) : undefined}
        onFriendMutated={handleFriendMutated}
        onHopInWorkout={onHopInWorkout}
        onClose={() => setSelectedLiveEntry(null)}
        onOpenProfile={
          accessToken
            ? (entry) => {
                setSelectedLiveEntry(null);
                setProfileUserId(entry.user_id);
              }
            : undefined
        }
        theme={theme}
        viewerUserId={userId}
      />
      <UserProfileSheet
        accessToken={accessToken}
        onChallengePress={
          profileUserId
            ? () => openChallengeForFriend(profileUserId)
            : undefined
        }
        onClose={() => setProfileUserId(null)}
        themeMode={theme.mode}
        userId={profileUserId}
        viewerUserId={userId}
      />
      <CreateChallengeSheet
        canCreate={canCreateChallenge}
        createLimit={challengeCreateLimit}
        friends={friends}
        hostedCount={challengeHostedCount}
        isSubmitting={socialChallengesMutating}
        onDismiss={() => {
          setCreateChallengeVisible(false);
          setChallengeFriendId(null);
        }}
        onSubmit={async (body) => {
          await createSocialChallenge(body);
        }}
        preselectedFriendId={challengeFriendId}
        themeMode={themeMode}
        visible={createChallengeVisible}
      />
      <ChallengeDashboardModal
        accessToken={accessToken}
        challengeId={dashboardChallengeId}
        onDismiss={() => {
          setDashboardChallengeId(null);
          void refreshSocialChallenges();
        }}
        themeMode={themeMode}
        viewerUserId={userId}
        visible={dashboardChallengeId != null}
      />
      <FriendHubSheet
        friends={friends}
        incoming={incoming}
        isLoading={requestsLoading}
        isMutating={friendHubBusy}
        onAccept={(fromUserId) => {
          setFriendHubBusy(true);
          void acceptRequest(fromUserId)
            .then(() => {
              refreshFriends();
              refreshFriendsBoard();
            })
            .finally(() => setFriendHubBusy(false));
        }}
        onCancelOutgoing={(toUserId) => {
          setFriendHubBusy(true);
          void cancelRequest(toUserId).finally(() => setFriendHubBusy(false));
        }}
        onClose={() => setFriendHubVisible(false)}
        onDecline={(fromUserId) => {
          setFriendHubBusy(true);
          void declineRequest(fromUserId).finally(() => setFriendHubBusy(false));
        }}
        onInviteFriends={() => {
          void onInviteFriends();
        }}
        onOpenProfile={(userId) => {
          setFriendHubVisible(false);
          setProfileUserId(userId);
        }}
        onRemoveFriend={(userId) => {
          setFriendHubBusy(true);
          void removeFriendEntry(userId)
            .then(() => refreshFriendsBoard())
            .finally(() => setFriendHubBusy(false));
        }}
        outgoing={outgoing}
        themeMode={themeMode}
        visible={friendHubVisible}
      />
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    sheetDragZone: {
      paddingBottom: 2,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 20,
      paddingTop: 2,
      paddingBottom: 6,
    },
    headerSideSpacer: {
      width: 40,
    },
    headerStatSlot: {
      minWidth: 40,
      alignItems: "flex-end",
      justifyContent: "center",
      flexShrink: 0,
    },
    friendHubButton: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    friendHubBadge: {
      position: "absolute",
      top: 2,
      right: 0,
      minWidth: 16,
      height: 16,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4,
    },
    friendHubBadgeText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 10,
    },
    headerStatChip: {
      borderRadius: 8,
      paddingHorizontal: 7,
      paddingVertical: 4,
      alignSelf: "flex-end",
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      flexShrink: 0,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(20, 32, 85, 0.06)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.12)"
          : "rgba(20, 32, 85, 0.12)",
    },
    headerStatText: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: -0.1,
      fontVariant: ["tabular-nums"],
    },
    headerStatTextLive: {
      color: theme.mode === "dark" ? "#F4F4F5" : theme.colors.textPrimary,
    },
    headerCloseButton: {
      alignItems: "center",
      height: 40,
      justifyContent: "center",
    },
    titleBlock: {
      flex: 1,
      alignItems: "center",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
    },
    inviteButton: {
      alignItems: "center",
      backgroundColor: "#FFFFFF",
      borderRadius: theme.radii.large,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      marginBottom: 10,
      marginHorizontal: 20,
      paddingHorizontal: 14,
      paddingVertical: 11,
      ...theme.shadows.softCard,
    },
    inviteButtonDisabled: {
      opacity: 0.7,
    },
    inviteButtonLabel: {
      color: INVITE_BUTTON_INK,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 14,
      textAlign: "center",
    },
    toolbarRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      marginBottom: 8,
      marginTop: 4,
      paddingHorizontal: 20,
    },
    scopeGroup: {
      backgroundColor: theme.colors.surface,
      borderRadius: 999,
      flexDirection: "row",
      flexShrink: 0,
      padding: 3,
    },
    scopeTab: {
      alignItems: "center",
      borderRadius: 999,
      height: 30,
      justifyContent: "center",
      width: 34,
    },
    scopeTabActive: {
      backgroundColor: theme.colors.surfaceStrong,
    },
    modeGroup: {
      backgroundColor: theme.colors.surface,
      borderRadius: 999,
      flex: 1,
      flexDirection: "row",
      minWidth: 0,
      padding: 3,
    },
    modeTab: {
      alignItems: "center",
      borderRadius: 999,
      flex: 1,
      justifyContent: "center",
      minWidth: 0,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    modeTabActive: {
      backgroundColor: theme.colors.surfaceStrong,
    },
    modeTabLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      textAlign: "center",
    },
    modeTabLabelActive: {
      color: theme.colors.textPrimary,
    },
    liveVisibilityRow: {
      alignItems: "center",
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      marginBottom: 8,
      marginHorizontal: 20,
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: theme.colors.surfaceMuted,
    },
    liveVisibilityCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    liveVisibilityTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    liveVisibilityBody: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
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
      paddingVertical: 12,
    },
    heroCardPinned: {
      marginHorizontal: 20,
      marginBottom: 12,
    },
    heroCopy: {
      flex: 1,
      minWidth: 0,
      paddingRight: 8,
    },
    heroTop: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      justifyContent: "space-between",
    },
    heroTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      lineHeight: 20,
    },
    heroDetail: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
      marginTop: 2,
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
      minWidth: 36,
      flexShrink: 0,
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 14,
      textAlign: "right",
    },
    rowFriendRank: {
      alignItems: "center",
      flexShrink: 0,
      justifyContent: "center",
      minWidth: 36,
    },
    rowInfo: {
      flex: 1,
      minWidth: 0,
    },
    rowTitleLine: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      minWidth: 0,
    },
    rowName: {
      color: theme.colors.textPrimary,
      flexShrink: 1,
      fontFamily: F.medium,
      fontSize: 15,
    },
    rowDetail: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      marginTop: 2,
    },
    liveProgressTrack: {
      height: 3,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      overflow: "hidden",
      marginTop: 6,
    },
    liveProgressFill: {
      height: 3,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    hopInButton: {
      marginTop: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 14,
      paddingVertical: 13,
      backgroundColor: theme.colors.primary,
    },
    hopInButtonText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 15,
    },
    hopInMeta: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      marginTop: 8,
    },
    pinnedSection: {
      marginTop: 16,
      gap: 8,
    },
    challengesSection: {
      marginTop: 28,
    },
    pinnedLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      paddingHorizontal: 2,
    },
    liveSectionHeader: {
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 6,
    },
    liveSectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    liveSectionDivider: {
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    footNote: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      textAlign: "center",
      lineHeight: 17,
      marginTop: 16,
    },
    sheetBackdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0, 0, 0, 0.45)",
    },
    sheetCard: {
      backgroundColor: theme.colors.background,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingBottom: 28,
      paddingHorizontal: 20,
      paddingTop: 10,
    },
    sheetHandle: {
      alignSelf: "center",
      backgroundColor: theme.colors.borderSoft,
      borderRadius: 999,
      height: 4,
      marginBottom: 14,
      width: 36,
    },
    sheetHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      marginBottom: 18,
    },
    sheetHeaderMain: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    sheetHeaderInfo: {
      flex: 1,
      minWidth: 0,
    },
    sheetName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
    },
    sheetRank: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      marginTop: 2,
    },
    sheetCloseButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 16,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    sheetStatsRow: {
      flexDirection: "row",
      gap: 10,
      marginBottom: 18,
    },
    sheetStat: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      flex: 1,
      gap: 6,
      paddingVertical: 12,
    },
    sheetStatValue: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
    },
    sheetStatLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 11,
    },
    sheetSection: {
      gap: 10,
    },
    sheetSectionTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
    },
    lastWorkoutCard: {
      alignItems: "flex-start",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      padding: 14,
    },
    lastWorkoutIconWrap: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 12,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    lastWorkoutInfo: {
      flex: 1,
      gap: 4,
      minWidth: 0,
    },
    lastWorkoutTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 20,
    },
    lastWorkoutMeta: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
    },
    sheetEmptyText: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13,
    },
    pressed: {
      opacity: 0.75,
    },
  });
}
