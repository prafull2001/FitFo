import { useMemo } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { ProfileAvatarCircle } from "../ProfileAvatarCircle";
import { useCommunityLeaderboard } from "../../hooks/useCommunityLeaderboard";
import { resolvePublicAvatarUrl } from "../../lib/avatarUrl";
import {
  formatCoachingCommunityName,
  isJacobNunoDuoIdentity,
} from "../../lib/coachingCommunityDisplay";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { LeaderboardEntry, LeaderboardResponse } from "../../types";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

const FLAME_COLOR = "#FF6F22";
const PREVIEW_LIMIT = 5;

interface HubCommunityLeaderboardProps {
  accessToken: string;
  communityId: string;
  communityName?: string | null;
  initialData?: LeaderboardResponse | null;
  themeMode?: ThemeMode;
  userId?: string | null;
}

function displayName(entry: LeaderboardEntry): string {
  const username = entry.username?.trim();
  if (username) {
    return username.startsWith("@") ? username : `@${username}`;
  }
  return entry.full_name?.trim() || "Member";
}

function initials(entry: LeaderboardEntry): string {
  const username = entry.username?.trim()?.replace(/^@/, "");
  if (username) {
    return username.slice(0, 2).toUpperCase();
  }
  const fullName = entry.full_name?.trim();
  if (fullName) {
    return fullName
      .split(" ")
      .map((part) => part[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }
  return "F";
}

function medalColor(rank: number): string | undefined {
  if (rank === 1) return "#FFD700";
  if (rank === 2) return "#C0C0C0";
  if (rank === 3) return "#CD7F32";
  return undefined;
}

export function HubCommunityLeaderboard({
  accessToken,
  communityId,
  communityName,
  initialData,
  themeMode = "dark",
  userId = null,
}: HubCommunityLeaderboardProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const { data, isLoading, error, unsupported } = useCommunityLeaderboard(
    accessToken,
    communityId,
    {
      limit: PREVIEW_LIMIT,
      initialData,
    },
  );

  if (unsupported && !initialData) {
    return null;
  }

  const communityLabel = formatCoachingCommunityName({ communityName });
  const isJacobNuno = isJacobNunoDuoIdentity({ communityName });
  const title = isJacobNuno
    ? `${communityLabel} · Top 5`
    : communityName?.trim()
      ? `${communityName.trim()} · Top 5`
      : "Community · Top 5";

  const entries = (data?.entries ?? []).slice(0, PREVIEW_LIMIT);
  const totalMembers = data?.total_participants ?? entries.length;
  const viewerEntry =
    entries.find((entry) => entry.is_current_user) ??
    data?.current_user_entry ??
    null;

  return (
    <View style={s.card}>
      <View style={s.header}>
        <View style={s.headerIcon}>
          <Ionicons color={theme.colors.primary} name="trophy-outline" size={18} />
        </View>
        <View style={s.headerCopy}>
          <Text style={s.title}>{title}</Text>
          <Text style={s.subtitle} translate={false}>
            {totalMembers > 0
              ? `Top 5 streak rankings · ${totalMembers} member${totalMembers === 1 ? "" : "s"}`
              : "Top 5 streak rankings"}
          </Text>
        </View>
      </View>

      {isLoading ? (
        <View style={s.loadingWrap}>
          <ActivityIndicator color={theme.colors.primary} size="small" />
        </View>
      ) : error ? (
        <Text style={s.emptyText}>Couldn&apos;t load the community leaderboard.</Text>
      ) : entries.length === 0 ? (
        <Text style={s.emptyText}>
          No streaks yet. Log workouts and climb the board together.
        </Text>
      ) : (
        <View style={s.list}>
          {entries.map((entry, index) => {
            const medal = medalColor(entry.rank);
            const isYou =
              entry.is_current_user ||
              Boolean(userId && entry.user_id === userId);
            return (
              <View
                key={entry.user_id}
                style={[
                  s.row,
                  index < entries.length - 1 ? s.rowDivider : null,
                  isYou ? s.rowYou : null,
                ]}
              >
                <Text
                  style={[s.rank, medal ? { color: medal } : null]}
                  translate={false}
                >
                  {entry.rank}
                </Text>
                <ProfileAvatarCircle
                  diameter={34}
                  fallbackInitials={initials(entry)}
                  initialsBackgroundColor={theme.colors.surfaceMuted}
                  initialsColor={theme.colors.textPrimary}
                  uri={resolvePublicAvatarUrl(entry.avatar_url)}
                />
                <View style={s.rowCopy}>
                  <Text numberOfLines={1} style={s.name} translate={false}>
                    {displayName(entry)}
                    {isYou ? " · You" : ""}
                  </Text>
                  <Text numberOfLines={1} style={s.detail} translate={false}>
                    {entry.total_workouts} workout{entry.total_workouts === 1 ? "" : "s"}
                  </Text>
                </View>
                <View style={s.streakPill}>
                  <Ionicons
                    color={
                      entry.current_streak_days > 0
                        ? FLAME_COLOR
                        : theme.colors.textMuted
                    }
                    name="flame"
                    size={14}
                  />
                  <Text
                    style={[
                      s.streakText,
                      entry.current_streak_days > 0 ? { color: FLAME_COLOR } : null,
                    ]}
                    translate={false}
                  >
                    {entry.current_streak_days}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {!isLoading && !error && viewerEntry && viewerEntry.rank > PREVIEW_LIMIT ? (
        <Text style={s.footerNote} translate={false}>
          You&apos;re #{viewerEntry.rank} in {communityLabel}.
        </Text>
      ) : null}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      borderRadius: COACHING_PAGE.cardRadius,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      overflow: "hidden",
      ...theme.shadows.card,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: COACHING_PAGE.cardPad,
      paddingTop: 14,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    headerIcon: {
      width: 36,
      height: 36,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    headerCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    subtitle: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
    loadingWrap: {
      paddingVertical: 24,
      alignItems: "center",
    },
    emptyText: {
      paddingHorizontal: COACHING_PAGE.cardPad,
      paddingVertical: 18,
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      lineHeight: 18,
    },
    list: {
      paddingHorizontal: COACHING_PAGE.cardPad,
      paddingVertical: 4,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 10,
    },
    rowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    rowYou: {
      backgroundColor: mode === "dark" ? "rgba(255, 111, 34, 0.08)" : "rgba(255, 111, 34, 0.06)",
      marginHorizontal: -COACHING_PAGE.cardPad,
      paddingHorizontal: COACHING_PAGE.cardPad,
      borderRadius: 12,
    },
    rank: {
      width: 22,
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textSecondary,
      textAlign: "center",
    },
    rowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    name: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.textPrimary,
    },
    detail: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
    streakPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    streakText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textSecondary,
    },
    footerNote: {
      paddingHorizontal: COACHING_PAGE.cardPad,
      paddingBottom: 14,
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
  });
}
