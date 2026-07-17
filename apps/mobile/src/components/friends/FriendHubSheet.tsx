import { useMemo } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { FriendEntry, FriendRequestEntry } from "../../types";
import { getTheme, type ThemeMode } from "../../theme";

function displayName(entry: {
  username?: string | null;
  full_name?: string | null;
}): string {
  const username = entry.username?.trim();
  if (username) {
    return username.startsWith("@") ? username : `@${username}`;
  }
  const fullName = entry.full_name?.trim();
  if (fullName) {
    return fullName;
  }
  return "FitFo athlete";
}

interface FriendHubSheetProps {
  visible: boolean;
  onClose: () => void;
  friends: FriendEntry[];
  incoming: FriendRequestEntry[];
  outgoing: FriendRequestEntry[];
  isLoading?: boolean;
  isMutating?: boolean;
  onAccept: (fromUserId: string) => void;
  onDecline: (fromUserId: string) => void;
  onCancelOutgoing: (toUserId: string) => void;
  onRemoveFriend: (userId: string) => void;
  onOpenProfile: (userId: string) => void;
  onInviteFriends: () => void;
  themeMode?: ThemeMode;
}

export function FriendHubSheet({
  visible,
  onClose,
  friends,
  incoming,
  outgoing,
  isLoading = false,
  isMutating = false,
  onAccept,
  onDecline,
  onCancelOutgoing,
  onRemoveFriend,
  onOpenProfile,
  onInviteFriends,
  themeMode = "dark",
}: FriendHubSheetProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(theme), [theme]);

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={(event) => event.stopPropagation()} style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View>
              <Text style={styles.eyebrow}>FRIENDS</Text>
              <Text style={styles.title}>Manage friends</Text>
            </View>
            <Pressable accessibilityLabel="Close friends hub" hitSlop={8} onPress={onClose}>
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(insets.bottom, 16) },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <Pressable
              accessibilityRole="button"
              onPress={onInviteFriends}
              style={({ pressed }) => [
                styles.inviteButton,
                pressed ? styles.pressed : null,
              ]}
            >
              <Ionicons color="#FFFFFF" name="share-outline" size={18} />
              <Text style={styles.inviteButtonText}>Invite friends to FitFo</Text>
            </Pressable>

            {isLoading ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator color={theme.colors.primary} size="small" />
              </View>
            ) : null}

            {incoming.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Friend requests</Text>
                {incoming.map((request) => (
                  <View key={request.from_user_id} style={styles.requestRow}>
                    <Pressable
                      onPress={() => onOpenProfile(request.from_user_id)}
                      style={styles.requestCopy}
                    >
                      <Text style={styles.requestName}>{displayName(request)}</Text>
                      <Text style={styles.requestHint}>Wants to be friends</Text>
                    </Pressable>
                    <View style={styles.requestActions}>
                      <Pressable
                        disabled={isMutating}
                        onPress={() => onAccept(request.from_user_id)}
                        style={styles.acceptButton}
                      >
                        <Text style={styles.acceptButtonText}>Accept</Text>
                      </Pressable>
                      <Pressable
                        disabled={isMutating}
                        onPress={() => onDecline(request.from_user_id)}
                        style={styles.declineButton}
                      >
                        <Ionicons color={theme.colors.textMuted} name="close" size={18} />
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {outgoing.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Sent requests</Text>
                {outgoing.map((request) => (
                  <View key={request.to_user_id} style={styles.requestRow}>
                    <Pressable
                      onPress={() => onOpenProfile(request.to_user_id)}
                      style={styles.requestCopy}
                    >
                      <Text style={styles.requestName}>{displayName(request)}</Text>
                      <Text style={styles.requestHint}>Invite pending</Text>
                    </Pressable>
                    <Pressable
                      disabled={isMutating}
                      onPress={() => onCancelOutgoing(request.to_user_id)}
                      style={styles.declineButton}
                    >
                      <Text style={styles.cancelText}>Cancel</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Your friends ({friends.length})</Text>
              {friends.length === 0 ? (
                <Text style={styles.emptyText}>
                  No friends yet. Send requests from the global leaderboard or invite people
                  to join FitFo.
                </Text>
              ) : (
                friends.map((friend) => (
                  <View key={friend.user_id} style={styles.friendRow}>
                    <Pressable
                      onPress={() => onOpenProfile(friend.user_id)}
                      style={styles.friendCopy}
                    >
                      <Text style={styles.friendName}>{displayName(friend)}</Text>
                    </Pressable>
                    <Pressable
                      disabled={isMutating}
                      onPress={() => onRemoveFriend(friend.user_id)}
                      style={styles.declineButton}
                    >
                      <Text style={styles.cancelText}>Remove</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
      justifyContent: "flex-end",
    },
    sheet: {
      maxHeight: "88%",
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingTop: 10,
      paddingHorizontal: 18,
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
      marginBottom: 12,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.9,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.black,
      fontSize: 24,
      letterSpacing: -0.4,
    },
    scrollContent: {
      gap: 14,
    },
    inviteButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
      borderRadius: 14,
      paddingVertical: 12,
    },
    inviteButtonText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 14,
    },
    loadingWrap: {
      alignItems: "center",
      paddingVertical: 12,
    },
    section: {
      gap: 8,
    },
    sectionTitle: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    requestRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      padding: 12,
    },
    requestCopy: {
      flex: 1,
      gap: 2,
    },
    requestName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    requestHint: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
    },
    requestActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    acceptButton: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    acceptButtonText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 12,
    },
    declineButton: {
      padding: 4,
    },
    cancelText: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 12,
    },
    friendRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 12,
    },
    friendCopy: {
      flex: 1,
    },
    friendName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    emptyText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    pressed: {
      opacity: 0.85,
    },
  });
