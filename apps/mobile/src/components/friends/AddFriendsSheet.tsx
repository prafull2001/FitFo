import { useCallback, useEffect, useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { fetchStreakLeaderboard } from "../../lib/api";
import { resolvePublicAvatarUrl } from "../../lib/avatarUrl";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { FriendEntry, FriendRequestEntry, LeaderboardEntry } from "../../types";

export type RecommendedFriend = {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  fitfo_score: number;
  current_streak_days: number;
  total_workouts: number;
  rank: number;
};

interface AddFriendsSheetProps {
  visible: boolean;
  onClose: () => void;
  accessToken: string | null;
  userId?: string | null;
  friends: FriendEntry[];
  outgoing: FriendRequestEntry[];
  incoming: FriendRequestEntry[];
  onSendRequest: (userId: string) => Promise<void>;
  onAcceptRequest?: (userId: string) => Promise<void>;
  themeMode?: ThemeMode;
}

function displayName(entry: {
  username?: string | null;
  full_name?: string | null;
}): string {
  const username = entry.username?.trim();
  if (username) {
    return username.startsWith("@") ? username : `@${username}`;
  }
  return entry.full_name?.trim() || "FitFo athlete";
}

function initials(entry: {
  username?: string | null;
  full_name?: string | null;
}): string {
  const username = entry.username?.trim()?.replace(/^@/, "");
  if (username) {
    return username.slice(0, 2).toUpperCase();
  }
  const fullName = entry.full_name?.trim();
  if (fullName) {
    return fullName
      .split(/\s+/)
      .map((part) => part[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }
  return "F";
}

function toRecommended(entry: LeaderboardEntry): RecommendedFriend {
  return {
    user_id: entry.user_id,
    username: entry.username,
    full_name: entry.full_name,
    avatar_url: entry.avatar_url,
    fitfo_score: entry.fitfo_score ?? 0,
    current_streak_days: entry.current_streak_days,
    total_workouts: entry.total_workouts,
    rank: entry.rank,
  };
}

export function AddFriendsSheet({
  visible,
  onClose,
  accessToken,
  userId = null,
  friends,
  outgoing,
  incoming,
  onSendRequest,
  onAcceptRequest,
  themeMode = "dark",
}: AddFriendsSheetProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [recommendations, setRecommendations] = useState<RecommendedFriend[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());

  const friendIds = useMemo(
    () => new Set(friends.map((friend) => friend.user_id)),
    [friends],
  );
  const outgoingIds = useMemo(
    () => new Set(outgoing.map((request) => request.to_user_id)),
    [outgoing],
  );
  const incomingById = useMemo(() => {
    const map = new Map<string, FriendRequestEntry>();
    for (const request of incoming) {
      map.set(request.from_user_id, request);
    }
    return map;
  }, [incoming]);

  const loadRecommendations = useCallback(async () => {
    if (!accessToken) {
      setError("Sign in to find friends.");
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const board = await fetchStreakLeaderboard(accessToken, { limit: 40 });
      const rows = [...board.entries, board.current_user_entry].filter(
        (entry): entry is LeaderboardEntry => Boolean(entry?.user_id),
      );
      const seen = new Set<string>();
      const next: RecommendedFriend[] = [];
      for (const entry of rows) {
        const id = entry.user_id;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (userId && id === userId) continue;
        if (friendIds.has(id)) continue;
        next.push(toRecommended(entry));
        if (next.length >= 20) break;
      }
      next.sort(
        (a, b) =>
          b.fitfo_score - a.fitfo_score ||
          b.total_workouts - a.total_workouts ||
          b.current_streak_days - a.current_streak_days,
      );
      setRecommendations(next);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Couldn't load recommendations.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, friendIds, userId]);

  useEffect(() => {
    if (!visible) {
      setPendingIds(new Set());
      setSentIds(new Set());
      return;
    }
    void loadRecommendations();
  }, [visible, loadRecommendations]);

  const handleAdd = async (targetUserId: string) => {
    if (pendingIds.has(targetUserId)) return;
    setPendingIds((prev) => new Set(prev).add(targetUserId));
    setError(null);
    try {
      const incomingRequest = incomingById.get(targetUserId);
      if (incomingRequest && onAcceptRequest) {
        await onAcceptRequest(targetUserId);
      } else {
        await onSendRequest(targetUserId);
        setSentIds((prev) => new Set(prev).add(targetUserId));
      }
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Couldn't send friend request.",
      );
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(targetUserId);
        return next;
      });
    }
  };

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.backdropTap} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>ADD FRIENDS</Text>
              <Text style={styles.title}>People to train with</Text>
              <Text style={styles.subtitle}>
                Recommended from FitFo Score. Add someone, then invite them live.
              </Text>
            </View>
            <Pressable accessibilityLabel="Close" hitSlop={8} onPress={onClose}>
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
          >
            {isLoading ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator color={theme.colors.primary} size="small" />
              </View>
            ) : null}

            {!isLoading && recommendations.length === 0 ? (
              <Text style={styles.emptyText}>
                No recommendations yet. Keep training and check back as more athletes climb the board.
              </Text>
            ) : null}

            {recommendations.map((person) => {
              const avatarUrl = resolvePublicAvatarUrl(person.avatar_url);
              const isOutgoing =
                outgoingIds.has(person.user_id) || sentIds.has(person.user_id);
              const isIncoming = incomingById.has(person.user_id);
              const isBusy = pendingIds.has(person.user_id);
              const ctaLabel = isOutgoing
                ? "Requested"
                : isIncoming
                  ? "Accept"
                  : "Add";

              return (
                <View key={person.user_id} style={styles.row}>
                  {avatarUrl ? (
                    <Image source={{ uri: avatarUrl }} style={styles.avatar} />
                  ) : (
                    <View style={styles.avatarFallback}>
                      <Text style={styles.avatarInitials}>{initials(person)}</Text>
                    </View>
                  )}
                  <View style={styles.rowCopy}>
                    <Text numberOfLines={1} style={styles.name}>
                      {displayName(person)}
                    </Text>
                    <Text numberOfLines={1} style={styles.stats}>
                      {person.fitfo_score.toLocaleString()} score
                      {" · "}
                      {person.current_streak_days}-day streak
                      {" · "}
                      {person.total_workouts} workouts
                    </Text>
                    {person.rank > 0 ? (
                      <Text style={styles.rank}>#{person.rank.toLocaleString()} globally</Text>
                    ) : null}
                  </View>
                  <Pressable
                    disabled={isOutgoing || isBusy}
                    onPress={() => void handleAdd(person.user_id)}
                    style={({ pressed }) => [
                      styles.addBtn,
                      isOutgoing ? styles.addBtnDone : null,
                      pressed && !isOutgoing ? styles.pressed : null,
                    ]}
                  >
                    {isBusy ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.addBtnText}>{ctaLabel}</Text>
                    )}
                  </Pressable>
                </View>
              );
            })}

            {error ? <Text style={styles.error}>{error}</Text> : null}
          </ScrollView>
        </View>
      </View>
    </FitFoModal>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    backdropTap: { flex: 1 },
    sheet: {
      maxHeight: "88%",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.background,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 12,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 20,
      marginBottom: 8,
    },
    headerCopy: {
      flex: 1,
      gap: 4,
      minWidth: 0,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 24,
      letterSpacing: -0.4,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      marginTop: 2,
    },
    list: {
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 20,
      gap: 10,
    },
    loadingWrap: {
      paddingVertical: 28,
      alignItems: "center",
    },
    emptyText: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      paddingVertical: 12,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    avatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: theme.colors.surfaceMuted,
    },
    avatarFallback: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    avatarInitials: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    rowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    name: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    stats: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
    },
    rank: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 11,
    },
    addBtn: {
      minWidth: 78,
      height: 34,
      borderRadius: 17,
      paddingHorizontal: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    addBtnDone: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    addBtnText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 13,
    },
    error: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 13,
      marginTop: 4,
    },
    pressed: { opacity: 0.9 },
  });
}
