import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  REACTION_EMOJI,
  REACTION_LABEL,
  REACTION_ORDER,
  type ReactionKind,
} from "../../lib/community";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

export interface ReactionBarProps {
  counts: Partial<Record<ReactionKind, number>> | null | undefined;
  total: number;
  mine: ReactionKind[];
  commentCount: number;
  /** Toggle one reaction. The parent owns the optimistic update. */
  onReact: (kind: ReactionKind) => void;
  onOpenComments: () => void;
  /** Optional: share this post outside the app (system share sheet). */
  onShare?: () => void;
  themeMode?: ThemeMode;
}

/**
 * The engagement row under a feed post.
 *
 * Deliberately restrained: three reactions rendered inline, one total count, and
 * a comment affordance. There is no picker modal and no stacked-avatar emoji
 * pile — a long-press popover and a wall of nine emoji is what makes a feed read
 * as busy rather than premium. Every reaction is one tap, always visible, and a
 * second tap on your own reaction removes it.
 */
export function ReactionBar({
  counts,
  total,
  mine,
  commentCount,
  onReact,
  onOpenComments,
  onShare,
  themeMode = "dark",
}: ReactionBarProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const handleReact = useCallback(
    (kind: ReactionKind) => () => onReact(kind),
    [onReact],
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        {REACTION_ORDER.map((kind) => {
          const count = counts?.[kind] ?? 0;
          const active = mine.includes(kind);
          return (
            <Pressable
              accessibilityLabel={
                active
                  ? `Remove your ${REACTION_LABEL[kind]} reaction`
                  : REACTION_LABEL[kind]
              }
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              hitSlop={6}
              key={kind}
              onPress={handleReact(kind)}
              style={({ pressed }) => [
                styles.pill,
                active ? styles.pillActive : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text style={styles.glyph} translate={false}>
                {REACTION_EMOJI[kind]}
              </Text>
              {count > 0 ? (
                <Text
                  style={[styles.count, active ? styles.countActive : null]}
                  translate={false}
                >
                  {count}
                </Text>
              ) : null}
            </Pressable>
          );
        })}

        <View style={styles.spacer} />

        <Pressable
          accessibilityLabel={
            commentCount > 0
              ? `${commentCount} comments. Opens the thread.`
              : "Add a comment"
          }
          accessibilityRole="button"
          hitSlop={6}
          onPress={onOpenComments}
          style={({ pressed }) => [
            styles.commentBtn,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons
            color={theme.colors.textMuted}
            name="chatbubble-outline"
            size={15}
          />
          {commentCount > 0 ? (
            <Text style={styles.commentCount} translate={false}>
              {commentCount}
            </Text>
          ) : null}
        </Pressable>

        {onShare ? (
          <Pressable
            accessibilityLabel="Share this post outside FitFo"
            accessibilityRole="button"
            hitSlop={6}
            onPress={onShare}
            style={({ pressed }) => [
              styles.commentBtn,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons
              color={theme.colors.textMuted}
              name="share-outline"
              size={15}
            />
          </Pressable>
        ) : null}
      </View>

      {total > 0 ? (
        <Pressable
          accessibilityLabel={`${total} reactions. Opens the thread.`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={onOpenComments}
        >
          <Text style={styles.summary} translate={false}>
            {total === 1 ? "1 reaction" : `${total} reactions`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    wrap: {
      marginTop: 14,
      paddingTop: 11,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      gap: 7,
    },
    row: { flexDirection: "row", alignItems: "center", gap: 7 },
    spacer: { flex: 1 },
    pressed: { opacity: 0.55 },
    // Reaction pills sit flat against the card until you've used one, so an
    // untouched post shows three quiet glyphs rather than three filled buttons.
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minWidth: 34,
      justifyContent: "center",
      paddingHorizontal: 9,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    pillActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    glyph: { fontSize: 14, lineHeight: 18 },
    count: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
    },
    countActive: { color: theme.colors.primary },
    commentBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 4,
      paddingVertical: 6,
    },
    commentCount: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
    },
    summary: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11.5,
      letterSpacing: -0.1,
    },
  });
