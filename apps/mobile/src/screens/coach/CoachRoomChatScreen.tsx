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

import { Text, TextInput } from "../../components/LocalizedText";
import { HiddenInputAccessory, hiddenInputAccessoryProps } from "../../components/HiddenInputAccessory";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  deleteRoomMessage,
  getRoomMessages,
  sendRoomMessage,
  setMemberMute,
  type CoachChatMessage,
  type CoachChatRoom,
  type CoachMemberMute,
  type CoachMuteDuration,
  type CoachSession,
} from "../../lib/coachApi";

type Theme = ReturnType<typeof getTheme>;

const POLL_MS = 8000;

interface CoachRoomChatScreenProps {
  session: CoachSession;
  room: CoachChatRoom;
  onBack: () => void;
  themeMode?: ThemeMode;
}

function formatTime(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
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

  const [messages, setMessages] = useState<CoachChatMessage[]>([]);
  const [meId, setMeId] = useState<string>("");
  const [mutes, setMutes] = useState<CoachMemberMute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const mutedClientIds = useMemo(
    () => new Set(mutes.map((m) => m.client_id)),
    [mutes],
  );

  const load = useCallback(
    async (initial: boolean) => {
      if (initial) setLoading(true);
      try {
        const thread = await getRoomMessages(session.token, room.id);
        setMeId(thread.current_user_id);
        setMessages(thread.messages);
        setMutes(thread.member_mutes ?? []);
        setError(null);
      } catch (err) {
        if (initial) {
          setError(err instanceof CoachApiError ? err.message : "Couldn’t load this chat.");
        }
      } finally {
        if (initial) setLoading(false);
      }
    },
    [session.token, room.id],
  );

  useEffect(() => {
    void load(true);
    const timer = setInterval(() => void load(false), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const id = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(id);
  }, [messages.length]);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    try {
      const message = await sendRoomMessage(session.token, room.id, text);
      setMessages((prev) => [...prev, message]);
      setError(null);
    } catch (err) {
      setDraft(text); // restore so the coach doesn't lose the message
      setError(err instanceof CoachApiError ? err.message : "Couldn’t send. Try again.");
    } finally {
      setSending(false);
    }
  };

  const removeMessage = useCallback(
    (message: CoachChatMessage) => {
      Alert.alert("Delete message?", "This removes the message for everyone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await deleteRoomMessage(session.token, room.id, message.id);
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
      void (async () => {
        try {
          const result = await setMemberMute(session.token, {
            client_id: clientId,
            muted: true,
            duration,
          });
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
      void (async () => {
        try {
          await setMemberMute(session.token, { client_id: clientId, muted: false });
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
      <View style={[styles.header, { paddingTop: 8 }]}>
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
                ? "Post your first announcement — members will see it here."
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
                    {m.attachments.map((a) =>
                      a.content_type.startsWith("image/") ? (
                        <Image key={a.id} source={{ uri: a.url }} style={styles.attachment} />
                      ) : (
                        <Text key={a.id} style={[styles.msgText, mine ? styles.msgTextMine : null]}>
                          📎 {a.filename || "Attachment"}
                        </Text>
                      ),
                    )}
                    {m.content ? (
                      <Text style={[styles.msgText, mine ? styles.msgTextMine : null]}>{m.content}</Text>
                    ) : null}
                    <Text style={[styles.msgTime, mine ? styles.msgTimeMine : null]}>
                      {formatTime(m.created_at)}
                    </Text>
                  </Pressable>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      {error && messages.length > 0 ? <Text style={styles.inlineError}>{error}</Text> : null}

      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom + 16, 28) }]}>
        <TextInput
          {...hiddenInputAccessoryProps()}
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          multiline
          onChangeText={setDraft}
          placeholder={room.room_type === "announcement" ? "Post an announcement…" : "Message…"}
          placeholderTextColor={theme.colors.textMuted}
          style={styles.input}
          value={draft}
        />
        <Pressable
          disabled={!draft.trim() || sending}
          onPress={send}
          style={({ pressed }) => [
            styles.sendBtn,
            !draft.trim() || sending ? styles.sendBtnDisabled : null,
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
      fontFamily: F.medium,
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
