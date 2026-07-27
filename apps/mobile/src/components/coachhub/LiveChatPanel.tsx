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
import { UsernameEditModal } from "../profile/UsernameEditModal";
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
  /** TikTok-style: transparent chrome that floats over a full-screen video. */
  overlay?: boolean;
  /** Viewer username — required before posting. */
  username?: string | null;
  /** Persist a new username, then chat can continue. */
  onSaveUsername?: (username: string) => Promise<void>;
  usernameChangedAt?: string | null;
}

const REACTIONS = ["100", "Strong", "Lets go"];
const STICK_THRESHOLD_PX = 80;
const SEND_COOLDOWN_MS = 10_000;

export function LiveChatPanel({
  accessToken,
  sessionId,
  themeMode,
  compact = false,
  isPublic = false,
  fill = false,
  overlay = false,
  username = null,
  onSaveUsername,
  usernameChangedAt = null,
}: LiveChatPanelProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const listRef = useRef<FlatList<CoachingLiveChatMessage>>(null);
  /** Stay pinned to latest unless the viewer scrolls up to read history. */
  const stickToBottomRef = useRef(true);
  const pendingSendRef = useRef<{
    message: string;
    messageType: "message" | "reaction";
  } | null>(null);
  const lastSentAtRef = useRef(0);

  const [messages, setMessages] = useState<CoachingLiveChatMessage[]>([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usernameModalOpen, setUsernameModalOpen] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const hasUsername = Boolean(username?.trim());
  const requiresUsername = Boolean(onSaveUsername) && !hasUsername;
  const onCooldown = cooldownSec > 0;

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

  useEffect(() => {
    const tick = () => {
      const remainingMs = lastSentAtRef.current + SEND_COOLDOWN_MS - Date.now();
      const next = remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
      setCooldownSec((prev) => {
        if (prev > 0 && next === 0) {
          setError((err) =>
            err === "Wait a few seconds before sending another message." ? null : err,
          );
        }
        return next;
      });
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, []);

  const deliver = useCallback(
    async (message: string, messageType: "message" | "reaction") => {
      setSending(true);
      stickToBottomRef.current = true;
      try {
        const sent = isPublic
          ? await sendPublicLiveChatMessage(
              accessToken,
              sessionId,
              message,
              messageType,
            )
          : await sendLiveChatMessage(accessToken, sessionId, message, messageType);
        lastSentAtRef.current = Date.now();
        setCooldownSec(Math.ceil(SEND_COOLDOWN_MS / 1000));
        setMessages((prev) => [...prev, sent]);
        if (messageType === "message") setText("");
        setError(null);
        setTimeout(() => scrollToLatest(true), 80);
      } catch (err) {
        if (err instanceof Error && /\bmuted\b/i.test(err.message)) {
          setError("You’ve been muted by the coach and can’t post in this chat.");
        } else if (
          err instanceof Error &&
          (/wait a few seconds/i.test(err.message) || /\b429\b/.test(err.message))
        ) {
          lastSentAtRef.current = Date.now();
          setCooldownSec(Math.ceil(SEND_COOLDOWN_MS / 1000));
          setError("Wait a few seconds before sending another message.");
        } else {
          setError(err instanceof Error ? err.message : "Could not send.");
        }
      } finally {
        setSending(false);
      }
    },
    [accessToken, isPublic, scrollToLatest, sessionId],
  );

  const send = async (message: string, messageType: "message" | "reaction" = "message") => {
    const body = prepareChatContent(message);
    if (!body || sending) return;
    if (requiresUsername) {
      pendingSendRef.current = { message: body, messageType };
      setUsernameModalOpen(true);
      return;
    }
    const remainingMs = lastSentAtRef.current + SEND_COOLDOWN_MS - Date.now();
    if (remainingMs > 0) {
      setCooldownSec(Math.ceil(remainingMs / 1000));
      setError("Wait a few seconds before sending another message.");
      return;
    }
    await deliver(body, messageType);
  };

  const handleUsernameSaved = async (nextUsername: string) => {
    if (!onSaveUsername) return;
    await onSaveUsername(nextUsername);
    const pending = pendingSendRef.current;
    pendingSendRef.current = null;
    // Send after username save; don't throw chat errors back as username failures.
    if (pending) {
      void deliver(pending.message, pending.messageType);
    }
  };

  const renderMessage = (item: CoachingLiveChatMessage) => {
    const isCoach = item.sender_role === "coach";
    return (
      <View
        style={[
          s.messageRow,
          overlay ? s.messageRowOverlay : null,
          isCoach ? s.messageRowCoach : null,
        ]}
      >
        <Text
          style={[
            s.author,
            overlay ? s.authorOverlay : null,
            isCoach ? s.authorCoach : null,
          ]}
          numberOfLines={1}
        >
          {liveChatAuthorLabel(item)}
        </Text>
        <LinkifiedText
          style={[s.message, overlay ? s.messageOverlay : null]}
          linkStyle={s.messageLink}
        >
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
        overlay ? s.containerOverlay : null,
      ]}
    >
      <View style={[s.header, overlay ? s.headerOverlay : null]}>
        <View style={s.headerDot} />
        <Text style={[s.title, overlay ? s.titleOverlay : null]}>Live chat</Text>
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

      <View style={[s.reactions, overlay ? s.reactionsOverlay : null]}>
        {REACTIONS.map((reaction) => (
          <Pressable
            key={reaction}
            disabled={sending || onCooldown}
            onPress={() => void send(reaction, "reaction")}
            style={[
              s.reactionButton,
              overlay ? s.reactionButtonOverlay : null,
              onCooldown ? s.reactionDisabled : null,
            ]}
          >
            <Text style={[s.reactionText, overlay ? s.reactionTextOverlay : null]}>
              {reaction}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={s.composer}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={
            requiresUsername
              ? "Add a username to chat"
              : onCooldown
                ? `Wait ${cooldownSec}s…`
                : "Message live chat"
          }
          placeholderTextColor={
            overlay ? "rgba(255,255,255,0.6)" : theme.colors.textMuted
          }
          returnKeyType="send"
          onSubmitEditing={() => void send(text)}
          style={[s.input, overlay ? s.inputOverlay : null]}
          editable={!sending}
        />
        <Pressable
          disabled={sending || onCooldown || !prepareChatContent(text)}
          onPress={() => void send(text)}
          style={[
            s.send,
            sending || onCooldown || !prepareChatContent(text) ? s.sendDisabled : null,
          ]}
        >
          {sending ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : onCooldown ? (
            <Text style={s.cooldownText}>{cooldownSec}</Text>
          ) : (
            <Ionicons name="send" size={17} color="#fff" />
          )}
        </Pressable>
      </View>

      {onSaveUsername ? (
        <UsernameEditModal
          caption="Pick a username so people know who’s chatting."
          currentUsername={username}
          onClose={() => {
            pendingSendRef.current = null;
            setUsernameModalOpen(false);
          }}
          onSave={handleUsernameSaved}
          themeMode={themeMode}
          usernameChangedAt={usernameChangedAt}
          visible={usernameModalOpen}
        />
      ) : null}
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
    // TikTok-style overlay: the chat chrome disappears and floats over video.
    containerOverlay: {
      borderWidth: 0,
      borderColor: "transparent",
      backgroundColor: "transparent",
      overflow: "visible",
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
    headerOverlay: {
      borderBottomWidth: 0,
      borderBottomColor: "transparent",
      paddingHorizontal: 4,
    },
    headerDot: { width: 8, height: 8, borderRadius: 999, backgroundColor: c.error },
    title: { flex: 1, fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    titleOverlay: {
      color: "#fff",
      textShadowColor: "rgba(0,0,0,0.6)",
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 4,
    },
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
    // Over video: dark translucent pill so any message stays legible.
    messageRowOverlay: {
      backgroundColor: "rgba(0,0,0,0.42)",
    },
    author: { fontFamily: F.bold, fontSize: 11, color: c.textMuted, marginBottom: 3 },
    authorOverlay: { color: "rgba(255,255,255,0.82)" },
    authorCoach: { color: c.primary },
    message: { fontFamily: F.regular, fontSize: 14, lineHeight: 19, color: c.textPrimary },
    messageOverlay: { color: "#fff" },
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
    reactionsOverlay: {
      borderTopWidth: 0,
      borderTopColor: "transparent",
      paddingHorizontal: 4,
    },
    reactionButton: {
      minHeight: 32,
      justifyContent: "center",
      borderRadius: 999,
      paddingHorizontal: 12,
      backgroundColor: c.surfaceMuted,
    },
    reactionButtonOverlay: {
      backgroundColor: "rgba(0,0,0,0.42)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.18)",
    },
    reactionDisabled: { opacity: 0.45 },
    reactionText: { fontFamily: F.bold, fontSize: 12, color: c.textSecondary },
    reactionTextOverlay: { color: "#fff" },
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
    inputOverlay: {
      backgroundColor: "rgba(0,0,0,0.42)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.2)",
      color: "#fff",
    },
    cooldownText: { fontFamily: F.bold, fontSize: 13, color: "#fff" },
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
