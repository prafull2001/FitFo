import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../LocalizedText";
import { prepareChatContent, stripObjectReplacementChars } from "../../lib/chatContent";
import { F } from "../../lib/fonts";
import {
  getLiveChatMessages,
  getPublicLiveChatMessages,
  sendLiveChatMessage,
  sendPublicLiveChatMessage,
  type CoachingLiveChatMessage,
} from "../../lib/api";
import { liveChatAuthorLabel } from "../../lib/liveChatDisplay";
import { getTheme, type ThemeMode } from "../../theme";
import { LinkifiedText } from "./LinkifiedText";

interface LiveChatPanelProps {
  accessToken: string;
  sessionId: string;
  themeMode: ThemeMode;
  compact?: boolean;
  /** Use the public (no-entitlement) chat endpoints for a free public live. */
  isPublic?: boolean;
  /** Fill remaining vertical space (viewer layout). */
  fill?: boolean;
}

const REACTIONS = ["100", "Strong", "Lets go"];
const STICK_THRESHOLD_PX = 80;

export function LiveChatPanel({
  accessToken,
  sessionId,
  themeMode,
  compact = false,
  isPublic = false,
  fill = false,
}: LiveChatPanelProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const listRef = useRef<FlatList<CoachingLiveChatMessage>>(null);
  /** Stay pinned to latest unless the viewer scrolls up to read history. */
  const stickToBottomRef = useRef(true);

  const [messages, setMessages] = useState<CoachingLiveChatMessage[]>([]);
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
      const next = isPublic
        ? await getPublicLiveChatMessages(accessToken, sessionId)
        : await getLiveChatMessages(accessToken, sessionId);
      setMessages(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Chat unavailable.");
    } finally {
      if (!quiet) setLoading(false);
    }
  };

  useEffect(() => {
    stickToBottomRef.current = true;
    let cancelled = false;
    const tick = async (quiet = false) => {
      if (cancelled) return;
      await load(quiet);
    };
    void tick(false);
    const pollMs = compact ? 5000 : 3000;
    const id = setInterval(() => void tick(true), pollMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [accessToken, sessionId, isPublic, compact]);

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
      const sent = isPublic
        ? await sendPublicLiveChatMessage(accessToken, sessionId, body, messageType)
        : await sendLiveChatMessage(accessToken, sessionId, body, messageType);
      setMessages((prev) => [...prev, sent]);
      if (messageType === "message") setText("");
      setError(null);
      setTimeout(() => scrollToLatest(true), 80);
    } catch (err) {
      if (err instanceof Error && /\bmuted\b/i.test(err.message)) {
        setError("You’ve been muted by the coach and can’t post in this chat.");
      } else {
        setError(err instanceof Error ? err.message : "Could not send.");
      }
    } finally {
      setSending(false);
    }
  };

  const renderMessage = (item: CoachingLiveChatMessage) => {
    const isCoach = item.sender_role === "coach";
    return (
      <View style={[s.messageRow, isCoach ? s.messageRowCoach : null]}>
        <Text style={[s.author, isCoach ? s.authorCoach : null]} numberOfLines={1}>
          {liveChatAuthorLabel(item)}
        </Text>
        <LinkifiedText style={s.message} linkStyle={s.messageLink}>
          {stripObjectReplacementChars(item.message)}
        </LinkifiedText>
      </View>
    );
  };

  const empty = loading ? null : (
    <View style={s.empty}>
      <Ionicons name="chatbubble-ellipses-outline" size={24} color={theme.colors.textMuted} />
      <Text style={s.emptyText}>No messages yet</Text>
    </View>
  );

  return (
    <View
      style={[
        s.container,
        compact ? s.containerCompact : null,
        fill ? s.containerFill : null,
      ]}
    >
      <View style={s.header}>
        <View style={s.headerDot} />
        <Text style={s.title}>Live chat</Text>
        {loading ? <ActivityIndicator color={theme.colors.primary} size="small" /> : null}
      </View>

      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item.id}
        style={fill ? s.list : s.listFixed}
        contentContainerStyle={[
          s.messages,
          messages.length === 0 ? s.messagesEmpty : null,
        ]}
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
          systemFont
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
      minHeight: 300,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      overflow: "hidden",
    },
    containerCompact: { minHeight: 0 },
    containerFill: {
      flex: 1,
      minHeight: 0,
    },
    header: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      borderBottomWidth: 1,
      borderBottomColor: c.borderSoft,
    },
    headerDot: { width: 8, height: 8, borderRadius: 999, backgroundColor: c.error },
    title: { flex: 1, fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    list: { flex: 1, minHeight: 0 },
    listFixed: { maxHeight: 280, minHeight: 150 },
    messages: { padding: 12, gap: 10, flexGrow: 1 },
    messagesEmpty: { justifyContent: "center" },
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
    empty: { alignItems: "center", gap: 8 },
    emptyText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    error: {
      paddingHorizontal: 14,
      paddingBottom: 8,
      fontFamily: F.medium,
      fontSize: 12,
      color: c.error,
    },
    reactions: {
      flexDirection: "row",
      flexWrap: "wrap",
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
