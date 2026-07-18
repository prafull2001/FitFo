import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "./LocalizedText";
import { prepareChatContent } from "../lib/chatContent";
import {
  getCommunityChatMessages,
  sendCommunityChatMessage,
  type CommunityChatMessage,
} from "../lib/community";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

const POLL_MS = 8_000;

interface CommunityChatPanelProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
}

function formatTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  }
  return (name.trim().slice(0, 2) || "?").toUpperCase();
}

export function CommunityChatPanel({
  accessToken,
  themeMode = "dark",
}: CommunityChatPanelProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const styles = useMemo(
    () => createStyles(theme, insets.bottom),
    [theme, insets.bottom],
  );
  const listRef = useRef<FlatList<CommunityChatMessage>>(null);

  const [messages, setMessages] = useState<CommunityChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [canPost, setCanPost] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() =>
      listRef.current?.scrollToEnd({ animated: true }),
    );
  }, []);

  const load = useCallback(
    async (background = false) => {
      if (!accessToken) {
        setLoading(false);
        setError("Sign in to join the chat.");
        return;
      }
      if (!background) setLoading(true);
      try {
        const page = await getCommunityChatMessages(accessToken);
        setMessages(page.messages);
        setCanPost(page.can_post);
        setError(null);
        if (!background) scrollToEnd();
      } catch (cause: unknown) {
        const message =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't load chat.";
        setError(message);
      } finally {
        setLoading(false);
      }
    },
    [accessToken, scrollToEnd],
  );

  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(interval);
  }, [load]);

  const send = useCallback(async () => {
    const body = prepareChatContent(draft);
    if (!body || sending || !accessToken || !canPost) return;
    setSending(true);
    try {
      const result = await sendCommunityChatMessage(accessToken, body);
      setMessages((current) => {
        if (current.some((m) => m.id === result.message.id)) return current;
        return [...current, result.message];
      });
      setCanPost(result.can_post);
      setDraft("");
      setError(null);
      scrollToEnd();
    } catch (cause: unknown) {
      const message =
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't send.";
      setError(message);
    } finally {
      setSending(false);
    }
  }, [accessToken, canPost, draft, scrollToEnd, sending]);

  const renderItem = useCallback(
    ({ item }: { item: CommunityChatMessage }) => {
      const mine = item.mine;
      return (
        <View style={[styles.row, mine && styles.rowMine]}>
          {!mine ? (
            item.author.avatar_url ? (
              <Image
                source={{ uri: item.author.avatar_url }}
                style={styles.avatar}
              />
            ) : (
              <View style={[styles.avatar, styles.avatarFallback]}>
                <Text style={styles.avatarInitial} translate={false}>
                  {initials(item.author.name)}
                </Text>
              </View>
            )
          ) : (
            <View style={styles.avatarSpacer} />
          )}
          <View style={[styles.bubbleCol, mine && styles.bubbleColMine]}>
            {!mine ? (
              <Text style={styles.authorName} numberOfLines={1} translate={false}>
                {item.author.name}
              </Text>
            ) : null}
            <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
              <Text
                style={[styles.body, mine && styles.bodyMine]}
                translate={false}
              >
                {item.body}
              </Text>
            </View>
            <Text style={[styles.time, mine && styles.timeMine]} translate={false}>
              {formatTime(item.created_at)}
            </Text>
          </View>
        </View>
      );
    },
    [styles],
  );

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.colors.primary} size="large" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 8 : 0}
    >
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(m) => m.id}
        renderItem={renderItem}
        contentContainerStyle={[
          styles.list,
          messages.length === 0 ? styles.listEmpty : null,
        ]}
        onContentSizeChange={scrollToEnd}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons
              name="chatbubbles-outline"
              size={36}
              color={theme.colors.textMuted}
            />
            <Text style={styles.emptyTitle}>Community chat</Text>
            <Text style={styles.emptyBody}>
              Say hi — this is the global FitFo chat. Keep it chill.
            </Text>
          </View>
        }
      />

      {error ? (
        <Text style={styles.error} translate={false}>
          {error}
        </Text>
      ) : null}

      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder={canPost ? "Message the community…" : "You're muted"}
          placeholderTextColor={theme.colors.textMuted}
          editable={canPost && !sending}
          multiline
          maxLength={1000}
          onSubmitEditing={() => void send()}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send message"
          disabled={!canPost || sending || !draft.trim()}
          onPress={() => void send()}
          style={[
            styles.sendBtn,
            (!canPost || sending || !draft.trim()) && styles.sendBtnDisabled,
          ]}
        >
          {sending ? (
            <ActivityIndicator color="#000" size="small" />
          ) : (
            <Ionicons name="arrow-up" size={20} color="#000" />
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

function createStyles(
  theme: ReturnType<typeof getTheme>,
  bottomInset: number,
) {
  return StyleSheet.create({
    root: { flex: 1 },
    loading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    list: {
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 12,
      gap: 10,
    },
    listEmpty: {
      flexGrow: 1,
      justifyContent: "center",
    },
    empty: {
      alignItems: "center",
      paddingHorizontal: 28,
      gap: 8,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 17,
      color: theme.colors.textPrimary,
      marginTop: 6,
    },
    emptyBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
      textAlign: "center",
    },
    row: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      marginBottom: 10,
    },
    rowMine: {
      flexDirection: "row-reverse",
    },
    avatar: {
      width: 30,
      height: 30,
      borderRadius: 15,
    },
    avatarSpacer: {
      width: 30,
    },
    avatarFallback: {
      backgroundColor: "rgba(167,139,250,0.28)",
      alignItems: "center",
      justifyContent: "center",
    },
    avatarInitial: {
      fontFamily: F.bold,
      fontSize: 11,
      color: "#e9e0ff",
    },
    bubbleCol: {
      maxWidth: "78%",
      gap: 3,
    },
    bubbleColMine: {
      alignItems: "flex-end",
    },
    authorName: {
      fontFamily: F.medium,
      fontSize: 12,
      color: theme.colors.textSecondary,
      marginLeft: 4,
    },
    bubble: {
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    bubbleTheirs: {
      backgroundColor: theme.colors.surfaceMuted,
      borderBottomLeftRadius: 6,
    },
    bubbleMine: {
      backgroundColor: theme.colors.primary,
      borderBottomRightRadius: 6,
    },
    body: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 20,
      color: theme.colors.textPrimary,
    },
    bodyMine: {
      color: "#000",
    },
    time: {
      fontFamily: F.regular,
      fontSize: 11,
      color: theme.colors.textMuted,
      marginLeft: 4,
    },
    timeMine: {
      marginLeft: 0,
      marginRight: 4,
    },
    error: {
      fontFamily: F.regular,
      fontSize: 12,
      color: theme.colors.error,
      paddingHorizontal: 16,
      paddingBottom: 6,
    },
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: Math.max(bottomInset, 10),
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: "rgba(255,255,255,0.08)",
    },
    input: {
      flex: 1,
      minHeight: 40,
      maxHeight: 120,
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingTop: Platform.OS === "ios" ? 10 : 8,
      paddingBottom: Platform.OS === "ios" ? 10 : 8,
      fontFamily: F.regular,
      fontSize: 15,
      color: theme.colors.textPrimary,
      backgroundColor: "rgba(255,255,255,0.06)",
    },
    sendBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    sendBtnDisabled: {
      opacity: 0.35,
    },
  });
}
