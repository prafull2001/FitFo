import { useCallback, useEffect, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";
import * as ImagePicker from "expo-image-picker";

import { Text } from "../LocalizedText";
import {
  challengeModeLabel,
  challengeProgressFraction,
  challengeUserLabel,
  formatMetricValue,
} from "../../lib/challenges";
import {
  fetchChallengeDetail,
  postChallengeMessage,
  submitChallengeProof,
  voteOnChallengeProof,
} from "../../lib/api";
import { getTheme, type ThemeMode } from "../../theme";
import type {
  ChallengeDetail,
  ChallengeVerificationPost,
  ChallengeVoteValue,
} from "../../types";

interface ChallengeDashboardModalProps {
  visible: boolean;
  challengeId: string | null;
  accessToken: string | null;
  viewerUserId: string | null;
  themeMode?: ThemeMode;
  onDismiss: () => void;
}

function ProgressRing({
  fraction,
  theme,
  centerLabel,
  centerSub,
}: {
  fraction: number;
  theme: ReturnType<typeof getTheme>;
  centerLabel: string;
  centerSub: string;
}) {
  const size = 132;
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.max(0, Math.min(1, fraction)));
  const styles = createStyles(theme);
  return (
    <View style={styles.ringWrap}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={theme.colors.borderSoft}
          strokeWidth={stroke}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={theme.colors.primary}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={styles.ringCenter}>
        <Text style={styles.ringValue}>{centerLabel}</Text>
        <Text style={styles.ringSub}>{centerSub}</Text>
      </View>
    </View>
  );
}

export function ChallengeDashboardModal({
  visible,
  challengeId,
  accessToken,
  viewerUserId,
  themeMode = "dark",
  onDismiss,
}: ChallengeDashboardModalProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [detail, setDetail] = useState<ChallengeDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [messageText, setMessageText] = useState("");

  const load = useCallback(async () => {
    if (!accessToken || !challengeId) {
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      setDetail(await fetchChallengeDetail(accessToken, challengeId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load challenge.");
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, challengeId]);

  useEffect(() => {
    if (visible && challengeId) {
      void load();
    } else if (!visible) {
      setDetail(null);
      setMessageText("");
      setError(null);
    }
  }, [visible, challengeId, load]);

  const handleVote = async (postId: string, vote: ChallengeVoteValue) => {
    if (!accessToken || busy) {
      return;
    }
    setBusy(true);
    try {
      await voteOnChallengeProof(accessToken, postId, vote);
      await load();
    } catch (err) {
      Alert.alert("Vote failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async () => {
    if (!accessToken || !challengeId || !messageText.trim() || busy) {
      return;
    }
    setBusy(true);
    try {
      await postChallengeMessage(accessToken, challengeId, {
        body: messageText.trim(),
      });
      setMessageText("");
      await load();
    } catch (err) {
      Alert.alert("Message failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitProof = async () => {
    if (!accessToken || !challengeId || busy) {
      return;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission needed", "Allow photo/video access to submit proof.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      quality: 0.7,
    });
    if (result.canceled || result.assets.length === 0) {
      return;
    }
    const asset = result.assets[0];
    const mediaType = asset.type === "video" ? "video" : "photo";
    setBusy(true);
    try {
      await submitChallengeProof(
        accessToken,
        challengeId,
        { uri: asset.uri, mimeType: asset.mimeType },
        { mediaType, sourceType: "camera_roll_upload" },
      );
      await load();
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  const renderProof = (post: ChallengeVerificationPost) => {
    const mine = post.user_id === viewerUserId;
    const canVote = !mine && post.status === "pending_peer_vote";
    return (
      <View key={post.id} style={styles.proofCard}>
        <View style={styles.proofHeader}>
          <Text style={styles.proofUser}>{challengeUserLabel(post.user)}</Text>
          <Text
            style={[
              styles.proofStatus,
              post.status === "approved"
                ? styles.proofApproved
                : post.status === "rejected"
                  ? styles.proofRejected
                  : null,
            ]}
          >
            {post.status === "approved"
              ? "Approved"
              : post.status === "rejected"
                ? "Rejected"
                : "Pending vote"}
          </Text>
        </View>
        {post.media_type === "photo" ? (
          <Image source={{ uri: post.media_url }} style={styles.proofMedia} />
        ) : (
          <View style={[styles.proofMedia, styles.proofVideo]}>
            <Ionicons color="#FFFFFF" name="play-circle" size={40} />
          </View>
        )}
        {post.caption ? <Text style={styles.proofCaption}>{post.caption}</Text> : null}
        <View style={styles.voteRow}>
          <Text style={styles.voteTally}>
            {post.votes.approve} approve · {post.votes.reject} reject
          </Text>
          {canVote ? (
            <View style={styles.voteButtons}>
              <Pressable
                disabled={busy}
                onPress={() => void handleVote(post.id, "approve")}
                style={[
                  styles.voteBtn,
                  post.votes.my_vote === "approve" ? styles.voteBtnActive : null,
                ]}
              >
                <Ionicons color={theme.colors.primary} name="thumbs-up" size={16} />
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={() => void handleVote(post.id, "reject")}
                style={[
                  styles.voteBtn,
                  post.votes.my_vote === "reject" ? styles.voteBtnActive : null,
                ]}
              >
                <Ionicons color={theme.colors.error} name="thumbs-down" size={16} />
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const fraction = detail ? challengeProgressFraction(detail) : 0;
  const shownValue = detail
    ? detail.logic_mode === "collaborative_coop"
      ? detail.group_progress
      : detail.participants.reduce((b, p) => Math.max(b, p.current_value), 0)
    : 0;
  const accepted = detail
    ? detail.participants
        .filter((p) => p.invite_status === "accepted")
        .sort((a, b) => b.current_value - a.current_value)
    : [];

  return (
    <FitFoModal animationType="slide" onRequestClose={onDismiss} transparent visible={visible}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.header}>
            <Pressable accessibilityLabel="Close" hitSlop={10} onPress={onDismiss}>
              <Ionicons color={theme.colors.textPrimary} name="close" size={24} />
            </Pressable>
            <Text numberOfLines={1} style={styles.headerTitle}>
              {detail?.title ?? "Challenge"}
            </Text>
            <View style={{ width: 24 }} />
          </View>

          {isLoading && !detail ? (
            <View style={styles.centered}>
              <ActivityIndicator color={theme.colors.primary} />
            </View>
          ) : error ? (
            <Pressable onPress={() => void load()} style={styles.centered}>
              <Text style={styles.errorText} translate={false}>
                {error}
              </Text>
              <Text style={styles.retryText}>Tap to retry</Text>
            </Pressable>
          ) : detail ? (
            <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
              <View style={styles.hero}>
                <ProgressRing
                  fraction={fraction}
                  theme={theme}
                  centerLabel={`${Math.round(fraction * 100)}%`}
                  centerSub={challengeModeLabel(detail.logic_mode)}
                />
                <Text style={styles.heroValue}>
                  {formatMetricValue(shownValue, detail.metric_type)}
                  {detail.target_value != null
                    ? ` / ${formatMetricValue(detail.target_value, detail.metric_type)}`
                    : ""}
                </Text>
                {detail.status === "completed" ? (
                  <Text style={styles.heroDone}>
                    {detail.winner_user_id
                      ? detail.winner_user_id === viewerUserId
                        ? "🏆 You won!"
                        : "Completed"
                      : "Goal reached 🎉"}
                  </Text>
                ) : null}
              </View>

              <Text style={styles.sectionTitle}>Standings</Text>
              {accepted.map((p, idx) => (
                <View key={p.user_id} style={styles.standRow}>
                  <Text style={styles.standRank}>{idx + 1}</Text>
                  <Text style={styles.standName} numberOfLines={1}>
                    {p.user_id === viewerUserId ? "You" : challengeUserLabel(p.user)}
                  </Text>
                  <Text style={styles.standValue}>
                    {formatMetricValue(p.current_value, detail.metric_type)}
                  </Text>
                </View>
              ))}

              <View style={styles.proofHeaderRow}>
                <Text style={styles.sectionTitle}>Proof</Text>
                <Pressable
                  disabled={busy}
                  onPress={() => void handleSubmitProof()}
                  style={styles.proofAddBtn}
                >
                  <Ionicons color="#FFFFFF" name="camera" size={14} />
                  <Text style={styles.proofAddText}>Submit</Text>
                </Pressable>
              </View>
              {detail.verification_posts.length === 0 ? (
                <Text style={styles.emptyLine}>No proof submitted yet.</Text>
              ) : (
                detail.verification_posts.map(renderProof)
              )}

              <Text style={styles.sectionTitle}>Chat</Text>
              {detail.messages.filter((m) => !m.verification_post_id).length === 0 ? (
                <Text style={styles.emptyLine}>No messages yet. Talk some trash.</Text>
              ) : (
                detail.messages
                  .filter((m) => !m.verification_post_id)
                  .map((m) => (
                    <View key={m.id} style={styles.msgRow}>
                      <Text style={styles.msgUser}>
                        {m.user_id === viewerUserId ? "You" : challengeUserLabel(m.user)}
                      </Text>
                      <Text style={styles.msgBody}>{m.body}</Text>
                    </View>
                  ))
              )}

              <View style={styles.composer}>
                <TextInput
                  onChangeText={setMessageText}
                  placeholder="Message the group…"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.composerInput}
                  value={messageText}
                />
                <Pressable
                  disabled={busy || !messageText.trim()}
                  onPress={() => void handleSend()}
                  style={styles.composerSend}
                >
                  <Ionicons color="#FFFFFF" name="send" size={16} />
                </Pressable>
              </View>
            </ScrollView>
          ) : null}
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.6)" },
    sheet: {
      height: "92%",
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.background,
      paddingTop: 12,
      paddingHorizontal: 16,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingBottom: 8,
    },
    headerTitle: { color: theme.colors.textPrimary, fontSize: 17, fontWeight: "800", flex: 1, textAlign: "center" },
    centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 40 },
    content: { gap: 12, paddingBottom: 24 },
    hero: { alignItems: "center", gap: 8, paddingVertical: 12 },
    ringWrap: { width: 132, height: 132, alignItems: "center", justifyContent: "center" },
    ringCenter: { position: "absolute", alignItems: "center" },
    ringValue: { color: theme.colors.textPrimary, fontSize: 26, fontWeight: "800" },
    ringSub: { color: theme.colors.textMuted, fontSize: 11, fontWeight: "600", textTransform: "uppercase" },
    heroValue: { color: theme.colors.primary, fontSize: 16, fontWeight: "700" },
    heroDone: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: "700" },
    sectionTitle: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontWeight: "700",
      letterSpacing: 0.8,
      textTransform: "uppercase",
      marginTop: 6,
    },
    standRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    standRank: { color: theme.colors.textMuted, fontSize: 14, fontWeight: "800", width: 20 },
    standName: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: "600", flex: 1 },
    standValue: { color: theme.colors.primary, fontSize: 15, fontWeight: "700" },
    proofHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 6 },
    proofAddBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
    },
    proofAddText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
    proofCard: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      padding: 12,
      backgroundColor: theme.colors.surface,
      gap: 8,
    },
    proofHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    proofUser: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: "700" },
    proofStatus: { color: theme.colors.textMuted, fontSize: 12, fontWeight: "700", textTransform: "uppercase" },
    proofApproved: { color: theme.colors.primary },
    proofRejected: { color: theme.colors.error },
    proofMedia: { width: "100%", height: 200, borderRadius: 12, backgroundColor: theme.colors.borderSoft },
    proofVideo: { alignItems: "center", justifyContent: "center", backgroundColor: "#000000" },
    proofCaption: { color: theme.colors.textSecondary, fontSize: 13 },
    voteRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    voteTally: { color: theme.colors.textMuted, fontSize: 12 },
    voteButtons: { flexDirection: "row", gap: 8 },
    voteBtn: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    voteBtnActive: { borderColor: theme.colors.primary, backgroundColor: `${theme.colors.primary}14` },
    emptyLine: { color: theme.colors.textMuted, fontSize: 13, paddingVertical: 4 },
    msgRow: { gap: 2, paddingVertical: 4 },
    msgUser: { color: theme.colors.textSecondary, fontSize: 12, fontWeight: "700" },
    msgBody: { color: theme.colors.textPrimary, fontSize: 14 },
    composer: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
    composerInput: {
      flex: 1,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 10,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surface,
    },
    composerSend: {
      backgroundColor: theme.colors.primary,
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    errorText: { color: theme.colors.error, fontSize: 14, textAlign: "center" },
    retryText: { color: theme.colors.textSecondary, fontSize: 12, fontWeight: "600" },
  });
