import { Image, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import type { WorkoutPost } from "../../types";
import { getTheme, type ThemeMode } from "../../theme";

interface PostCardProps {
  post: WorkoutPost;
  onDelete?: (post: WorkoutPost) => void;
  themeMode?: ThemeMode;
  /** Flat layout inside a parent ProfileSection card. */
  embedded?: boolean;
  /** Suppress top divider for the first item in an embedded list. */
  embeddedFirst?: boolean;
}

function relativeDate(iso: string | null): string {
  if (!iso) {
    return "";
  }
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) {
    return "";
  }
  const diffMs = Date.now() - time;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function buildChips(post: WorkoutPost): string[] {
  const chips: string[] = [];
  const { stats } = post;
  if (stats?.durationMin) {
    chips.push(`${stats.durationMin} min`);
  }
  if (stats?.exerciseCount) {
    chips.push(`${stats.exerciseCount} exercises`);
  }
  if (stats?.totalVolumeLbs) {
    chips.push(`${Math.round(stats.totalVolumeLbs).toLocaleString()} lb`);
  }
  return chips;
}

/** A single workout-feed post: optional photo, caption, workout title + stat chips. */
export function PostCard({
  post,
  onDelete,
  themeMode = "dark",
  embedded = false,
  embeddedFirst = false,
}: PostCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const chips = buildChips(post);
  const title = post.stats?.title;

  return (
    <View
      style={[
        styles.card,
        embedded ? styles.cardEmbedded : null,
        embedded && embeddedFirst ? styles.cardEmbeddedFirst : null,
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.topCopy}>
          {title ? (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          <Text style={styles.date}>{relativeDate(post.created_at)}</Text>
        </View>
        {onDelete ? (
          <Pressable
            accessibilityLabel="Post options"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => onDelete(post)}
            style={styles.menuButton}
          >
            <Ionicons color={theme.colors.textMuted} name="ellipsis-horizontal" size={18} />
          </Pressable>
        ) : null}
      </View>

      {post.caption ? <Text style={styles.caption}>{post.caption}</Text> : null}

      {post.photo_url ? (
        <Image
          resizeMode="cover"
          source={{ uri: post.photo_url }}
          style={styles.photo}
        />
      ) : null}

      {chips.length > 0 ? (
        <View style={styles.chipRow}>
          {chips.map((chip) => (
            <View key={chip} style={styles.chip}>
              <Text style={styles.chipText}>{chip}</Text>
            </View>
          ))}
          {post.stats?.streakDays ? (
            <View style={[styles.chip, styles.streakChip]}>
              <Ionicons color={theme.colors.primary} name="flame" size={12} />
              <Text style={[styles.chipText, styles.streakChipText]}>
                {post.stats.streakDays}-day streak
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 16,
      gap: 10,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    cardEmbedded: {
      borderRadius: 0,
      backgroundColor: "transparent",
      paddingHorizontal: 0,
      paddingTop: 14,
      borderWidth: 0,
      shadowOpacity: 0,
      elevation: 0,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    cardEmbeddedFirst: {
      paddingTop: 0,
      borderTopWidth: 0,
    },
    topRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 10,
    },
    topCopy: {
      flex: 1,
      gap: 2,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    date: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    menuButton: {
      width: 28,
      height: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    caption: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 21,
      fontFamily: "satoshi",
    },
    photo: {
      width: "100%",
      aspectRatio: 4 / 5,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    chipText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    streakChip: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
    },
    streakChipText: {
      color: theme.colors.primary,
    },
  });
