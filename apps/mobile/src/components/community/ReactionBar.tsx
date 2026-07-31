import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";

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
  /** Toggle one reaction. The parent owns the optimistic update. */
  onReact: (kind: ReactionKind) => void;
  themeMode?: ThemeMode;
}

/**
 * The engagement row under a feed post — just the 🔥 reaction.
 * Second tap on your own reaction removes it.
 */
export function ReactionBar({
  counts,
  total,
  mine,
  onReact,
  themeMode = "dark",
}: ReactionBarProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const handleReact = useCallback(
    (kind: ReactionKind) => () => onReact(kind),
    [onReact],
  );

  if (REACTION_ORDER.length === 0) {
    return null;
  }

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
      </View>

      {total > 0 ? (
        <Text style={styles.summary} translate={false}>
          {total === 1 ? "1 reaction" : `${total} reactions`}
        </Text>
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
    pressed: { opacity: 0.55 },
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
    summary: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11.5,
      letterSpacing: -0.1,
    },
  });
