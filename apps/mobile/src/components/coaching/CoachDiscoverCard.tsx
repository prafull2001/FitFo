import { Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { FitfoLoadingAnimation } from "../FitfoLoadingAnimation";
import { CreatorAvatar } from "../CreatorAvatar";
import {
  isDuoCommunityCreator,
  type CreatorWorkoutCatalog,
} from "../../lib/creatorWorkouts";
import {
  buildCoachAvatarUrls,
  buildMemberFacepileUrls,
  resolveCommunityAvatarSource,
} from "../../lib/communityFacepile";
import {
  formatMemberCount,
  formatMemberCountCompact,
} from "../../lib/coachDiscoverUtils";
import { getTheme, type ThemeMode } from "../../theme";

const COACH_AVATAR_SIZE = 36;
const MEMBER_FACEPILE_SIZE = 15;
const MEMBER_FACEPILE_OVERLAP = 5;

function CoachLeadAvatars({
  creator,
  styles,
}: {
  creator: CreatorWorkoutCatalog;
  styles: ReturnType<typeof createStyles>;
}) {
  const coachUrls = buildCoachAvatarUrls(creator);

  if (coachUrls.length >= 2) {
    return (
      <View style={styles.coachDuoWrap}>
        {coachUrls.slice(0, 2).map((url, index) => {
          const source = resolveCommunityAvatarSource(url);
          const uri =
            typeof source === "object" && source && "uri" in source ? source.uri : null;
          return (
            <Image
              key={url}
              source={source}
              style={[
                styles.coachDuoAvatar,
                index > 0 ? styles.coachDuoAvatarTrail : styles.coachDuoAvatarLead,
              ]}
              contentFit="cover"
              cachePolicy={uri ? "memory-disk" : undefined}
              recyclingKey={uri ? `coach:${url}` : undefined}
              transition={0}
            />
          );
        })}
      </View>
    );
  }

  return (
    <CreatorAvatar
      creator={creator}
      style={styles.coachSingleAvatar}
      resizeMode="cover"
      allowBundledFallback={false}
    />
  );
}

function MemberJoinFacepile({
  urls,
  styles,
}: {
  urls: string[];
  styles: ReturnType<typeof createStyles>;
}) {
  if (urls.length === 0) {
    return null;
  }

  return (
    <View style={styles.memberFacepileWrap}>
      {urls.map((url, index) => {
        const source = resolveCommunityAvatarSource(url);
        const uri =
          typeof source === "object" && source && "uri" in source ? source.uri : null;
        return (
          <Image
            key={`${url}-${index}`}
            source={source}
            style={[
              styles.memberFacepileAvatar,
              index > 0
                ? { marginLeft: -MEMBER_FACEPILE_OVERLAP, zIndex: index + 1 }
                : { zIndex: 1 },
            ]}
            contentFit="cover"
            cachePolicy={uri ? "memory-disk" : undefined}
            recyclingKey={uri ? `member:${url}` : undefined}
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
  const memberUrls = buildMemberFacepileUrls(creator, 2);
  const coachUrls = buildCoachAvatarUrls(creator);
  const isDuoCoach = coachUrls.length >= 2 || isDuoCommunityCreator(creator);
  const coachName = creator.communityName || creator.name;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${creator.communityName || creator.name}'s profile`}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        fullBleed ? styles.cardFullBleed : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={[styles.coachLeadWrap, isDuoCoach ? styles.coachLeadWrapDuo : null]}>
        <CoachLeadAvatars creator={creator} styles={styles} />
      </View>

      <View style={styles.nameWrap}>
        <Text numberOfLines={2} style={styles.name}>
          {coachName}
        </Text>
      </View>

      <View
        accessibilityLabel={
          (creator.memberCount ?? 0) > 0
            ? formatMemberCount(creator.memberCount)
            : "Join community"
        }
        style={styles.memberShell}
      >
        <MemberJoinFacepile urls={memberUrls} styles={styles} />
        <Text numberOfLines={1} style={styles.joinLabel}>
          {(creator.memberCount ?? 0) > 0
            ? formatMemberCountCompact(creator.memberCount)
            : "Join"}
        </Text>
      </View>

      <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={14} />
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
      gap: 6,
    },
    listFullBleed: {
      gap: 6,
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 8,
    },
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 54,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 12,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.05)" : theme.colors.surface,
      ...theme.shadows.card,
    },
    cardFullBleed: {
      borderRadius: 12,
    },
    coachLeadWrap: {
      width: 46,
      height: 46,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    coachLeadWrapDuo: {
      width: 54,
      height: 48,
    },
    coachSingleAvatar: {
      width: COACH_AVATAR_SIZE + 4,
      height: COACH_AVATAR_SIZE + 4,
      borderRadius: (COACH_AVATAR_SIZE + 4) / 2,
    },
    coachDuoWrap: {
      width: "100%",
      height: "100%",
      position: "relative",
    },
    coachDuoAvatar: {
      position: "absolute",
      width: COACH_AVATAR_SIZE,
      height: COACH_AVATAR_SIZE,
      borderRadius: COACH_AVATAR_SIZE / 2,
      borderWidth: 2,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : theme.colors.surface,
      backgroundColor: theme.colors.surfaceMuted,
    },
    coachDuoAvatarLead: {
      left: 0,
      top: 2,
      zIndex: 1,
    },
    coachDuoAvatarTrail: {
      right: 0,
      bottom: 2,
      zIndex: 2,
    },
    nameWrap: {
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
      justifyContent: "center",
    },
    name: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      lineHeight: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    memberShell: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: "row",
      flexShrink: 0,
      gap: 5,
      maxWidth: 118,
      minHeight: 30,
      paddingHorizontal: 7,
      paddingVertical: 4,
    },
    memberFacepileWrap: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
    },
    memberFacepileAvatar: {
      width: MEMBER_FACEPILE_SIZE,
      height: MEMBER_FACEPILE_SIZE,
      borderRadius: MEMBER_FACEPILE_SIZE / 2,
      borderWidth: 1.5,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : theme.colors.surface,
      backgroundColor: theme.colors.surfaceMuted,
    },
    joinLabel: {
      color:
        theme.mode === "dark"
          ? "rgba(196, 184, 178, 0.78)"
          : theme.colors.textMuted,
      fontSize: 10,
      lineHeight: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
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
