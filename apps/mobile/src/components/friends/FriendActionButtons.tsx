import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { useFriendRequests } from "../../hooks/useFriendRequests";
import { useFriends } from "../../hooks/useFriends";
import { ApiError } from "../../lib/api";
import type { getTheme } from "../../theme";
import type { FriendRelationshipStatus } from "../../types";

interface FriendActionButtonsProps {
  userId: string;
  accessToken: string | null;
  viewerUserId?: string | null;
  theme: ReturnType<typeof getTheme>;
  accentColor?: string;
  /** When available from a profile fetch, keeps UI in sync with the server. */
  friendStatus?: FriendRelationshipStatus | null;
  onChallengePress?: () => void;
  /** Called after add, accept, or remove so parents can refresh lists. */
  onMutated?: () => void;
  /** Smaller pill for feed rows and tight headers. */
  compact?: boolean;
}

export function FriendActionButtons({
  userId,
  accessToken,
  viewerUserId = null,
  theme,
  accentColor,
  friendStatus = null,
  onChallengePress,
  onMutated,
  compact = false,
}: FriendActionButtonsProps) {
  const accent = accentColor ?? theme.colors.primary;
  const styles = useMemo(() => createStyles(theme, compact), [compact, theme]);
  const [busy, setBusy] = useState(false);
  const { friendIds, removeFriendEntry, refresh: refreshFriends } =
    useFriends(accessToken);
  const {
    incoming,
    outgoing,
    sendRequest,
    acceptRequest,
    refresh: refreshRequests,
  } = useFriendRequests(accessToken);

  const incomingIds = useMemo(
    () => new Set(incoming.map((request) => request.from_user_id)),
    [incoming],
  );
  const outgoingIds = useMemo(
    () => new Set(outgoing.map((request) => request.to_user_id)),
    [outgoing],
  );

  const isSelf = Boolean(viewerUserId && userId === viewerUserId);
  const isFriend = friendStatus === "friends" || friendIds.has(userId);
  const requestSent =
    friendStatus === "request_sent" || outgoingIds.has(userId);
  const requestReceived =
    friendStatus === "request_received" || incomingIds.has(userId);

  const handleToggleFriend = useCallback(async () => {
    if (busy || requestSent) {
      return;
    }
    setBusy(true);
    try {
      if (isFriend) {
        await removeFriendEntry(userId);
      } else {
        await sendRequest(userId);
        refreshRequests();
      }
      onMutated?.();
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Couldn't update friends. Try again.";
      Alert.alert("Friends", message);
    } finally {
      setBusy(false);
    }
  }, [
    busy,
    isFriend,
    onMutated,
    refreshRequests,
    removeFriendEntry,
    requestSent,
    sendRequest,
    userId,
  ]);

  const handleAcceptFriendRequest = useCallback(async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await acceptRequest(userId);
      refreshFriends();
      refreshRequests();
      onMutated?.();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Couldn't accept friend request.";
      Alert.alert("Friends", message);
    } finally {
      setBusy(false);
    }
  }, [acceptRequest, busy, onMutated, refreshFriends, refreshRequests, userId]);

  if (isSelf || !accessToken) {
    return null;
  }

  const label = requestReceived
    ? compact
      ? "Accept"
      : "Accept request"
    : isFriend
      ? "Friends"
      : requestSent
        ? compact
          ? "Sent"
          : "Request sent"
        : compact
          ? "Add"
          : "Add friend";

  const friendButton = requestReceived ? (
    <Pressable
      accessibilityLabel="Accept friend request"
      accessibilityRole="button"
      disabled={busy}
      onPress={handleAcceptFriendRequest}
      style={({ pressed }) => [
        styles.friendButton,
        { backgroundColor: accent },
        pressed || busy ? styles.pressed : null,
      ]}
    >
      {busy ? (
        <ActivityIndicator color="#FFFFFF" size="small" />
      ) : (
        <>
          <Ionicons color="#FFFFFF" name="person-add" size={compact ? 14 : 16} />
          <Text style={styles.friendButtonText}>{label}</Text>
        </>
      )}
    </Pressable>
  ) : (
    <Pressable
      accessibilityLabel={
        isFriend
          ? "Remove friend"
          : requestSent
            ? "Friend request pending"
            : "Send friend request"
      }
      accessibilityRole="button"
      disabled={busy || requestSent}
      onPress={handleToggleFriend}
      style={({ pressed }) => [
        styles.friendButton,
        isFriend || requestSent
          ? styles.friendButtonAdded
          : { backgroundColor: accent },
        pressed || busy ? styles.pressed : null,
      ]}
    >
      {busy ? (
        <ActivityIndicator
          color={isFriend || requestSent ? theme.colors.textSecondary : "#FFFFFF"}
          size="small"
        />
      ) : (
        <>
          <Ionicons
            color={isFriend || requestSent ? theme.colors.textSecondary : "#FFFFFF"}
            name={isFriend ? "checkmark" : requestSent ? "time-outline" : "person-add"}
            size={compact ? 14 : 16}
          />
          <Text
            style={[
              styles.friendButtonText,
              isFriend || requestSent ? styles.friendButtonTextAdded : null,
            ]}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );

  if (compact) {
    return friendButton;
  }

  return (
    <View style={styles.row}>
      {friendButton}
      {isFriend && onChallengePress ? (
        <Pressable
          accessibilityLabel="Challenge friend"
          accessibilityRole="button"
          onPress={onChallengePress}
          style={({ pressed }) => [
            styles.challengeButton,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons color={theme.colors.primary} name="flash-outline" size={16} />
          <Text style={styles.challengeButtonText}>Challenge</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, compact: boolean) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: 10,
      marginBottom: compact ? 0 : 14,
    },
    friendButton: {
      flex: compact ? 0 : 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: compact ? 4 : 7,
      borderRadius: compact ? 999 : 14,
      paddingVertical: compact ? 6 : 11,
      paddingHorizontal: compact ? 10 : 12,
    },
    challengeButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      borderRadius: 14,
      paddingVertical: 11,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      backgroundColor: `${theme.colors.primary}10`,
    },
    challengeButtonText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    friendButtonAdded: {
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    friendButtonText: {
      color: "#FFFFFF",
      fontSize: compact ? 12 : 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    friendButtonTextAdded: {
      color: theme.colors.textSecondary,
    },
    pressed: {
      opacity: 0.85,
    },
  });
