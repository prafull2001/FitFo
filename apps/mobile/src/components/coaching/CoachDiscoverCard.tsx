import { Pressable, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { Image } from "expo-image";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { FitfoLoadingAnimation } from "../FitfoLoadingAnimation";
import { CreatorAvatar } from "../CreatorAvatar";
import { type CreatorWorkoutCatalog } from "../../lib/creatorWorkouts";
import { coachDiscoverMetaLine } from "../../lib/coachDiscoverUtils";
import { getTheme, type ThemeMode } from "../../theme";
import { coachingCardBorder } from "./coachingTabStyles";

const LOCAL_DUO_AVATAR_BY_PATH_SUFFIX: Record<string, ImageSourcePropType> = {
  "/assets/team/nuno1.jpeg": require("../../../assets/team/nuno.png"),
  "/assets/team/jacob1.jpeg": require("../../../assets/team/jacob.jpg"),
};

function duoAvatarSource(url: string): ImageSourcePropType {
  const suffix = url.includes("/assets/team/")
    ? url.slice(url.indexOf("/assets/team/"))
    : url;
  return LOCAL_DUO_AVATAR_BY_PATH_SUFFIX[suffix] ?? { uri: url };
}

function DuoCoachAvatars({
  urls,
  styles,
}: {
  urls: string[];
  styles: ReturnType<typeof createStyles>;
}) {
  const shown = urls.filter(Boolean).slice(0, 2);
  if (shown.length < 2) {
    return null;
  }
  return (
    <View style={styles.duoAvatarWrap}>
      {shown.map((url, index) => {
        const source = duoAvatarSource(url);
        const uri = typeof source === "object" && source && "uri" in source ? source.uri : null;
        return (
          <Image
            key={url}
            source={source}
            style={[styles.duoAvatar, index > 0 ? styles.duoAvatarOverlap : null]}
            contentFit="cover"
            cachePolicy={uri ? "memory-disk" : undefined}
            recyclingKey={uri ? `duo:${url}` : undefined}
            transition={0}
          />
        );
      })}
    </View>
  );
}

export function CoachDiscoverCard({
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
      <View style={styles.avatarWrap}>
        {creator.duoAvatarUrls && creator.duoAvatarUrls.length >= 2 ? (
          <DuoCoachAvatars urls={creator.duoAvatarUrls} styles={styles} />
        ) : (
          <CreatorAvatar
            creator={creator}
            style={styles.avatar}
            resizeMode="cover"
            allowBundledFallback={false}
          />
        )}
      </View>

      <View style={styles.copy}>
        <View style={styles.titleRow}>
          <Text numberOfLines={1} style={styles.name}>
            {creator.communityName || creator.name}
          </Text>
          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
        </View>
        <Text numberOfLines={1} style={styles.specialty}>
          {creator.specialty}
        </Text>
        {creator.tagline ? (
          <Text numberOfLines={1} style={styles.tagline}>
            {creator.tagline}
          </Text>
        ) : null}
        <Text numberOfLines={1} style={styles.meta}>
          {coachDiscoverMetaLine(creator)}
        </Text>
      </View>
    </Pressable>
  );
}

export function CoachDiscoverCards({
  creators,
  emptyBody,
  emptyTitle,
  error = null,
  fullBleed = false,
  loading,
  onOpenCreator,
  onRetry,
  themeMode = "dark",
}: {
  creators: CreatorWorkoutCatalog[];
  emptyBody: string;
  emptyTitle: string;
  error?: string | null;
  fullBleed?: boolean;
  loading: boolean;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  onRetry?: () => void;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = theme.colors.primary;

  if (loading && creators.length === 0 && !error) {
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

  if (error && creators.length === 0) {
    return (
      <View style={[styles.empty, fullBleed ? styles.stateFullBleed : null]}>
        <View style={styles.emptyIcon}>
          <Ionicons color={accent} name="cloud-offline-outline" size={22} />
        </View>
        <Text style={styles.emptyTitle}>Couldn&apos;t load coaches</Text>
        <Text style={styles.emptyBody}>{error}</Text>
        {onRetry ? (
          <Pressable
            accessibilityRole="button"
            onPress={onRetry}
            style={({ pressed }) => [styles.retryButton, pressed ? styles.pressed : null]}
          >
            <Text style={styles.retryButtonText}>Try again</Text>
          </Pressable>
        ) : null}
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
      gap: 10,
    },
    listFullBleed: {
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 8,
    },
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: coachingCardBorder(theme),
      backgroundColor: theme.colors.surface,
      ...theme.shadows.card,
    },
    cardFullBleed: {
      borderRadius: 16,
    },
    avatarWrap: {
      width: 72,
      height: 72,
      borderRadius: 16,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
      flexShrink: 0,
    },
    avatar: {
      width: "100%",
      height: "100%",
    },
    duoAvatarWrap: {
      width: "100%",
      height: "100%",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
    },
    duoAvatar: {
      width: 38,
      height: 38,
      borderRadius: 19,
      borderWidth: 2,
      borderColor: theme.colors.surface,
      backgroundColor: theme.colors.surfaceMuted,
    },
    duoAvatarOverlap: {
      marginLeft: -14,
    },
    copy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    name: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.25,
    },
    specialty: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    tagline: {
      color: theme.mode === "dark" ? theme.colors.textSecondary : theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    meta: {
      marginTop: 2,
      color:
        theme.mode === "dark"
          ? "rgba(196, 184, 178, 0.78)"
          : theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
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
    stateFullBleed: {
      paddingHorizontal: 16,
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
    retryButton: {
      marginTop: 8,
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    retryButtonText: {
      color: theme.mode === "dark" ? "#1A0A02" : "#FFFFFF",
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
}
