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
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VideoView, useVideoPlayer } from "expo-video";

import { Text } from "../LocalizedText";
import { HiddenInputAccessory, hiddenInputAccessoryProps } from "../HiddenInputAccessory";
import { F } from "../../lib/fonts";
import {
  getCoachingChatMessages,
  sendCoachingChatMessage,
  sendCoachingChatMessageWithMedia,
  saveProfileEmail,
  type CoachingChatKind,
  type CoachingChatMessage,
} from "../../lib/api";
import {
  emailSaveErrorMessage,
  hasRealEmail,
  isValidEmailInput,
} from "../../lib/profileEmail";
import { logChatDebug, logChatError } from "../../lib/chatDebug";
import {
  pickAskChatMediaFromLibrary,
  takeAskChatPhotoFromCamera,
  type PickedAskChatMedia,
} from "../../lib/pickAskChatMedia";
import { getTheme, type ThemeMode } from "../../theme";
import {
  markCoachingChatSeen,
  setActiveCoachingChat,
} from "../../lib/coachingChatNotifications";
import { isCoachingChatMuted, setCoachingChatMuted } from "../../lib/coachingChatMute";
import { HubScreenHeader } from "./HubScreenHeader";

interface NativeCoachChatScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  kind: CoachingChatKind;
  themeMode: ThemeMode;
  userId: string;
  userEmail?: string | null;
  onEmailSaved?: (email: string) => void;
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
  whop_missing_email:
    "Chat couldn't connect your account yet. Add your email below, then try again.",
  whop_placeholder_not_configured:
    "Messaging is being set up on our side. Try again in a few minutes.",
  no_entitlement: "You don't have access to this coach's messaging.",
  not_linked: "Link your coaching account before opening chat.",
  announcements_read_only: "Only your coach can post in Announcements.",
  member_muted: "You've been muted in this chat by your coach.",
  chat_not_found:
    "This chat isn't set up on the server yet. Ask your coach to update, or try again after the app is updated.",
  uploads_not_allowed: "Uploads are only allowed in Ask.",
  unsupported_media_type: "Use a JPG, PNG, WebP, MP4, or MOV file.",
  media_too_large: "That file is too large. Try a shorter video or smaller photo.",
};

const CHAT_EMAIL_ERROR_MESSAGE =
  "Chat couldn't connect your account yet. Add your email below, then try again.";

function formatCoachingChatError(error: unknown): string {
  const raw =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "Couldn't load messages.";

  const mapped = CHAT_ERROR_MESSAGES[raw];
  if (mapped) return mapped;

  const rewriteInvalidEmail = (message: string): string | null => {
    if (/invalid email address/i.test(message)) {
      return "Messaging isn't available yet. Your coach may still be setting up chat — try again later.";
    }
    return null;
  };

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
        const invalidEmail = rewriteInvalidEmail(nestedText);
        if (invalidEmail) return invalidEmail;
        if (/company|business profile|whop/i.test(nestedText)) {
          return "Messaging isn't available yet. Your coach may still be setting up chat — try again later.";
        }
        return nestedText;
      }
    } catch {
      // fall through
    }
    const invalidEmail = rewriteInvalidEmail(withoutPrefix);
    if (invalidEmail) return invalidEmail;
    if (/company|business profile|whop/i.test(withoutPrefix)) {
      return "Messaging isn't available yet. Your coach may still be setting up chat — try again later.";
    }
    if (withoutPrefix.trim()) return withoutPrefix.trim();
  }

  if (/company|business profile|whop/i.test(raw)) {
    return "Messaging isn't available yet. Your coach may still be setting up chat — try again later.";
  }

  const invalidEmail = rewriteInvalidEmail(raw);
  if (invalidEmail) return invalidEmail;

  return raw;
}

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

function MessageMedia({ message }: { message: CoachingChatMessage }) {
  const attachment = message.attachments?.[0];
  const url = attachment?.url;
  if (!url) return null;

  const isVideo =
    message.message_type === "video" ||
    attachment.content_type?.startsWith("video/") ||
    /\.(mp4|mov|m4v)(\?|$)/i.test(url);

  if (isVideo) {
    return <ChatVideoAttachment uri={url} style={messageMediaStyles.video} />;
  }

  return <Image source={{ uri: url }} style={messageMediaStyles.image} resizeMode="cover" />;
}

const messageMediaStyles = StyleSheet.create({
  image: {
    width: 220,
    height: 220,
    borderRadius: 14,
    marginBottom: 6,
  },
  video: {
    width: 220,
    height: 220,
    borderRadius: 14,
    marginBottom: 6,
    backgroundColor: "#111",
  },
});

export function NativeCoachChatScreen({
  accessToken,
  coachId,
  coachName,
  kind,
  themeMode,
  userId,
  userEmail = null,
  onEmailSaved,
  onBack,
}: NativeCoachChatScreenProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const s = createStyles(themeMode, insets.bottom);
  const scrollRef = useRef<ScrollView>(null);
  const [messages, setMessages] = useState<CoachingChatMessage[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(() => hasRealEmail(userEmail));
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canPost, setCanPost] = useState(true);
  const [allowUploads, setAllowUploads] = useState(false);
  const [mutedByCoach, setMutedByCoach] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<PickedAskChatMedia | null>(null);
  const [notificationsMuted, setNotificationsMuted] = useState(false);
  const [muteLoading, setMuteLoading] = useState(true);
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(() =>
    hasRealEmail(userEmail) ? userEmail!.trim().toLowerCase() : null,
  );
  const confirmedEmailRef = useRef(confirmedEmail);
  confirmedEmailRef.current = confirmedEmail;
  const [emailDraft, setEmailDraft] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailGateError, setEmailGateError] = useState<string | null>(null);

  const normalizedKind = kind === "community" ? "general" : kind;
  const needsEmailCapture = !hasRealEmail(confirmedEmail);

  useEffect(() => {
    logChatDebug("screen.state", {
      kind,
      coachId,
      userEmail,
      confirmedEmail,
      needsEmailCapture,
      userId,
    });
  }, [coachId, confirmedEmail, kind, needsEmailCapture, userEmail, userId]);

  useEffect(() => {
    if (hasRealEmail(userEmail)) {
      setConfirmedEmail(userEmail!.trim().toLowerCase());
    }
  }, [userEmail]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setMuteLoading(true);
      const muted = await isCoachingChatMuted(userId, coachId, normalizedKind);
      if (!cancelled) {
        setNotificationsMuted(muted);
        setMuteLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [coachId, normalizedKind, userId]);

  const toggleNotificationsMuted = useCallback(() => {
    void (async () => {
      const next = !notificationsMuted;
      setNotificationsMuted(next);
      try {
        await setCoachingChatMuted({
          accessToken,
          userId,
          coachId,
          kind: normalizedKind,
          muted: next,
        });
      } catch {
        setNotificationsMuted(!next);
      }
    })();
  }, [accessToken, coachId, normalizedKind, notificationsMuted, userId]);

  useEffect(() => {
    setActiveCoachingChat({ coachId, kind: normalizedKind });
    return () => {
      setActiveCoachingChat(null);
    };
  }, [coachId, normalizedKind]);

  const markLatestSeen = useCallback(
    (rows: CoachingChatMessage[]) => {
      const latest = rows.at(-1);
      if (latest?.id && userId) {
        void markCoachingChatSeen(userId, coachId, normalizedKind, latest.id);
      }
    },
    [coachId, normalizedKind, userId],
  );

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
    notificationsMuted
      ? "Notifications muted"
      : normalizedKind === "announcement"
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
      logChatDebug(background ? "load.start.background" : "load.start", {
        kind,
        coachId,
        confirmedEmail,
      });
      try {
        const result = await getCoachingChatMessages(accessToken, coachId, kind);
        logChatDebug("load.ok", {
          kind,
          coachId,
          messageCount: result.messages.length,
          currentUserId: result.current_user_id,
        });
        setMessages(result.messages);
        setCurrentUserId(result.current_user_id);
        setCanPost(result.can_post ?? normalizedKind !== "announcement");
        setAllowUploads(result.allow_uploads ?? normalizedKind === "ask");
        setMutedByCoach(result.muted ?? false);
        setError(null);
        setEmailGateError(null);
        markLatestSeen(result.messages);
        if (!background) scrollToBottom();
      } catch (cause: unknown) {
        const raw =
          cause instanceof Error && cause.message.trim() ? cause.message.trim() : "";
        const formatted = formatCoachingChatError(cause);
        const isEmailError = raw === "whop_missing_email";
        logChatError("load.failed", cause, {
          kind,
          coachId,
          raw,
          formatted,
          isEmailError,
          confirmedEmail: confirmedEmailRef.current,
        });
        if (isEmailError) {
          const previous = confirmedEmailRef.current;
          setConfirmedEmail(null);
          setEmailDraft(previous ?? emailDraft);
          setEmailGateError(
            previous
              ? `${formatted} Save your email again after restarting the API.`
              : formatted,
          );
          setError(null);
        } else {
          setError(formatted);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [accessToken, coachId, emailDraft, kind, markLatestSeen, normalizedKind, scrollToBottom],
  );

  const submitEmail = useCallback(async () => {
    const clean = emailDraft.trim().toLowerCase();
    if (!isValidEmailInput(clean) || savingEmail) return;

    setSavingEmail(true);
    setEmailGateError(null);
    logChatDebug("email.save.start", { email: clean, kind, coachId });
    try {
      const saved = await saveProfileEmail(accessToken, { email: clean });
      const persisted = saved.profile.email?.trim().toLowerCase() || clean;
      logChatDebug("email.save.ok", { persisted, profileId: saved.profile.id });
      setConfirmedEmail(persisted);
      setEmailDraft(persisted);
      onEmailSaved?.(persisted);
      await load();
    } catch (cause: unknown) {
      logChatError("email.save.failed", cause, { email: clean, kind, coachId });
      setEmailGateError(emailSaveErrorMessage(cause));
    } finally {
      setSavingEmail(false);
    }
  }, [accessToken, emailDraft, load, onEmailSaved, savingEmail]);

  useEffect(() => {
    if (needsEmailCapture) {
      setLoading(false);
      return;
    }
    void load();
    const interval = setInterval(() => void load(true), 8_000);
    return () => clearInterval(interval);
  }, [load, needsEmailCapture]);

  const send = useCallback(async () => {
    const content = draft.trim();
    if ((!content && !pendingMedia) || sending) return;

    setSending(true);
    try {
      const result = pendingMedia
        ? await sendCoachingChatMessageWithMedia(
            accessToken,
            coachId,
            kind,
            content,
            pendingMedia,
          )
        : await sendCoachingChatMessage(accessToken, coachId, kind, content);
      setMessages((current) => [...current, result.message]);
      setDraft("");
      setPendingMedia(null);
      setError(null);
      scrollToBottom();
    } catch (cause: unknown) {
      setError(formatCoachingChatError(cause));
    } finally {
      setSending(false);
    }
  }, [accessToken, coachId, draft, kind, pendingMedia, scrollToBottom, sending]);

  const chooseMedia = useCallback(() => {
    Alert.alert("Add photo or video", undefined, [
      {
        text: "Photo library",
        onPress: () => {
          void pickAskChatMediaFromLibrary().then((picked) => {
            if (picked) setPendingMedia(picked);
          });
        },
      },
      {
        text: "Camera",
        onPress: () => {
          void takeAskChatPhotoFromCamera().then((picked) => {
            if (picked) setPendingMedia(picked);
          });
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);
  }, []);

  const canSend = Boolean(draft.trim() || pendingMedia);

  const body = useMemo(() => {
    if (needsEmailCapture) {
      const canSaveEmail = isValidEmailInput(emailDraft) && !savingEmail;
      return (
        <View style={s.errorState}>
          <View style={s.errorIconWrap}>
            <Ionicons name="mail-outline" size={26} color={theme.colors.textSecondary} />
          </View>
          <Text style={s.errorTitle}>Add your email</Text>
          <Text style={s.errorText}>
            Group chat needs an email to connect your account. We only use it for coaching
            chat — not marketing spam.
          </Text>
          <TextInput
            {...hiddenInputAccessoryProps()}
            value={emailDraft}
            onChangeText={setEmailDraft}
            placeholder="you@example.com"
            placeholderTextColor={theme.colors.textMuted}
            style={s.emailInput}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            editable={!savingEmail}
            onSubmitEditing={() => void submitEmail()}
          />
          {emailGateError ? <Text style={s.emailGateError}>{emailGateError}</Text> : null}
          <Pressable
            accessibilityRole="button"
            disabled={!canSaveEmail}
            onPress={() => void submitEmail()}
            style={({ pressed }) => [
              s.saveEmailButton,
              !canSaveEmail ? s.saveEmailButtonDisabled : null,
              pressed && canSaveEmail ? s.retryButtonPressed : null,
            ]}
          >
            {savingEmail ? (
              <ActivityIndicator size="small" color={theme.colors.primarySoftText} />
            ) : (
              <Text style={s.saveEmailButtonText}>Continue to chat</Text>
            )}
          </Pressable>
        </View>
      );
    }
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
                  {!mine && normalizedKind !== "direct" ? (
                    <View style={s.authorRow}>
                      <Text style={[s.author, message.author.is_coach ? s.authorCoach : null]}>
                        {message.author.name}
                      </Text>
                      {message.author.is_coach ? (
                        <View style={s.coachPill}>
                          <Text style={s.coachPillText}>COACH</Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                  <View style={[s.bubble, mine ? s.bubbleMine : s.bubbleOther]}>
                    <MessageMedia message={message} />
                    {message.content.trim() ? (
                      <Text style={[s.messageText, mine ? s.messageTextMine : null]}>
                        {message.content}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={[s.timestamp, mine ? s.timestampMine : null]}>{formatTime(message.created_at)}</Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    );
  }, [
    coachName,
    currentUserId,
    emailDraft,
    emailGateError,
    error,
    kind,
    load,
    loading,
    messages,
    needsEmailCapture,
    normalizedKind,
    s,
    savingEmail,
    scrollToBottom,
    submitEmail,
    theme.colors,
  ]);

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
        rightAction={
          muteLoading
            ? undefined
            : {
                icon: notificationsMuted ? "notifications-off-outline" : "notifications-outline",
                onPress: toggleNotificationsMuted,
                accessibilityLabel: notificationsMuted
                  ? "Unmute chat notifications"
                  : "Mute chat notifications",
              }
        }
      />
      <View style={s.subheaderWrap}>
        <View style={s.subheader}>
          <View style={s.onlineDot} />
          <Text style={s.subheaderText}>{refreshing ? "Updating…" : subtitle}</Text>
        </View>
      </View>
      {body}
      {error && messages.length > 0 ? <Text style={s.inlineError}>{error}</Text> : null}
      {!loading && !needsEmailCapture && !(error && messages.length === 0) && canPost ? (
      <View style={s.composerShell}>
        {pendingMedia ? (
          <View style={s.pendingMediaRow}>
            {pendingMedia.kind === "video" ? (
              <View style={s.pendingVideoBadge}>
                <Ionicons name="videocam" size={18} color={theme.colors.textPrimary} />
              </View>
            ) : (
              <Image source={{ uri: pendingMedia.uri }} style={s.pendingThumb} />
            )}
            <Text style={s.pendingLabel}>
              {pendingMedia.kind === "video" ? "Form video attached" : "Photo attached"}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Remove attachment"
              onPress={() => setPendingMedia(null)}
              style={s.pendingRemove}
            >
              <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
        ) : null}
        <View style={s.composer}>
          {allowUploads ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add photo or video"
              disabled={sending}
              onPress={chooseMedia}
              style={s.attachButton}
            >
              <Ionicons name="image-outline" size={20} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
          <TextInput
            {...hiddenInputAccessoryProps()}
            value={draft}
            onChangeText={setDraft}
            placeholder={allowUploads ? "Write a message or attach media…" : "Write a message…"}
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
            disabled={!canSend || sending}
            onPress={() => void send()}
            style={[s.sendButton, !canSend || sending ? s.sendButtonDisabled : null]}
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
      {!loading && !needsEmailCapture && !(error && messages.length === 0) && !canPost ? (
        <View style={s.readOnlyBanner}>
          <Text style={s.readOnlyText}>
            {mutedByCoach
              ? "You've been muted in this chat by your coach."
              : "Read only — your coach posts here."}
          </Text>
        </View>
      ) : null}
      <HiddenInputAccessory />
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
    emailInput: {
      width: "100%",
      maxWidth: 300,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginBottom: 12,
      fontFamily: F.regular,
      fontSize: 15,
      color: c.textPrimary,
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.05)" : "rgba(18,18,18,0.04)",
    },
    emailGateError: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.error,
      textAlign: "center",
      marginBottom: 12,
      maxWidth: 300,
    },
    saveEmailButton: {
      minWidth: 180,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 13,
      paddingHorizontal: 22,
      borderRadius: 14,
      backgroundColor: c.primary,
    },
    saveEmailButtonDisabled: { opacity: 0.45 },
    saveEmailButtonText: { fontFamily: F.bold, fontSize: 14, color: c.primarySoftText },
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
    authorRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    author: { fontFamily: F.semiBold, fontSize: 12, color: c.textSecondary, marginBottom: 4, marginLeft: 3 },
    authorCoach: { color: c.coachAccent },
    coachPill: {
      paddingHorizontal: 6,
      paddingVertical: 1.5,
      borderRadius: 6,
      marginBottom: 4,
      backgroundColor: c.coachAccentSoft,
    },
    coachPillText: {
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.6,
      color: c.coachAccent,
    },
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
    composerShell: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: Math.max(bottomInset + 16, 28), backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.borderSoft },
    pendingMediaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
    },
    pendingThumb: { width: 44, height: 44, borderRadius: 10 },
    pendingVideoBadge: {
      width: 44,
      height: 44,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceStrong,
    },
    pendingLabel: { flex: 1, fontFamily: F.medium, fontSize: 13, color: c.textSecondary },
    pendingRemove: {
      width: 28,
      height: 28,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.background,
    },
    composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, borderWidth: 1, borderColor: c.borderSoft, borderRadius: 20, paddingLeft: 8, paddingVertical: 6, paddingRight: 6, backgroundColor: c.background },
    attachButton: {
      width: 34,
      height: 38,
      alignItems: "center",
      justifyContent: "center",
    },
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
