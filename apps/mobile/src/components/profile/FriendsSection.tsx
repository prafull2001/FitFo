import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { ProfileAvatarCircle } from "../ProfileAvatarCircle";
import { UserProfileSheet } from "../UserProfileSheet";
import { useFriends } from "../../hooks/useFriends";
import { resolvePublicAvatarUrl } from "../../lib/avatarUrl";
import { getTheme, type ThemeMode } from "../../theme";
import type { FriendEntry } from "../../types";
import { ProfileSection } from "./ProfileSection";

interface FriendsSectionProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
  /** The signed-in user — hides the friend button when viewing yourself. */
  viewerUserId?: string | null;
}

function friendDisplayName(friend: FriendEntry): string {
  const username = friend.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  return friend.full_name?.trim() || "Member";
}

function friendInitials(friend: FriendEntry): string {
  const username = friend.username?.trim()?.replace(/^@/, "");
  if (username) {
    return username.slice(0, 2).toUpperCase();
  }
  const fullName = friend.full_name?.trim();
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

export function FriendsSection({
  accessToken,
  themeMode = "dark",
  viewerUserId = null,
}: FriendsSectionProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { friends, isLoading, error, removeFriendEntry, refresh } =
    useFriends(accessToken);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [viewingFriendId, setViewingFriendId] = useState<string | null>(null);

  const confirmRemove = (friend: FriendEntry) => {
    Alert.alert(
      "Remove friend",
      `Remove ${friendDisplayName(friend)} from your friends?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            setRemovingId(friend.user_id);
            void removeFriendEntry(friend.user_id)
              .catch(() => {
                // Cache rolled back; the row reappears.
              })
              .finally(() => setRemovingId(null));
          },
        },
      ],
    );
  };

  const countLabel =
    friends.length > 0
      ? `${friends.length} friend${friends.length === 1 ? "" : "s"}`
      : null;

  return (
    <ProfileSection subtitle={countLabel} themeMode={themeMode} title="Friends">
      {isLoading ? (
        <View style={styles.loadingInner}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyBody}>Couldn't load friends.</Text>
          <Pressable
            accessibilityRole="button"
            onPress={refresh}
            style={({ pressed }) => [
              styles.retryButton,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : friends.length === 0 ? (
        <View style={styles.emptyWrap}>
          <View style={styles.emptyIconRing}>
            <Ionicons
              color={theme.colors.textMuted}
              name="people-outline"
              size={24}
            />
          </View>
          <Text style={styles.emptyTitle}>No friends yet</Text>
          <Text numberOfLines={2} style={styles.emptyBody}>
            Send requests from the leaderboard or accept invites in the Friends tab.
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {friends.map((friend, index) => (
            <View
              key={friend.user_id}
              style={[styles.row, index > 0 ? styles.rowDivider : null]}
            >
              <Pressable
                accessibilityHint="View their streak and workout history."
                accessibilityLabel={`View ${friendDisplayName(friend)}'s profile`}
                accessibilityRole="button"
                onPress={() => setViewingFriendId(friend.user_id)}
                style={({ pressed }) => [
                  styles.rowMain,
                  pressed ? styles.pressed : null,
                ]}
              >
                <ProfileAvatarCircle
                  diameter={44}
                  fallbackInitials={friendInitials(friend)}
                  initialsBackgroundColor={theme.colors.surfaceMuted}
                  initialsColor={theme.colors.textPrimary}
                  uri={resolvePublicAvatarUrl(friend.avatar_url)}
                />
                <View style={styles.rowInfo}>
                  <Text numberOfLines={1} style={styles.rowName} translate={false}>
                    {friendDisplayName(friend)}
                  </Text>
                  {friend.username?.trim() && friend.full_name?.trim() ? (
                    <Text
                      numberOfLines={1}
                      style={styles.rowDetail}
                      translate={false}
                    >
                      {friend.full_name.trim()}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
              {removingId === friend.user_id ? (
                <ActivityIndicator
                  color={theme.colors.textMuted}
                  size="small"
                />
              ) : (
                <Pressable
                  accessibilityLabel={`Remove ${friendDisplayName(friend)}`}
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => confirmRemove(friend)}
                  style={({ pressed }) => [
                    styles.removeButton,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="close"
                    size={16}
                  />
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}
      <UserProfileSheet
        accessToken={accessToken}
        onClose={() => setViewingFriendId(null)}
        themeMode={themeMode}
        userId={viewingFriendId}
        viewerUserId={viewerUserId}
      />
    </ProfileSection>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    loadingInner: {
      paddingVertical: 20,
      alignItems: "center",
    },
    list: {
      gap: 0,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
    },
    rowMain: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    rowInfo: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    rowName: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    rowDetail: {
      color: theme.colors.textMuted,
      fontSize: 12.5,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    removeButton: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    emptyWrap: {
      alignItems: "center",
      gap: 6,
      paddingVertical: 22,
      paddingHorizontal: 16,
    },
    emptyIconRing: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 4,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    emptyBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    retryButton: {
      marginTop: 6,
      paddingVertical: 7,
      paddingHorizontal: 16,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
    },
    retryText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    pressed: {
      opacity: 0.82,
    },
  });
