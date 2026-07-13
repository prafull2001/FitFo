import { useCallback, useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { useFriendRequests } from "../../hooks/useFriendRequests";
import { useFriends } from "../../hooks/useFriends";
import { useEntitlements } from "../../context/EntitlementsContext";
import { ApiError } from "../../lib/api";
import { canAddFriend } from "../../lib/freemium";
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
}: FriendActionButtonsProps) {
  const accent = accentColor ?? theme.colors.primary;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [busy, setBusy] = useState(false);
  const { isPro, promptUpgrade } = useEntitlements();
  const { friendIds, friends, removeFriendEntry, refresh: refreshFriends } =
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
  const isFriend =
    friendStatus === "friends" ||
    friendIds.has(userId);
  const requestSent =
    friendStatus === "request_sent" || outgoingIds.has(userId);
  const requestReceived =
    friendStatus === "request_received" || incomingIds.has(userId);

  const handleToggleFriend = useCallback(async () => {
    if (busy || requestSent) {
      return;
    }
    if (!isFriend && !canAddFriend({ friendCount: friends.length, isPro })) {
      promptUpgrade("friend_limit");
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
    promptUpgrade,
    refreshRequests,
    removeFriendEntry,
    requestSent,
    sendRequest,
    friends.length,
    isPro,
    userId,
  ]);

  const handleAcceptFriendRequest = useCallback(async () => {
    if (busy) {
      return;
    }
    if (!canAddFriend({ friendCount: friends.length, isPro })) {
      promptUpgrade("friend_limit");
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
  }, [acceptRequest, busy, friends.length, isPro, onMutated, promptUpgrade, refreshFriends, refreshRequests, userId]);

  if (isSelf || !accessToken) {
    return null;
  }

  return (
    <View style={styles.row}>
      {requestReceived ? (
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
          <Ionicons color="#FFFFFF" name="person-add" size={16} />
          <Text style={styles.friendButtonText}>Accept request</Text>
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
            isFriend || requestSent ? styles.friendButtonAdded : { backgroundColor: accent },
            pressed || busy ? styles.pressed : null,
          ]}
        >
          <Ionicons
            color={isFriend || requestSent ? theme.colors.textSecondary : "#FFFFFF"}
            name={isFriend ? "checkmark" : requestSent ? "time-outline" : "person-add"}
            size={16}
          />
          <Text
            style={[
              styles.friendButtonText,
              isFriend || requestSent ? styles.friendButtonTextAdded : null,
            ]}
          >
            {isFriend ? "Friends" : requestSent ? "Request sent" : "Add friend"}
          </Text>
        </Pressable>
      )}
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

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: 10,
      marginBottom: 14,
    },
    friendButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      borderRadius: 14,
      paddingVertical: 11,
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
      fontSize: 14,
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
