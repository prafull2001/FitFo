import { useEffect, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { useEntitlements } from "../../context/EntitlementsContext";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { FriendEntry } from "../../types";

interface WorkoutTogetherInviteSheetProps {
  visible: boolean;
  onDismiss: () => void;
  friends: FriendEntry[];
  workoutTitle?: string | null;
  isSubmitting?: boolean;
  onInvite: (friendUserIds: string[]) => Promise<void>;
  /** Opens the Add Friends recommendations page. */
  onAddFriends?: () => void;
  themeMode?: ThemeMode;
}

export function WorkoutTogetherInviteSheet({
  visible,
  onDismiss,
  friends,
  workoutTitle = null,
  isSubmitting = false,
  onInvite,
  onAddFriends,
  themeMode = "light",
}: WorkoutTogetherInviteSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);
  const { isPro, promptUpgrade } = useEntitlements();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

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
        : current.length >= 19
          ? current
          : [...current, userId],
    );
  };

  const handleInvite = async () => {
    if (!isPro) {
      promptUpgrade("workout_together");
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
    <FitFoModal animationType="slide" onRequestClose={onDismiss} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.backdropTap} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <ScrollView contentContainerStyle={styles.content}>
            <Text style={styles.eyebrow}>WORK OUT TOGETHER</Text>
            <Text style={styles.title}>Train live with friends</Text>
            <Text style={styles.body}>
              {workoutTitle
                ? `Invite up to 19 friends to ${workoutTitle}. Everyone sees live progress and can chat during the session.`
                : "Invite friends to train together with live progress and chat."}
            </Text>
            <Text style={styles.body}>
              Pro feature · up to 20 people in one session.
            </Text>

            <View style={styles.friendList}>
              {friends.length === 0 ? (
                <View style={styles.emptyWrap}>
                  <Text style={styles.emptyFriends}>
                    No friends yet. Add people with FitFo Score stats, then invite them here.
                  </Text>
                  {onAddFriends ? (
                    <Pressable
                      onPress={onAddFriends}
                      style={({ pressed }) => [
                        styles.findFriendsButton,
                        pressed ? styles.primaryButtonPressed : null,
                      ]}
                    >
                      <Ionicons color="#FFFFFF" name="person-add-outline" size={16} />
                      <Text style={styles.primaryButtonText}>Find friends</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <>
                  {onAddFriends ? (
                    <Pressable
                      onPress={onAddFriends}
                      style={({ pressed }) => [
                        styles.addMoreRow,
                        pressed ? styles.primaryButtonPressed : null,
                      ]}
                    >
                      <Ionicons color={theme.colors.primary} name="person-add-outline" size={16} />
                      <Text style={styles.addMoreText}>Add more friends</Text>
                    </Pressable>
                  ) : null}
                  {friends.map((friend) => {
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
                  })}
                </>
              )}
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            {friends.length > 0 ? (
              <Pressable
                disabled={isSubmitting}
                onPress={() => void handleInvite()}
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed ? styles.primaryButtonPressed : null,
                  !isPro ? styles.primaryButtonLocked : null,
                ]}
              >
                <Ionicons
                  color="#FFFFFF"
                  name={isPro ? "person-add-outline" : "lock-closed"}
                  size={16}
                />
                <Text style={styles.primaryButtonText}>
                  {isSubmitting
                    ? "Creating session..."
                    : isPro
                      ? "Start group workout"
                      : "Unlock with Pro"}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </FitFoModal>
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
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 24,
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
    },
    friendList: { gap: 8 },
    emptyWrap: { gap: 14 },
    emptyFriends: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 19,
    },
    findFriendsButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      paddingVertical: 14,
    },
    addMoreRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 4,
    },
    addMoreText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 14,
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
      fontFamily: F.semiBold,
      fontSize: 15,
    },
    error: {
      color: theme.colors.error,
      fontFamily: F.medium,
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
      fontFamily: F.bold,
      fontSize: 16,
    },
  });
