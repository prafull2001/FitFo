import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  challengeDisplayTitle,
  challengeProgressSummary,
  challengeStatusLabel,
  friendChallengeUserLabel,
} from "../../lib/friendChallenges";
import { getTheme, type ThemeMode } from "../../theme";
import type { FriendChallengeRecord } from "../../types";

interface FriendChallengesPanelProps {
  challenges: FriendChallengeRecord[];
  viewerUserId: string | null;
  isLoading?: boolean;
  error?: string | null;
  isMutating?: boolean;
  canSendMore: boolean;
  sentCount: number;
  sentLimit?: number | null;
  onCreatePress: () => void;
  onAccept: (challengeId: string) => void;
  onDecline: (challengeId: string) => void;
  onRefresh?: () => void;
  themeMode?: ThemeMode;
  /** Full Challenges tab vs embedded block under Streak. */
  layout?: "tab" | "section";
}

function opponentLabel(
  challenge: FriendChallengeRecord,
  viewerUserId: string | null,
): string {
  const isChallenger = viewerUserId === challenge.challenger_user_id;
  return friendChallengeUserLabel(
    isChallenger ? challenge.challenged : challenge.challenger,
  );
}

export function FriendChallengesPanel({
  challenges,
  viewerUserId,
  isLoading = false,
  error = null,
  isMutating = false,
  canSendMore,
  sentCount,
  sentLimit = null,
  onCreatePress,
  onAccept,
  onDecline,
  onRefresh,
  themeMode = "light",
  layout = "section",
}: FriendChallengesPanelProps) {
  const theme = getTheme(themeMode);
  const isTab = layout === "tab";
  const styles = createStyles(theme, isTab);

  const pending = challenges.filter((challenge) => challenge.status === "pending");
  const active = challenges.filter((challenge) => challenge.status === "active");
  const finished = challenges.filter((challenge) =>
    ["completed", "declined", "expired", "cancelled"].includes(challenge.status),
  );

  if (isLoading && challenges.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {isTab ? (
        <View style={styles.tabTopRow}>
          {sentLimit != null ? (
            <Text style={styles.tabQuota}>
              {`${sentCount}/${sentLimit} sent`}
            </Text>
          ) : (
            <View />
          )}
          <Pressable
            accessibilityLabel="Start a friend challenge"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onCreatePress}
            style={styles.tabNewButton}
          >
            <Ionicons
              color={canSendMore ? theme.colors.textPrimary : theme.colors.textMuted}
              name={canSendMore ? "add" : "lock-closed"}
              size={22}
            />
          </Pressable>
        </View>
      ) : (
        <View style={styles.headerRow}>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>Friend challenges</Text>
            {sentLimit != null ? (
              <Text style={styles.subtitle}>
                {`${sentCount}/${sentLimit} free challenges sent`}
              </Text>
            ) : null}
          </View>
          <Pressable onPress={onCreatePress} style={styles.createButton}>
            <Ionicons color="#FFFFFF" name={canSendMore ? "add" : "lock-closed"} size={16} />
            <Text style={styles.createButtonText}>New</Text>
          </Pressable>
        </View>
      )}

      {error ? (
        <Pressable onPress={onRefresh} style={styles.errorCard}>
          <Text style={styles.errorText}>{error}</Text>
          <Text style={styles.retryText}>Tap to retry</Text>
        </Pressable>
      ) : null}

      {pending.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Incoming</Text>
          {pending.map((challenge) =>
            challenge.viewer_role === "challenged" ? (
              <View key={challenge.id} style={styles.card}>
                <Text style={styles.cardTitle}>{challengeDisplayTitle(challenge)}</Text>
                <Text style={styles.cardMeta}>From {opponentLabel(challenge, viewerUserId)}</Text>
                <View style={styles.actionRow}>
                  <Pressable
                    disabled={isMutating}
                    onPress={() => onAccept(challenge.id)}
                    style={styles.acceptButton}
                  >
                    <Text style={styles.acceptButtonText}>Accept</Text>
                  </Pressable>
                  <Pressable
                    disabled={isMutating}
                    onPress={() => onDecline(challenge.id)}
                    style={styles.declineButton}
                  >
                    <Text style={styles.declineButtonText}>Decline</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View key={challenge.id} style={styles.card}>
                <Text style={styles.cardTitle}>{challengeDisplayTitle(challenge)}</Text>
                <Text style={styles.cardMeta}>
                  Waiting for {opponentLabel(challenge, viewerUserId)} to accept
                </Text>
              </View>
            ),
          )}
        </View>
      ) : null}

      {active.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Active</Text>
          {active.map((challenge) => (
            <View key={challenge.id} style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.cardTitle}>{challengeDisplayTitle(challenge)}</Text>
                <Text style={styles.statusPill}>{challengeStatusLabel(challenge.status)}</Text>
              </View>
              <Text style={styles.cardMeta}>vs {opponentLabel(challenge, viewerUserId)}</Text>
              <Text style={styles.progressText}>
                {challengeProgressSummary(challenge, viewerUserId)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {finished.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Recent</Text>
          {finished.slice(0, 8).map((challenge) => (
            <View key={challenge.id} style={styles.cardMuted}>
              <Text style={styles.cardTitle}>{challengeDisplayTitle(challenge)}</Text>
              <Text style={styles.cardMeta}>
                {challengeStatusLabel(challenge.status)} · vs{" "}
                {opponentLabel(challenge, viewerUserId)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {challenges.length === 0 && !error ? (
        <View style={styles.emptyWrap}>
          {isTab ? null : (
            <Ionicons color={theme.colors.primary} name="trophy-outline" size={28} />
          )}
          <Text style={styles.emptyTitle}>No challenges yet</Text>
          <Text style={styles.emptyBody}>
            {isTab
              ? "Challenge a friend to log more workouts or hit a lift goal."
              : "See who logs more workouts or hits a lift goal first."}
          </Text>
          {isTab ? (
            <Pressable
              accessibilityRole="button"
              disabled={!canSendMore}
              onPress={onCreatePress}
              style={({ pressed }) => [
                styles.emptyCta,
                !canSendMore ? styles.emptyCtaDisabled : null,
                pressed && canSendMore ? styles.emptyCtaPressed : null,
              ]}
            >
              <Text style={styles.emptyCtaText}>
                {canSendMore ? "Start a challenge" : "Upgrade to send more"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, isTab: boolean) =>
  StyleSheet.create({
    wrap: { gap: isTab ? 12 : 16 },
    centered: { paddingVertical: 40, alignItems: "center" },
    tabTopRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 28,
    },
    tabQuota: {
      color: theme.colors.textMuted,
      fontSize: 12,
    },
    tabNewButton: {
      alignItems: "center",
      justifyContent: "center",
      padding: 4,
    },
    headerRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 12,
      marginTop: 16,
    },
    headerCopy: { flex: 1, gap: 4 },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontWeight: "700",
      letterSpacing: -0.3,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
    },
    createButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 12,
      height: 32,
      borderRadius: 10,
    },
    createButtonText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontWeight: "700",
    },
    section: { gap: 10 },
    sectionTitle: {
      color: theme.colors.textMuted,
      fontSize: isTab ? 11 : 12,
      fontWeight: "600",
      letterSpacing: isTab ? 0.4 : 0.8,
      textTransform: "uppercase",
    },
    card: {
      borderWidth: isTab ? StyleSheet.hairlineWidth : 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: isTab ? 12 : 16,
      padding: isTab ? 12 : 14,
      backgroundColor: isTab ? "transparent" : theme.colors.surface,
      gap: 6,
    },
    cardMuted: {
      borderWidth: isTab ? StyleSheet.hairlineWidth : 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: isTab ? 12 : 16,
      padding: isTab ? 12 : 14,
      backgroundColor: isTab ? "transparent" : theme.colors.background,
      gap: 4,
      opacity: isTab ? 1 : 0.92,
    },
    cardTop: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    cardTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontWeight: "700",
      flex: 1,
    },
    cardMeta: {
      color: theme.colors.textSecondary,
      fontSize: 13,
    },
    progressText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontWeight: "700",
    },
    statusPill: {
      color: theme.colors.primary,
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    actionRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 4,
    },
    acceptButton: {
      flex: 1,
      backgroundColor: theme.colors.primary,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: "center",
    },
    acceptButtonText: {
      color: "#FFFFFF",
      fontWeight: "700",
    },
    declineButton: {
      flex: 1,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: "center",
      backgroundColor: theme.colors.background,
    },
    declineButtonText: {
      color: theme.colors.textSecondary,
      fontWeight: "700",
    },
    emptyWrap: {
      alignItems: "center",
      gap: isTab ? 6 : 8,
      paddingHorizontal: isTab ? 8 : 20,
      paddingTop: isTab ? 56 : 20,
      paddingBottom: isTab ? 24 : 20,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: isTab ? 16 : 18,
      fontWeight: "600",
      letterSpacing: -0.2,
    },
    emptyBody: {
      color: theme.colors.textMuted,
      fontSize: isTab ? 14 : 14,
      lineHeight: isTab ? 20 : 20,
      textAlign: "center",
      maxWidth: 280,
    },
    emptyCta: {
      marginTop: 12,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    emptyCtaDisabled: {
      opacity: 0.5,
    },
    emptyCtaPressed: {
      opacity: 0.85,
    },
    emptyCtaText: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontWeight: "600",
    },
    errorCard: {
      borderWidth: 1,
      borderColor: theme.colors.errorSoft,
      backgroundColor: theme.colors.errorSoft,
      borderRadius: 14,
      padding: 12,
      gap: 4,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 13,
    },
    retryText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontWeight: "600",
    },
  });
