import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text, TextInput } from "./LocalizedText";
import { prepareChatContent } from "../lib/chatContent";
import { formatChatTimestamp } from "../lib/chatTime";
import {
  deleteCommunityChatMessage,
  formatCommunityChatError,
  getCommunityChatMessages,
  reportCommunityChatMessage,
  sendCommunityChatMessage,
  setCommunityChatMemberStatus,
  type CommunityChatMessage,
} from "../lib/community";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

const POLL_MS = 8_000;

interface CommunityChatPanelProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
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
  // Parent CommunityScreen already applies the home-indicator inset —
  // composer only needs a small visual gap so we don't double-pad.
  const styles = useMemo(() => createStyles(theme), [theme]);
  const listRef = useRef<FlatList<CommunityChatMessage>>(null);

  const [messages, setMessages] = useState<CommunityChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [canPost, setCanPost] = useState(true);
  const [isModerator, setIsModerator] = useState(false);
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
        setIsModerator(Boolean(page.is_moderator));
        setError(null);
        if (!background) scrollToEnd();
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't load chat.";
        setError(formatCommunityChatError(raw));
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
      if (result.is_moderator != null) setIsModerator(result.is_moderator);
      setDraft("");
      setError(null);
      scrollToEnd();
    } catch (cause: unknown) {
      const raw =
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't send.";
      setError(formatCommunityChatError(raw));
    } finally {
      setSending(false);
    }
  }, [accessToken, canPost, draft, scrollToEnd, sending]);

  const removeMessage = useCallback(
    async (message: CommunityChatMessage) => {
      if (!accessToken) return;
      try {
        await deleteCommunityChatMessage(
          accessToken,
          message.id,
          isModerator && !message.mine ? "removed_by_moderator" : undefined,
        );
        setMessages((current) => current.filter((m) => m.id !== message.id));
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't delete.";
        setError(formatCommunityChatError(raw));
      }
    },
    [accessToken, isModerator],
  );

  const reportMessage = useCallback(
    async (message: CommunityChatMessage) => {
      if (!accessToken) return;
      try {
        await reportCommunityChatMessage(accessToken, message.id, "other");
        Alert.alert("Reported", "Thanks - a moderator will review it.");
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't report.";
        setError(formatCommunityChatError(raw));
      }
    },
    [accessToken],
  );

  const muteAuthor = useCallback(
    async (message: CommunityChatMessage) => {
      const targetId = message.author.profile_id;
      if (!accessToken || !targetId) return;
      try {
        await setCommunityChatMemberStatus(accessToken, targetId, "muted");
        Alert.alert("Muted", `${message.author.name} can’t post in chat.`);
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't mute.";
        setError(formatCommunityChatError(raw));
      }
    },
    [accessToken],
  );

  const openMessageActions = useCallback(
    (message: CommunityChatMessage) => {
      const buttons: {
        text: string;
        style?: "cancel" | "destructive" | "default";
        onPress?: () => void;
      }[] = [];

      if (message.mine || isModerator) {
        buttons.push({
          text: message.mine ? "Delete" : "Remove message",
          style: "destructive",
          onPress: () => void removeMessage(message),
        });
      }
      if (!message.mine) {
        buttons.push({
          text: "Report",
          onPress: () => void reportMessage(message),
        });
      }
      if (isModerator && !message.mine && message.author.profile_id) {
        buttons.push({
          text: "Mute member",
          style: "destructive",
          onPress: () => void muteAuthor(message),
        });
      }
      if (buttons.length === 0) return;
      buttons.push({ text: "Cancel", style: "cancel" });
      Alert.alert(
        message.mine ? "Your message" : message.author.name,
        message.body.slice(0, 120),
        buttons,
      );
    },
    [isModerator, muteAuthor, removeMessage, reportMessage],
  );

  const renderItem = useCallback(
    ({ item }: { item: CommunityChatMessage }) => {
      const mine = item.mine;
      return (
        <Pressable
          onLongPress={() => openMessageActions(item)}
          delayLongPress={280}
          style={[styles.row, mine && styles.rowMine]}
        >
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
                {item.author.verified ? " · mod" : ""}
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
              {formatChatTimestamp(item.created_at)}
            </Text>
          </View>
        </Pressable>
      );
    },
    [openMessageActions, styles],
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
        style={styles.listWrap}
        data={messages}
        keyExtractor={(m) => m.id}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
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
              Say hi - this is the global FitFo chat. Keep it chill. Long-press a
              message to report or delete.
            </Text>
            {error ? (
              <Text style={styles.emptyError} translate={false}>
                {error}
              </Text>
            ) : null}
          </View>
        }
      />

      {error && messages.length > 0 ? (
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

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    root: { flex: 1 },
    loading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    listWrap: { flex: 1 },
    list: {
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 12,
      gap: 10,
    },
    listEmpty: {
      flexGrow: 1,
      justifyContent: "flex-start",
    },
    empty: {
      alignItems: "center",
      paddingHorizontal: 28,
      paddingTop: 28,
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
    emptyError: {
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.error,
      textAlign: "center",
      marginTop: 8,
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
      paddingBottom: 6,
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
