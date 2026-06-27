import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { FitfoLoadingAnimation } from "../FitfoLoadingAnimation";
import { CreatorAvatar } from "../CreatorAvatar";
import { type CreatorWorkoutCatalog } from "../../lib/creatorWorkouts";
import { getTheme, type ThemeMode } from "../../theme";
import { coachingCardBorder } from "./coachingTabStyles";

function formatMemberCount(count: number | null | undefined): string {
  const n = count ?? 0;
  if (n === 1) return "1 member";
  return `${n} members`;
}

function CoachDiscoverCard({
  creator,
  fullBleed = false,
  onPress,
  themeMode = "dark",
}: {
  creator: CreatorWorkoutCatalog;
  fullBleed?: boolean;
  onPress: () => void;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${creator.communityName || creator.name}'s profile`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        fullBleed ? styles.cardFullBleed : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={[styles.hero, fullBleed ? styles.heroFullBleed : null]}>
        <CreatorAvatar
          creator={creator}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
        <LinearGradient
          colors={["rgba(0,0,0,0)", "rgba(0,0,0,0.45)"]}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
      </View>

      <View style={[styles.meta, fullBleed ? styles.metaFullBleed : null]}>
        <View style={styles.metaTop}>
          <Text numberOfLines={1} style={styles.communityName}>
            {creator.communityName || creator.name}
          </Text>
          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
        </View>
        <Text style={styles.members}>{formatMemberCount(creator.memberCount)}</Text>
      </View>
    </Pressable>
  );
}

export function CoachDiscoverCards({
  creators,
  emptyBody,
  emptyTitle,
  fullBleed = false,
  loading,
  onOpenCreator,
  themeMode = "dark",
}: {
  creators: CreatorWorkoutCatalog[];
  emptyBody: string;
  emptyTitle: string;
  fullBleed?: boolean;
  loading: boolean;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = theme.colors.primary;

  if (loading && creators.length === 0) {
    return (
      <View style={[styles.loading, fullBleed ? styles.stateFullBleed : null]}>
        <FitfoLoadingAnimation
          caption="Loading Coaches"
          label="Loading coaches"
          showBackground={false}
          size={112}
          themeMode={themeMode}
        />
      </View>
    );
  }

  if (creators.length === 0) {
    return (
      <View style={[styles.empty, fullBleed ? styles.stateFullBleed : null]}>
        <View style={styles.emptyIcon}>
          <Ionicons color={accent} name="people-outline" size={22} />
        </View>
        <Text style={styles.emptyTitle}>{emptyTitle}</Text>
        <Text style={styles.emptyBody}>{emptyBody}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.list, fullBleed ? styles.listFullBleed : null]}>
      {creators.map((creator) => (
        <CoachDiscoverCard
          key={creator.id}
          creator={creator}
          fullBleed={fullBleed}
          onPress={() => onOpenCreator(creator)}
          themeMode={themeMode}
        />
      ))}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    list: {
      gap: 22,
    },
    listFullBleed: {
      gap: 16,
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 8,
    },
    card: {
      gap: 10,
    },
    cardFullBleed: {
      gap: 0,
      overflow: "hidden",
      borderRadius: 20,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      backgroundColor: theme.colors.surface,
      ...theme.shadows.card,
    },
    hero: {
      height: 184,
      overflow: "hidden",
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
    },
    heroFullBleed: {
      borderRadius: 0,
      height: 176,
    },
    meta: {
      gap: 3,
      paddingHorizontal: 2,
    },
    metaFullBleed: {
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 13,
      gap: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.04)" : theme.colors.surface,
    },
    stateFullBleed: {
      paddingHorizontal: 16,
    },
    metaTop: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    communityName: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    members: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    pressed: {
      opacity: 0.88,
    },
    loading: {
      alignItems: "center",
      paddingVertical: 28,
    },
    empty: {
      alignItems: "center",
      paddingVertical: 24,
      paddingHorizontal: 16,
      gap: 8,
    },
    emptyIcon: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.10)",
      marginBottom: 4,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    emptyBody: {
      maxWidth: 250,
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
  });
}
