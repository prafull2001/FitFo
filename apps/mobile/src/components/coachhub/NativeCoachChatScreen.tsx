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

const CHAT_ERROR_MESSAGES: Record<string, string> = {
  chat_unavailable:
    "Messaging isn't set up on this server yet. Weekly check-ins and live calls still work.",
  no_entitlement: "You don't have access to this coach's messaging.",
  not_linked: "Link your coaching account before opening chat.",
  announcements_read_only: "Only your coach can post in Announcements.",
  chat_not_found:
    "This chat isn't set up on the server yet. Ask your coach to update, or try again after the app is updated.",
};

function formatCoachingChatError(error: unknown): string {
  const raw =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "Couldn't load messages.";

  const mapped = CHAT_ERROR_MESSAGES[raw];
  if (mapped) return mapped;

  const withoutPrefix = raw.replace(/^whop_error_\d+:\s*/i, "");
  if (withoutPrefix !== raw) {
    try {
      const parsed = JSON.parse(withoutPrefix) as {
        error?: { message?: string };
        message?: string;
      };
      const nested = parsed.error?.message ?? parsed.message;
      if (typeof nested === "string" && nested.trim()) {
        const nestedText = nested.trim();
        if (/company|business profile|whop/i.test(nestedText)) {
          return "Messaging isn't available yet. Your coach may still be setting up chat — try again later.";
        }
        return nestedText;
      }
    } catch {
      // fall through
    }
    if (/company|business profile|whop/i.test(withoutPrefix)) {
      return "Messaging isn't available yet. Your coach may still be setting up chat — try again later.";
    }
    if (withoutPrefix.trim()) return withoutPrefix.trim();
  }

  if (/company|business profile|whop/i.test(raw)) {
    return "Messaging isn't available yet. Your coach may still be setting up chat — try again later.";
  }

  return raw;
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
  const [canPost, setCanPost] = useState(true);
  const [allowUploads, setAllowUploads] = useState(false);

  const normalizedKind = kind === "community" ? "general" : kind;
  const title =
    normalizedKind === "announcement"
      ? "Announcements"
      : normalizedKind === "general"
        ? "General"
        : normalizedKind === "ask"
          ? "Ask"
          : normalizedKind === "direct"
            ? `Message ${coachName}`
            : coachName;
  const subtitle =
    normalizedKind === "announcement"
      ? "Coach updates · read only"
      : normalizedKind === "general"
        ? "Everyone can chat · text only"
        : normalizedKind === "ask"
          ? "Form videos & progress pics welcome"
          : normalizedKind === "direct"
            ? "Private with your coach"
            : "Coaching members";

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
        setCanPost(result.can_post ?? normalizedKind !== "announcement");
        setAllowUploads(result.allow_uploads ?? normalizedKind === "ask");
        setError(null);
        if (!background) scrollToBottom();
      } catch (cause: unknown) {
        setError(formatCoachingChatError(cause));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [accessToken, coachId, kind, normalizedKind, scrollToBottom],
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
      setError(formatCoachingChatError(cause));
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
        <View style={s.errorState}>
          <View style={s.errorIconWrap}>
            <Ionicons name="chatbubble-ellipses-outline" size={26} color={theme.colors.textSecondary} />
          </View>
          <Text style={s.errorTitle}>Couldn't load chat</Text>
          <Text style={s.errorText}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={({ pressed }) => [s.retryButton, pressed ? s.retryButtonPressed : null]}
          >
            <Ionicons name="refresh" size={16} color={theme.colors.textPrimary} />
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
              <Ionicons
                name={
                  normalizedKind === "announcement"
                    ? "megaphone-outline"
                    : normalizedKind === "ask"
                      ? "help-circle-outline"
                      : normalizedKind === "general"
                        ? "chatbubbles-outline"
                        : "chatbubble-outline"
                }
                size={24}
                color={theme.colors.primary}
              />
            </View>
            <Text style={s.emptyTitle}>Start the conversation</Text>
            <Text style={s.emptyCopy}>
              {normalizedKind === "announcement"
                ? "Your coach will post updates here."
                : normalizedKind === "ask"
                  ? "Ask questions and share form videos or progress pics."
                  : normalizedKind === "general"
                    ? "Say hi, share wins, or ask the group a quick question."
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
                  {!mine && normalizedKind !== "direct" ? <Text style={s.author}>{message.author.name}</Text> : null}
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
      />
      <View style={s.subheaderWrap}>
        <View style={s.subheader}>
          <View style={s.onlineDot} />
          <Text style={s.subheaderText}>{refreshing ? "Updating…" : subtitle}</Text>
        </View>
      </View>
      {body}
      {error && messages.length > 0 ? <Text style={s.inlineError}>{error}</Text> : null}
      {!loading && !(error && messages.length === 0) && canPost ? (
      <View style={s.composerShell}>
        <View style={s.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={
              allowUploads
                ? "Write a message… (uploads coming soon)"
                : "Write a message…"
            }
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
      ) : null}
      {!loading && !(error && messages.length === 0) && !canPost ? (
        <View style={s.readOnlyBanner}>
          <Text style={s.readOnlyText}>Read only — your coach posts here.</Text>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function createStyles(mode: ThemeMode, bottomInset: number) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    subheaderWrap: { alignItems: "center", marginTop: 12, paddingBottom: 16 },
    subheader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingVertical: 7,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.05)" : "rgba(18,18,18,0.04)",
    },
    onlineDot: { width: 6, height: 6, borderRadius: 999, backgroundColor: c.success },
    subheaderText: { fontFamily: F.medium, fontSize: 12, color: c.textSecondary, letterSpacing: 0.1 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28 },
    errorState: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 32,
      paddingBottom: 24,
    },
    errorIconWrap: {
      width: 56,
      height: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
      marginBottom: 18,
    },
    errorTitle: {
      fontFamily: F.bold,
      fontSize: 18,
      color: c.textPrimary,
      textAlign: "center",
      marginBottom: 10,
    },
    errorText: {
      fontFamily: F.regular,
      fontSize: 14,
      color: c.textSecondary,
      textAlign: "center",
      lineHeight: 21,
      maxWidth: 300,
      marginBottom: 24,
    },
    retryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 13,
      paddingHorizontal: 22,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    retryButtonPressed: { opacity: 0.88 },
    retryText: { fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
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
    inlineError: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.error,
      textAlign: "center",
      paddingHorizontal: 24,
      paddingTop: 4,
      paddingBottom: 8,
    },
    composerShell: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: Math.max(bottomInset, 12), backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.borderSoft },
    composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, borderWidth: 1, borderColor: c.borderSoft, borderRadius: 20, paddingLeft: 14, paddingVertical: 6, paddingRight: 6, backgroundColor: c.background },
    input: { flex: 1, maxHeight: 110, minHeight: 38, paddingTop: 9, paddingBottom: 8, color: c.textPrimary, fontFamily: F.regular, fontSize: 15, lineHeight: 20 },
    sendButton: { width: 38, height: 38, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: c.primary },
    sendButtonDisabled: { backgroundColor: c.surfaceStrong },
    readOnlyBanner: {
      paddingHorizontal: 18,
      paddingTop: 10,
      paddingBottom: Math.max(bottomInset, 12),
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      backgroundColor: c.surface,
    },
    readOnlyText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      textAlign: "center",
    },
  });
}
