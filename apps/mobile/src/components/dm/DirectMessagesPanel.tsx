import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "../LocalizedText";
import { prepareChatContent } from "../../lib/chatContent";
import { formatChatTimestamp } from "../../lib/chatTime";
import {
  deleteDmMessage,
  dmUserInitials,
  dmUserLabel,
  formatDmError,
  getDmMessages,
  getDmThreads,
  hideDmThread,
  openDmThread,
  reportDmMessage,
  sendDmMessage,
  type DmMessage,
  type DmThread,
} from "../../lib/dm";
import { useChatListScroll } from "../../hooks/useChatListScroll";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

const INBOX_POLL_MS = 12_000;
const THREAD_POLL_MS = 8_000;

interface DirectMessagesPanelProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
  viewerUserId?: string | null;
  /** Deep-link straight into a conversation with this member on mount. */
  initialUserId?: string | null;
  /** Lets the parent hide its chrome while a thread is open (safe-area ownership). */
  onThreadActiveChange?: (active: boolean) => void;
  /** Bubbles the inbox unread total up for a tab badge. */
  onUnreadTotalChange?: (total: number) => void;
  /** Open a member's profile sheet from the thread header. */
  onOpenProfile?: (userId: string) => void;
  /** Shown in the empty inbox state to send people to friend discovery. */
  onFindFriends?: () => void;
}

function unreadBadgeLabel(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function DirectMessagesPanel({
  accessToken,
  themeMode = "dark",
  initialUserId = null,
  onThreadActiveChange,
  onUnreadTotalChange,
  onOpenProfile,
  onFindFriends,
}: DirectMessagesPanelProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const [threads, setThreads] = useState<DmThread[]>([]);
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxRefreshing, setInboxRefreshing] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<DmThread | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  // Tracks the initialUserId we've already resolved so a parent re-render
  // with the same prop value doesn't reopen the thread every time.
  const resolvedInitialUserId = useRef<string | null>(null);
  const listRef = useRef<FlatList<DmMessage>>(null);

  const {
    onScroll,
    onContentSizeChange,
    scrollEventThrottle,
    showJumpToLatest,
    pendingNewCount,
    firstUnreadIndex,
    jumpToLatest,
    scrollToLatest,
    stickToBottomRef,
  } = useChatListScroll(listRef, {
    messages: activeThreadId ? messages : [],
    surfaceKey: activeThreadId ? `dm:${activeThreadId}` : "dm:none",
  });

  // ─── Inbox ─────────────────────────────────────────────────────────────

  const loadInbox = useCallback(
    async (background = false) => {
      if (!accessToken) {
        setInboxLoading(false);
        setInboxError("Sign in to see your messages.");
        return;
      }
      if (background) setInboxRefreshing(true);
      else setInboxLoading(true);
      try {
        const inbox = await getDmThreads(accessToken);
        setThreads(inbox.threads);
        onUnreadTotalChange?.(inbox.unread_total);
        setInboxError(null);
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't load messages.";
        setInboxError(formatDmError(raw));
      } finally {
        setInboxLoading(false);
        setInboxRefreshing(false);
      }
    },
    [accessToken, onUnreadTotalChange],
  );

  useEffect(() => {
    if (activeThreadId) return; // no need to poll the inbox while a thread is open
    void loadInbox();
    const interval = setInterval(() => void loadInbox(true), INBOX_POLL_MS);
    return () => clearInterval(interval);
  }, [activeThreadId, loadInbox]);

  const clearThread = useCallback(
    async (thread: DmThread) => {
      if (!accessToken) return;
      try {
        await hideDmThread(accessToken, thread.id);
        setThreads((current) => current.filter((t) => t.id !== thread.id));
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't clear that conversation.";
        setInboxError(formatDmError(raw));
      }
    },
    [accessToken],
  );

  const openThreadRow = useCallback((thread: DmThread) => {
    setActiveThread(thread);
    setActiveThreadId(thread.id);
  }, []);

  const confirmClearThread = useCallback(
    (thread: DmThread) => {
      Alert.alert(
        dmUserLabel(thread.other_user),
        "Clear this conversation? It stays visible to the other person.",
        [
          {
            text: "Clear conversation",
            style: "destructive",
            onPress: () => void clearThread(thread),
          },
          { text: "Cancel", style: "cancel" },
        ],
      );
    },
    [clearThread],
  );

  // ─── Thread ────────────────────────────────────────────────────────────

  useEffect(() => {
    onThreadActiveChange?.(Boolean(activeThreadId));
    return () => onThreadActiveChange?.(false);
  }, [activeThreadId, onThreadActiveChange]);

  const loadThread = useCallback(
    async (threadId: string, background = false) => {
      if (!accessToken) return;
      if (!background) setThreadLoading(true);
      try {
        const page = await getDmMessages(accessToken, threadId);
        setActiveThread(page.thread);
        setMessages(page.messages);
        setThreadError(null);
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't load this conversation.";
        setThreadError(formatDmError(raw));
      } finally {
        setThreadLoading(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    if (!activeThreadId) return;
    void loadThread(activeThreadId);
    const interval = setInterval(
      () => void loadThread(activeThreadId, true),
      THREAD_POLL_MS,
    );
    return () => clearInterval(interval);
  }, [activeThreadId, loadThread]);

  const closeThread = useCallback(() => {
    setActiveThreadId(null);
    setActiveThread(null);
    setMessages([]);
    setDraft("");
    setThreadError(null);
    // Refresh unread counts now that this conversation was read.
    void loadInbox(true);
  }, [loadInbox]);

  const send = useCallback(async () => {
    const body = prepareChatContent(draft);
    if (!body || sending || !accessToken || !activeThreadId) return;
    setSending(true);
    try {
      const result = await sendDmMessage(accessToken, {
        body,
        threadId: activeThreadId,
      });
      setMessages((current) => {
        if (current.some((m) => m.id === result.message.id)) return current;
        return [...current, result.message];
      });
      setDraft("");
      setThreadError(null);
      stickToBottomRef.current = true;
      scrollToLatest(true);
    } catch (cause: unknown) {
      const raw =
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't send.";
      setThreadError(formatDmError(raw));
    } finally {
      setSending(false);
    }
  }, [accessToken, activeThreadId, draft, scrollToLatest, sending, stickToBottomRef]);

  const removeMessage = useCallback(
    async (message: DmMessage) => {
      if (!accessToken) return;
      try {
        await deleteDmMessage(accessToken, message.id);
        setMessages((current) => current.filter((m) => m.id !== message.id));
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't delete.";
        setThreadError(formatDmError(raw));
      }
    },
    [accessToken],
  );

  const reportMessage = useCallback(
    async (message: DmMessage) => {
      if (!accessToken) return;
      try {
        await reportDmMessage(accessToken, message.id, "other");
        Alert.alert("Reported", "Thanks — we'll review it.");
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't report.";
        setThreadError(formatDmError(raw));
      }
    },
    [accessToken],
  );

  const openMessageActions = useCallback(
    (message: DmMessage) => {
      const buttons: {
        text: string;
        style?: "cancel" | "destructive" | "default";
        onPress?: () => void;
      }[] = [];

      if (message.mine) {
        buttons.push({
          text: "Delete",
          style: "destructive",
          onPress: () => void removeMessage(message),
        });
      } else {
        buttons.push({
          text: "Report",
          onPress: () => void reportMessage(message),
        });
      }
      buttons.push({ text: "Cancel", style: "cancel" });
      Alert.alert(
        message.mine ? "Your message" : "Message",
        message.body.slice(0, 120),
        buttons,
      );
    },
    [removeMessage, reportMessage],
  );

  // ─── Deep link into a specific conversation ──────────────────────────

  useEffect(() => {
    const targetUserId = initialUserId?.trim() || null;
    if (!targetUserId) return;
    if (resolvedInitialUserId.current === targetUserId) return;
    if (!accessToken) return;
    resolvedInitialUserId.current = targetUserId;
    (async () => {
      try {
        const page = await openDmThread(accessToken, targetUserId);
        setActiveThread(page.thread);
        setMessages(page.messages);
        setThreadError(null);
        setActiveThreadId(page.thread.id);
      } catch (cause: unknown) {
        // Most likely not-friends-yet (403) — fall back to the inbox and
        // surface the reason there instead of stranding the user on a blank thread.
        const raw =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't open that conversation.";
        setInboxError(formatDmError(raw));
      }
    })();
  }, [accessToken, initialUserId]);

  // ─── Render: thread ────────────────────────────────────────────────────

  if (activeThreadId) {
    const other = activeThread?.other_user ?? null;
    return (
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 8 : 0}
      >
        <View style={styles.threadHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to messages"
            onPress={closeThread}
            hitSlop={10}
            style={styles.backBtn}
          >
            <Ionicons
              name="chevron-back"
              size={24}
              color={theme.colors.textPrimary}
            />
          </Pressable>
          <Pressable
            style={styles.threadHeaderIdentity}
            onPress={() => other && onOpenProfile?.(other.user_id)}
            disabled={!other}
          >
            {other?.avatar_url ? (
              <Image source={{ uri: other.avatar_url }} style={styles.headerAvatar} />
            ) : (
              <View style={[styles.headerAvatar, styles.avatarFallback]}>
                <Text style={styles.avatarInitial} translate={false}>
                  {dmUserInitials(other)}
                </Text>
              </View>
            )}
            <View style={styles.threadHeaderCopy}>
              <Text style={styles.threadHeaderName} numberOfLines={1} translate={false}>
                {dmUserLabel(other)}
              </Text>
              {other?.location_label ? (
                <Text style={styles.threadHeaderSub} numberOfLines={1} translate={false}>
                  {other.location_label}
                </Text>
              ) : null}
            </View>
          </Pressable>
        </View>

        {threadLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={theme.colors.primary} size="large" />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={styles.list}
            onScroll={onScroll}
            scrollEventThrottle={scrollEventThrottle}
            onContentSizeChange={onContentSizeChange}
            renderItem={({ item, index }: ListRenderItemInfo<DmMessage>) => {
              const mine = item.mine;
              return (
                <>
                  {index === firstUnreadIndex ? (
                    <View style={styles.unreadDivider}>
                      <View style={styles.unreadLine} />
                      <Text style={styles.unreadLabel} translate={false}>
                        {pendingNewCount === 1
                          ? "1 new message"
                          : `${pendingNewCount} new messages`}
                      </Text>
                      <View style={styles.unreadLine} />
                    </View>
                  ) : null}
                  <Pressable
                    onLongPress={() => openMessageActions(item)}
                    delayLongPress={280}
                    style={[styles.row, mine && styles.rowMine]}
                  >
                    <View style={[styles.bubbleCol, mine && styles.bubbleColMine]}>
                      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
                        <Text
                          style={[styles.body, mine && styles.bodyMine]}
                          translate={false}
                        >
                          {item.body}
                        </Text>
                      </View>
                      <Text
                        style={[styles.time, mine && styles.timeMine]}
                        translate={false}
                      >
                        {formatChatTimestamp(item.created_at)}
                      </Text>
                    </View>
                  </Pressable>
                </>
              );
            }}
          />
        )}

        {threadError ? (
          <Text style={styles.error} translate={false}>
            {threadError}
          </Text>
        ) : null}

        {showJumpToLatest ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              pendingNewCount > 0
                ? `Jump to ${pendingNewCount} new message${pendingNewCount === 1 ? "" : "s"}`
                : "Jump to latest messages"
            }
            onPress={jumpToLatest}
            style={styles.jumpBtn}
          >
            <Ionicons name="chevron-down" size={18} color={theme.colors.textPrimary} />
            {pendingNewCount > 0 ? (
              <Text style={styles.jumpBtnText} translate={false}>
                {pendingNewCount > 99 ? "99+" : pendingNewCount}
              </Text>
            ) : null}
          </Pressable>
        ) : null}

        <View
          style={[
            styles.composer,
            { paddingBottom: Math.max(insets.bottom, 10) },
          ]}
        >
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Message…"
            placeholderTextColor={theme.colors.textMuted}
            editable={!sending}
            multiline
            maxLength={2000}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send message"
            disabled={sending || !draft.trim()}
            onPress={() => void send()}
            style={[
              styles.sendBtn,
              (sending || !draft.trim()) && styles.sendBtnDisabled,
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

  // ─── Render: inbox ─────────────────────────────────────────────────────

  if (inboxLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.colors.primary} size="large" />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <FlatList
        data={threads}
        keyExtractor={(t) => t.id}
        refreshControl={
          <RefreshControl
            refreshing={inboxRefreshing}
            onRefresh={() => void loadInbox(true)}
            tintColor={theme.colors.primary}
          />
        }
        contentContainerStyle={[
          styles.inboxList,
          threads.length === 0 ? styles.inboxListEmpty : null,
        ]}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons
              name="chatbubbles-outline"
              size={36}
              color={theme.colors.textMuted}
            />
            <Text style={styles.emptyTitle}>No messages yet</Text>
            <Text style={styles.emptyBody}>
              Add friends to start a conversation. Your DMs stay between you
              two.
            </Text>
            {onFindFriends ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Find friends"
                onPress={onFindFriends}
                style={styles.findFriendsBtn}
              >
                <Text style={styles.findFriendsLabel}>Find friends</Text>
              </Pressable>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const unread = item.unread_count > 0;
          const previewText = item.last_message_preview
            ? `${item.last_message_mine ? "You: " : ""}${item.last_message_preview}`
            : "Say hi \u{1F44B}";
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open conversation with ${dmUserLabel(item.other_user)}`}
              onPress={() => openThreadRow(item)}
              onLongPress={() => confirmClearThread(item)}
              delayLongPress={350}
              style={({ pressed }) => [
                styles.inboxRow,
                pressed && styles.inboxRowPressed,
              ]}
            >
              {item.other_user.avatar_url ? (
                <Image
                  source={{ uri: item.other_user.avatar_url }}
                  style={styles.avatar}
                />
              ) : (
                <View style={[styles.avatar, styles.avatarFallback]}>
                  <Text style={styles.avatarInitial} translate={false}>
                    {dmUserInitials(item.other_user)}
                  </Text>
                </View>
              )}
              <View style={styles.inboxRowCopy}>
                <Text
                  style={[styles.inboxName, unread && styles.inboxTextUnread]}
                  numberOfLines={1}
                  translate={false}
                >
                  {dmUserLabel(item.other_user)}
                </Text>
                <Text
                  style={[
                    styles.inboxPreview,
                    !item.last_message_preview && styles.inboxPreviewMuted,
                    unread && styles.inboxTextUnread,
                  ]}
                  numberOfLines={1}
                  translate={false}
                >
                  {previewText}
                </Text>
              </View>
              <View style={styles.inboxRowMeta}>
                <Text style={styles.inboxTime} translate={false}>
                  {formatChatTimestamp(item.last_message_at)}
                </Text>
                {unread ? (
                  <View style={styles.unreadBadge}>
                    <Text style={styles.unreadBadgeLabel} translate={false}>
                      {unreadBadgeLabel(item.unread_count)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </Pressable>
          );
        }}
      />

      {inboxError ? (
        <Pressable onPress={() => void loadInbox()}>
          <Text style={styles.error} translate={false}>
            {inboxError}
          </Text>
        </Pressable>
      ) : null}
    </View>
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
    // ── Inbox ──
    inboxList: {
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 12,
    },
    inboxListEmpty: {
      flexGrow: 1,
      justifyContent: "center",
    },
    inboxRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 4,
    },
    inboxRowPressed: { opacity: 0.75 },
    inboxRowCopy: { flex: 1, minWidth: 0, gap: 3 },
    inboxRowMeta: {
      alignItems: "flex-end",
      gap: 6,
    },
    inboxName: {
      fontFamily: F.medium,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    inboxPreview: {
      fontFamily: F.regular,
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    inboxPreviewMuted: {
      fontFamily: F.regular,
      fontStyle: "italic",
      color: theme.colors.textMuted,
    },
    inboxTextUnread: {
      fontFamily: F.bold,
      color: theme.colors.textPrimary,
    },
    inboxTime: {
      fontFamily: F.regular,
      fontSize: 11,
      color: theme.colors.textMuted,
    },
    unreadBadge: {
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      paddingHorizontal: 5,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    unreadBadgeLabel: {
      fontFamily: F.bold,
      fontSize: 10,
      color: "#000",
    },
    empty: {
      alignItems: "center",
      paddingHorizontal: 28,
      paddingTop: 48,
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
    findFriendsBtn: {
      marginTop: 10,
      borderRadius: theme.radii.xlarge,
      paddingHorizontal: 20,
      paddingVertical: 12,
      backgroundColor: theme.colors.primary,
    },
    findFriendsLabel: {
      fontFamily: F.bold,
      fontSize: 14,
      color: "#000",
    },
    // ── Thread header ──
    threadHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    backBtn: {
      width: 34,
      height: 34,
      alignItems: "center",
      justifyContent: "center",
    },
    threadHeaderIdentity: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    threadHeaderCopy: { flex: 1, minWidth: 0 },
    threadHeaderName: {
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.textPrimary,
    },
    threadHeaderSub: {
      fontFamily: F.regular,
      fontSize: 12,
      color: theme.colors.textMuted,
    },
    headerAvatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
    },
    // ── Message list ──
    list: {
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 12,
      gap: 10,
    },
    row: {
      flexDirection: "row",
      alignItems: "flex-end",
      marginBottom: 10,
    },
    rowMine: {
      flexDirection: "row-reverse",
    },
    avatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
    },
    avatarFallback: {
      backgroundColor: theme.colors.coachAccentSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarInitial: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.coachAccent,
    },
    bubbleCol: {
      maxWidth: "78%",
      gap: 3,
    },
    bubbleColMine: {
      alignItems: "flex-end",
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
    unreadDivider: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 12,
      marginTop: 2,
    },
    unreadLine: {
      flex: 1,
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.primary,
      opacity: 0.55,
    },
    unreadLabel: {
      fontFamily: F.medium,
      fontSize: 11,
      color: theme.colors.primary,
      letterSpacing: 0.2,
    },
    jumpBtn: {
      position: "absolute",
      right: 16,
      bottom: 72,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(255,255,255,0.12)",
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 4,
    },
    jumpBtnText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: theme.colors.textPrimary,
    },
    // ── Composer ──
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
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
      backgroundColor: theme.colors.surfaceMuted,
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
