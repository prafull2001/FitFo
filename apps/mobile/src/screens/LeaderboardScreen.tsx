import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  View,
  type TextStyle,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import {
  useBottomSheetDrag,
  useHubModalSheet,
} from "../components/HubQuickAccessModal";
import { UserProfileSheet } from "../components/UserProfileSheet";
import { CreateChallengeSheet } from "../components/challenges/CreateChallengeSheet";
import { ChallengesPanel } from "../components/challenges/ChallengesPanel";
import { ChallengeDashboardModal } from "../components/challenges/ChallengeDashboardModal";
import { FriendHubSheet } from "../components/friends/FriendHubSheet";
import { FriendActionButtons } from "../components/friends/FriendActionButtons";
import { getBrandAccent } from "../components/WorkoutCard";
import { useChallenges } from "../hooks/useChallenges";
import { useFriendRequests } from "../hooks/useFriendRequests";
import { useLeaderboard } from "../hooks/useLeaderboard";
import { useScreenTopInset, FitFoModal } from "../lib/appInsets";
import {
  fetchFriendsStreakLeaderboard,
  fetchLiveWorkoutLeaderboard,
  fetchReferralSummary,
  type ReferralSummary,
} from "../lib/api";
import {
  formatElapsedDuration,
  formatLiveExerciseDetail,
  interpolateLiveElapsedSeconds,
  sortLiveLeaderboardEntries,
} from "../lib/activeWorkoutPresence";
import { resolveLiveHopInPreview } from "../lib/liveHopIn";
import { resolvePublicAvatarUrl } from "../lib/avatarUrl";
import { useFriends } from "../hooks/useFriends";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CompletedWorkoutRecord,
  LeaderboardEntry,
  LeaderboardMode,
  LeaderboardResponse,
  LeaderboardScope,
  LiveHopInResponse,
  LiveWorkoutLeaderboardEntry,
  LiveWorkoutLeaderboardResponse,
} from "../types";

interface LeaderboardScreenProps {
  accessToken: string | null;
  userId?: string | null;
  completedWorkouts?: readonly CompletedWorkoutRecord[];
  onClose?: () => void;
  themeMode?: ThemeMode;
  onHopInWorkout?: (payload: LiveHopInResponse) => void | Promise<void>;
}

const MEDAL_COLORS = ["#E8B923", "#B8BFC8", "#C4884A"] as const;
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
  onPress,
}: {
  accessibilityLabel: string;
  baseBackgroundColor: string;
  baseBorderColor: string;
  chipStyle: object;
  liveColor: string;
  textLiveStyle: TextStyle;
  textStyle: TextStyle;
  value: number;
  onPress?: () => void;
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

  const chip = (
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

  if (!onPress) {
    return chip;
  }

  return (
    <Pressable
      accessibilityHint="Shows athletes training live right now"
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [pressed ? { opacity: 0.85 } : null]}
    >
      {chip}
    </Pressable>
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

function displayFitfoScore(entry: LeaderboardEntry): number {
  return Math.max(0, entry.fitfo_score ?? 0);
}

function streakDetailLine(entry: LeaderboardEntry): string {
  const lastTitle = entry.last_workout_title?.trim();
  if (lastTitle) {
    const when = formatRelativeCompletedAt(entry.last_workout_completed_at);
    return when ? `Last: ${lastTitle} · ${when}` : `Last: ${lastTitle}`;
  }
  const workouts = `${entry.total_workouts} workout${
    entry.total_workouts === 1 ? "" : "s"
  }`;
  const streak = entry.current_streak_days;
  if (streak > 0) {
    return `${streak}-day streak · ${workouts}`;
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

function displayMetricValue(
  entry: LeaderboardEntry,
  metric: "score" | "streak",
): number {
  if (metric === "streak") {
    return Math.max(0, entry.current_streak_days ?? 0);
  }
  return displayFitfoScore(entry);
}

function metricUnit(metric: "score" | "streak", value: number): string {
  if (metric === "streak") {
    return value === 1 ? "day" : "days";
  }
  return value === 1 ? "pt" : "pts";
}

function firstVsSecondDetail(
  allRanked: LeaderboardEntry[],
  metric: "score" | "streak",
): string | null {
  const first = entryByRank(allRanked, 1);
  const second = entryByRank(allRanked, 2);
  if (!first || !second) {
    return null;
  }
  const firstValue = displayMetricValue(first, metric);
  const secondValue = displayMetricValue(second, metric);
  if (firstValue <= 0 && secondValue <= 0) {
    return null;
  }
  const gap = Math.abs(firstValue - secondValue);
  const unit = metricUnit(metric, gap);
  if (gap <= 0) {
    return `#1 and #2 are tied at ${firstValue.toLocaleString()} ${metricUnit(metric, firstValue)}`;
  }
  return `${gap.toLocaleString()} ${unit} between #1 and #2`;
}

function buildRankHeroContent(
  user: LeaderboardEntry | null,
  allRanked: LeaderboardEntry[],
  topEntries: LeaderboardEntry[],
  localWorkoutCount: number,
  metric: "score" | "streak" = "score",
): {
  title: string;
  detail: string;
  score: number;
  interactive: boolean;
} {
  const ownValue = user ? displayMetricValue(user, metric) : 0;
  const raceDetail = firstVsSecondDetail(allRanked, metric);
  const unit = metricUnit(metric, 2);

  if (user && isTopTierRank(user.rank)) {
    const headline = competitiveHeadline(user, allRanked, metric);
    return {
      title: formatRankLabel(user.rank),
      detail: headline.detail,
      score: ownValue,
      interactive: true,
    };
  }

  if (user && user.rank > LEADERBOARD_TOP_TIER_SIZE) {
    const spotsOutside = user.rank - LEADERBOARD_TOP_TIER_SIZE;
    const leader = entryByRank(allRanked, 1);
    const gapToLeader =
      leader != null
        ? Math.max(0, displayMetricValue(leader, metric) - ownValue)
        : 0;
    return {
      title: `Rank #${user.rank.toLocaleString()}`,
      detail:
        gapToLeader > 0
          ? `${spotsOutside.toLocaleString()} spots outside the top 1,000 · ${gapToLeader.toLocaleString()} ${metricUnit(metric, gapToLeader)} behind #1`
          : `${spotsOutside.toLocaleString()} spots outside the top 1,000`,
      score: ownValue,
      interactive: true,
    };
  }

  const workoutCount = user?.total_workouts ?? localWorkoutCount;
  const weakestTopTen = topEntries[topEntries.length - 1] ?? null;

  if (workoutCount <= 0) {
    return {
      title: "Outside the top 1,000",
      detail: raceDetail ?? "Finish your first workout to start climbing.",
      score: 0,
      interactive: Boolean(user),
    };
  }

  if (ownValue <= 0) {
    return {
      title: "Outside the top 1,000",
      detail:
        raceDetail ??
        (metric === "streak"
          ? "Log workouts on back-to-back days to start a streak."
          : "Hit your weekly plan to earn FitFo Score and break in."),
      score: 0,
      interactive: Boolean(user),
    };
  }

  const floorValue = Math.max(
    1,
    weakestTopTen ? displayMetricValue(weakestTopTen, metric) : 1,
  );
  const valueGap = Math.max(1, floorValue - ownValue + 1);

  return {
    title: "Outside the top 1,000",
    detail: raceDetail
      ? `${raceDetail} · ${valueGap.toLocaleString()} ${metricUnit(metric, valueGap)} to break in`
      : `${valueGap.toLocaleString()} ${unit} to go · you're at ${ownValue.toLocaleString()}`,
    score: ownValue,
    interactive: Boolean(user),
  };
}

function buildFriendsRankHeroContent(
  user: LeaderboardEntry | null,
  allRanked: LeaderboardEntry[],
): {
  title: string;
  detail: string;
  score: number;
  interactive: boolean;
} {
  const boardSize = allRanked.length;
  const ownScore = user ? displayFitfoScore(user) : 0;

  if (!user || boardSize <= 1) {
    return {
      title: "No friends ranked yet",
      detail: "Invite friends to start competing.",
      score: ownScore,
      interactive: Boolean(user),
    };
  }

  const title = `#${user.rank.toLocaleString()} of ${boardSize.toLocaleString()} friends`;

  if (ownScore <= 0) {
    return {
      title,
      detail: "Hit your weekly plan to earn FitFo Score.",
      score: 0,
      interactive: true,
    };
  }

  if (user.rank === 1) {
    const challenger = entryByRank(allRanked, 2);
    const cushion = challenger
      ? ownScore - displayFitfoScore(challenger)
      : 0;
    return {
      title,
      detail:
        challenger && cushion > 0
          ? `${cushion.toLocaleString()} pts ahead of ${displayName(challenger)}.`
          : "Keep hitting your plan to hold the top spot.",
      score: ownScore,
      interactive: true,
    };
  }

  const above = entryByRank(allRanked, user.rank - 1);
  const gapToAbove = above
    ? Math.max(0, displayFitfoScore(above) - ownScore)
    : 0;
  return {
    title,
    detail:
      above && gapToAbove > 0
        ? `${gapToAbove.toLocaleString()} pts behind ${displayName(above)}.`
        : "Keep logging workouts to climb.",
    score: ownScore,
    interactive: true,
  };
}

function competitiveHeadline(
  user: LeaderboardEntry,
  allRanked: LeaderboardEntry[],
  metric: "score" | "streak" = "score",
): { title: string; detail: string } {
  const value = displayMetricValue(user, metric);
  if (value <= 0) {
    return {
      title: formatRankLabel(user.rank),
      detail:
        metric === "streak"
          ? "Log workouts on back-to-back days to start a streak."
          : "Hit your weekly plan to earn FitFo Score.",
    };
  }

  if (user.rank === 1) {
    const challenger = entryByRank(allRanked, 2);
    if (!challenger || displayMetricValue(challenger, metric) <= 0) {
      return {
        title: formatRankLabel(user.rank),
        detail:
          metric === "streak"
            ? "Keep showing up to hold #1."
            : "Keep hitting your plan to hold #1.",
      };
    }
    const cushion = value - displayMetricValue(challenger, metric);
    if (cushion <= 0) {
      return {
        title: `${formatRankLabel(user.rank)} — tied with ${displayName(challenger)}`,
        detail:
          metric === "streak"
            ? "Outstreak them to keep #1."
            : "Outscore them to keep #1.",
      };
    }
    return {
      title: formatRankLabel(user.rank),
      detail: `${cushion.toLocaleString()} ${metricUnit(metric, cushion)} ahead of ${displayName(challenger)}.`,
    };
  }

  const leader = entryByRank(allRanked, 1);
  const above = entryByRank(allRanked, user.rank - 1);
  const gapToAbove =
    above != null
      ? Math.max(0, displayMetricValue(above, metric) - value)
      : 0;
  const gapToLeader =
    leader != null
      ? Math.max(0, displayMetricValue(leader, metric) - value)
      : 0;

  if (gapToAbove === 0 && above) {
    return {
      title: `${formatRankLabel(user.rank)} — tied with ${displayName(above)}`,
      detail: isTopTierRank(user.rank)
        ? metric === "streak"
          ? "Keep the streak alive to break the tie."
          : "Hit your plan this week to break the tie."
        : `We only rank the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()}. Climb in to get a rank.`,
    };
  }

  if (above && gapToAbove > 0) {
    return {
      title: formatRankLabel(user.rank),
      detail: isTopTierRank(user.rank)
        ? `${gapToAbove.toLocaleString()} ${metricUnit(metric, gapToAbove)} behind ${displayName(above)}.`
        : `${gapToLeader.toLocaleString()} ${metricUnit(metric, gapToLeader)} behind the leader. Only the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()} are ranked.`,
    };
  }

  if (leader && gapToLeader > 0) {
    return {
      title: formatRankLabel(user.rank),
      detail: isTopTierRank(user.rank)
        ? `${gapToLeader.toLocaleString()} ${metricUnit(metric, gapToLeader)} behind the leader.`
        : `${gapToLeader.toLocaleString()} ${metricUnit(metric, gapToLeader)} behind the leader. Only the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()} are ranked.`,
    };
  }

  return {
    title: formatRankLabel(user.rank),
    detail: isTopTierRank(user.rank)
      ? metric === "streak"
        ? "Keep showing up — consistency is the win."
        : "Rest days count — hit your weekly target to keep scoring."
      : `We only rank the top ${LEADERBOARD_TOP_TIER_SIZE.toLocaleString()}. Keep training to break in.`,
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

function ScoreBadge({
  score,
  large = false,
  accent,
}: {
  score: number;
  large?: boolean;
  accent: string;
}) {
  const active = score > 0;
  return (
    <View style={badgeStyles.wrap}>
      <Ionicons
        color={active ? accent : "#888"}
        name={active ? "trophy" : "trophy-outline"}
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
        {score.toLocaleString()}
      </Text>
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
        color={active ? accent : "#888"}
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

/** One metric for the active tab — Score and Streak are separate boards. */
function MetricBadge({
  entry,
  accent,
  metric,
  large = false,
}: {
  entry: LeaderboardEntry;
  accent: string;
  metric: "score" | "streak";
  large?: boolean;
}) {
  if (metric === "streak") {
    return (
      <StreakBadge
        accent={accent}
        days={Math.max(0, entry.current_streak_days ?? 0)}
        large={large}
      />
    );
  }
  return (
    <ScoreBadge accent={accent} large={large} score={displayFitfoScore(entry)} />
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
  mode,
  onModeChange,
  theme,
}: {
  mode: LeaderboardMode;
  onModeChange: (mode: LeaderboardMode) => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const modeTabs: { key: LeaderboardMode; label: string }[] = [
    { key: "score", label: "Score" },
    { key: "streak", label: "Streak" },
  ];

  return (
    <View style={styles.toolbarRow}>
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
  metric,
}: {
  entry: LeaderboardEntry;
  onPress: (entry: LeaderboardEntry) => void;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  accent: string;
  metric: "score" | "streak";
}) {
  const medal = MEDAL_COLORS[entry.rank - 1];
  return (
    <Pressable
      accessibilityHint={
        metric === "streak"
          ? "View streak and last workout"
          : "View FitFo Score and last workout"
      }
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
      <MetricBadge accent={accent} entry={entry} large metric={metric} />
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
  metric = "score",
}: {
  entry: LeaderboardEntry;
  onPress: (entry: LeaderboardEntry) => void;
  showDivider: boolean;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  accent: string;
  metric?: "score" | "streak";
}) {
  const medal = entry.rank <= 3 ? MEDAL_COLORS[entry.rank - 1] : undefined;
  return (
    <Pressable
      accessibilityHint={
        metric === "streak"
          ? "View streak and last workout"
          : "View FitFo Score and last workout"
      }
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
          {streakDetailLine(entry)}
        </Text>
      </View>
      <View style={styles.rowTrailing}>
        {entry.is_live ? <LiveBadge /> : null}
        <MetricBadge accent={accent} entry={entry} metric={metric} />
        <Ionicons
          color={theme.colors.textMuted}
          name="chevron-forward"
          size={16}
        />
      </View>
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
  onHopInStarted,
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
  /** Fired after a successful hop-in so the parent can dismiss the whole live board. */
  onHopInStarted?: () => void;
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
      // Dismiss the whole live board (not just this detail sheet) so the
      // now-active workout screen isn't left behind a touch-blocking modal.
      if (onHopInStarted) {
        onHopInStarted();
      } else {
        onClose();
      }
    } catch (error) {
      setHopInError(
        error instanceof Error ? error.message : "Unable to hop in right now.",
      );
    } finally {
      setHopInBusy(false);
    }
  };

  return (
    <FitFoModal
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
    </FitFoModal>
  );
}

function LeaderboardUserSheet({
  entry,
  onClose,
  theme,
  accent,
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
    <FitFoModal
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
                <ScoreBadge
                  accent={accent}
                  large
                  score={displayFitfoScore(entry)}
                />
                <Text style={styles.sheetStatLabel}>FitFo Score</Text>
              </View>
              <View style={styles.sheetStat}>
                <Text style={styles.sheetStatValue} translate={false}>
                  {entry.current_streak_days}
                </Text>
                <Text style={styles.sheetStatLabel}>Streak</Text>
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
    </FitFoModal>
  );
}

export function LeaderboardScreen({
  accessToken,
  userId = null,
  completedWorkouts = [],
  onClose,
  themeMode = "dark",
  onHopInWorkout,
}: LeaderboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  // Hub bottom sheet already sits below the status bar — don't add it again.
  const inModalSheet = useHubModalSheet();
  const screenTopInset = useScreenTopInset(8);
  const topInset = inModalSheet ? 4 : screenTopInset;
  const scope: LeaderboardScope = "global";
  const [mode, setMode] = useState<LeaderboardMode>("streak");
  const rankedMetric: "score" | "streak" =
    mode === "streak" ? "streak" : "score";

  const { data, isLoading, error, refresh } = useLeaderboard(
    accessToken,
    scope === "global" ? mode : rankedMetric,
  );
  const latestCompletedWorkoutId = completedWorkouts[0]?.id ?? null;
  const [friendsBoard, setFriendsBoard] = useState<LeaderboardResponse | null>(null);
  const [friendsBoardLoading, setFriendsBoardLoading] = useState(false);
  const [friendsBoardError, setFriendsBoardError] = useState<string | null>(null);
  const [friendHubVisible, setFriendHubVisible] = useState(false);
  const [friendHubBusy, setFriendHubBusy] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<LeaderboardEntry | null>(null);
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveBoard, setLiveBoard] = useState<LiveWorkoutLeaderboardResponse | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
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
  const sheetDrag = useBottomSheetDrag();

  const rankedData =
    scope === "global" && data ? data : null;

  const rankedBoard =
    scope === "friends" ? friendsBoard : rankedData;
  const entries = rankedBoard?.entries ?? [];
  const pinnedUser = rankedBoard?.current_user_entry ?? null;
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
  const rankHero = useMemo(
    () =>
      scope === "friends"
        ? buildFriendsRankHeroContent(currentUser, allRanked)
        : buildRankHeroContent(
            currentUser,
            allRanked,
            topEntries,
            completedWorkouts.length,
            rankedMetric,
          ),
    [
      allRanked,
      completedWorkouts.length,
      currentUser,
      rankedMetric,
      scope,
      topEntries,
    ],
  );
  const totalUsers = Math.max(0, rankedBoard?.total_users ?? 0);
  const headerBadgeValue = totalUsers;
  const headerBadgeAccessibilityLabel = `${totalUsers.toLocaleString()} total users. Tap to see who's training live.`;

  const liveEntries = liveBoard?.entries ?? [];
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
  const pinnedLiveUser = liveBoard?.current_user_entry ?? null;

  const podiumOrder = useMemo(
    () => (showPodium ? [podium[1], podium[0], podium[2]] : []),
    [podium, showPodium],
  );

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
    void fetchFriendsStreakLeaderboard(accessToken, {
      limit: LEADERBOARD_DISPLAY_LIMIT,
      metric: rankedMetric,
    })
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
  }, [accessToken, scope, friends.length, incoming.length, rankedMetric]);

  const refreshFriendsBoard = useCallback(() => {
    if (!accessToken || scope !== "friends") {
      return;
    }
    setFriendsBoardLoading(true);
    void fetchFriendsStreakLeaderboard(accessToken, {
      limit: LEADERBOARD_DISPLAY_LIMIT,
      metric: rankedMetric,
    })
      .then(setFriendsBoard)
      .catch((err) => {
        setFriendsBoardError(
          err instanceof Error ? err.message : "Failed to load friends leaderboard.",
        );
      })
      .finally(() => setFriendsBoardLoading(false));
  }, [accessToken, rankedMetric, scope]);

  useEffect(() => {
    if (!accessToken || !latestCompletedWorkoutId) {
      return;
    }
    refresh();
    refreshFriendsBoard();
  }, [accessToken, latestCompletedWorkoutId, refresh, refreshFriendsBoard]);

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
    setProfileUserId(null);
  }, []);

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
    const intervalId = setInterval(() => {
      refresh();
    }, TOTAL_USERS_POLL_MS);
    return () => clearInterval(intervalId);
  }, [refresh]);

  const loadLiveBoard = useCallback(async (opts?: { showSpinner?: boolean }) => {
    if (!accessToken) {
      setLiveBoard(null);
      setLiveError(null);
      setLiveLoading(false);
      return;
    }
    if (opts?.showSpinner) {
      setLiveLoading(true);
    }
    setLiveError(null);
    try {
      const result = await fetchLiveWorkoutLeaderboard(accessToken, { limit: 1000 });
      setLiveBoard({
        ...result,
        entries: sortLiveLeaderboardEntries(result.entries ?? []),
      });
      setLiveFetchedAtMs(Date.now());
    } catch (err) {
      setLiveError(
        err instanceof Error ? err.message : "Failed to load live workouts.",
      );
    } finally {
      setLiveLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (!liveOpen) {
      return;
    }
    void loadLiveBoard({ showSpinner: true });
    const intervalId = setInterval(() => {
      void loadLiveBoard();
    }, LIVE_BOARD_POLL_MS);
    return () => clearInterval(intervalId);
  }, [liveOpen, loadLiveBoard]);

  useEffect(() => {
    if (!liveOpen) {
      return;
    }
    const intervalId = setInterval(() => {
      setLiveTick((value) => value + 1);
    }, 1_000);
    return () => clearInterval(intervalId);
  }, [liveOpen]);

  const resolveLiveElapsed = useCallback(
    (entry: LiveWorkoutLeaderboardEntry) =>
      interpolateLiveElapsedSeconds(entry, liveFetchedAtMs),
    [liveFetchedAtMs],
  );

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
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
                accessibilityLabel={headerBadgeAccessibilityLabel}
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
                onPress={() => setLiveOpen(true)}
                textLiveStyle={styles.headerStatTextLive}
                textStyle={styles.headerStatText}
                value={headerBadgeValue}
              />
            )}
          </View>
        </View>
      </View>

      <LeaderboardToolbar
        mode={mode}
        onModeChange={setMode}
        theme={theme}
      />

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
        {(scope === "global" ? mode === "score" || mode === "streak" : true) &&
        rankedBoard &&
        !(scope === "global" ? error : friendsBoardError) &&
        accessToken ? (
          rankHero.interactive && currentUser ? (
            <Pressable
              accessibilityHint={
                rankedMetric === "streak"
                  ? "View your streak and last workout"
                  : "View your FitFo Score and last workout"
              }
              accessibilityRole="button"
              onPress={() => setSelectedEntry(currentUser)}
              style={({ pressed }) => [
                styles.heroCard,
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
                <MetricBadge
                  accent={accent}
                  entry={currentUser}
                  large
                  metric={rankedMetric}
                />
              </View>
            </Pressable>
          ) : (
            <View style={[styles.heroCard, { borderColor: accent }]}>
              <View style={styles.heroTop}>
                <View style={styles.heroCopy}>
                  <Text style={styles.heroTitle} translate={false}>
                    {rankHero.title}
                  </Text>
                  <Text style={styles.heroDetail} translate={false}>
                    {rankHero.detail}
                  </Text>
                </View>
                {currentUser ? (
                  <MetricBadge
                    accent={accent}
                    entry={currentUser}
                    large
                    metric={rankedMetric}
                  />
                ) : null}
              </View>
            </View>
          )
        ) : null}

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
                      metric={rankedMetric}
                      onPress={setSelectedEntry}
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
                    metric={rankedMetric}
                    onPress={setSelectedEntry}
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
                      metric={rankedMetric}
                      onPress={setSelectedEntry}
                      showDivider={false}
                      styles={styles}
                      theme={theme}
                    />
                  </View>
                </View>
              ) : null}
              <Text style={styles.footNote}>
                Friends rank by the selected board — Score or Streak.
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
        ) : entries.length === 0 ? (
          <View style={styles.stateWrap}>
            <Text style={styles.stateText}>
              No scores yet. Finish a workout and hit your weekly plan to climb.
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
                    metric={rankedMetric}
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
                    metric={rankedMetric}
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
                    metric={rankedMetric}
                    onPress={setSelectedEntry}
                    showDivider={false}
                    styles={styles}
                    theme={theme}
                  />
                </View>
              </View>
            ) : null}

            <Text style={styles.footNote}>
              {mode === "streak"
                ? "Ranked by current streak."
                : "Ranked by all-time FitFo Score — hit your weekly plan (rest days included)."}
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
      <FitFoModal
        animationType="slide"
        onRequestClose={() => {
          setSelectedLiveEntry(null);
          setLiveOpen(false);
        }}
        transparent
        visible={liveOpen}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable
            accessibilityLabel="Close live board"
            onPress={() => {
              setSelectedLiveEntry(null);
              setLiveOpen(false);
            }}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.sheetCard, styles.liveBoardSheet]}>
            <View style={styles.sheetHandle} />
            <View style={styles.liveBoardHeader}>
              <View style={styles.liveBoardTitleRow}>
                <View style={[styles.liveBoardDot, { backgroundColor: LIVE_COLOR }]} />
                <Text style={styles.sheetName}>Live now</Text>
              </View>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  setSelectedLiveEntry(null);
                  setLiveOpen(false);
                }}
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
            {liveLoading && liveBoard == null ? (
              <View style={styles.stateWrap}>
                <ActivityIndicator color={accent} />
              </View>
            ) : liveError ? (
              <View style={styles.stateWrap}>
                <Text style={styles.stateText} translate={false}>
                  {liveError}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void loadLiveBoard({ showSpinner: true });
                  }}
                  style={({ pressed }) => [
                    styles.retryButton,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <Text style={styles.retryLabel}>Try again</Text>
                </Pressable>
              </View>
            ) : liveEntries.length === 0 ? (
              <View style={styles.stateWrap}>
                <Text style={styles.stateText}>
                  No one is working out right now. Start a session to show up here.
                </Text>
              </View>
            ) : (
              <ScrollView
                contentContainerStyle={styles.liveBoardScroll}
                showsVerticalScrollIndicator={false}
              >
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
              </ScrollView>
            )}
          </View>
          {/* Nested inside the live-board modal so the detail sheet actually
              presents on iOS — two sibling RN Modals can't both be shown. */}
          <LiveUserSheet
            accent={accent}
            accessToken={accessToken}
            entry={selectedLiveEntry}
            elapsedSeconds={
              selectedLiveEntry ? resolveLiveElapsed(selectedLiveEntry) : undefined
            }
            onChallengePress={
              accessToken ? (entry) => openChallengeForFriend(entry.user_id) : undefined
            }
            onFriendMutated={handleFriendMutated}
            onHopInWorkout={onHopInWorkout}
            onHopInStarted={() => {
              setSelectedLiveEntry(null);
              setLiveOpen(false);
            }}
            onClose={() => setSelectedLiveEntry(null)}
            onOpenProfile={
              accessToken
                ? (entry) => {
                    setSelectedLiveEntry(null);
                    setLiveOpen(false);
                    setProfileUserId(entry.user_id);
                  }
                : undefined
            }
            theme={theme}
            viewerUserId={userId}
          />
        </View>
      </FitFoModal>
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
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingBottom: 48,
      // Same gutter for hero / podium / list; stretch children without horizontal overflow.
      alignItems: "stretch",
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
      alignSelf: "stretch",
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      marginBottom: 12,
      maxWidth: "100%",
      paddingHorizontal: 16,
      paddingVertical: 12,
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
      alignSelf: "stretch",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
      marginBottom: 16,
      maxWidth: "100%",
    },
    podiumCard: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      flex: 1,
      gap: 6,
      minWidth: 0,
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
      alignSelf: "stretch",
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      maxWidth: "100%",
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      maxWidth: "100%",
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
      width: 28,
      flexShrink: 0,
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 14,
      textAlign: "left",
    },
    rowFriendRank: {
      alignItems: "center",
      flexShrink: 0,
      justifyContent: "center",
      width: 28,
    },
    rowTrailing: {
      alignItems: "center",
      flexDirection: "row",
      flexShrink: 0,
      gap: 6,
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
    liveBoardSheet: {
      maxHeight: "88%",
      minHeight: "52%",
    },
    liveBoardHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 4,
    },
    liveBoardTitleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    liveBoardDot: {
      borderRadius: 999,
      height: 8,
      width: 8,
    },
    liveBoardSubtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
      marginBottom: 14,
    },
    liveBoardScroll: {
      paddingBottom: 12,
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
