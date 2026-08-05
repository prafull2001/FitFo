import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { VideoView, useVideoPlayer } from "expo-video";

import { Text, TextInput } from "../../components/LocalizedText";
import { HiddenInputAccessory, hiddenInputAccessoryProps } from "../../components/HiddenInputAccessory";
import { prepareChatContent, stripObjectReplacementChars } from "../../lib/chatContent";
import { formatChatTimestamp } from "../../lib/chatTime";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  cancelPrivateCall,
  endCoachPrivateCall,
  getCoachPrivateCall,
  getClientThread,
  joinCoachPrivateCall,
  sendClientMessage,
  startPrivateCall,
  type CoachChatMessage,
  type CohortClient,
  type CoachSession,
} from "../../lib/coachApi";
import {
  PrivateCallOverlay,
  useCoachPrivateCall,
} from "../../components/calls/PrivateCallOverlay";

type Theme = ReturnType<typeof getTheme>;

const POLL_MS = 8000;
const threadCache = new Map<string, { current_user_id: string; messages: CoachChatMessage[] }>();
let threadCacheGeneration = 0;

export function clearCoachDirectThreadCache() {
  threadCacheGeneration += 1;
  threadCache.clear();
}

function cacheThread(
  key: string,
  thread: { current_user_id: string; messages: CoachChatMessage[] },
) {
  threadCache.delete(key);
  threadCache.set(key, thread);
  while (threadCache.size > 50) {
    const oldest = threadCache.keys().next().value;
    if (!oldest) break;
    threadCache.delete(oldest);
  }
}

interface CoachChatScreenProps {
  session: CoachSession;
  client: CohortClient;
  onBack: () => void;
  themeMode?: ThemeMode;
}

function CoachChatVideo({ uri, style }: { uri: string; style: object }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });
  return <VideoView player={player} style={style} nativeControls contentFit="cover" />;
}

/**
 * Coach ↔ client 1:1 thread (native). Reads/sends the direct thread via the
 * coach-authed `/clients/{id}/messages` endpoints. Mirrors the client-side
 * NativeCoachChatScreen, but from the coach's identity.
 */
export function CoachChatScreen({ session, client, onBack, themeMode = "dark" }: CoachChatScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const messageMutationVersionRef = useRef(0);
  const latestLoadRequestRef = useRef(0);

  const threadCacheKey = `${session.profile?.id ?? "current-coach"}:${client.id}`;
  const cachedThread = threadCache.get(threadCacheKey);

  const [messages, setMessages] = useState<CoachChatMessage[]>(
    () => cachedThread?.messages ?? [],
  );
  const [meId, setMeId] = useState(() => cachedThread?.current_user_id ?? "");
  const [loading, setLoading] = useState(() => !cachedThread);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const name = client.preferred_name || client.name || "Client";

  const privateCall = useCoachPrivateCall({
    token: session.token,
    clientId: client.id,
    peerLabel: name,
    startPrivateCall,
    getCall: getCoachPrivateCall,
    cancelCall: cancelPrivateCall,
    endCall: endCoachPrivateCall,
    joinCall: joinCoachPrivateCall,
  });

  const load = useCallback(
    async (initial: boolean) => {
      const hasCachedThread = threadCache.has(threadCacheKey);
      if (initial && !hasCachedThread) setLoading(true);
      const mutationVersion = messageMutationVersionRef.current;
      const requestId = ++latestLoadRequestRef.current;
      const cacheGeneration = threadCacheGeneration;
      try {
        const thread = await getClientThread(session.token, client.id);
        if (
          cacheGeneration !== threadCacheGeneration ||
          mutationVersion !== messageMutationVersionRef.current ||
          requestId !== latestLoadRequestRef.current
        ) {
          return;
        }
        setMeId(thread.current_user_id);
        setMessages(thread.messages);
        cacheThread(threadCacheKey, thread);
        setError(null);
      } catch (err) {
        if (initial) {
          setError(err instanceof CoachApiError ? err.message : "Couldn’t load this conversation.");
        }
      } finally {
        if (initial && !hasCachedThread) setLoading(false);
      }
    },
    [session.token, client.id, threadCacheKey],
  );

  useEffect(() => {
    void load(true);
    const timer = setInterval(() => void load(false), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!loading) {
      cacheThread(threadCacheKey, { current_user_id: meId, messages });
    }
  }, [loading, meId, messages, threadCacheKey]);

  useEffect(() => {
    const id = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(id);
  }, [messages.length]);

  const send = async () => {
    const text = prepareChatContent(draft);
    if (!text || sending) return;
    messageMutationVersionRef.current += 1;
    setSending(true);
    setDraft("");
    try {
      const message = await sendClientMessage(session.token, client.id, text);
      messageMutationVersionRef.current += 1;
      setMessages((prev) => [...prev, message]);
    } catch (err) {
      setDraft(text); // restore so the coach doesn't lose the message
      setError(err instanceof CoachApiError ? err.message : "Couldn’t send. Try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 0}
    >
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={onBack} hitSlop={8} style={styles.back}>
          <Ionicons color={theme.colors.textMuted} name="chevron-back" size={22} />
        </Pressable>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{name.trim().charAt(0).toUpperCase() || "?"}</Text>
        </View>
        <Text numberOfLines={1} style={styles.headerName}>
          {name}
        </Text>
        <Pressable
          hitSlop={8}
          onPress={() => void privateCall.start("video")}
          style={styles.callBtn}
        >
          <Ionicons color={theme.colors.primary} name="videocam-outline" size={22} />
        </Pressable>
      </View>

      <PrivateCallOverlay
        busy={privateCall.busy}
        call={privateCall.call}
        error={privateCall.error}
        join={privateCall.join}
        peerLabel={name}
        role="coach"
        themeMode={themeMode}
        onCancel={() => void privateCall.cancel()}
        onDismissTerminal={privateCall.clear}
        onEnd={() => void privateCall.end()}
      />

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : error && messages.length === 0 ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => void load(true)} style={styles.retry}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.thread}
          showsVerticalScrollIndicator={false}
        >
          {messages.length === 0 ? (
            <Text style={styles.emptyText}>No messages yet. Say hello 👋</Text>
          ) : (
            messages.map((m) => {
              const mine = m.author.id === meId;
              return (
                <View key={m.id} style={[styles.bubbleRow, mine ? styles.bubbleRowMine : null]}>
                  <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
                    {m.attachments.map((a) => {
                      const isVideo =
                        a.content_type.startsWith("video/") ||
                        /\.(mp4|mov|m4v)(\?|$)/i.test(a.url);
                      return a.content_type.startsWith("image/") ? (
                        <Image key={a.id} source={{ uri: a.url }} style={styles.attachment} />
                      ) : isVideo ? (
                        <CoachChatVideo key={a.id} uri={a.url} style={styles.attachmentVideo} />
                      ) : (
                        <Text key={a.id} style={[styles.msgText, mine ? styles.msgTextMine : null]}>
                          📎 {a.filename || "Attachment"}
                        </Text>
                      );
                    })}
                    {m.content ? (
                      <Text style={[styles.msgText, mine ? styles.msgTextMine : null]}>
                        {stripObjectReplacementChars(m.content)}
                      </Text>
                    ) : null}
                    <Text style={[styles.msgTime, mine ? styles.msgTimeMine : null]}>
                      {formatChatTimestamp(m.created_at)}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom + 16, 28) }]}>
        <TextInput
          {...hiddenInputAccessoryProps()}
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          multiline
          onChangeText={setDraft}
          placeholder="Message…"
          placeholderTextColor={theme.colors.textMuted}
          style={styles.input}
          value={draft}
        />
        <Pressable
          disabled={!prepareChatContent(draft) || sending}
          onPress={send}
          style={({ pressed }) => [
            styles.sendBtn,
            !prepareChatContent(draft) || sending ? styles.sendBtnDisabled : null,
            pressed ? styles.pressed : null,
          ]}
        >
          {sending ? (
            <ActivityIndicator color={theme.colors.background} size="small" />
          ) : (
            <Ionicons color={theme.colors.background} name="arrow-up" size={20} />
          )}
        </Pressable>
      </View>
      <HiddenInputAccessory />
    </KeyboardAvoidingView>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: {
      alignItems: "center",
      borderBottomColor: colors.borderSoft,
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingBottom: 10,
      paddingHorizontal: 12,
    },
    back: { padding: 2 },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 16,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    avatarText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    headerName: { color: colors.textPrimary, flex: 1, fontFamily: F.bold, fontSize: 17 },
    callBtn: { padding: 4 },
    centered: { alignItems: "center", flex: 1, gap: 14, justifyContent: "center" },
    thread: { gap: 8, padding: 14, paddingBottom: 20 },
    emptyText: { color: colors.textMuted, fontFamily: F.medium, fontSize: 14, textAlign: "center", marginTop: 40 },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 15, textAlign: "center" },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      paddingHorizontal: 18,
      paddingVertical: 10,
    },
    retryText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    bubbleRow: { alignItems: "flex-start", flexDirection: "row" },
    bubbleRowMine: { justifyContent: "flex-end" },
    bubble: {
      borderRadius: 16,
      gap: 4,
      maxWidth: "82%",
      paddingHorizontal: 13,
      paddingVertical: 9,
    },
    bubbleTheirs: { backgroundColor: colors.surface, borderColor: colors.borderSoft, borderWidth: 1 },
    bubbleMine: { backgroundColor: colors.primary },
    msgText: { color: colors.textPrimary, fontFamily: F.medium, fontSize: 15, lineHeight: 20 },
    msgTextMine: { color: colors.background },
    msgTime: { color: colors.textMuted, fontFamily: F.medium, fontSize: 10 },
    msgTimeMine: { color: colors.background, opacity: 0.8 },
    attachment: { borderRadius: 10, height: 180, width: 220 },
    attachmentVideo: { backgroundColor: "#111", borderRadius: 10, height: 220, width: 220 },
    composer: {
      alignItems: "flex-end",
      borderTopColor: colors.borderSoft,
      borderTopWidth: 1,
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 10,
    },
    input: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 20,
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.regular,
      fontSize: 15,
      maxHeight: 120,
      minHeight: 42,
      paddingHorizontal: 14,
      paddingTop: Platform.OS === "ios" ? 11 : 8,
    },
    sendBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 21,
      height: 42,
      justifyContent: "center",
      width: 42,
    },
    sendBtnDisabled: { opacity: 0.4 },
    pressed: { opacity: 0.85 },
  });
}
