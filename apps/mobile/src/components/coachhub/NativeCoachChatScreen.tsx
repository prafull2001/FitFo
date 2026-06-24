import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  getCoachingChatMessages,
  sendCoachingChatMessage,
  type CoachingChatKind,
  type CoachingChatMessage,
} from "../../lib/api";
import { getTheme, type ThemeMode } from "../../theme";
import { HubScreenHeader } from "./HubScreenHeader";

interface NativeCoachChatScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  kind: CoachingChatKind;
  themeMode: ThemeMode;
  onBack: () => void;
}

function formatTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function NativeCoachChatScreen({
  accessToken,
  coachId,
  coachName,
  kind,
  themeMode,
  onBack,
}: NativeCoachChatScreenProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const s = createStyles(themeMode, insets.bottom);
  const scrollRef = useRef<ScrollView>(null);
  const [messages, setMessages] = useState<CoachingChatMessage[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = kind === "community" ? `${coachName}'s Community` : `Message ${coachName}`;
  const subtitle = kind === "community" ? "Coaching members" : "Private with your coach";

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const load = useCallback(
    async (background = false) => {
      if (background) setRefreshing(true);
      else setLoading(true);
      try {
        const result = await getCoachingChatMessages(accessToken, coachId, kind);
        setMessages(result.messages);
        setCurrentUserId(result.current_user_id);
        setError(null);
        if (!background) scrollToBottom();
      } catch (cause: unknown) {
        setError(cause instanceof Error ? cause.message : "Couldn’t load messages.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [accessToken, coachId, kind, scrollToBottom],
  );

  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(true), 8_000);
    return () => clearInterval(interval);
  }, [load]);

  const send = useCallback(async () => {
    const content = draft.trim();
    if (!content || sending) return;

    setSending(true);
    try {
      const result = await sendCoachingChatMessage(accessToken, coachId, kind, content);
      setMessages((current) => [...current, result.message]);
      setDraft("");
      setError(null);
      scrollToBottom();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Couldn’t send that message.");
    } finally {
      setSending(false);
    }
  }, [accessToken, coachId, draft, kind, scrollToBottom, sending]);

  const body = useMemo(() => {
    if (loading) {
      return (
        <View style={s.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      );
    }
    if (error && messages.length === 0) {
      return (
        <View style={s.center}>
          <Ionicons name="chatbubble-ellipses-outline" size={30} color={theme.colors.textMuted} />
          <Text style={s.errorText}>{error}</Text>
          <Pressable style={s.retryButton} onPress={() => void load()}>
            <Text style={s.retryText}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={messages.length ? s.messages : s.emptyMessages}
        onContentSizeChange={scrollToBottom}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {messages.length === 0 ? (
          <View style={s.emptyState}>
            <View style={s.emptyIcon}>
              <Ionicons name={kind === "community" ? "people-outline" : "chatbubble-outline"} size={24} color={theme.colors.primary} />
            </View>
            <Text style={s.emptyTitle}>Start the conversation</Text>
            <Text style={s.emptyCopy}>
              {kind === "community"
                ? "Ask a question, share a win, or introduce yourself to the group."
                : `Send ${coachName} a message whenever you need support.`}
            </Text>
          </View>
        ) : (
          messages.map((message) => {
            const mine = message.author.id === currentUserId;
            return (
              <View key={message.id} style={[s.messageRow, mine ? s.messageRowMine : null]}>
                {!mine ? (
                  <View style={s.avatar}>
                    <Text style={s.avatarText}>{message.author.name.slice(0, 1).toUpperCase()}</Text>
                  </View>
                ) : null}
                <View style={[s.messageColumn, mine ? s.messageColumnMine : null]}>
                  {!mine && kind === "community" ? <Text style={s.author}>{message.author.name}</Text> : null}
                  <View style={[s.bubble, mine ? s.bubbleMine : s.bubbleOther]}>
                    <Text style={[s.messageText, mine ? s.messageTextMine : null]}>{message.content}</Text>
                  </View>
                  <Text style={[s.timestamp, mine ? s.timestampMine : null]}>{formatTime(message.created_at)}</Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    );
  }, [coachName, currentUserId, error, kind, load, loading, messages, s, scrollToBottom, theme.colors]);

  return (
    <KeyboardAvoidingView
      style={s.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={0}
    >
      <HubScreenHeader
        themeMode={themeMode}
        title={title}
        onBack={onBack}
        rightAction={{ icon: "refresh", onPress: () => void load(true) }}
      />
      <View style={s.subheader}>
        <View style={s.onlineDot} />
        <Text style={s.subheaderText}>{refreshing ? "Updating…" : subtitle}</Text>
      </View>
      {body}
      {error && messages.length > 0 ? <Text style={s.inlineError}>{error}</Text> : null}
      <View style={s.composerShell}>
        <View style={s.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Write a message…"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
            multiline
            maxLength={5000}
            editable={!sending}
            onSubmitEditing={() => void send()}
            blurOnSubmit={false}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send message"
            disabled={!draft.trim() || sending}
            onPress={() => void send()}
            style={[s.sendButton, !draft.trim() || sending ? s.sendButtonDisabled : null]}
          >
            {sending ? (
              <ActivityIndicator size="small" color={theme.colors.primarySoftText} />
            ) : (
              <Ionicons name="arrow-up" size={18} color={theme.colors.primarySoftText} />
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function createStyles(mode: ThemeMode, bottomInset: number) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    subheader: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingBottom: 12 },
    onlineDot: { width: 6, height: 6, borderRadius: 999, backgroundColor: c.success },
    subheaderText: { fontFamily: F.medium, fontSize: 12, color: c.textSecondary },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 },
    errorText: { fontFamily: F.regular, fontSize: 14, color: c.textSecondary, textAlign: "center", lineHeight: 20 },
    retryButton: { borderWidth: 1, borderColor: c.borderSoft, borderRadius: 999, paddingVertical: 9, paddingHorizontal: 16 },
    retryText: { fontFamily: F.semiBold, fontSize: 13, color: c.textPrimary },
    messages: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 20, gap: 14 },
    emptyMessages: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 28 },
    emptyState: { alignItems: "center", maxWidth: 290 },
    emptyIcon: { width: 52, height: 52, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceMuted, marginBottom: 14 },
    emptyTitle: { fontFamily: F.display, fontSize: 21, color: c.textPrimary, marginBottom: 7 },
    emptyCopy: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary, textAlign: "center" },
    messageRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, maxWidth: "88%" },
    messageRowMine: { alignSelf: "flex-end" },
    avatar: { width: 30, height: 30, borderRadius: 12, backgroundColor: c.surfaceStrong, alignItems: "center", justifyContent: "center", marginBottom: 17 },
    avatarText: { fontFamily: F.bold, fontSize: 12, color: c.textSecondary },
    messageColumn: { alignItems: "flex-start", flexShrink: 1 },
    messageColumnMine: { alignItems: "flex-end" },
    author: { fontFamily: F.semiBold, fontSize: 12, color: c.textSecondary, marginBottom: 4, marginLeft: 3 },
    bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
    bubbleMine: { backgroundColor: c.primary, borderBottomRightRadius: 5 },
    bubbleOther: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.borderSoft, borderBottomLeftRadius: 5 },
    messageText: { fontFamily: F.regular, fontSize: 15, lineHeight: 21, color: c.textPrimary },
    messageTextMine: { color: c.primarySoftText },
    timestamp: { fontFamily: F.medium, fontSize: 10, color: c.textMuted, marginTop: 4, marginLeft: 3 },
    timestampMine: { marginRight: 3 },
    inlineError: { fontFamily: F.medium, fontSize: 12, color: c.error, paddingHorizontal: 18, paddingBottom: 6 },
    composerShell: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: Math.max(bottomInset, 12), backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.borderSoft },
    composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, borderWidth: 1, borderColor: c.borderSoft, borderRadius: 20, paddingLeft: 14, paddingVertical: 6, paddingRight: 6, backgroundColor: c.background },
    input: { flex: 1, maxHeight: 110, minHeight: 38, paddingTop: 9, paddingBottom: 8, color: c.textPrimary, fontFamily: F.regular, fontSize: 15, lineHeight: 20 },
    sendButton: { width: 38, height: 38, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: c.primary },
    sendButtonDisabled: { backgroundColor: c.surfaceStrong },
  });
}
