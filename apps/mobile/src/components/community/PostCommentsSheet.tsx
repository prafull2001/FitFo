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
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "../LocalizedText";
import { ReactionPickerSheet } from "./ReactionBar";
import { FitFoModal } from "../../lib/appInsets";
import {
  createCommunityComment,
  deleteCommunityComment,
  getCommunityComments,
  reactToCommunityComment,
  REACTION_EMOJI,
  REACTION_LABEL,
  topReactionKinds,
  type CommunityAuthor,
  type CommunityComment,
  type ReactionKind,
} from "../../lib/community";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

const MAX_LEN = 2000;

interface PostCommentsSheetProps {
  visible: boolean;
  postId: string | null;
  accessToken: string | null;
  themeMode?: ThemeMode;
  onClose: () => void;
  /** Keeps the feed card's count in sync with what happened in here. */
  onCommentCountChange?: (postId: string, count: number) => void;
  onOpenProfile?: (author: CommunityAuthor) => void;
  /** Headline of the post being discussed, shown as context at the top. */
  postSummary?: string | null;
}

/** One flattened row so replies can share the FlatList with their parents. */
type Row =
  | { type: "comment"; comment: CommunityComment }
  | { type: "reply"; comment: CommunityComment };

function flatten(comments: CommunityComment[]): Row[] {
  const rows: Row[] = [];
  for (const comment of comments) {
    rows.push({ type: "comment", comment });
    for (const reply of comment.replies ?? []) {
      rows.push({ type: "reply", comment: reply });
    }
  }
  return rows;
}

function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)}m`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)}h`;
  const d = h / 24;
  if (d < 7) return `${Math.floor(d)}d`;
  return `${Math.floor(d / 7)}w`;
}

/**
 * The comment thread for one feed post: top-level comments newest-first, one
 * level of replies, per-comment reactions, and a composer that switches into
 * reply mode.
 *
 * Reactions and deletes are applied optimistically against local state and
 * reconciled from the server response, so the thread never feels laggy on a
 * slow connection.
 */
export function PostCommentsSheet({
  visible,
  postId,
  accessToken,
  themeMode = "dark",
  onClose,
  onCommentCountChange,
  onOpenProfile,
  postSummary = null,
}: PostCommentsSheetProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const [comments, setComments] = useState<CommunityComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<CommunityComment | null>(null);
  const [pickerFor, setPickerFor] = useState<CommunityComment | null>(null);

  const load = useCallback(async () => {
    if (!postId || !accessToken) return;
    setLoading(true);
    setError(null);
    try {
      setComments(await getCommunityComments(accessToken, postId));
    } catch (cause: unknown) {
      setError(
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't load comments.",
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, postId]);

  useEffect(() => {
    if (!visible) {
      // Reset so reopening on a different post never flashes stale comments.
      setComments([]);
      setDraft("");
      setReplyTo(null);
      setError(null);
      return;
    }
    void load();
  }, [load, visible]);

  const submit = useCallback(async () => {
    const body = draft.trim();
    if (!body || sending || !postId || !accessToken) return;
    setSending(true);
    try {
      const result = await createCommunityComment(
        accessToken,
        postId,
        body,
        replyTo?.id ?? null,
      );
      const created = result.comment;
      setComments((current) => {
        if (!replyTo) {
          return [created, ...current];
        }
        return current.map((c) =>
          c.id === (replyTo.parent_comment_id ?? replyTo.id)
            ? {
                ...c,
                reply_count: c.reply_count + 1,
                replies: [...(c.replies ?? []), created],
              }
            : c,
        );
      });
      onCommentCountChange?.(postId, result.comment_count);
      setDraft("");
      setReplyTo(null);
      setError(null);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't post that comment.",
      );
    } finally {
      setSending(false);
    }
  }, [accessToken, draft, onCommentCountChange, postId, replyTo, sending]);

  /** Apply a patch to a comment wherever it sits in the tree. */
  const patchComment = useCallback(
    (commentId: string, patch: Partial<CommunityComment>) => {
      setComments((current) =>
        current.map((c) => {
          if (c.id === commentId) return { ...c, ...patch };
          if (!c.replies?.length) return c;
          return {
            ...c,
            replies: c.replies.map((r) =>
              r.id === commentId ? { ...r, ...patch } : r,
            ),
          };
        }),
      );
    },
    [],
  );

  const react = useCallback(
    async (comment: CommunityComment, kind: ReactionKind) => {
      if (!accessToken) return;
      const had = comment.my_reactions.includes(kind);
      // Optimistic: flip the reaction locally, then trust the server's counts.
      patchComment(comment.id, {
        my_reactions: had
          ? comment.my_reactions.filter((k) => k !== kind)
          : [...comment.my_reactions, kind],
        reaction_count: Math.max(0, comment.reaction_count + (had ? -1 : 1)),
        reaction_counts: {
          ...comment.reaction_counts,
          [kind]: Math.max(0, (comment.reaction_counts[kind] ?? 0) + (had ? -1 : 1)),
        },
      });
      try {
        const result = await reactToCommunityComment(
          accessToken,
          comment.id,
          kind,
        );
        patchComment(comment.id, {
          my_reactions: result.my_reactions,
          reaction_count: result.reaction_count,
          reaction_counts: result.reaction_counts,
        });
      } catch {
        // Roll back to the pre-tap state.
        patchComment(comment.id, {
          my_reactions: comment.my_reactions,
          reaction_count: comment.reaction_count,
          reaction_counts: comment.reaction_counts,
        });
      }
    },
    [accessToken, patchComment],
  );

  const remove = useCallback(
    async (comment: CommunityComment) => {
      if (!accessToken || !postId) return;
      try {
        const result = await deleteCommunityComment(accessToken, comment.id);
        setComments((current) =>
          current
            .filter((c) => c.id !== comment.id)
            .map((c) => ({
              ...c,
              replies: (c.replies ?? []).filter((r) => r.id !== comment.id),
            })),
        );
        onCommentCountChange?.(postId, result.comment_count);
      } catch (cause: unknown) {
        Alert.alert(
          "Delete comment",
          cause instanceof Error ? cause.message : "Couldn't delete that.",
        );
      }
    },
    [accessToken, onCommentCountChange, postId],
  );

  const openActions = useCallback(
    (comment: CommunityComment) => {
      const buttons: {
        text: string;
        style?: "cancel" | "destructive" | "default";
        onPress?: () => void;
      }[] = [
        {
          text: "Reply",
          onPress: () => {
            setReplyTo(comment);
            requestAnimationFrame(() => inputRef.current?.focus());
          },
        },
      ];
      if (comment.mine) {
        buttons.push({
          text: "Delete",
          style: "destructive",
          onPress: () => void remove(comment),
        });
      }
      buttons.push({ text: "Cancel", style: "cancel" });
      Alert.alert(
        comment.mine ? "Your comment" : comment.author.name,
        comment.body.slice(0, 140),
        buttons,
      );
    },
    [remove],
  );

  const rows = useMemo(() => flatten(comments), [comments]);

  const renderRow = useCallback(
    ({ item }: { item: Row }) => (
      <CommentRow
        comment={item.comment}
        isReply={item.type === "reply"}
        onLongPress={() => openActions(item.comment)}
        onOpenPicker={() => setPickerFor(item.comment)}
        onOpenProfile={onOpenProfile}
        onReply={() => {
          setReplyTo(item.comment);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
        onToggleLike={() => void react(item.comment, "like")}
        styles={styles}
        theme={theme}
      />
    ),
    [onOpenProfile, openActions, react, styles, theme],
  );

  const canSend = Boolean(draft.trim()) && !sending;

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close comments"
          onPress={onClose}
          style={styles.dismiss}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.sheet}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.headerTitle}>
              {rows.length === 0
                ? "Comments"
                : rows.length === 1
                  ? "1 comment"
                  : `${rows.length} comments`}
            </Text>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Ionicons
                color={theme.colors.textSecondary}
                name="close"
                size={19}
              />
            </Pressable>
          </View>
          {postSummary ? (
            <Text numberOfLines={2} style={styles.postContext} translate={false}>
              {postSummary}
            </Text>
          ) : null}

          {loading && rows.length === 0 ? (
            <View style={styles.centered}>
              <ActivityIndicator color={theme.colors.primary} />
            </View>
          ) : (
            <FlatList
              contentContainerStyle={[
                styles.list,
                rows.length === 0 ? styles.listEmpty : null,
              ]}
              data={rows}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(row) => row.comment.id}
              ListEmptyComponent={
                <View style={styles.empty}>
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="chatbubble-ellipses-outline"
                    size={30}
                  />
                  <Text style={styles.emptyTitle}>No comments yet</Text>
                  <Text style={styles.emptyBody}>
                    Be the first to say something. Hype them up or ask how they
                    trained it.
                  </Text>
                </View>
              }
              renderItem={renderRow}
              style={styles.listWrap}
            />
          )}

          {error ? (
            <Text style={styles.error} translate={false}>
              {error}
            </Text>
          ) : null}

          {replyTo ? (
            <View style={styles.replyBanner}>
              <Ionicons
                color={theme.colors.primary}
                name="arrow-undo-outline"
                size={14}
              />
              <Text numberOfLines={1} style={styles.replyBannerText}>
                {`Replying to ${replyTo.author.name}`}
              </Text>
              <Pressable
                accessibilityLabel="Cancel reply"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setReplyTo(null)}
              >
                <Ionicons
                  color={theme.colors.textMuted}
                  name="close"
                  size={15}
                />
              </Pressable>
            </View>
          ) : null}

          <View
            style={[
              styles.composer,
              { paddingBottom: Math.max(insets.bottom, 10) },
            ]}
          >
            <TextInput
              editable={!sending}
              maxLength={MAX_LEN}
              multiline
              onChangeText={setDraft}
              placeholder={replyTo ? "Write a reply…" : "Add a comment…"}
              placeholderTextColor={theme.colors.textMuted}
              ref={inputRef}
              style={styles.input}
              value={draft}
            />
            <Pressable
              accessibilityLabel="Post comment"
              accessibilityRole="button"
              disabled={!canSend}
              onPress={() => void submit()}
              style={[styles.sendBtn, !canSend ? styles.sendBtnDisabled : null]}
            >
              {sending ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Ionicons color="#FFFFFF" name="arrow-up" size={18} />
              )}
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </View>

      <ReactionPickerSheet
        mine={pickerFor?.my_reactions ?? []}
        onClose={() => setPickerFor(null)}
        onPick={(kind) => {
          const target = pickerFor;
          setPickerFor(null);
          if (target) void react(target, kind);
        }}
        themeMode={themeMode}
        visible={pickerFor != null}
      />
    </FitFoModal>
  );
}

function CommentRow({
  comment,
  isReply,
  onLongPress,
  onOpenPicker,
  onOpenProfile,
  onReply,
  onToggleLike,
  styles,
  theme,
}: {
  comment: CommunityComment;
  isReply: boolean;
  onLongPress: () => void;
  onOpenPicker: () => void;
  onOpenProfile?: (author: CommunityAuthor) => void;
  onReply: () => void;
  onToggleLike: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const shown = topReactionKinds(comment.reaction_counts, 3);
  const myPrimary = comment.my_reactions[0] ?? null;
  const canOpenProfile = Boolean(
    onOpenProfile && comment.author.profile_id && !comment.mine,
  );

  return (
    <Pressable
      delayLongPress={260}
      onLongPress={onLongPress}
      style={[styles.row, isReply ? styles.rowReply : null]}
    >
      <Pressable
        accessibilityRole={canOpenProfile ? "button" : undefined}
        disabled={!canOpenProfile}
        onPress={() => onOpenProfile?.(comment.author)}
      >
        {comment.author.avatar_url ? (
          <Image
            source={{ uri: comment.author.avatar_url }}
            style={isReply ? styles.avatarSmall : styles.avatar}
          />
        ) : (
          <View
            style={[
              isReply ? styles.avatarSmall : styles.avatar,
              styles.avatarFallback,
            ]}
          >
            <Text style={styles.avatarInitial} translate={false}>
              {(comment.author.name || "?").trim().charAt(0).toUpperCase()}
            </Text>
          </View>
        )}
      </Pressable>

      <View style={styles.rowBody}>
        <View style={styles.bubble}>
          <View style={styles.bubbleHead}>
            <Text numberOfLines={1} style={styles.authorName} translate={false}>
              {comment.author.handle
                ? `@${comment.author.handle}`
                : comment.author.name}
            </Text>
            {comment.author.verified ? (
              <Ionicons
                color={theme.colors.coachAccent}
                name="checkmark-circle"
                size={12}
              />
            ) : null}
            <Text style={styles.time} translate={false}>
              {timeAgo(comment.created_at)}
            </Text>
          </View>
          <Text style={styles.body} translate={false}>
            {comment.body}
          </Text>
        </View>

        <View style={styles.rowActions}>
          <Pressable
            accessibilityHint="Hold for more reactions"
            accessibilityLabel={
              myPrimary
                ? `Remove your ${REACTION_LABEL[myPrimary]} reaction`
                : "Like this comment"
            }
            accessibilityRole="button"
            delayLongPress={220}
            hitSlop={6}
            onLongPress={onOpenPicker}
            onPress={onToggleLike}
          >
            <Text
              style={[
                styles.rowActionText,
                myPrimary ? styles.rowActionTextOn : null,
              ]}
            >
              {myPrimary ? REACTION_LABEL[myPrimary] : "Like"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Reply to this comment"
            accessibilityRole="button"
            hitSlop={6}
            onPress={onReply}
          >
            <Text style={styles.rowActionText}>Reply</Text>
          </Pressable>
          {shown.length > 0 ? (
            <View style={styles.rowReactions}>
              {shown.map((kind) => (
                <Text key={kind} style={styles.rowEmoji} translate={false}>
                  {REACTION_EMOJI[kind]}
                </Text>
              ))}
              <Text style={styles.rowReactionCount} translate={false}>
                {comment.reaction_count}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    dismiss: { flex: 1 },
    sheet: {
      maxHeight: "88%",
      minHeight: "58%",
      backgroundColor: theme.colors.background,
      borderTopLeftRadius: theme.radii.xlarge,
      borderTopRightRadius: theme.radii.xlarge,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.surfaceStrong,
      marginBottom: 10,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 8,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.2,
    },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    postContext: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12.5,
      lineHeight: 18,
      paddingHorizontal: 16,
      paddingBottom: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    centered: { flex: 1, alignItems: "center", justifyContent: "center" },
    listWrap: { flex: 1 },
    list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 14 },
    listEmpty: { flexGrow: 1, justifyContent: "center" },
    empty: { alignItems: "center", gap: 8, paddingHorizontal: 28 },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      marginTop: 4,
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13.5,
      lineHeight: 19,
      textAlign: "center",
    },
    // Comment row
    row: { flexDirection: "row", gap: 10 },
    rowReply: { paddingLeft: 34 },
    avatar: { width: 34, height: 34, borderRadius: 17 },
    avatarSmall: { width: 27, height: 27, borderRadius: 14 },
    avatarFallback: {
      backgroundColor: theme.colors.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarInitial: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    rowBody: { flex: 1, minWidth: 0, gap: 4 },
    bubble: {
      backgroundColor: theme.colors.surface,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 9,
      gap: 3,
    },
    bubbleHead: { flexDirection: "row", alignItems: "center", gap: 5 },
    authorName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
      flexShrink: 1,
      letterSpacing: -0.2,
    },
    time: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11.5,
    },
    body: {
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 14.5,
      lineHeight: 20,
    },
    rowActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      paddingLeft: 4,
    },
    rowActionText: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    rowActionTextOn: { color: theme.colors.primary },
    rowReactions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      marginLeft: "auto",
    },
    rowEmoji: { fontSize: 12 },
    rowReactionCount: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 11.5,
      marginLeft: 2,
    },
    // Composer
    error: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 12.5,
      paddingHorizontal: 16,
      paddingBottom: 6,
    },
    replyBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginHorizontal: 16,
      marginBottom: 6,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceMuted,
    },
    replyBannerText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    composer: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
    },
    input: {
      flex: 1,
      maxHeight: 110,
      minHeight: 40,
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 20,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 10,
      borderRadius: 20,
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
    sendBtnDisabled: { opacity: 0.4 },
  });
