import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { FitFoModal } from "../../lib/appInsets";
import {
  DEFAULT_REACTION,
  REACTION_EMOJI,
  REACTION_LABEL,
  REACTION_ORDER,
  topReactionKinds,
  type ReactionKind,
} from "../../lib/community";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

export interface ReactionBarProps {
  counts: Partial<Record<ReactionKind, number>> | null | undefined;
  total: number;
  mine: ReactionKind[];
  commentCount: number;
  /** Toggle one reaction. Parent owns the optimistic update. */
  onReact: (kind: ReactionKind) => void;
  onOpenComments: () => void;
  onShare?: () => void;
  themeMode?: ThemeMode;
  /** Compact spacing for dense lists. */
  compact?: boolean;
}

/**
 * The engagement row under a feed post: reaction summary, a react button that
 * opens the full emoji palette on long-press, and a comment count.
 *
 * Tap reacts with the default (🔥) the way a Like button would; long-press opens
 * the picker. The picker is a sheet rather than an inline tray because an inline
 * popover gets clipped by the FlatList row on Android.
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
  compact = false,
}: ReactionBarProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [pickerOpen, setPickerOpen] = useState(false);

  const shown = useMemo(() => topReactionKinds(counts), [counts]);
  // The reaction the button reflects: whichever the viewer picked, else 🔥.
  const myPrimary = mine[0] ?? null;
  const reacted = mine.length > 0;

  const handlePick = useCallback(
    (kind: ReactionKind) => {
      setPickerOpen(false);
      onReact(kind);
    },
    [onReact],
  );

  const handleQuickReact = useCallback(() => {
    // Tapping while already reacted removes the reaction you have, so the
    // button is a true toggle rather than a way to stack a second one.
    onReact(myPrimary ?? DEFAULT_REACTION);
  }, [myPrimary, onReact]);

  return (
    <View style={[styles.wrap, compact ? styles.wrapCompact : null]}>
      {shown.length > 0 || commentCount > 0 ? (
        <View style={styles.summaryRow}>
          {shown.length > 0 ? (
            <Pressable
              accessibilityLabel={`${total} reactions. Opens comments.`}
              accessibilityRole="button"
              hitSlop={6}
              onPress={onOpenComments}
              style={({ pressed }) => [
                styles.summaryChip,
                pressed ? styles.pressed : null,
              ]}
            >
              <View style={styles.emojiStack}>
                {shown.map((kind, index) => (
                  <View
                    key={kind}
                    style={[
                      styles.emojiBubble,
                      index > 0 ? styles.emojiBubbleOverlap : null,
                    ]}
                  >
                    <Text style={styles.emojiSmall} translate={false}>
                      {REACTION_EMOJI[kind]}
                    </Text>
                  </View>
                ))}
              </View>
              <Text style={styles.summaryCount} translate={false}>
                {total}
              </Text>
            </Pressable>
          ) : (
            <View />
          )}
          {commentCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={onOpenComments}
              style={({ pressed }) => [pressed ? styles.pressed : null]}
            >
              <Text style={styles.summaryMeta} translate={false}>
                {commentCount === 1 ? "1 comment" : `${commentCount} comments`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.actionRow}>
        <Pressable
          accessibilityHint="Hold for more reactions"
          accessibilityLabel={
            reacted
              ? `Remove your ${REACTION_LABEL[myPrimary ?? DEFAULT_REACTION]} reaction`
              : "React to this post"
          }
          accessibilityRole="button"
          delayLongPress={220}
          onLongPress={() => setPickerOpen(true)}
          onPress={handleQuickReact}
          style={({ pressed }) => [
            styles.actionBtn,
            pressed ? styles.pressed : null,
          ]}
        >
          {reacted && myPrimary ? (
            <Text style={styles.actionEmoji} translate={false}>
              {REACTION_EMOJI[myPrimary]}
            </Text>
          ) : (
            <Ionicons
              color={theme.colors.textSecondary}
              name="flame-outline"
              size={17}
            />
          )}
          <Text
            style={[styles.actionLabel, reacted ? styles.actionLabelOn : null]}
          >
            {reacted && myPrimary ? REACTION_LABEL[myPrimary] : "React"}
          </Text>
        </Pressable>

        <Pressable
          accessibilityLabel="Comment on this post"
          accessibilityRole="button"
          onPress={onOpenComments}
          style={({ pressed }) => [
            styles.actionBtn,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons
            color={theme.colors.textSecondary}
            name="chatbubble-outline"
            size={16}
          />
          <Text style={styles.actionLabel}>Comment</Text>
        </Pressable>

        {onShare ? (
          <Pressable
            accessibilityLabel="Share this post"
            accessibilityRole="button"
            onPress={onShare}
            style={({ pressed }) => [
              styles.actionBtn,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons
              color={theme.colors.textSecondary}
              name="arrow-redo-outline"
              size={16}
            />
            <Text style={styles.actionLabel}>Share</Text>
          </Pressable>
        ) : null}
      </View>

      <ReactionPickerSheet
        mine={mine}
        onClose={() => setPickerOpen(false)}
        onPick={handlePick}
        themeMode={themeMode}
        visible={pickerOpen}
      />
    </View>
  );
}

/** The full emoji palette. Also used for comment reactions. */
export function ReactionPickerSheet({
  visible,
  mine,
  onPick,
  onClose,
  themeMode = "dark",
}: {
  visible: boolean;
  mine: ReactionKind[];
  onPick: (kind: ReactionKind) => void;
  onClose: () => void;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  return (
    <FitFoModal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.pickerBackdrop}>
        <Pressable
          accessibilityLabel="Close reactions"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            styles.pickerSheet,
            { paddingBottom: Math.max(insets.bottom, 14) + 6 },
          ]}
        >
          <View style={styles.pickerHandle} />
          <Text style={styles.pickerTitle}>Pick a reaction</Text>
          <View style={styles.pickerGrid}>
            {REACTION_ORDER.map((kind) => {
              const active = mine.includes(kind);
              return (
                <Pressable
                  accessibilityLabel={REACTION_LABEL[kind]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  key={kind}
                  onPress={() => onPick(kind)}
                  style={({ pressed }) => [
                    styles.pickerItem,
                    active ? styles.pickerItemActive : null,
                    pressed ? styles.pickerItemPressed : null,
                  ]}
                >
                  <Text style={styles.pickerEmoji} translate={false}>
                    {REACTION_EMOJI[kind]}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.pickerLabel,
                      active ? styles.pickerLabelActive : null,
                    ]}
                  >
                    {REACTION_LABEL[kind]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    wrap: { marginTop: 12, gap: 8 },
    wrapCompact: { marginTop: 8, gap: 6 },
    pressed: { opacity: 0.6 },
    // Summary line (emoji stack + counts)
    summaryRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 22,
    },
    summaryChip: { flexDirection: "row", alignItems: "center", gap: 6 },
    emojiStack: { flexDirection: "row", alignItems: "center" },
    emojiBubble: {
      width: 20,
      height: 20,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1.5,
      borderColor: theme.colors.background,
    },
    emojiBubbleOverlap: { marginLeft: -7 },
    emojiSmall: { fontSize: 11 },
    summaryCount: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    summaryMeta: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12.5,
    },
    // Action buttons
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      paddingTop: 8,
    },
    actionBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 7,
      borderRadius: 10,
    },
    actionEmoji: { fontSize: 16 },
    actionLabel: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 13,
      letterSpacing: -0.1,
    },
    actionLabelOn: { color: theme.colors.primary },
    // Picker sheet
    pickerBackdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    pickerSheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: theme.radii.xlarge,
      borderTopRightRadius: theme.radii.xlarge,
      paddingHorizontal: 14,
      paddingTop: 10,
    },
    pickerHandle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.surfaceStrong,
      marginBottom: 12,
    },
    pickerTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      marginBottom: 12,
      textAlign: "center",
    },
    pickerGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      gap: 8,
    },
    pickerItem: {
      width: "31%",
      alignItems: "center",
      gap: 4,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    pickerItemActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    pickerItemPressed: { opacity: 0.7 },
    pickerEmoji: { fontSize: 26 },
    pickerLabel: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 11.5,
    },
    pickerLabelActive: { color: theme.colors.primary },
  });
