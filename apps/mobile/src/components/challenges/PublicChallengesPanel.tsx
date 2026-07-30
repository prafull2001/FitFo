import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  challengeModeLabel,
  challengeStartsLabel,
  challengeTimeRemaining,
  formatMetricValueCompact,
  participantCountLabel,
  publicChallengeGoalLine,
  publicChallengeIcon,
  publicChallengeProgress,
} from "../../lib/challenges";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { PublicChallengeSummary } from "../../types";

interface PublicChallengesPanelProps {
  challenges: PublicChallengeSummary[];
  isLoading?: boolean;
  error?: string | null;
  isMutating?: boolean;
  onOpenChallenge: (challengeId: string) => void;
  onJoin: (challengeId: string) => void;
  onRefresh?: () => void;
  themeMode?: ThemeMode;
}

/** Numerator for the progress caption — group total for co-op, your own for a race. */
function progressCaption(challenge: PublicChallengeSummary): string {
  const shown =
    challenge.logic_mode === "collaborative_coop"
      ? challenge.group_progress
      : challenge.my_value;
  const shownText = formatMetricValueCompact(shown, challenge.metric_type);
  if (challenge.target_value == null) {
    return shownText;
  }
  return `${shownText} / ${formatMetricValueCompact(challenge.target_value, challenge.metric_type)}`;
}

function metaLine(challenge: PublicChallengeSummary): string {
  const bits = [participantCountLabel(challenge.participant_count)];
  // A scheduled challenge advertises its start day; a live one its deadline.
  const starts = challengeStartsLabel(challenge);
  const time = starts ?? challengeTimeRemaining(challenge.end_at);
  if (time) {
    bits.push(time);
  }
  bits.push(challengeModeLabel(challenge.logic_mode));
  return bits.join(" · ");
}

export function PublicChallengesPanel({
  challenges,
  isLoading = false,
  error = null,
  isMutating = false,
  onOpenChallenge,
  onJoin,
  onRefresh,
  themeMode = "light",
}: PublicChallengesPanelProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const joined = challenges.filter((c) => c.joined);
  const discover = challenges.filter((c) => !c.joined);

  if (isLoading && challenges.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      style={styles.root}
    >
      <View style={styles.header}>
        <Text style={styles.title}>Challenges</Text>
        <Text style={styles.subtitle}>
          Join a challenge, chase a number with everyone else.
        </Text>
      </View>

      {error ? (
        <Pressable onPress={onRefresh} style={styles.errorCard}>
          <Text style={styles.errorText} translate={false}>
            {error}
          </Text>
          <Text style={styles.retryText}>Tap to retry</Text>
        </Pressable>
      ) : null}

      {joined.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Your challenges</Text>
          {joined.map((c) => {
            const fraction = publicChallengeProgress(c);
            const startsLabel = challengeStartsLabel(c);
            return (
              <Pressable
                key={c.id}
                onPress={() => onOpenChallenge(c.id)}
                style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
              >
                <View style={styles.cardTop}>
                  <View style={styles.iconTile}>
                    <Ionicons
                      color={theme.colors.primary}
                      name={publicChallengeIcon(c.metric_type)}
                      size={18}
                    />
                  </View>
                  <View style={styles.cardHeaderCopy}>
                    <View style={styles.titleRow}>
                      <Text numberOfLines={1} style={styles.cardTitle} translate={false}>
                        {c.title}
                      </Text>
                      {c.is_official ? (
                        <View style={styles.officialBadge}>
                          <Text style={styles.officialBadgeText}>FitFo</Text>
                        </View>
                      ) : null}
                      {startsLabel ? (
                        <View style={styles.upcomingBadge}>
                          <Text style={styles.upcomingBadgeText} translate={false}>
                            {startsLabel}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.cardGoal} translate={false}>
                      {publicChallengeGoalLine(c)}
                    </Text>
                  </View>
                  <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[styles.progressFill, { width: `${Math.round(fraction * 100)}%` }]}
                  />
                </View>
                <Text style={styles.progressCaption} translate={false}>
                  {startsLabel ? "You're locked in" : progressCaption(c)}
                </Text>
                <Text style={styles.cardMeta} translate={false}>
                  {metaLine(c)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {discover.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Discover</Text>
          {discover.map((c) => {
            const startsLabel = challengeStartsLabel(c);
            return (
              <Pressable
                key={c.id}
                onPress={() => onOpenChallenge(c.id)}
                style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
              >
                <View style={styles.cardTop}>
                  <View style={styles.iconTile}>
                    <Ionicons
                      color={theme.colors.primary}
                      name={publicChallengeIcon(c.metric_type)}
                      size={18}
                    />
                  </View>
                  <View style={styles.cardHeaderCopy}>
                    <View style={styles.titleRow}>
                      <Text numberOfLines={1} style={styles.cardTitle} translate={false}>
                        {c.title}
                      </Text>
                      {c.is_official ? (
                        <View style={styles.officialBadge}>
                          <Text style={styles.officialBadgeText}>FitFo</Text>
                        </View>
                      ) : null}
                      {startsLabel ? (
                        <View style={styles.upcomingBadge}>
                          <Text style={styles.upcomingBadgeText} translate={false}>
                            {startsLabel}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.cardGoal} translate={false}>
                      {publicChallengeGoalLine(c)}
                    </Text>
                  </View>
                  {/* Nested Pressable — RN routes the touch to this one, not the
                      card's onOpenChallenge, so Join never opens the detail modal. */}
                  <Pressable
                    disabled={isMutating}
                    onPress={() => onJoin(c.id)}
                    style={[styles.joinButton, isMutating ? styles.joinButtonDisabled : null]}
                  >
                    <Text style={styles.joinButtonText}>Join</Text>
                  </Pressable>
                </View>
                {c.description ? (
                  <Text numberOfLines={2} style={styles.cardDescription} translate={false}>
                    {c.description}
                  </Text>
                ) : null}
                <Text style={styles.cardMeta} translate={false}>
                  {metaLine(c)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {challenges.length === 0 && !error ? (
        <View style={styles.emptyCard}>
          <Ionicons color={theme.colors.primary} name="trophy-outline" size={28} />
          <Text style={styles.emptyTitle}>No open challenges yet</Text>
          <Text style={styles.emptyBody}>
            Check back soon — new challenges drop every month.
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: { flex: 1 },
    content: { gap: 16, paddingBottom: 24 },
    centered: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 40 },
    header: { gap: 4 },
    title: { color: theme.colors.textPrimary, fontFamily: F.bold, fontSize: 22 },
    subtitle: { color: theme.colors.textMuted, fontFamily: F.regular, fontSize: 13 },
    section: { gap: 10 },
    sectionTitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    card: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.surface,
      gap: 10,
    },
    pressed: { opacity: 0.85 },
    cardTop: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    iconTile: {
      width: 40,
      height: 40,
      borderRadius: 12,
      backgroundColor: theme.colors.coachAccentSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    cardHeaderCopy: { flex: 1, gap: 2 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    cardTitle: { color: theme.colors.textPrimary, fontFamily: F.semiBold, fontSize: 16, flexShrink: 1 },
    cardGoal: { color: theme.colors.textSecondary, fontFamily: F.regular, fontSize: 13 },
    officialBadge: {
      backgroundColor: `${theme.colors.primary}1F`,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    officialBadgeText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    upcomingBadge: {
      backgroundColor: theme.colors.successSoft,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    upcomingBadgeText: {
      color: theme.colors.success,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    joinButton: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 9,
    },
    joinButtonDisabled: { opacity: 0.5 },
    joinButtonText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 13 },
    cardDescription: { color: theme.colors.textSecondary, fontFamily: F.regular, fontSize: 13, lineHeight: 18 },
    cardMeta: { color: theme.colors.textMuted, fontFamily: F.medium, fontSize: 12 },
    progressTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    progressFill: { height: 8, borderRadius: 999, backgroundColor: theme.colors.primary },
    progressCaption: { color: theme.colors.primary, fontFamily: F.bold, fontSize: 13 },
    emptyCard: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 18,
      padding: 20,
      alignItems: "center",
      gap: 8,
      backgroundColor: theme.colors.surface,
    },
    emptyTitle: { color: theme.colors.textPrimary, fontFamily: F.bold, fontSize: 18 },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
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
    errorText: { color: theme.colors.error, fontFamily: F.regular, fontSize: 13 },
    retryText: { color: theme.colors.textSecondary, fontFamily: F.semiBold, fontSize: 12 },
  });
