import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { useFriends } from "../../hooks/useFriends";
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
  friendStatus = null,
  onChallengePress,
}: FriendActionButtonsProps) {
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { friendIds } = useFriends(accessToken);

  const isSelf = Boolean(viewerUserId && userId === viewerUserId);
  const isFriend = friendStatus === "friends" || friendIds.has(userId);

  if (isSelf || !accessToken) {
    return null;
  }

  // Friend requests are off for now — hide add / accept / pending UI.
  if (!isFriend) {
    return null;
  }

  return (
    <View style={styles.row}>
      <View
        accessibilityLabel="Friends"
        style={[styles.friendButton, styles.friendButtonAdded]}
      >
        <Ionicons
          color={theme.colors.textSecondary}
          name="checkmark"
          size={16}
        />
        <Text style={[styles.friendButtonText, styles.friendButtonTextAdded]}>
          Friends
        </Text>
      </View>
      {onChallengePress ? (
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
