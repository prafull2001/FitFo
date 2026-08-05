import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { prepareChatContent, stripObjectReplacementChars } from "../../lib/chatContent";
import { formatChatTimestamp } from "../../lib/chatTime";
import { HiddenInputAccessory, hiddenInputAccessoryProps } from "../../components/HiddenInputAccessory";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  deleteRoomMessage,
  getRoomMessages,
  sendRoomMessage,
  sendRoomMessageWithMedia,
  setMemberMute,
  type CoachChatMessage,
  type CoachChatRoom,
  type CoachMemberMute,
  type CoachMuteDuration,
  type CoachSession,
} from "../../lib/coachApi";
import {
  pickAskChatMediaFromLibrary,
  takeAskChatPhotoFromCamera,
  type PickedAskChatMedia,
} from "../../lib/pickAskChatMedia";
import {
  ChatMediaPickerModal,
  type ChatMediaSource,
} from "../../components/coachhub/ChatMediaPickerModal";

type Theme = ReturnType<typeof getTheme>;

const POLL_MS = 8000;
type CachedRoomThread = {
  current_user_id: string;
  messages: CoachChatMessage[];
  member_mutes: CoachMemberMute[];
  allow_uploads: boolean;
};
const roomThreadCache = new Map<string, CachedRoomThread>();
let roomThreadCacheGeneration = 0;

export function clearCoachRoomThreadCache() {
  roomThreadCacheGeneration += 1;
  roomThreadCache.clear();
}

function cacheRoomThread(key: string, thread: CachedRoomThread) {
  roomThreadCache.delete(key);
  roomThreadCache.set(key, thread);
  while (roomThreadCache.size > 30) {
    const oldest = roomThreadCache.keys().next().value;
    if (!oldest) break;
    roomThreadCache.delete(oldest);
  }
}

interface CoachRoomChatScreenProps {
  session: CoachSession;
  room: CoachChatRoom;
  onBack: () => void;
  themeMode?: ThemeMode;
}

function roomSubtitle(roomType: CoachChatRoom["room_type"]): string {
  if (roomType === "announcement") return "Only you can post · members read";
  if (roomType === "ask") return "Members can share pics & form videos";
  if (roomType === "general" || roomType === "community") return "Everyone can chat · text only";
  return "Group chat";
}

const MUTE_OPTIONS: { label: string; duration: CoachMuteDuration }[] = [
  { label: "Mute for 1 hour", duration: "1h" },
  { label: "Mute for 24 hours", duration: "24h" },
  { label: "Mute for 7 days", duration: "7d" },
  { label: "Mute forever", duration: "forever" },
];

function ChatVideoAttachment({ uri, style }: { uri: string; style: object }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });
  return (
    <VideoView
      player={player}
      style={style}
      nativeControls
      contentFit="cover"
    />
  );
}

function MessageAttachment({
  attachment,
  messageType,
  styles,
}: {
  attachment: CoachChatMessage["attachments"][number];
  messageType: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const isVideo =
    messageType === "video" ||
    attachment.content_type?.startsWith("video/") ||
    /\.(mp4|mov|m4v)(\?|$)/i.test(attachment.url);

  if (isVideo) {
    return <ChatVideoAttachment uri={attachment.url} style={styles.attachmentVideo} />;
  }

  const isImage =
    messageType === "image" ||
    attachment.content_type?.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|heic|heif)(\?|$)/i.test(attachment.url);

  if (isImage) {
    return <Image source={{ uri: attachment.url }} style={styles.attachment} />;
  }

  return (
    <Text style={styles.msgText}>
      📎 {attachment.filename || "Attachment"}
    </Text>
  );
}

/**
 * Coach's native view of a shared room (announcements/general/ask) with
 * moderation: long-press a message to delete it or mute its author.
 */
export function CoachRoomChatScreen({
  session,
  room,
  onBack,
  themeMode = "dark",
}: CoachRoomChatScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const threadMutationVersionRef = useRef(0);
  const latestLoadRequestRef = useRef(0);

  const threadCacheKey = `${session.profile?.id ?? "current-coach"}:${room.id}`;
  const cachedThread = roomThreadCache.get(threadCacheKey);

  const [messages, setMessages] = useState<CoachChatMessage[]>(
    () => cachedThread?.messages ?? [],
  );
  const [meId, setMeId] = useState(() => cachedThread?.current_user_id ?? "");
  const [mutes, setMutes] = useState<CoachMemberMute[]>(
    () => cachedThread?.member_mutes ?? [],
  );
  const [allowUploads, setAllowUploads] = useState(
    () => cachedThread?.allow_uploads ?? false,
  );
  const [loading, setLoading] = useState(() => !cachedThread);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingMedia, setPendingMedia] = useState<PickedAskChatMedia | null>(null);
  const [mediaPickerVisible, setMediaPickerVisible] = useState(false);
  const [sending, setSending] = useState(false);

  const mutedClientIds = useMemo(
    () => new Set(mutes.map((m) => m.client_id)),
    [mutes],
  );

  const load = useCallback(
    async (initial: boolean) => {
      const hasCachedThread = roomThreadCache.has(threadCacheKey);
      if (initial && !hasCachedThread) setLoading(true);
      const mutationVersion = threadMutationVersionRef.current;
      const requestId = ++latestLoadRequestRef.current;
      const cacheGeneration = roomThreadCacheGeneration;
      try {
        const thread = await getRoomMessages(session.token, room.id);
        if (
          cacheGeneration !== roomThreadCacheGeneration ||
          mutationVersion !== threadMutationVersionRef.current ||
          requestId !== latestLoadRequestRef.current
        ) {
          return;
        }
        setMeId(thread.current_user_id);
        setMessages(thread.messages);
        setMutes(thread.member_mutes ?? []);
        setAllowUploads(thread.allow_uploads);
        cacheRoomThread(threadCacheKey, {
          current_user_id: thread.current_user_id,
          messages: thread.messages,
          member_mutes: thread.member_mutes ?? [],
          allow_uploads: thread.allow_uploads,
        });
        setError(null);
      } catch (err) {
        if (initial) {
          setError(err instanceof CoachApiError ? err.message : "Couldn’t load this chat.");
        }
      } finally {
        if (initial && !hasCachedThread) setLoading(false);
      }
    },
    [session.token, room.id, threadCacheKey],
  );

  useEffect(() => {
    void load(true);
    const timer = setInterval(() => void load(false), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!loading) {
      cacheRoomThread(threadCacheKey, {
        current_user_id: meId,
        messages,
        member_mutes: mutes,
        allow_uploads: allowUploads,
      });
    }
  }, [allowUploads, loading, meId, messages, mutes, threadCacheKey]);

  useEffect(() => {
    const id = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(id);
  }, [messages.length]);

  const send = async () => {
    const text = prepareChatContent(draft);
    if ((!text && !pendingMedia) || sending) return;
    threadMutationVersionRef.current += 1;
    setSending(true);
    const savedDraft = draft;
    const savedMedia = pendingMedia;
    setDraft("");
    setPendingMedia(null);
    try {
      const message = savedMedia
        ? await sendRoomMessageWithMedia(session.token, room.id, text, savedMedia)
        : await sendRoomMessage(session.token, room.id, text);
      threadMutationVersionRef.current += 1;
      setMessages((prev) => [...prev, message]);
      setError(null);
    } catch (err) {
      setDraft(savedDraft);
      if (savedMedia) setPendingMedia(savedMedia);
      setError(err instanceof CoachApiError ? err.message : "Couldn’t send. Try again.");
    } finally {
      setSending(false);
    }
  };

  const chooseMedia = () => {
    setMediaPickerVisible(true);
  };

  const handleMediaSource = (source: ChatMediaSource) => {
    setMediaPickerVisible(false);
    const pick = source === "library" ? pickAskChatMediaFromLibrary : takeAskChatPhotoFromCamera;
    void pick().then((picked) => {
      if (picked) setPendingMedia(picked);
    });
  };

  const canSend = Boolean(prepareChatContent(draft) || pendingMedia);

  const removeMessage = useCallback(
    (message: CoachChatMessage) => {
      Alert.alert("Delete message?", "This removes the message for everyone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            threadMutationVersionRef.current += 1;
            void (async () => {
              try {
                await deleteRoomMessage(session.token, room.id, message.id);
                threadMutationVersionRef.current += 1;
                setMessages((prev) => prev.filter((m) => m.id !== message.id));
              } catch (err) {
                Alert.alert(
                  "Couldn’t delete",
                  err instanceof CoachApiError ? err.message : "Try again.",
                );
              }
            })();
          },
        },
      ]);
    },
    [room.id, session.token],
  );

  const applyMute = useCallback(
    (clientId: string, name: string, duration: CoachMuteDuration) => {
      threadMutationVersionRef.current += 1;
      void (async () => {
        try {
          const result = await setMemberMute(session.token, {
            client_id: clientId,
            muted: true,
            duration,
          });
          threadMutationVersionRef.current += 1;
          setMutes((prev) => [
            ...prev.filter((m) => m.client_id !== clientId),
            { coach_id: "", client_id: clientId, muted_until: result.muted_until },
          ]);
        } catch (err) {
          Alert.alert(
            `Couldn’t mute ${name}`,
            err instanceof CoachApiError ? err.message : "Try again.",
          );
        }
      })();
    },
    [session.token],
  );

  const unmute = useCallback(
    (clientId: string, name: string) => {
      threadMutationVersionRef.current += 1;
      void (async () => {
        try {
          await setMemberMute(session.token, { client_id: clientId, muted: false });
          threadMutationVersionRef.current += 1;
          setMutes((prev) => prev.filter((m) => m.client_id !== clientId));
        } catch (err) {
          Alert.alert(
            `Couldn’t unmute ${name}`,
            err instanceof CoachApiError ? err.message : "Try again.",
          );
        }
      })();
    },
    [session.token],
  );

  const showMuteOptions = useCallback(
    (clientId: string, name: string) => {
      Alert.alert(`Mute ${name}`, "They can still read and message you privately.", [
        ...MUTE_OPTIONS.map((option) => ({
          text: option.label,
          onPress: () => applyMute(clientId, name, option.duration),
        })),
        { text: "Cancel", style: "cancel" as const },
      ]);
    },
    [applyMute],
  );

  const onMessageLongPress = useCallback(
    (message: CoachChatMessage) => {
      const mine = message.author.id === meId;
      const clientId = message.author.client_id;
      const name = message.author.name || "Member";
      const buttons: {
        text: string;
        style?: "cancel" | "destructive";
        onPress?: () => void;
      }[] = [
        {
          text: "Delete message",
          style: "destructive",
          onPress: () => removeMessage(message),
        },
      ];
      if (!mine && clientId) {
        if (mutedClientIds.has(clientId)) {
          buttons.push({ text: `Unmute ${name}`, onPress: () => unmute(clientId, name) });
        } else {
          buttons.push({ text: `Mute ${name}…`, onPress: () => showMuteOptions(clientId, name) });
        }
      }
      buttons.push({ text: "Cancel", style: "cancel" });
      Alert.alert("Moderate", undefined, buttons);
    },
    [meId, mutedClientIds, removeMessage, showMuteOptions, unmute],
  );

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={0}
    >
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={onBack} hitSlop={8} style={styles.back}>
          <Ionicons color={theme.colors.textMuted} name="chevron-back" size={22} />
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <Text numberOfLines={1} style={styles.headerName}>
            {room.name}
          </Text>
          <Text numberOfLines={1} style={styles.headerSubtitle}>
            {roomSubtitle(room.room_type)}
          </Text>
        </View>
      </View>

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
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {messages.length === 0 ? (
            <Text style={styles.emptyText}>
              {room.room_type === "announcement"
                ? "Post your first announcement. Members will see it here."
                : "No messages yet."}
            </Text>
          ) : (
            messages.map((m) => {
              const mine = m.author.id === meId;
              const authorMuted = Boolean(
                m.author.client_id && mutedClientIds.has(m.author.client_id),
              );
              return (
                <View key={m.id} style={[styles.messageBlock, mine ? styles.messageBlockMine : null]}>
                  <View style={styles.authorRow}>
                    <Text style={[styles.author, m.author.is_coach || mine ? styles.authorCoach : null]}>
                      {mine ? "You" : m.author.name}
                    </Text>
                    {m.author.is_coach || mine ? (
                      <View style={styles.coachPill}>
                        <Text style={styles.coachPillText}>COACH</Text>
                      </View>
                    ) : null}
                    {authorMuted ? (
                      <Ionicons
                        name="volume-mute-outline"
                        size={12}
                        color={theme.colors.textMuted}
                        accessibilityLabel="Member muted"
                      />
                    ) : null}
                  </View>
                  <Pressable
                    onLongPress={() => onMessageLongPress(m)}
                    delayLongPress={300}
                    style={({ pressed }) => [
                      styles.bubble,
                      mine ? styles.bubbleMine : styles.bubbleTheirs,
                      pressed ? styles.bubblePressed : null,
                    ]}
                  >
                    {m.attachments.map((a) => (
                      <MessageAttachment
                        key={a.id}
                        attachment={a}
                        messageType={m.message_type}
                        styles={styles}
                      />
                    ))}
                    {m.content ? (
                      <Text style={[styles.msgText, mine ? styles.msgTextMine : null]}>
                        {stripObjectReplacementChars(m.content)}
                      </Text>
                    ) : null}
                    <Text style={[styles.msgTime, mine ? styles.msgTimeMine : null]}>
                      {formatChatTimestamp(m.created_at)}
                    </Text>
                  </Pressable>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      {error && messages.length > 0 ? <Text style={styles.inlineError}>{error}</Text> : null}

      {pendingMedia ? (
        <View style={styles.pendingMediaRow}>
          {pendingMedia.kind === "video" ? (
            <View style={styles.pendingVideoBadge}>
              <Ionicons name="videocam" size={18} color={theme.colors.textPrimary} />
            </View>
          ) : (
            <Image source={{ uri: pendingMedia.uri }} style={styles.pendingThumb} />
          )}
          <Text style={styles.pendingLabel}>
            {pendingMedia.kind === "video" ? "Form video attached" : "Photo attached"}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Remove attachment"
            onPress={() => setPendingMedia(null)}
            style={styles.pendingRemove}
          >
            <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom + 16, 28) }]}>
        {allowUploads ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add photo or video"
            disabled={sending}
            onPress={chooseMedia}
            style={styles.attachButton}
          >
            <Ionicons name="image-outline" size={20} color={theme.colors.textSecondary} />
          </Pressable>
        ) : null}
        <TextInput
          {...hiddenInputAccessoryProps()}
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          multiline
          onChangeText={setDraft}
          placeholder={
            allowUploads
              ? "Message or attach a photo or video…"
              : room.room_type === "announcement"
                ? "Post an announcement…"
                : "Message…"
          }
          placeholderTextColor={theme.colors.textMuted}
          style={styles.input}
          value={draft}
        />
        <Pressable
          disabled={!canSend || sending}
          onPress={send}
          style={({ pressed }) => [
            styles.sendBtn,
            !canSend || sending ? styles.sendBtnDisabled : null,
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
      <ChatMediaPickerModal
        visible={mediaPickerVisible}
        onClose={() => setMediaPickerVisible(false)}
        onSelect={handleMediaSource}
        themeMode={themeMode}
      />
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
      gap: 8,
      paddingBottom: 10,
      paddingHorizontal: 12,
    },
    back: { padding: 2 },
    headerTitleWrap: { flex: 1 },
    headerName: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 17 },
    headerSubtitle: { color: colors.textMuted, fontFamily: F.medium, fontSize: 12 },
    centered: { alignItems: "center", flex: 1, gap: 14, justifyContent: "center", padding: 24 },
    thread: { gap: 12, padding: 14, paddingBottom: 20 },
    emptyText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      marginTop: 40,
      textAlign: "center",
    },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 15, textAlign: "center" },
    inlineError: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 13,
      paddingHorizontal: 20,
      paddingVertical: 4,
      textAlign: "center",
    },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      paddingHorizontal: 18,
      paddingVertical: 10,
    },
    retryText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    messageBlock: { alignItems: "flex-start", maxWidth: "86%" },
    messageBlockMine: { alignSelf: "flex-end", alignItems: "flex-end" },
    authorRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 5,
      marginBottom: 3,
      marginHorizontal: 3,
    },
    author: { color: colors.textSecondary, fontFamily: F.semiBold, fontSize: 12 },
    authorCoach: { color: colors.coachAccent },
    coachPill: {
      backgroundColor: colors.coachAccentSoft,
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 1.5,
    },
    coachPillText: {
      color: colors.coachAccent,
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.6,
    },
    bubble: {
      borderRadius: 16,
      gap: 4,
      paddingHorizontal: 13,
      paddingVertical: 9,
    },
    bubbleTheirs: { backgroundColor: colors.surface, borderColor: colors.borderSoft, borderWidth: 1 },
    bubbleMine: { backgroundColor: colors.primary },
    bubblePressed: { opacity: 0.85 },
    msgText: { color: colors.textPrimary, fontFamily: F.medium, fontSize: 15, lineHeight: 20 },
    msgTextMine: { color: colors.background },
    msgTime: { color: colors.textMuted, fontFamily: F.medium, fontSize: 10 },
    msgTimeMine: { color: colors.background, opacity: 0.8 },
    attachment: { borderRadius: 10, height: 180, width: 220 },
    attachmentVideo: { backgroundColor: "#111", borderRadius: 10, height: 180, width: 220 },
    attachButton: {
      alignItems: "center",
      borderColor: colors.borderSoft,
      borderRadius: 20,
      borderWidth: 1,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    pendingMediaRow: {
      alignItems: "center",
      borderTopColor: colors.borderSoft,
      borderTopWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    pendingThumb: { borderRadius: 8, height: 44, width: 44 },
    pendingVideoBadge: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderRadius: 8,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    pendingLabel: { color: colors.textSecondary, flex: 1, fontFamily: F.medium, fontSize: 13 },
    pendingRemove: { padding: 4 },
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
