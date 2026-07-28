import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VideoView, useVideoPlayer } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import * as Clipboard from "expo-clipboard";

import { Text, TextInput } from "../LocalizedText";
import { prepareChatContent, stripObjectReplacementChars } from "../../lib/chatContent";
import { HiddenInputAccessory, hiddenInputAccessoryProps } from "../HiddenInputAccessory";
import { F } from "../../lib/fonts";
import {
  getCoachingChatMessages,
  sendCoachingChatMessage,
  sendCoachingChatMessageWithMedia,
  toggleCoachingChatMessageLike,
  type CoachingChatKind,
  type CoachingChatMessage,
} from "../../lib/api";
import { logChatDebug, logChatError } from "../../lib/chatDebug";
import { formatChatTimestamp } from "../../lib/chatTime";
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
import { FitFoModal } from "../../lib/appInsets";
import { HubScreenHeader } from "./HubScreenHeader";
import { WebinarFollowupActions } from "./WebinarFollowupActions";
import { ChatMediaPickerModal, type ChatMediaSource } from "./ChatMediaPickerModal";
import {
  ChatMeetingButton,
  extractStandaloneUrl,
  isMeetingUrl,
  LinkifiedText,
} from "./LinkifiedText";

interface NativeCoachChatScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  kind: CoachingChatKind;
  themeMode: ThemeMode;
  userId: string;
  onBack: () => void;
  /**
   * Inbound / outreach DMs (not a coaching membership). Softens header copy so
   * we don't call the sender "your coach".
   */
  presentation?: "member" | "inbound";
  /**
   * Render inline inside another surface (e.g. the low-tier community channel
   * switcher): hides the full-screen back header + subheader so only the
   * message list and composer show.
   */
  embedded?: boolean;
  /**
   * Low-tier community chat: live calls / meeting links are a higher-tier perk,
   * so any Meet/Zoom/Teams link a coach posts renders as inert text instead of a
   * "Join meeting" call button.
   */
  hideMeetingLinks?: boolean;
}

/** Consecutive messages from the same author within this window are grouped
 * (avatar/name shown once, bubbles stacked tight, one timestamp per group). */
const GROUP_WINDOW_MS = 5 * 60 * 1000;

function sameGroup(
  a: CoachingChatMessage | undefined,
  b: CoachingChatMessage | undefined,
): boolean {
  if (!a || !b) return false;
  if (a.author.id !== b.author.id) return false;
  const ta = a.created_at ? new Date(a.created_at).getTime() : NaN;
  const tb = b.created_at ? new Date(b.created_at).getTime() : NaN;
  if (Number.isNaN(ta) || Number.isNaN(tb)) return true;
  return Math.abs(tb - ta) <= GROUP_WINDOW_MS;
}

/** Short one-line preview of a message for reply banners / quotes. */
function replyPreviewText(message: CoachingChatMessage): string {
  const raw = (message.content || "").trim().replace(/\s+/g, " ");
  if (raw) return raw.length > 140 ? `${raw.slice(0, 139)}…` : raw;
  if (message.message_type === "audio") return "Voice message";
  if (message.attachments?.length) return "Attachment";
  return "Message";
}

/** Prepend a quoted snippet so a reply keeps context (no server-side threading). */
function buildQuotedContent(replyTo: CoachingChatMessage, body: string): string {
  const who = (replyTo.author?.name || "").trim();
  const snippet = replyPreviewText(replyTo);
  const quote = who ? `> ${who}: ${snippet}` : `> ${snippet}`;
  return body ? `${quote}\n${body}` : quote;
}

const CHAT_ERROR_MESSAGES: Record<string, string> = {
  chat_unavailable:
    "Messaging isn't set up on this server yet. Weekly check-ins and live calls still work.",
  no_entitlement: "You don't have access to this coach's messaging.",
  not_linked: "Link your coaching account before opening chat.",
  client_not_linked: "Your coaching account isn't fully linked yet. Try again in a moment.",
  announcements_read_only: "Only your coach can post in Announcements.",
  member_muted: "You've been muted in this chat by your coach.",
  chat_not_found:
    "This chat isn't set up on the server yet. Ask your coach to update, or try again after the app is updated.",
  uploads_not_allowed: "Photos aren’t available in this chat.",
  unsupported_media_type: "Use a JPG, PNG, WebP, MP4, or MOV file.",
  media_too_large: "That file is too large. Try a shorter video or smaller photo.",
};

function formatCoachingChatError(error: unknown): string {
  const raw =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "Couldn't load messages.";
  return CHAT_ERROR_MESSAGES[raw] ?? raw;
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

const THUMB_MAX_W = 240;
const THUMB_MAX_H = 300;

/** Resolve a remote image's aspect ratio (w/h) so the thumbnail matches the
 * photo instead of being force-cropped into a square. */
function useImageAspect(url: string | null): number | null {
  const [aspect, setAspect] = useState<number | null>(null);
  useEffect(() => {
    if (!url) {
      setAspect(null);
      return;
    }
    let active = true;
    Image.getSize(
      url,
      (w, h) => {
        if (active && w > 0 && h > 0) setAspect(w / h);
      },
      () => {
        if (active) setAspect(null);
      },
    );
    return () => {
      active = false;
    };
  }, [url]);
  return aspect;
}

/** Fit the image inside the bubble's max box while keeping its real ratio. */
function thumbSize(aspect: number | null): { width: number; height: number } {
  if (!aspect || !Number.isFinite(aspect) || aspect <= 0) {
    return { width: THUMB_MAX_W, height: THUMB_MAX_W };
  }
  let width = THUMB_MAX_W;
  let height = width / aspect;
  if (height > THUMB_MAX_H) {
    height = THUMB_MAX_H;
    width = height * aspect;
  }
  return { width: Math.round(width), height: Math.round(height) };
}

function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Voice note from the coach — tap to play, with a progress bar and clock. */
function ChatVoiceNote({ uri, tint }: { uri: string; tint: string }) {
  const player = useAudioPlayer({ uri });
  const status = useAudioPlayerStatus(player);

  const duration = status.duration || 0;
  const position = status.currentTime || 0;
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;

  const toggle = useCallback(() => {
    if (status.playing) {
      player.pause();
      return;
    }
    // Replaying after the end needs an explicit rewind — the player keeps its
    // final position once it finishes.
    if (status.didJustFinish || (duration > 0 && position >= duration - 0.15)) {
      player.seekTo(0);
    }
    player.play();
  }, [duration, player, position, status.didJustFinish, status.playing]);

  return (
    <View style={voiceNoteStyles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={status.playing ? "Pause voice message" : "Play voice message"}
        onPress={toggle}
        hitSlop={8}
        style={[voiceNoteStyles.playBtn, { backgroundColor: tint }]}
      >
        {status.isLoaded ? (
          <Ionicons
            name={status.playing ? "pause" : "play"}
            size={16}
            color="#fff"
            style={status.playing ? undefined : voiceNoteStyles.playIcon}
          />
        ) : (
          <ActivityIndicator size="small" color="#fff" />
        )}
      </Pressable>
      <View style={voiceNoteStyles.meta}>
        <View style={voiceNoteStyles.track}>
          <View
            style={[
              voiceNoteStyles.trackFill,
              { width: `${Math.round(progress * 100)}%`, backgroundColor: tint },
            ]}
          />
        </View>
        <Text style={voiceNoteStyles.clock}>
          {duration > 0 ? formatClock(position) + " / " + formatClock(duration) : "Voice message"}
        </Text>
      </View>
    </View>
  );
}

function MessageMedia({
  message,
  onOpenImage,
  audioTint,
}: {
  message: CoachingChatMessage;
  onOpenImage: (url: string) => void;
  audioTint: string;
}) {
  const attachment = message.attachments?.[0];
  const url = attachment?.url ?? null;
  const isVideo = Boolean(
    url &&
      (message.message_type === "video" ||
        attachment?.content_type?.startsWith("video/") ||
        /\.(mp4|mov|m4v)(\?|$)/i.test(url)),
  );
  const isAudio = Boolean(
    url &&
      !isVideo &&
      (message.message_type === "audio" ||
        attachment?.content_type?.startsWith("audio/") ||
        /\.(mp3|m4a|wav|ogg)(\?|$)/i.test(url)),
  );
  // Only fetch dimensions for still images (hook must run every render).
  const aspect = useImageAspect(isVideo || isAudio ? null : url);

  if (!url) return null;
  if (isAudio) {
    return <ChatVoiceNote uri={url} tint={audioTint} />;
  }
  if (isVideo) {
    return <ChatVideoAttachment uri={url} style={messageMediaStyles.video} />;
  }

  const { width, height } = thumbSize(aspect);
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel="Open photo"
      onPress={() => onOpenImage(url)}
    >
      {/* contain (not cover) so the full photo shows uncropped, and the box
          matches the photo's ratio so there's no letterboxing. */}
      <Image
        source={{ uri: url }}
        style={[messageMediaStyles.image, { width, height }]}
        resizeMode="contain"
      />
    </Pressable>
  );
}

/** Full-screen tap-to-view for a chat photo. */
function ChatImageLightbox({ url, onClose }: { url: string | null; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  return (
    <FitFoModal
      visible={Boolean(url)}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={lightboxStyles.backdrop}>
        <Pressable
          accessibilityLabel="Close photo"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFillObject}
        />
        {url ? (
          <Image
            source={{ uri: url }}
            style={{ width, height: height * 0.82 }}
            resizeMode="contain"
          />
        ) : null}
        <Pressable
          accessibilityLabel="Close photo"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onClose}
          style={lightboxStyles.closeBtn}
        >
          <Ionicons color="#fff" name="close" size={26} />
        </Pressable>
      </View>
    </FitFoModal>
  );
}

const voiceNoteStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 6,
    minWidth: 200,
  },
  playBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  // Nudge the play triangle so it reads as centered inside the circle.
  playIcon: { marginLeft: 2 },
  meta: { flex: 1, gap: 5 },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(127,127,127,0.35)",
    overflow: "hidden",
  },
  trackFill: { height: 4, borderRadius: 2 },
  clock: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "rgba(127,127,127,0.95)",
  },
});

const messageMediaStyles = StyleSheet.create({
  image: {
    borderRadius: 14,
    marginBottom: 6,
    backgroundColor: "rgba(0,0,0,0.06)",
  },
  video: {
    width: 220,
    height: 220,
    borderRadius: 14,
    marginBottom: 6,
    backgroundColor: "#111",
  },
});

const lightboxStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.94)",
    alignItems: "center",
    justifyContent: "center",
  },
  closeBtn: {
    position: "absolute",
    top: 52,
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.16)",
  },
});

export function NativeCoachChatScreen({
  accessToken,
  coachId,
  coachName,
  kind,
  themeMode,
  userId,
  onBack,
  presentation = "member",
  embedded = false,
  hideMeetingLinks = false,
}: NativeCoachChatScreenProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const s = createStyles(themeMode, insets.bottom, embedded);
  const scrollRef = useRef<ScrollView>(null);
  // Tracks whether we've already landed on the newest message for the current
  // thread — the first scroll is an instant jump (no visible scroll through
  // history), later ones animate.
  const didInitialScrollRef = useRef(false);
  const [messages, setMessages] = useState<CoachingChatMessage[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canPost, setCanPost] = useState(true);
  const [allowUploads, setAllowUploads] = useState(false);
  const [mutedByCoach, setMutedByCoach] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<PickedAskChatMedia | null>(null);
  const [notificationsMuted, setNotificationsMuted] = useState(false);
  const [muteLoading, setMuteLoading] = useState(true);
  const [mediaPickerVisible, setMediaPickerVisible] = useState(false);
  const [fullscreenImageUrl, setFullscreenImageUrl] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<CoachingChatMessage | null>(null);
  const [replyTo, setReplyTo] = useState<CoachingChatMessage | null>(null);

  const normalizedKind = kind === "community" ? "general" : kind;

  useEffect(() => {
    logChatDebug("screen.state", { kind, coachId, userId });
  }, [coachId, kind, userId]);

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

  const inbound = presentation === "inbound";
  const title =
    normalizedKind === "announcement"
      ? "Announcements"
      : normalizedKind === "general"
        ? "General"
        : normalizedKind === "presale"
          ? "Presale lounge"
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
          : normalizedKind === "presale"
            ? "Founding members · chat before launch"
            : normalizedKind === "ask"
              ? "Form videos & progress pics welcome"
              : normalizedKind === "direct"
                ? inbound
                  ? "Outreach message · separate from your community"
                  : "Private with your coach"
                : "Coaching members";

  const scrollToBottom = useCallback((animated = true) => {
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated }));
  }, []);

  // Called whenever the scroll content grows. On the first paint of a freshly
  // opened thread, jump straight to the newest message with no animation so we
  // never visibly scroll through the entire history.
  const handleContentSizeChange = useCallback(() => {
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      scrollRef.current?.scrollToEnd({ animated: false });
      return;
    }
    scrollToBottom();
  }, [scrollToBottom]);

  const load = useCallback(
    async (background = false) => {
      if (background) setRefreshing(true);
      else setLoading(true);
      logChatDebug(background ? "load.start.background" : "load.start", {
        kind,
        coachId,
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
        setAllowUploads(
          result.allow_uploads ??
            (normalizedKind === "ask" || normalizedKind === "direct"),
        );
        setMutedByCoach(result.muted ?? false);
        setError(null);
        markLatestSeen(result.messages);
        if (!background) scrollToBottom(false);
      } catch (cause: unknown) {
        const formatted = formatCoachingChatError(cause);
        logChatError("load.failed", cause, { kind, coachId, formatted });
        setError(formatted);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [accessToken, coachId, kind, markLatestSeen, normalizedKind, scrollToBottom],
  );

  // Drop the previous coach's thread immediately when switching (e.g. Jesse
  // outreach → Gabe) so we never flash the wrong messages under a new title.
  useEffect(() => {
    setMessages([]);
    setCurrentUserId("");
    setError(null);
    setLoading(true);
    setReplyTo(null);
    setActionMessage(null);
    // New thread → land instantly on its newest message on first paint.
    didInitialScrollRef.current = false;
  }, [coachId, normalizedKind]);

  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(true), 8_000);
    return () => clearInterval(interval);
  }, [load]);

  const send = useCallback(async () => {
    const base = prepareChatContent(draft);
    if ((!base && !pendingMedia) || sending) return;
    const content = replyTo ? buildQuotedContent(replyTo, base) : base;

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
      setReplyTo(null);
      setError(null);
      scrollToBottom();
    } catch (cause: unknown) {
      setError(formatCoachingChatError(cause));
    } finally {
      setSending(false);
    }
  }, [accessToken, coachId, draft, kind, pendingMedia, replyTo, scrollToBottom, sending]);

  const copyMessage = useCallback((message: CoachingChatMessage) => {
    const text = (message.content || "").trim() || message.attachments?.[0]?.url || "";
    if (text) void Clipboard.setStringAsync(text);
    setActionMessage(null);
  }, []);

  const startReply = useCallback((message: CoachingChatMessage) => {
    setReplyTo(message);
    setActionMessage(null);
  }, []);

  const toggleLike = useCallback(
    async (message: CoachingChatMessage) => {
      const liked = Boolean(message.liked_by_me);
      const count = message.like_count ?? 0;
      const previous = { liked_by_me: liked, like_count: count };
      const optimistic = {
        liked_by_me: !liked,
        like_count: Math.max(0, count + (liked ? -1 : 1)),
      };
      setMessages((current) =>
        current.map((item) => (item.id === message.id ? { ...item, ...optimistic } : item)),
      );
      try {
        const result = await toggleCoachingChatMessageLike(accessToken, message.id);
        setMessages((current) =>
          current.map((item) =>
            item.id === message.id
              ? { ...item, liked_by_me: result.liked, like_count: result.like_count }
              : item,
          ),
        );
      } catch {
        setMessages((current) =>
          current.map((item) => (item.id === message.id ? { ...item, ...previous } : item)),
        );
      }
    },
    [accessToken],
  );

  const chooseMedia = useCallback(() => {
    setMediaPickerVisible(true);
  }, []);

  const handleMediaSource = useCallback((source: ChatMediaSource) => {
    setMediaPickerVisible(false);
    const pick =
      source === "library" ? pickAskChatMediaFromLibrary : takeAskChatPhotoFromCamera;
    void pick().then((picked) => {
      if (picked) setPendingMedia(picked);
    });
  }, []);

  const canSend = Boolean(prepareChatContent(draft) || pendingMedia);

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
        onContentSizeChange={handleContentSizeChange}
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
          messages.map((message, index) => {
            const mine = message.author.id === currentUserId;
            const standaloneUrl = extractStandaloneUrl(message.content);
            const groupedWithPrev = sameGroup(messages[index - 1], message);
            const lastOfGroup = !sameGroup(message, messages[index + 1]);
            const showAvatar = !mine && !groupedWithPrev;
            const showAuthor = !mine && normalizedKind !== "direct" && !groupedWithPrev;
            return (
              <View
                key={message.id}
                style={[
                  s.messageRow,
                  mine ? s.messageRowMine : null,
                  index === 0 ? null : groupedWithPrev ? s.messageRowGrouped : s.messageRowNewGroup,
                ]}
              >
                {!mine ? (
                  showAvatar ? (
                    <View style={s.avatar}>
                      <Text style={s.avatarText}>{message.author.name.slice(0, 1).toUpperCase()}</Text>
                    </View>
                  ) : (
                    <View style={s.avatarSpacer} />
                  )
                ) : null}
                <View style={[s.messageColumn, mine ? s.messageColumnMine : null]}>
                  {showAuthor ? (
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
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Message actions"
                    accessibilityHint="Copy or reply to this message"
                    onLongPress={() => setActionMessage(message)}
                    delayLongPress={220}
                    style={[s.bubble, mine ? s.bubbleMine : s.bubbleOther]}
                  >
                    <MessageMedia
                      message={message}
                      onOpenImage={setFullscreenImageUrl}
                      audioTint={theme.colors.primary}
                    />
                    {message.content.trim() ? (
                      standaloneUrl && !(hideMeetingLinks && isMeetingUrl(standaloneUrl)) ? (
                        <ChatMeetingButton
                          colors={theme.colors}
                          darkMode={themeMode === "dark"}
                          mine={mine}
                          url={standaloneUrl}
                        />
                      ) : (
                        <LinkifiedText
                          hideMeetingLinks={hideMeetingLinks}
                          linkStyle={mine ? s.messageLinkMine : s.messageLink}
                          style={[s.messageText, mine ? s.messageTextMine : null]}
                        >
                          {stripObjectReplacementChars(message.content)}
                        </LinkifiedText>
                      )
                    ) : null}
                  </Pressable>
                  <WebinarFollowupActions
                    message={message}
                    accessToken={accessToken}
                    themeMode={themeMode}
                    onResponded={() => void load(true)}
                  />
                  {lastOfGroup ? (
                  <View style={[s.messageMetaRow, mine ? s.messageMetaRowMine : null]}>
                    <Text style={[s.timestamp, mine ? s.timestampMine : null]}>
                      {formatChatTimestamp(message.created_at)}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={message.liked_by_me ? "Unlike message" : "Like message"}
                      onPress={() => void toggleLike(message)}
                      style={s.likeButton}
                    >
                      <Ionicons
                        name={message.liked_by_me ? "heart" : "heart-outline"}
                        size={14}
                        color={message.liked_by_me ? theme.colors.primary : theme.colors.textMuted}
                      />
                      {(message.like_count ?? 0) > 0 ? (
                        <Text
                          style={[
                            s.likeCount,
                            message.liked_by_me ? s.likeCountActive : null,
                          ]}
                        >
                          {message.like_count}
                        </Text>
                      ) : null}
                    </Pressable>
                  </View>
                  ) : null}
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
    error,
    handleContentSizeChange,
    load,
    loading,
    messages,
    normalizedKind,
    s,
    theme.colors,
    themeMode,
    toggleLike,
  ]);

  return (
    <KeyboardAvoidingView
      style={s.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={0}
    >
      {embedded ? null : (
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
      )}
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
        {replyTo ? (
          <View style={s.replyBar}>
            <View style={s.replyAccent} />
            <View style={s.replyTextWrap}>
              <Text style={s.replyName} numberOfLines={1}>
                Replying to {replyTo.author.name}
              </Text>
              <Text style={s.replySnippet} numberOfLines={1}>
                {replyPreviewText(replyTo)}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel reply"
              onPress={() => setReplyTo(null)}
              style={s.pendingRemove}
            >
              <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
        ) : null}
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
      {!loading && !(error && messages.length === 0) && !canPost ? (
        <View style={s.readOnlyBanner}>
          <Text style={s.readOnlyText}>
            {mutedByCoach
              ? "You've been muted in this chat by your coach."
              : "Read only. Your coach posts here."}
          </Text>
        </View>
      ) : null}
      <ChatMediaPickerModal
        visible={mediaPickerVisible}
        onClose={() => setMediaPickerVisible(false)}
        onSelect={handleMediaSource}
        themeMode={themeMode}
      />
      <ChatImageLightbox
        url={fullscreenImageUrl}
        onClose={() => setFullscreenImageUrl(null)}
      />
      <FitFoModal
        visible={Boolean(actionMessage)}
        transparent
        animationType="fade"
        onRequestClose={() => setActionMessage(null)}
      >
        <View style={s.actionRoot}>
          <Pressable
            accessibilityLabel="Dismiss"
            onPress={() => setActionMessage(null)}
            style={s.actionBackdrop}
          />
          <Pressable style={s.actionSheet} onPress={() => {}}>
            {actionMessage ? (
              <Text style={s.actionPreview} numberOfLines={2}>
                {replyPreviewText(actionMessage)}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy message"
              onPress={() => actionMessage && copyMessage(actionMessage)}
              style={({ pressed }) => [s.actionRow, pressed ? s.actionRowPressed : null]}
            >
              <Ionicons name="copy-outline" size={20} color={theme.colors.textPrimary} />
              <Text style={s.actionText}>Copy</Text>
            </Pressable>
            <View style={s.actionDivider} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reply to message"
              onPress={() => actionMessage && startReply(actionMessage)}
              style={({ pressed }) => [s.actionRow, pressed ? s.actionRowPressed : null]}
            >
              <Ionicons name="arrow-undo-outline" size={20} color={theme.colors.textPrimary} />
              <Text style={s.actionText}>Reply</Text>
            </Pressable>
          </Pressable>
        </View>
      </FitFoModal>
      <HiddenInputAccessory />
    </KeyboardAvoidingView>
  );
}

const CHAT_GUTTER = 16;

function createStyles(mode: ThemeMode, bottomInset: number, embedded = false) {
  const theme = getTheme(mode);
  const c = theme.colors;
  // Full-screen chat must clear the home indicator itself; embedded inside the
  // low-tier community tab the bottom tab bar already owns that inset, so adding
  // it again just leaves a large empty gap under the composer.
  const composerBottomPad = embedded ? 10 : Math.max(bottomInset + 10, 16);
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    subheaderWrap: { alignItems: "center", marginTop: 4, paddingBottom: 10 },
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
    messages: {
      paddingHorizontal: CHAT_GUTTER,
      paddingTop: 8,
      paddingBottom: 20,
    },
    emptyMessages: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 28 },
    emptyState: { alignItems: "center", maxWidth: 290 },
    emptyIcon: { width: 52, height: 52, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceMuted, marginBottom: 14 },
    emptyTitle: { fontFamily: F.display, fontSize: 21, color: c.textPrimary, marginBottom: 7 },
    emptyCopy: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary, textAlign: "center" },
    messageRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      maxWidth: "84%",
    },
    messageRowMine: { alignSelf: "flex-end" },
    messageRowGrouped: { marginTop: 2 },
    messageRowNewGroup: { marginTop: 14 },
    avatar: {
      width: 30,
      height: 30,
      borderRadius: 12,
      backgroundColor: c.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 2,
    },
    avatarSpacer: { width: 30 },
    avatarText: { fontFamily: F.bold, fontSize: 12, color: c.textSecondary },
    messageColumn: { alignItems: "flex-start", flexShrink: 1, minWidth: 0 },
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
    messageLink: { color: c.primary, textDecorationLine: "underline" },
    messageLinkMine: { color: c.primarySoftText, textDecorationLine: "underline" },
    timestamp: { fontFamily: F.medium, fontSize: 10, color: c.textMuted },
    timestampMine: { marginRight: 0 },
    messageMetaRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      marginLeft: 3,
      marginTop: 4,
    },
    messageMetaRowMine: {
      justifyContent: "flex-end",
      marginLeft: 0,
      marginRight: 3,
    },
    likeButton: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
      paddingVertical: 2,
    },
    likeCount: {
      fontFamily: F.bold,
      fontSize: 11,
      color: c.textMuted,
    },
    likeCountActive: {
      color: c.primary,
    },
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
    composerShell: {
      paddingHorizontal: CHAT_GUTTER,
      paddingTop: 10,
      paddingBottom: composerBottomPad,
      backgroundColor: c.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
    },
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
    replyBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
    },
    replyAccent: {
      width: 3,
      alignSelf: "stretch",
      borderRadius: 2,
      backgroundColor: c.primary,
    },
    replyTextWrap: { flex: 1, minWidth: 0 },
    replyName: { fontFamily: F.semiBold, fontSize: 12, color: c.primary },
    replySnippet: { fontFamily: F.regular, fontSize: 13, color: c.textSecondary, marginTop: 1 },
    actionRoot: { flex: 1, justifyContent: "flex-end" },
    actionBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.45)" },
    actionSheet: {
      marginHorizontal: 12,
      marginBottom: Math.max(bottomInset + 12, 16),
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      overflow: "hidden",
    },
    actionPreview: {
      fontFamily: F.regular,
      fontSize: 13,
      color: c.textMuted,
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 6,
    },
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 18,
      paddingVertical: 16,
    },
    actionRowPressed: { backgroundColor: c.surfaceMuted },
    actionText: { fontFamily: F.semiBold, fontSize: 16, color: c.textPrimary },
    actionDivider: { height: StyleSheet.hairlineWidth, backgroundColor: c.borderSoft },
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
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: 20,
      paddingLeft: 14,
      paddingVertical: 6,
      paddingRight: 6,
      backgroundColor: c.background,
    },
    attachButton: {
      width: 34,
      height: 38,
      alignItems: "center",
      justifyContent: "center",
    },
    // No custom fontFamily — system font keeps emoji/Genmoji as real Unicode.
    input: {
      flex: 1,
      maxHeight: 110,
      minHeight: 38,
      paddingTop: 9,
      paddingBottom: 8,
      paddingRight: 4,
      color: c.textPrimary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 20,
    },
    sendButton: { width: 38, height: 38, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: c.primary },
    sendButtonDisabled: { backgroundColor: c.surfaceStrong },
    readOnlyBanner: {
      paddingHorizontal: CHAT_GUTTER,
      paddingTop: 10,
      paddingBottom: embedded ? 12 : Math.max(bottomInset, 12),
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
