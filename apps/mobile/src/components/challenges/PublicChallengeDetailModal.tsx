import { useCallback, useEffect, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text, TextInput } from "../LocalizedText";
import {
  challengeModeLabel,
  challengeStartsLabel,
  challengeTimeRemaining,
  formatMetricValue,
  formatMetricValueCompact,
  participantCountLabel,
  publicChallengeGoalLine,
  publicChallengeIcon,
  publicChallengeProgress,
} from "../../lib/challenges";
import { formatChatTimestamp } from "../../lib/chatTime";
import {
  fetchPublicChallengeDetail,
  joinPublicChallenge,
  leavePublicChallenge,
  postChallengeMessage,
} from "../../lib/api";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type {
  PublicChallengeDetail,
  PublicChallengeLeaderboardRow,
  PublicChallengeMessage,
} from "../../types";

const POLL_MS = 15_000;

interface PublicChallengeDetailModalProps {
  visible: boolean;
  challengeId: string | null;
  accessToken: string | null;
  themeMode?: ThemeMode;
  viewerUserId?: string | null;
  onDismiss: () => void;
  /** Called after a join/leave so the parent shelf can refresh. */
  onMembershipChanged?: () => void;
  /** Open a member's profile sheet from the leaderboard. */
  onOpenProfile?: (userId: string) => void;
}

type DetailTab = "leaderboard" | "chat";

function memberLabel(
  user?: { username?: string | null; full_name?: string | null } | null,
): string {
  const username = user?.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  return user?.full_name?.trim() || "FitFo Member";
}

function initialsFor(
  user?: { full_name?: string | null; username?: string | null } | null,
): string {
  const source = user?.full_name?.trim() || user?.username?.trim() || "FitFo";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  }
  return (source.replace(/^@/, "").slice(0, 2) || "FM").toUpperCase();
}

function heroMetaLine(detail: PublicChallengeDetail): string {
  const bits = [participantCountLabel(detail.participant_count)];
  // A scheduled challenge advertises its start day; a live one its deadline.
  const starts = challengeStartsLabel(detail);
  const time = starts ?? challengeTimeRemaining(detail.end_at);
  if (time) {
    bits.push(time);
  }
  bits.push(challengeModeLabel(detail.logic_mode));
  return bits.join(" · ");
}

export function PublicChallengeDetailModal({
  visible,
  challengeId,
  accessToken,
  themeMode = "dark",
  viewerUserId = null,
  onDismiss,
  onMembershipChanged,
  onOpenProfile,
}: PublicChallengeDetailModalProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [detail, setDetail] = useState<PublicChallengeDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<DetailTab>("leaderboard");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(
    async (background = false) => {
      if (!accessToken || !challengeId) {
        return;
      }
      if (!background) setIsLoading(true);
      try {
        const result = await fetchPublicChallengeDetail(accessToken, challengeId);
        setDetail(result);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load challenge.");
      } finally {
        if (!background) setIsLoading(false);
      }
    },
    [accessToken, challengeId],
  );

  useEffect(() => {
    if (!visible || !challengeId) {
      setDetail(null);
      setError(null);
      setDraft("");
      setTab("leaderboard");
      return undefined;
    }
    void load();
    // Keeps the leaderboard and chat live while the sheet is open.
    const interval = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(interval);
  }, [visible, challengeId, load]);

  const handleJoin = async () => {
    if (!accessToken || !challengeId || busy) {
      return;
    }
    setBusy(true);
    try {
      const updated = await joinPublicChallenge(accessToken, challengeId);
      setDetail(updated);
      onMembershipChanged?.();
    } catch (err) {
      Alert.alert("Couldn't join", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    if (!accessToken || !challengeId || busy) {
      return;
    }
    setBusy(true);
    try {
      const updated = await leavePublicChallenge(accessToken, challengeId);
      setDetail(updated);
      onMembershipChanged?.();
    } catch (err) {
      Alert.alert("Couldn't leave", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  const confirmLeave = () => {
    Alert.alert(
      "Leave challenge?",
      "You'll drop off the leaderboard and lose your spot in this challenge.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Leave", style: "destructive", onPress: () => void handleLeave() },
      ],
    );
  };

  const handleSend = async () => {
    const body = draft.trim();
    if (!accessToken || !challengeId || !body || sending) {
      return;
    }
    setSending(true);
    try {
      const message = await postChallengeMessage(accessToken, challengeId, { body });
      setDraft("");
      // Optimistic append — the next poll reconciles with the server copy.
      setDetail((current) =>
        current ? { ...current, messages: [...current.messages, message] } : current,
      );
    } catch (err) {
      Alert.alert("Message failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setSending(false);
    }
  };

  const renderLeaderboardRow = ({ item }: { item: PublicChallengeLeaderboardRow }) => {
    const metricType = detail?.metric_type ?? "workout_count";
    const mine = item.is_me;
    const label = memberLabel(item.user);
    return (
      <Pressable
        disabled={mine}
        onPress={() => onOpenProfile?.(item.user.user_id)}
        style={[styles.leaderRow, mine ? styles.leaderRowMine : null]}
      >
        <Text style={styles.leaderRank} translate={false}>
          #{item.rank}
        </Text>
        {item.user.avatar_url ? (
          <Image source={{ uri: item.user.avatar_url }} style={styles.leaderAvatar} />
        ) : (
          <View style={[styles.leaderAvatar, styles.leaderAvatarFallback]}>
            <Text style={styles.leaderAvatarInitial} translate={false}>
              {initialsFor(item.user)}
            </Text>
          </View>
        )}
        <View style={styles.leaderInfo}>
          <Text numberOfLines={1} style={styles.leaderName} translate={false}>
            {mine ? "You" : label}
          </Text>
          {item.user.location_label ? (
            <Text numberOfLines={1} style={styles.leaderSub} translate={false}>
              {item.user.location_label}
            </Text>
          ) : null}
        </View>
        {item.hit_target ? (
          <Ionicons color={theme.colors.success} name="checkmark-circle" size={16} />
        ) : null}
        <Text style={styles.leaderValue} translate={false}>
          {formatMetricValueCompact(item.value, metricType)}
        </Text>
      </Pressable>
    );
  };

  const renderMessage = ({ item }: { item: PublicChallengeMessage }) => {
    const mine = viewerUserId != null && item.user_id === viewerUserId;
    const label = memberLabel(item.user);
    return (
      <View style={[styles.msgRow, mine ? styles.msgRowMine : null]}>
        {!mine ? (
          item.user?.avatar_url ? (
            <Image source={{ uri: item.user.avatar_url }} style={styles.msgAvatar} />
          ) : (
            <View style={[styles.msgAvatar, styles.msgAvatarFallback]}>
              <Text style={styles.msgAvatarInitial} translate={false}>
                {initialsFor(item.user)}
              </Text>
            </View>
          )
        ) : (
          <View style={styles.msgAvatarSpacer} />
        )}
        <View style={[styles.msgBubbleCol, mine ? styles.msgBubbleColMine : null]}>
          {!mine ? (
            <Text numberOfLines={1} style={styles.msgAuthor} translate={false}>
              {label}
            </Text>
          ) : null}
          <View style={[styles.msgBubble, mine ? styles.msgBubbleMine : styles.msgBubbleTheirs]}>
            <Text style={[styles.msgBody, mine ? styles.msgBodyMine : null]} translate={false}>
              {item.body}
            </Text>
          </View>
          <Text style={[styles.msgTime, mine ? styles.msgTimeMine : null]} translate={false}>
            {formatChatTimestamp(item.created_at ?? null)}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onDismiss}
      presentationStyle="fullScreen"
      visible={visible}
    >
      <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Close"
            hitSlop={10}
            onPress={onDismiss}
            style={({ pressed }) => [
              styles.headerIconButton,
              pressed ? styles.headerIconButtonPressed : null,
            ]}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-down" size={26} />
          </Pressable>
          <View style={styles.headerTitleRow}>
            <Text numberOfLines={1} style={styles.headerTitle} translate={false}>
              Challenge
            </Text>
          </View>
          <View style={styles.headerActions}>
            {detail ? (
              <Pressable
                accessibilityLabel="Invite friends to this challenge"
                hitSlop={10}
                onPress={() => {
                  // Cohort recruitment: the doc's two-sided-commitment lever —
                  // an invite from a friend beats any in-app discovery surface.
                  const starts = challengeStartsLabel(detail);
                  void Share.share({
                    message: [
                      `Join me in "${detail.title}" on Fitfo${starts ? `, ${starts.toLowerCase()}` : ""}.`,
                      publicChallengeGoalLine(detail),
                      "fitfo.app",
                    ].join("\n"),
                  }).catch(() => undefined);
                }}
                style={({ pressed }) => [
                  styles.headerIconButton,
                  pressed ? styles.headerIconButtonPressed : null,
                ]}
              >
                <Ionicons
                  color={theme.colors.textPrimary}
                  name="share-outline"
                  size={20}
                />
              </Pressable>
            ) : null}
            {detail?.joined ? (
              <Pressable
                accessibilityLabel="Challenge options"
                hitSlop={10}
                onPress={confirmLeave}
                style={({ pressed }) => [
                  styles.headerIconButton,
                  pressed ? styles.headerIconButtonPressed : null,
                ]}
              >
                <Ionicons color={theme.colors.textPrimary} name="ellipsis-horizontal" size={22} />
              </Pressable>
            ) : null}
            {!detail ? <View style={styles.headerSpacer} /> : null}
          </View>
        </View>

        {isLoading && !detail ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : error && !detail ? (
          <Pressable onPress={() => void load()} style={styles.centered}>
            <Text style={styles.errorText} translate={false}>
              {error}
            </Text>
            <Text style={styles.retryText}>Tap to retry</Text>
          </Pressable>
        ) : detail ? (
          <>
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              style={styles.heroScroll}
            >
              <View style={styles.hero}>
                <LinearGradient
                  colors={
                    theme.mode === "dark"
                      ? [
                          "rgba(255, 111, 34, 0.28)",
                          "rgba(255, 255, 255, 0.08)",
                          "rgba(255, 255, 255, 0.03)",
                        ]
                      : [
                          "rgba(255, 111, 34, 0.18)",
                          "rgba(255, 255, 255, 0.92)",
                          "rgba(255, 255, 255, 0.78)",
                        ]
                  }
                  end={{ x: 1, y: 1 }}
                  start={{ x: 0, y: 0 }}
                  style={styles.heroCard}
                >
                  <View pointerEvents="none" style={styles.heroGlowLarge} />
                  <View pointerEvents="none" style={styles.heroGlowSmall} />
                  <View style={styles.heroTopRow}>
                    <View style={styles.heroIconTile}>
                      <Ionicons
                        color={theme.colors.primary}
                        name={publicChallengeIcon(detail.metric_type)}
                        size={24}
                      />
                    </View>
                    <View style={styles.heroEyebrowRow}>
                      <Text style={styles.heroEyebrow}>Weekly challenge</Text>
                      {detail.is_official ? (
                        <View style={styles.officialBadge}>
                          <Text style={styles.officialBadgeText}>FitFo</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                  <Text style={styles.heroTitle} translate={false}>
                    {detail.title}
                  </Text>
                  <Text style={styles.heroGoal} translate={false}>
                    {publicChallengeGoalLine(detail)}
                  </Text>
                  {detail.description ? (
                    <Text style={styles.heroDescription} translate={false}>
                      {detail.description}
                    </Text>
                  ) : null}
                  <View style={styles.heroMetaPill}>
                    <Ionicons
                      color={theme.colors.textSecondary}
                      name="people-outline"
                      size={14}
                    />
                    <Text style={styles.heroMeta} translate={false}>
                      {heroMetaLine(detail)}
                    </Text>
                  </View>

                  {detail.joined ? (
                    <View style={styles.progressSection}>
                      <View style={styles.progressCardHeader}>
                        <Text style={styles.progressCardLabel}>Your progress</Text>
                        {detail.my_rank != null ? (
                          <View style={styles.rankPill}>
                            <Ionicons
                              color={theme.colors.primary}
                              name="trophy"
                              size={12}
                            />
                            <Text style={styles.progressCardRank} translate={false}>
                              Rank #{detail.my_rank}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.progressCardValue} translate={false}>
                        {formatMetricValue(detail.my_value, detail.metric_type)}
                        {detail.target_value != null
                          ? ` / ${formatMetricValue(detail.target_value, detail.metric_type)}`
                          : ""}
                      </Text>
                      <View style={styles.progressTrack}>
                        <View
                          style={[
                            styles.progressFill,
                            { width: `${Math.round(publicChallengeProgress(detail) * 100)}%` },
                          ]}
                        />
                      </View>
                    </View>
                  ) : null}
                </LinearGradient>
              </View>

              {!detail.joined ? (
                <Pressable
                  disabled={busy}
                  onPress={() => void handleJoin()}
                  style={[styles.joinBigButton, busy ? styles.joinBigButtonDisabled : null]}
                >
                  {busy ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.joinBigButtonText}>Join challenge</Text>
                  )}
                </Pressable>
              ) : null}
            </ScrollView>

            <View style={styles.tabBar}>
              {(["leaderboard", "chat"] as const).map((key) => (
                <Pressable
                  key={key}
                  onPress={() => setTab(key)}
                  style={[styles.tabButton, tab === key ? styles.tabButtonActive : null]}
                >
                  <Text
                    style={[styles.tabButtonText, tab === key ? styles.tabButtonTextActive : null]}
                  >
                    {key === "leaderboard" ? "Leaderboard" : "Chat"}
                  </Text>
                </Pressable>
              ))}
            </View>

            {tab === "leaderboard" ? (
              <FlatList
                contentContainerStyle={[
                  styles.leaderList,
                  { paddingBottom: insets.bottom + 16 },
                ]}
                data={detail.leaderboard}
                keyExtractor={(row) => row.user.user_id}
                ListEmptyComponent={
                  <Text style={styles.emptyLine}>No one on the board yet.</Text>
                }
                renderItem={renderLeaderboardRow}
                showsVerticalScrollIndicator={false}
              />
            ) : (
              <KeyboardAvoidingView
                behavior={Platform.OS === "ios" ? "padding" : undefined}
                style={styles.chatRoot}
              >
                <FlatList
                  contentContainerStyle={[
                    styles.chatList,
                    detail.messages.length === 0 ? styles.chatListEmpty : null,
                  ]}
                  data={detail.messages}
                  keyExtractor={(m) => m.id}
                  ListEmptyComponent={
                    <Text style={styles.emptyLine}>No messages yet. Say hi to the group.</Text>
                  }
                  renderItem={renderMessage}
                  showsVerticalScrollIndicator={false}
                />
                {detail.joined ? (
                  <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
                    <TextInput
                      multiline
                      onChangeText={setDraft}
                      placeholder="Message the group…"
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.composerInput}
                      value={draft}
                    />
                    <Pressable
                      disabled={sending || !draft.trim()}
                      onPress={() => void handleSend()}
                      style={[
                        styles.composerSend,
                        sending || !draft.trim() ? styles.composerSendDisabled : null,
                      ]}
                    >
                      {sending ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Ionicons color="#FFFFFF" name="send" size={16} />
                      )}
                    </Pressable>
                  </View>
                ) : (
                  <Text
                    style={[styles.joinToChat, { paddingBottom: Math.max(insets.bottom, 16) }]}
                  >
                    Join the challenge to chat with everyone in it.
                  </Text>
                )}
              </KeyboardAvoidingView>
            )}
          </>
        ) : null}
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 6,
      gap: 8,
    },
    headerTitleRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    headerTitle: { color: theme.colors.textPrimary, fontFamily: F.bold, fontSize: 17 },
    headerSpacer: { width: 22 },
    headerIconButton: {
      width: 38,
      height: 38,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(255, 255, 255, 0.82)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(20, 32, 85, 0.08)",
    },
    headerIconButtonPressed: { opacity: 0.72, transform: [{ scale: 0.97 }] },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 40,
    },
    heroScroll: { flexGrow: 0 },
    hero: { paddingHorizontal: 16, paddingBottom: 14 },
    heroCard: {
      position: "relative",
      overflow: "hidden",
      borderRadius: 28,
      padding: 20,
      gap: 9,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(255, 111, 34, 0.18)",
    },
    heroGlowLarge: {
      position: "absolute",
      width: 190,
      height: 190,
      borderRadius: 999,
      right: -85,
      top: -105,
      backgroundColor: "rgba(255, 255, 255, 0.07)",
    },
    heroGlowSmall: {
      position: "absolute",
      width: 110,
      height: 110,
      borderRadius: 999,
      right: 10,
      bottom: -72,
      backgroundColor: "rgba(255, 111, 34, 0.08)",
    },
    heroTopRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 2,
    },
    heroIconTile: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.12)"
          : "rgba(255, 255, 255, 0.76)",
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.16)",
    },
    heroEyebrowRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    heroEyebrow: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    heroTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.black,
      fontSize: 28,
      lineHeight: 32,
      letterSpacing: -0.8,
    },
    heroDescription: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 21,
    },
    heroGoal: { color: theme.colors.primary, fontFamily: F.bold, fontSize: 15 },
    heroMetaPill: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(255, 255, 255, 0.68)",
    },
    heroMeta: { color: theme.colors.textMuted, fontFamily: F.medium, fontSize: 12 },
    officialBadge: {
      backgroundColor: `${theme.colors.primary}1F`,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
      alignSelf: "center",
    },
    officialBadgeText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 10,
      lineHeight: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    progressSection: {
      gap: 9,
      marginTop: 8,
      paddingTop: 16,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.16)"
          : "rgba(20, 32, 85, 0.10)",
    },
    progressCardHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    progressCardLabel: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    rankPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: `${theme.colors.primary}1F`,
    },
    progressCardRank: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    progressCardValue: {
      color: theme.colors.textPrimary,
      fontFamily: F.black,
      fontSize: 30,
      lineHeight: 34,
      letterSpacing: -0.7,
    },
    progressTrack: {
      height: 10,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.12)"
          : "rgba(20, 32, 85, 0.10)",
      overflow: "hidden",
      marginTop: 2,
    },
    progressFill: {
      height: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    progressFill: {
      height: 10,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    joinBigButton: {
      marginHorizontal: 16,
      marginBottom: 18,
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      paddingVertical: 15,
      alignItems: "center",
      justifyContent: "center",
    },
    joinBigButtonDisabled: { opacity: 0.6 },
    joinBigButtonText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 16 },
    tabBar: {
      flexDirection: "row",
      marginHorizontal: 16,
      marginBottom: 4,
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 12,
      padding: 3,
      gap: 3,
    },
    tabButton: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 9,
      alignItems: "center",
    },
    tabButtonActive: { backgroundColor: theme.colors.surface },
    tabButtonText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    tabButtonTextActive: { color: theme.colors.textPrimary },
    leaderList: { paddingHorizontal: 16, paddingTop: 8, gap: 4 },
    leaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: "transparent",
    },
    leaderRowMine: {
      backgroundColor: `${theme.colors.primary}14`,
      borderColor: `${theme.colors.primary}44`,
    },
    leaderRank: {
      width: 26,
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 13,
    },
    leaderAvatar: { width: 34, height: 34, borderRadius: 17 },
    leaderAvatarFallback: {
      backgroundColor: `${theme.colors.primary}22`,
      alignItems: "center",
      justifyContent: "center",
    },
    leaderAvatarInitial: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    leaderInfo: { flex: 1, gap: 1 },
    leaderName: { color: theme.colors.textPrimary, fontFamily: F.semiBold, fontSize: 14 },
    leaderSub: { color: theme.colors.textMuted, fontFamily: F.regular, fontSize: 11 },
    leaderValue: { color: theme.colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    emptyLine: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
      paddingHorizontal: 28,
    },
    chatRoot: { flex: 1 },
    chatList: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 12,
      gap: 10,
      flexGrow: 1,
    },
    chatListEmpty: {
      justifyContent: "center",
      paddingBottom: 40,
    },
    msgRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
    msgRowMine: { flexDirection: "row-reverse" },
    msgAvatar: { width: 28, height: 28, borderRadius: 14 },
    msgAvatarSpacer: { width: 28 },
    msgAvatarFallback: {
      backgroundColor: `${theme.colors.primary}22`,
      alignItems: "center",
      justifyContent: "center",
    },
    msgAvatarInitial: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 10,
    },
    msgBubbleCol: { maxWidth: "78%", gap: 3 },
    msgBubbleColMine: { alignItems: "flex-end" },
    msgAuthor: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
      marginLeft: 4,
    },
    msgBubble: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
    msgBubbleTheirs: {
      backgroundColor: theme.colors.surfaceMuted,
      borderBottomLeftRadius: 6,
    },
    msgBubbleMine: {
      backgroundColor: theme.colors.primary,
      borderBottomRightRadius: 6,
    },
    msgBody: {
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 20,
    },
    msgBodyMine: { color: "#000000" },
    msgTime: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 11,
      marginLeft: 4,
    },
    msgTimeMine: { marginLeft: 0, marginRight: 4 },
    joinToChat: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      textAlign: "center",
      paddingHorizontal: 24,
      paddingTop: 10,
    },
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    composerInput: {
      flex: 1,
      minHeight: 42,
      maxHeight: 120,
      borderRadius: 21,
      paddingHorizontal: 16,
      paddingTop: Platform.OS === "ios" ? 11 : 9,
      paddingBottom: Platform.OS === "ios" ? 11 : 9,
      fontFamily: F.regular,
      fontSize: 15,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surfaceMuted,
    },
    composerSend: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    composerSendDisabled: { opacity: 0.4 },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.regular,
      fontSize: 14,
      textAlign: "center",
    },
    retryText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12,
    },
  });
