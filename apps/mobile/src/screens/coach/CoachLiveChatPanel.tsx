import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../../components/LocalizedText";
import { prepareChatContent, stripObjectReplacementChars } from "../../lib/chatContent";
import { F } from "../../lib/fonts";
import {
  CoachApiError,
  getCoachLiveChat,
  getCoachLiveChatMutes,
  muteLiveChatParticipant,
  sendCoachLiveChat,
  unmuteLiveChatParticipant,
  type CoachLiveChatMessage,
  type CoachMuteDuration,
} from "../../lib/coachApi";
import { liveChatAuthorLabel } from "../../lib/liveChatDisplay";
import { getTheme, type ThemeMode } from "../../theme";
import { LinkifiedText } from "../../components/coachhub/LinkifiedText";

interface CoachLiveChatPanelProps {
  token: string;
  sessionId: string;
  themeMode: ThemeMode;
}

const REACTIONS = ["100", "Strong", "Lets go"];
const STICK_THRESHOLD_PX = 80;

const MUTE_OPTIONS: { label: string; duration: CoachMuteDuration }[] = [
  { label: "Mute for 1 hour", duration: "1h" },
  { label: "Mute for 24 hours", duration: "24h" },
  { label: "Mute for 7 days", duration: "7d" },
  { label: "Mute forever", duration: "forever" },
];

export function CoachLiveChatPanel({ token, sessionId, themeMode }: CoachLiveChatPanelProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const listRef = useRef<FlatList<CoachLiveChatMessage>>(null);
  /** Stay pinned to latest unless the coach scrolls up to read history. */
  const stickToBottomRef = useRef(true);

  const [messages, setMessages] = useState<CoachLiveChatMessage[]>([]);
  const [mutedUserIds, setMutedUserIds] = useState<Set<string>>(new Set());
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scrollToLatest = useCallback((animated = true) => {
    if (!stickToBottomRef.current) return;
    requestAnimationFrame(() => {
      listRef.current?.scrollToEnd({ animated });
    });
  }, []);

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const distanceFromBottom =
      contentSize.height - contentOffset.y - layoutMeasurement.height;
    stickToBottomRef.current = distanceFromBottom < STICK_THRESHOLD_PX;
  }, []);

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const payload = await getCoachLiveChat(token, sessionId);
      setMessages(payload.messages ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Chat unavailable.");
    } finally {
      if (!quiet) setLoading(false);
    }
  };

  const loadMutes = useCallback(async () => {
    try {
      const payload = await getCoachLiveChatMutes(token, sessionId);
      setMutedUserIds(new Set((payload.mutes ?? []).map((m) => m.user_id)));
    } catch {
      // Non-fatal: moderation state simply won't reflect until next poll.
    }
  }, [token, sessionId]);

  useEffect(() => {
    stickToBottomRef.current = true;
    let cancelled = false;
    const tick = async (quiet = false) => {
      if (cancelled) return;
      await load(quiet);
    };
    void tick(false);
    void loadMutes();
    const id = setInterval(() => void tick(true), 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [sessionId, token, loadMutes]);

  useEffect(() => {
    if (messages.length === 0) return;
    const id = setTimeout(() => scrollToLatest(true), 80);
    return () => clearTimeout(id);
  }, [messages.length, scrollToLatest]);

  const send = async (message: string, messageType: "message" | "reaction" = "message") => {
    const body = prepareChatContent(message);
    if (!body || sending) return;
    setSending(true);
    stickToBottomRef.current = true;
    try {
      const sent = await sendCoachLiveChat(token, sessionId, body, messageType);
      setMessages((prev) => [...prev, sent]);
      if (messageType === "message") setText("");
      setError(null);
      setTimeout(() => scrollToLatest(true), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send.");
    } finally {
      setSending(false);
    }
  };

  const applyMute = useCallback(
    (userId: string, name: string, duration: CoachMuteDuration) => {
      void (async () => {
        try {
          await muteLiveChatParticipant(token, sessionId, userId, duration);
          setMutedUserIds((prev) => new Set(prev).add(userId));
        } catch (err) {
          Alert.alert(
            `Couldn’t mute ${name}`,
            err instanceof CoachApiError ? err.message : "Try again.",
          );
        }
      })();
    },
    [token, sessionId],
  );

  const unmute = useCallback(
    (userId: string, name: string) => {
      void (async () => {
        try {
          await unmuteLiveChatParticipant(token, sessionId, userId);
          setMutedUserIds((prev) => {
            const next = new Set(prev);
            next.delete(userId);
            return next;
          });
        } catch (err) {
          Alert.alert(
            `Couldn’t unmute ${name}`,
            err instanceof CoachApiError ? err.message : "Try again.",
          );
        }
      })();
    },
    [token, sessionId],
  );

  const onMessageLongPress = useCallback(
    (item: CoachLiveChatMessage) => {
      const userId = item.user_id;
      if (item.sender_role === "coach" || !userId) return;
      const name = liveChatAuthorLabel(item) || "This person";
      if (mutedUserIds.has(userId)) {
        Alert.alert("Moderate", undefined, [
          { text: `Unmute ${name}`, onPress: () => unmute(userId, name) },
          { text: "Cancel", style: "cancel" },
        ]);
        return;
      }
      Alert.alert(`Mute ${name}`, "They can still watch and listen, but can’t post in chat.", [
        ...MUTE_OPTIONS.map((option) => ({
          text: option.label,
          onPress: () => applyMute(userId, name, option.duration),
        })),
        { text: "Cancel", style: "cancel" as const },
      ]);
    },
    [applyMute, unmute, mutedUserIds],
  );

  const renderMessage = (item: CoachLiveChatMessage) => {
    const isCoach = item.sender_role === "coach";
    const muted = Boolean(item.user_id && mutedUserIds.has(item.user_id));
    return (
      <Pressable
        onLongPress={() => onMessageLongPress(item)}
        delayLongPress={250}
        style={[s.messageRow, isCoach ? s.messageRowCoach : null]}
      >
        <View style={s.authorRow}>
          <Text style={[s.author, isCoach ? s.authorCoach : null]} numberOfLines={1}>
            {liveChatAuthorLabel(item)}
          </Text>
          {muted ? (
            <Ionicons name="volume-mute" size={12} color={theme.colors.textMuted} />
          ) : null}
        </View>
        <LinkifiedText style={s.message} linkStyle={s.messageLink}>
          {stripObjectReplacementChars(item.message)}
        </LinkifiedText>
      </Pressable>
    );
  };

  const empty = loading ? null : (
    <View style={s.empty}>
      <Ionicons name="chatbubble-ellipses-outline" size={24} color={theme.colors.textMuted} />
      <Text style={s.emptyText}>No messages yet</Text>
      <Text style={s.emptyHint}>Messages from viewers appear here.</Text>
    </View>
  );

  return (
    <View style={s.container}>
      <View style={s.header}>
        <View style={s.headerDot} />
        <Text style={s.title}>Live chat</Text>
        {loading ? <ActivityIndicator color={theme.colors.primary} size="small" /> : null}
      </View>

      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item.id}
        style={s.list}
        contentContainerStyle={[s.messages, messages.length === 0 ? s.messagesEmpty : null]}
        renderItem={({ item }) => renderMessage(item)}
        ListEmptyComponent={empty}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={16}
        onContentSizeChange={() => {
          if (messages.length > 0) scrollToLatest(false);
        }}
      />

      {error ? <Text style={s.error}>{error}</Text> : null}

      <View style={s.reactions}>
        {REACTIONS.map((reaction) => (
          <Pressable
            key={reaction}
            disabled={sending}
            onPress={() => void send(reaction, "reaction")}
            style={s.reactionButton}
          >
            <Text style={s.reactionText}>{reaction}</Text>
          </Pressable>
        ))}
      </View>

      <View style={s.composer}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Message live chat"
          placeholderTextColor={theme.colors.textMuted}
          returnKeyType="send"
          onSubmitEditing={() => void send(text)}
          style={s.input}
          editable={!sending}
        />
        <Pressable
          disabled={sending || !prepareChatContent(text)}
          onPress={() => void send(text)}
          style={[s.send, sending || !prepareChatContent(text) ? s.sendDisabled : null]}
        >
          {sending ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Ionicons name="send" size={17} color="#fff" />
          )}
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: {
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      marginTop: 16,
      minHeight: 320,
      overflow: "hidden",
    },
    list: { flexGrow: 0, height: 300 },
    authorRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    header: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      borderBottomWidth: 1,
      borderBottomColor: c.borderSoft,
    },
    headerDot: { width: 8, height: 8, borderRadius: 999, backgroundColor: c.error },
    title: { flex: 1, fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    messages: { padding: 12, gap: 10 },
    messagesEmpty: { flexGrow: 1, justifyContent: "center", minHeight: 160 },
    messageRow: {
      alignSelf: "flex-start",
      maxWidth: "88%",
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    messageRowCoach: {
      borderWidth: 1,
      borderColor: c.primary,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.10)",
    },
    author: { fontFamily: F.bold, fontSize: 11, color: c.textMuted, marginBottom: 3 },
    authorCoach: { color: c.primary },
    message: { fontFamily: F.regular, fontSize: 14, lineHeight: 19, color: c.textPrimary },
    messageLink: { color: c.primary, textDecorationLine: "underline" },
    empty: { alignItems: "center", gap: 6, paddingVertical: 12 },
    emptyText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    emptyHint: {
      fontFamily: F.regular,
      fontSize: 12,
      color: c.textSecondary,
      textAlign: "center",
      paddingHorizontal: 16,
    },
    error: { paddingHorizontal: 14, paddingBottom: 8, fontFamily: F.medium, fontSize: 12, color: c.error },
    reactions: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: c.borderSoft,
    },
    reactionButton: {
      minHeight: 32,
      justifyContent: "center",
      borderRadius: 999,
      paddingHorizontal: 12,
      backgroundColor: c.surfaceMuted,
    },
    reactionText: { fontFamily: F.bold, fontSize: 12, color: c.textSecondary },
    composer: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 },
    input: {
      flex: 1,
      minHeight: 44,
      borderRadius: 999,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 15,
      fontFamily: F.regular,
      fontSize: 14,
      color: c.textPrimary,
    },
    send: {
      width: 44,
      height: 44,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    sendDisabled: { opacity: 0.5 },
  });
}
