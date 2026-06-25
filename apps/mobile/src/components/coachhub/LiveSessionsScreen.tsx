import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { formatLiveTime } from "../../lib/coachHub";
import {
  askLiveQuestion,
  getCoachLiveSessions,
  type CoachingLiveSession,
} from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";
import { LiveStreamViewerScreen } from "./LiveStreamViewerScreen";

interface LiveSessionsScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
}

export function LiveSessionsScreen({
  accessToken,
  coachId,
  coachName,
  themeMode,
  onBack,
}: LiveSessionsScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);

  const [sessions, setSessions] = useState<CoachingLiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [questionFor, setQuestionFor] = useState<string | null>(null);
  const [questionText, setQuestionText] = useState("");
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<Record<string, boolean>>({});
  const [viewerSession, setViewerSession] = useState<CoachingLiveSession | null>(null);

  const load = () => {
    setLoading(true);
    getCoachLiveSessions(accessToken, coachId)
      .then(setSessions)
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : "Couldn't load lives."),
      )
      .finally(() => setLoading(false));
  };

  useEffect(load, [accessToken, coachId]);

  if (viewerSession) {
    return (
      <LiveStreamViewerScreen
        accessToken={accessToken}
        session={viewerSession}
        coachName={coachName}
        themeMode={themeMode}
        onBack={() => setViewerSession(null)}
      />
    );
  }

  const submitQuestion = async (sessionId: string) => {
    const text = questionText.trim();
    if (!text || asking) return;
    setAsking(true);
    try {
      await askLiveQuestion(accessToken, sessionId, text);
      setAsked((prev) => ({ ...prev, [sessionId]: true }));
      setQuestionText("");
      setQuestionFor(null);
    } catch {
      // surfaced inline below via asked flag staying false
    } finally {
      setAsking(false);
    }
  };

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title="Live Coaching Calls" onBack={onBack} />
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={s.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : error ? (
          <View style={s.empty}>
            <Text style={s.emptyBody}>{error}</Text>
            <Pressable onPress={load} style={s.ghostBtn}>
              <Text style={s.ghostText}>Retry</Text>
            </Pressable>
          </View>
        ) : sessions.length === 0 ? (
          <View style={s.empty}>
            <Ionicons name="videocam-outline" size={34} color={theme.colors.textMuted} />
            <Text style={s.emptyTitle}>No lives scheduled yet</Text>
            <Text style={s.emptyBody}>
              When {coachName} schedules a live call, you&apos;ll see it here and can join, chat, and
              ask questions.
            </Text>
          </View>
        ) : (
          sessions.map((session) => {
            const isLive = session.status === "live";
            const isReplay = session.status === "replay";
            const when = formatLiveTime(session.scheduled_start_at);
            return (
              <View key={session.id} style={[s.card, isLive ? s.cardLive : null]}>
                <View style={s.cardHead}>
                  <Text style={[s.cardTitle, isLive ? s.cardTitleLive : null]} numberOfLines={2}>
                    {session.title ?? "Live coaching call"}
                  </Text>
                  <View style={[s.pill, isLive ? s.pillLive : null]}>
                    <Text style={[s.pillText, isLive ? s.pillTextLive : null]}>
                      {isLive ? "LIVE NOW" : isReplay ? "REPLAY" : when ?? "Scheduled"}
                    </Text>
                  </View>
                </View>
                {session.description ? (
                  <Text style={s.cardBody} numberOfLines={3}>
                    {session.description}
                  </Text>
                ) : null}

                <View style={s.actions}>
                  {isLive && session.provider_channel_id ? (
                    <Pressable
                      style={s.joinBtn}
                      onPress={() => setViewerSession(session)}
                    >
                      <Text style={s.joinText}>Join live</Text>
                    </Pressable>
                  ) : isLive && session.join_url ? (
                    <Pressable
                      style={s.joinBtn}
                      onPress={() => void Linking.openURL(session.join_url as string)}
                    >
                      <Text style={s.joinText}>Join live →</Text>
                    </Pressable>
                  ) : isReplay && session.replay_url ? (
                    <Pressable
                      style={s.joinBtn}
                      onPress={() => void Linking.openURL(session.replay_url as string)}
                    >
                      <Text style={s.joinText}>Watch replay</Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    style={s.askBtn}
                    onPress={() => setQuestionFor((cur) => (cur === session.id ? null : session.id))}
                  >
                    <Text style={s.askText}>
                      {asked[session.id] ? "Question sent ✓" : "Ask a question"}
                    </Text>
                  </Pressable>
                </View>

                {questionFor === session.id ? (
                  <View style={s.questionBox}>
                    <TextInput
                      value={questionText}
                      onChangeText={setQuestionText}
                      placeholder={`Ask ${coachName} a question…`}
                      placeholderTextColor={theme.colors.textMuted}
                      multiline
                      style={s.questionInput}
                    />
                    <Pressable
                      disabled={asking || !questionText.trim()}
                      onPress={() => void submitQuestion(session.id)}
                      style={[
                        s.questionSend,
                        asking || !questionText.trim() ? s.questionSendDisabled : null,
                      ]}
                    >
                      {asking ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <Ionicons name="arrow-up" size={18} color="#fff" />
                      )}
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: { padding: 20, paddingBottom: 60, gap: 14 },
    center: { paddingVertical: 60, alignItems: "center" },
    empty: { alignItems: "center", gap: 10, paddingVertical: 50, paddingHorizontal: 24 },
    emptyTitle: { fontFamily: F.display, fontSize: 18, color: c.textPrimary },
    emptyBody: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary, textAlign: "center" },
    ghostBtn: { marginTop: 8, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 999, borderWidth: 1, borderColor: c.border },
    ghostText: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    card: {
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 18,
      gap: 10,
    },
    cardLive: { borderColor: c.primary, ...theme.shadows.primary },
    cardHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
    cardTitle: { flex: 1, fontFamily: F.display, fontSize: 18, color: c.textPrimary },
    cardTitleLive: { color: c.textPrimary },
    cardBody: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary },
    pill: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, backgroundColor: c.surfaceMuted },
    pillLive: { backgroundColor: c.primary },
    pillText: { fontFamily: F.bold, fontSize: 11, letterSpacing: 0.4, color: c.textSecondary },
    pillTextLive: { color: "#fff" },
    actions: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 2 },
    joinBtn: { backgroundColor: c.primary, paddingVertical: 11, paddingHorizontal: 18, borderRadius: 999 },
    joinText: { fontFamily: F.bold, fontSize: 14, color: mode === "dark" ? "#1a1208" : "#fff" },
    askBtn: { paddingVertical: 11, paddingHorizontal: 6 },
    askText: { fontFamily: F.semiBold, fontSize: 14, color: c.primary },
    questionBox: { flexDirection: "row", alignItems: "flex-end", gap: 10, marginTop: 4 },
    questionInput: {
      flex: 1,
      minHeight: 44,
      maxHeight: 120,
      backgroundColor: c.surfaceMuted,
      borderRadius: theme.radii.medium,
      paddingHorizontal: 14,
      paddingVertical: 10,
      fontFamily: F.regular,
      fontSize: 15,
      color: c.textPrimary,
      textAlignVertical: "top",
    },
    questionSend: {
      width: 44,
      height: 44,
      borderRadius: 999,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    questionSendDisabled: { opacity: 0.5 },
  });
}
