import { useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { useEntitlements } from "../../context/EntitlementsContext";
import { remainingFriendChallengeSends } from "../../lib/freemium";
import { getTheme, type ThemeMode } from "../../theme";
import type { FriendEntry } from "../../types";

interface WorkoutTogetherInviteSheetProps {
  visible: boolean;
  onDismiss: () => void;
  friends: FriendEntry[];
  workoutTitle?: string | null;
  isSubmitting?: boolean;
  sentCount: number;
  canSendMore: boolean;
  onInvite: (friendUserIds: string[]) => Promise<void>;
  themeMode?: ThemeMode;
}

export function WorkoutTogetherInviteSheet({
  visible,
  onDismiss,
  friends,
  workoutTitle = null,
  isSubmitting = false,
  sentCount,
  canSendMore,
  onInvite,
  themeMode = "light",
}: WorkoutTogetherInviteSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);
  const { isPro, promptUpgrade } = useEntitlements();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const remainingSends = remainingFriendChallengeSends({ sentCount, isPro });

  useEffect(() => {
    if (visible) {
      setSelectedIds([]);
      setError(null);
    }
  }, [visible]);

  const toggleFriend = (userId: string) => {
    setSelectedIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );
  };

  const handleInvite = async () => {
    if (!canSendMore) {
      promptUpgrade("friend_challenges");
      return;
    }
    if (selectedIds.length === 0) {
      setError("Pick at least one friend.");
      return;
    }
    setError(null);
    try {
      await onInvite(selectedIds);
      onDismiss();
    } catch (inviteError) {
      setError(
        inviteError instanceof Error
          ? inviteError.message
          : "Unable to invite friends.",
      );
    }
  };

  return (
    <Modal animationType="slide" onRequestClose={onDismiss} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.backdropTap} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <ScrollView contentContainerStyle={styles.content}>
            <Text style={styles.eyebrow}>WORK OUT TOGETHER</Text>
            <Text style={styles.title}>Invite friends to train</Text>
            <Text style={styles.body}>
              {workoutTitle
                ? `Tell friends you're starting ${workoutTitle}. They can jump in and log their own session.`
                : "Invite friends to start a session at the same time."}
            </Text>
            <Text style={styles.body}>
              {remainingSends == null
                ? "Pro members can send unlimited invites."
                : `${remainingSends} free send${remainingSends === 1 ? "" : "s"} left (shared with friend challenges).`}
            </Text>

            <View style={styles.friendList}>
              {friends.length === 0 ? (
                <Text style={styles.emptyFriends}>Add friends from the leaderboard first.</Text>
              ) : (
                friends.map((friend) => {
                  const selected = selectedIds.includes(friend.user_id);
                  const label =
                    friend.username?.trim()
                      ? `@${friend.username.replace(/^@/, "")}`
                      : friend.full_name?.trim() || "Friend";
                  return (
                    <Pressable
                      key={friend.user_id}
                      onPress={() => toggleFriend(friend.user_id)}
                      style={[styles.friendRow, selected ? styles.friendRowActive : null]}
                    >
                      <Text style={styles.friendRowText}>{label}</Text>
                      <Ionicons
                        color={selected ? theme.colors.primary : theme.colors.textMuted}
                        name={selected ? "checkmark-circle" : "ellipse-outline"}
                        size={20}
                      />
                    </Pressable>
                  );
                })
              )}
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <Pressable
              disabled={isSubmitting}
              onPress={() => void handleInvite()}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed ? styles.primaryButtonPressed : null,
                !canSendMore ? styles.primaryButtonLocked : null,
              ]}
            >
              <Ionicons color="#FFFFFF" name={canSendMore ? "flash-outline" : "lock-closed"} size={16} />
              <Text style={styles.primaryButtonText}>
                {isSubmitting
                  ? "Sending..."
                  : canSendMore
                    ? "Send invite"
                    : "Unlock with Pro"}
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  bottomInset: number,
) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    backdropTap: { flex: 1 },
    sheet: {
      maxHeight: "78%",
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
    content: {
      paddingHorizontal: 20,
      paddingBottom: Math.max(bottomInset, 20) + 12,
      gap: 12,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontWeight: "700",
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
    },
    friendList: { gap: 8 },
    emptyFriends: {
      color: theme.colors.textMuted,
      fontSize: 13,
    },
    friendRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: theme.colors.surface,
    },
    friendRowActive: {
      borderColor: theme.colors.primary,
      backgroundColor: `${theme.colors.primary}10`,
    },
    friendRowText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontWeight: "600",
    },
    error: {
      color: theme.colors.error,
      fontSize: 13,
    },
    primaryButton: {
      marginTop: 8,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      paddingVertical: 14,
    },
    primaryButtonPressed: { opacity: 0.9 },
    primaryButtonLocked: { opacity: 0.85 },
    primaryButtonText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontWeight: "700",
    },
  });
