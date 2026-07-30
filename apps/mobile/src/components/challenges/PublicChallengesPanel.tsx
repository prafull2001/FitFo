import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  buildCreatorChallengeShelf,
  type CreatorChallengeCard,
} from "../../lib/creatorChallenges";
import {
  challengeStartsLabel,
  formatMetricValueCompact,
  participantCountLabel,
  publicChallengeGoalLine,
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

type CountdownParts = {
  days: string;
  hours: string;
  minutes: string;
  seconds: string;
  ended: boolean;
};

function pad2(n: number): string {
  return String(Math.max(0, n)).padStart(2, "0");
}

function countdownParts(
  endAt: string | null | undefined,
  now: number,
): CountdownParts | null {
  if (!endAt) return null;
  const end = Date.parse(endAt);
  if (!Number.isFinite(end)) return null;
  const ms = end - now;
  if (ms <= 0) {
    return { days: "00", hours: "00", minutes: "00", seconds: "00", ended: true };
  }
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return {
    days: pad2(days),
    hours: pad2(hours),
    minutes: pad2(minutes),
    seconds: pad2(seconds),
    ended: false,
  };
}

function useChallengeCountdown(endAt: string | null | undefined): CountdownParts | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return useMemo(() => countdownParts(endAt, now), [endAt, now]);
}

function progressCaption(challenge: PublicChallengeSummary): string {
  const shown =
    challenge.logic_mode === "collaborative_coop"
      ? challenge.group_progress
      : challenge.my_value;
  const shownText = formatMetricValueCompact(shown, challenge.metric_type);
  if (challenge.target_value == null) return shownText;
  return `${shownText} / ${formatMetricValueCompact(challenge.target_value, challenge.metric_type)}`;
}

function TimerBlock({
  label,
  value,
  styles,
}: {
  label: string;
  value: string;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.timerBlock}>
      <Text style={styles.timerValue} translate={false}>
        {value}
      </Text>
      <Text style={styles.timerLabel}>{label}</Text>
    </View>
  );
}

function ChallengeOfTheWeekCard({
  card,
  isMutating,
  onJoin,
  onOpen,
  styles,
}: {
  card: CreatorChallengeCard;
  isMutating: boolean;
  onJoin: () => void;
  onOpen: () => void;
  styles: ReturnType<typeof createStyles>;
}) {
  const joined = card.joined;
  const fraction = publicChallengeProgress(card);
  const starts = challengeStartsLabel(card);
  const countdown = useChallengeCountdown(starts ? null : card.end_at);

  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
    >
      <View style={styles.creatorRow}>
        <Image source={card.persona.avatar} style={styles.avatar} />
        <View style={styles.creatorCopy}>
          <Text numberOfLines={1} style={styles.hostedBy}>
            Hosted by
          </Text>
          <Text numberOfLines={1} style={styles.creatorName} translate={false}>
            {card.persona.name}
          </Text>
        </View>
        {joined ? (
          <View style={styles.joinedPill}>
            <Text style={styles.joinedPillText}>Joined</Text>
          </View>
        ) : (
          <Pressable
            disabled={isMutating}
            onPress={onJoin}
            style={[styles.joinButton, isMutating ? styles.joinButtonDisabled : null]}
          >
            <Text style={styles.joinButtonText}>Join</Text>
          </Pressable>
        )}
      </View>

      <Text numberOfLines={2} style={styles.cardTitle} translate={false}>
        {card.title}
      </Text>
      <Text numberOfLines={2} style={styles.cardGoal} translate={false}>
        {publicChallengeGoalLine(card)}
      </Text>

      {starts ? (
        <View style={styles.startsBanner}>
          <Ionicons color={styles.timerAccent.color} name="calendar-outline" size={16} />
          <Text style={styles.startsText} translate={false}>
            {starts}
          </Text>
        </View>
      ) : countdown ? (
        <View style={styles.timerWrap}>
          <Text style={styles.timerHeading}>
            {countdown.ended ? "Challenge ended" : "Time left"}
          </Text>
          <View style={styles.timerRow}>
            <TimerBlock label="Days" value={countdown.days} styles={styles} />
            <Text style={styles.timerColon} translate={false}>
              :
            </Text>
            <TimerBlock label="Hrs" value={countdown.hours} styles={styles} />
            <Text style={styles.timerColon} translate={false}>
              :
            </Text>
            <TimerBlock label="Min" value={countdown.minutes} styles={styles} />
            <Text style={styles.timerColon} translate={false}>
              :
            </Text>
            <TimerBlock label="Sec" value={countdown.seconds} styles={styles} />
          </View>
        </View>
      ) : null}

      {joined ? (
        <View style={styles.progressBlock}>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(fraction * 100)}%` },
              ]}
            />
          </View>
          <Text style={styles.progressCaption} translate={false}>
            {progressCaption(card)}
          </Text>
        </View>
      ) : null}

      <Text style={styles.cardMeta} translate={false}>
        {participantCountLabel(card.participant_count)}
      </Text>
    </Pressable>
  );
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
  const styles = useMemo(() => createStyles(theme), [theme]);
  const shelf = useMemo(
    () => buildCreatorChallengeShelf(challenges),
    [challenges],
  );
  const featured = shelf[0] ?? null;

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
        <Text style={styles.eyebrow}>7 days</Text>
        <Text style={styles.title}>Challenge of the week</Text>
        <Text numberOfLines={1} style={styles.subtitle}>
          FitFo's weekly challenge. Join, show up, beat the clock.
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

      {featured ? (
        <ChallengeOfTheWeekCard
          card={featured}
          isMutating={isMutating}
          onJoin={() => onJoin(featured.id)}
          onOpen={() => onOpenChallenge(featured.id)}
          styles={styles}
        />
      ) : !error ? (
        <View style={styles.emptyCard}>
          <Ionicons color={theme.colors.primary} name="trophy-outline" size={26} />
          <Text style={styles.emptyTitle}>Challenge loading</Text>
          <Text style={styles.emptyBody}>
            Pull to refresh. FitFo's challenge of the week will show up here.
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: { flex: 1 },
    content: {
      paddingTop: 28,
      paddingBottom: 40,
      gap: 22,
      paddingHorizontal: 18,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 48,
    },
    header: {
      gap: 3,
      paddingTop: 4,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: F.semiBold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.4,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 16,
    },
    card: {
      borderRadius: 22,
      paddingHorizontal: 18,
      paddingVertical: 18,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      gap: 12,
    },
    pressed: { opacity: 0.9 },
    creatorRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    avatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: theme.colors.surfaceMuted,
    },
    creatorCopy: { flex: 1, minWidth: 0, gap: 2 },
    hostedBy: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    creatorName: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 16,
    },
    joinButton: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      paddingHorizontal: 18,
      paddingVertical: 10,
      minWidth: 72,
      alignItems: "center",
    },
    joinButtonDisabled: { opacity: 0.5 },
    joinButtonText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 13 },
    joinedPill: {
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      backgroundColor: theme.colors.coachAccentSoft,
      minWidth: 52,
      alignItems: "center",
    },
    joinedPillText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    cardTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.4,
      lineHeight: 28,
    },
    cardGoal: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 21,
    },
    timerWrap: {
      marginTop: 4,
      gap: 10,
      paddingTop: 4,
    },
    timerHeading: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 12.5,
      letterSpacing: 0.2,
      textTransform: "uppercase",
    },
    timerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 4,
    },
    timerBlock: {
      flex: 1,
      alignItems: "center",
      gap: 4,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
    },
    timerValue: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.5,
      fontVariant: ["tabular-nums"],
    },
    timerLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
    },
    timerColon: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 18,
      marginBottom: 14,
    },
    timerAccent: {
      color: theme.colors.primary,
    },
    startsBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
    },
    startsText: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 14,
    },
    progressBlock: {
      gap: 8,
      marginTop: 2,
    },
    progressTrack: {
      height: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    progressFill: {
      height: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    progressCaption: {
      color: theme.colors.primary,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    cardMeta: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12.5,
    },
    emptyCard: {
      borderRadius: 22,
      padding: 32,
      alignItems: "center",
      gap: 10,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 17,
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      textAlign: "center",
    },
    errorCard: {
      borderWidth: 1,
      borderColor: theme.colors.errorSoft,
      backgroundColor: theme.colors.errorSoft,
      borderRadius: 16,
      padding: 14,
      gap: 4,
    },
    errorText: { color: theme.colors.error, fontFamily: F.regular, fontSize: 13 },
    retryText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12,
    },
  });
