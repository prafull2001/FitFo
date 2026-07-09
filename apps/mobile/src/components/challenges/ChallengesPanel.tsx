import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  challengeModeLabel,
  challengeProgressFraction,
  challengeStatusLabel,
  formatMetricValue,
} from "../../lib/challenges";
import { getTheme, type ThemeMode } from "../../theme";
import type { ChallengeRecord } from "../../types";

interface ChallengesPanelProps {
  challenges: ChallengeRecord[];
  viewerUserId: string | null;
  isLoading?: boolean;
  error?: string | null;
  isMutating?: boolean;
  canCreate: boolean;
  hostedCount: number;
  createLimit?: number | null;
  onCreatePress: () => void;
  onOpenChallenge: (challengeId: string) => void;
  onAccept: (challengeId: string) => void;
  onDecline: (challengeId: string) => void;
  onRefresh?: () => void;
  themeMode?: ThemeMode;
}

function isIncomingInvite(
  challenge: ChallengeRecord,
  viewerUserId: string | null,
): boolean {
  if (!viewerUserId) {
    return false;
  }
  return challenge.participants.some(
    (p) => p.user_id === viewerUserId && p.invite_status === "pending",
  );
}

function ProgressBar({
  fraction,
  theme,
}: {
  fraction: number;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.progressTrack}>
      <View
        style={[
          styles.progressFill,
          { width: `${Math.round(fraction * 100)}%` },
        ]}
      />
    </View>
  );
}

export function ChallengesPanel({
  challenges,
  viewerUserId,
  isLoading = false,
  error = null,
  isMutating = false,
  canCreate,
  hostedCount,
  createLimit = null,
  onCreatePress,
  onOpenChallenge,
  onAccept,
  onDecline,
  onRefresh,
  themeMode = "light",
}: ChallengesPanelProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const incoming = challenges.filter(
    (c) => isIncomingInvite(c, viewerUserId) && c.status !== "completed",
  );
  const active = challenges.filter(
    (c) =>
      !isIncomingInvite(c, viewerUserId) &&
      (c.status === "active" || c.status === "pending"),
  );
  const finished = challenges.filter((c) => c.status === "completed");

  const remaining =
    createLimit == null ? null : Math.max(0, createLimit - hostedCount);

  if (isLoading && challenges.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Challenges</Text>
          <Text style={styles.subtitle}>
            {remaining == null
              ? "Unlimited challenges with Pro"
              : `${remaining} free create${remaining === 1 ? "" : "s"} left`}
          </Text>
        </View>
        <Pressable onPress={onCreatePress} style={styles.createButton}>
          <Ionicons color="#FFFFFF" name={canCreate ? "add" : "lock-closed"} size={16} />
          <Text style={styles.createButtonText}>New</Text>
        </Pressable>
      </View>

      {error ? (
        <Pressable onPress={onRefresh} style={styles.errorCard}>
          <Text style={styles.errorText} translate={false}>
            {error}
          </Text>
          <Text style={styles.retryText}>Tap to retry</Text>
        </Pressable>
      ) : null}

      {incoming.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Incoming</Text>
          {incoming.map((c) => (
            <View key={c.id} style={styles.card}>
              <Text style={styles.cardTitle}>{c.title}</Text>
              <Text style={styles.cardMeta}>{challengeModeLabel(c.logic_mode)}</Text>
              <View style={styles.actionRow}>
                <Pressable
                  disabled={isMutating}
                  onPress={() => onAccept(c.id)}
                  style={styles.acceptButton}
                >
                  <Text style={styles.acceptButtonText}>Accept</Text>
                </Pressable>
                <Pressable
                  disabled={isMutating}
                  onPress={() => onDecline(c.id)}
                  style={styles.declineButton}
                >
                  <Text style={styles.declineButtonText}>Decline</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {active.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Active</Text>
          {active.map((c) => {
            const fraction = challengeProgressFraction(c);
            const shown =
              c.logic_mode === "collaborative_coop"
                ? c.group_progress
                : c.participants.reduce((b, p) => Math.max(b, p.current_value), 0);
            return (
              <Pressable
                key={c.id}
                onPress={() => onOpenChallenge(c.id)}
                style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
              >
                <View style={styles.cardTop}>
                  <Text style={styles.cardTitle}>{c.title}</Text>
                  <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
                </View>
                <Text style={styles.cardMeta}>
                  {challengeModeLabel(c.logic_mode)} ·{" "}
                  {c.participants.filter((p) => p.invite_status === "accepted").length}{" "}
                  in
                </Text>
                <ProgressBar fraction={fraction} theme={theme} />
                <Text style={styles.progressLabel}>
                  {formatMetricValue(shown, c.metric_type)}
                  {c.target_value != null
                    ? ` / ${formatMetricValue(c.target_value, c.metric_type)}`
                    : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {finished.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Recent</Text>
          {finished.slice(0, 8).map((c) => (
            <Pressable
              key={c.id}
              onPress={() => onOpenChallenge(c.id)}
              style={({ pressed }) => [styles.cardMuted, pressed ? styles.pressed : null]}
            >
              <Text style={styles.cardTitle}>{c.title}</Text>
              <Text style={styles.cardMeta}>
                {challengeStatusLabel(c.status)}
                {c.winner_user_id
                  ? c.winner_user_id === viewerUserId
                    ? " · You won"
                    : " · Winner decided"
                  : ""}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {challenges.length === 0 && !error ? (
        <View style={styles.emptyCard}>
          <Ionicons color={theme.colors.primary} name="trophy-outline" size={28} />
          <Text style={styles.emptyTitle}>No challenges yet</Text>
          <Text style={styles.emptyBody}>
            Race a friend to a goal, or team up on a shared target like the 1,000 lb
            bench club.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    wrap: { gap: 16 },
    centered: { paddingVertical: 40, alignItems: "center" },
    headerRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 12,
    },
    headerCopy: { flex: 1, gap: 4 },
    title: { color: theme.colors.textPrimary, fontSize: 22, fontWeight: "800" },
    subtitle: { color: theme.colors.textMuted, fontSize: 13 },
    createButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
    },
    createButtonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
    section: { gap: 10 },
    sectionTitle: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontWeight: "700",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    card: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.surface,
      gap: 8,
    },
    cardMuted: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.background,
      gap: 4,
      opacity: 0.92,
    },
    pressed: { opacity: 0.85 },
    cardTop: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    cardTitle: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: "700", flex: 1 },
    cardMeta: { color: theme.colors.textSecondary, fontSize: 13 },
    progressTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    progressFill: { height: 8, borderRadius: 999, backgroundColor: theme.colors.primary },
    progressLabel: { color: theme.colors.primary, fontSize: 13, fontWeight: "700" },
    actionRow: { flexDirection: "row", gap: 8, marginTop: 4 },
    acceptButton: {
      flex: 1,
      backgroundColor: theme.colors.primary,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: "center",
    },
    acceptButtonText: { color: "#FFFFFF", fontWeight: "700" },
    declineButton: {
      flex: 1,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: "center",
      backgroundColor: theme.colors.background,
    },
    declineButtonText: { color: theme.colors.textSecondary, fontWeight: "700" },
    emptyCard: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 18,
      padding: 20,
      alignItems: "center",
      gap: 8,
      backgroundColor: theme.colors.surface,
    },
    emptyTitle: { color: theme.colors.textPrimary, fontSize: 18, fontWeight: "700" },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
    },
    errorCard: {
      borderWidth: 1,
      borderColor: theme.colors.errorSoft,
      backgroundColor: theme.colors.errorSoft,
      borderRadius: 14,
      padding: 12,
      gap: 4,
    },
    errorText: { color: theme.colors.error, fontSize: 13 },
    retryText: { color: theme.colors.textSecondary, fontSize: 12, fontWeight: "600" },
  });
