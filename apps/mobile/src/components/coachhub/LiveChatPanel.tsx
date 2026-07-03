import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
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

interface LiveChatPanelProps {
  accessToken: string;
  sessionId: string;
  themeMode: ThemeMode;
  compact?: boolean;
  /** Use the public (no-entitlement) chat endpoints for a free public live. */
  isPublic?: boolean;
}

const REACTIONS = ["100", "Strong", "Lets go"];

export function LiveChatPanel({
  accessToken,
  sessionId,
  themeMode,
  compact = false,
  isPublic = false,
}: LiveChatPanelProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const listRef = useRef<FlatList<CoachingLiveChatMessage>>(null);

  const [messages, setMessages] = useState<CoachingLiveChatMessage[]>([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    if (compact) return;
    const id = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(id);
  }, [compact, messages.length]);

  const send = async (message: string, messageType: "message" | "reaction" = "message") => {
    const body = message.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const sent = isPublic
        ? await sendPublicLiveChatMessage(accessToken, sessionId, body, messageType)
        : await sendLiveChatMessage(accessToken, sessionId, body, messageType);
      setMessages((prev) => [...prev, sent]);
      if (messageType === "message") setText("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send.");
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
        <Text style={s.message}>{item.message}</Text>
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
    <View style={[s.container, compact ? s.containerCompact : null]}>
      <View style={s.header}>
        <View style={s.headerDot} />
        <Text style={s.title}>Live chat</Text>
        {loading ? <ActivityIndicator color={theme.colors.primary} size="small" /> : null}
      </View>

      {compact ? (
        <View
          style={[
            s.messages,
            s.messagesCompact,
            messages.length === 0 ? s.messagesEmpty : null,
          ]}
        >
          {messages.length === 0 ? empty : messages.map((item) => (
            <View key={item.id}>{renderMessage(item)}</View>
          ))}
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[s.messages, messages.length === 0 ? s.messagesEmpty : null]}
          renderItem={({ item }) => renderMessage(item)}
          ListEmptyComponent={empty}
        />
      )}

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
          disabled={sending || !text.trim()}
          onPress={() => void send(text)}
          style={[s.send, sending || !text.trim() ? s.sendDisabled : null]}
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
    containerCompact: { minHeight: 260 },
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
    messagesCompact: { minHeight: 150 },
    messagesEmpty: { flexGrow: 1, justifyContent: "center" },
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
    empty: { alignItems: "center", gap: 8 },
    emptyText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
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
