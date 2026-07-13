import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { Pressable } from "react-native-gesture-handler";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingHubCoach } from "../../lib/api";
import {
  formatCoachDisplayName,
  isJacobNunoDuoIdentity,
} from "../../lib/coachingCommunityDisplay";
import { resolveDuoAvatarUrls } from "../../lib/creatorWorkouts";
import { resolveCommunityAvatarSource } from "../../lib/communityFacepile";
import { COACHING_PAGE, coachingHubGradientColors } from "../coaching/coachingTabStyles";

interface HubCoachHeaderProps {
  coach: CoachingHubCoach;
  themeMode: ThemeMode;
  statusLabel?: string;
  communityName?: string | null;
  onPress?: () => void;
  /** When set, shows a message-coach icon button in place of the status pill. */
  onMessagePress?: () => void;
}

function coachInitials(name: string | null | undefined): string {
  const parts = (name ?? "Coach").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0]?.slice(0, 2) ?? "CO").toUpperCase();
}

function CoachAvatars({
  coach,
  displayName,
  styles,
}: {
  coach: CoachingHubCoach;
  displayName: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const duo = isJacobNunoDuoIdentity({
    coachName: coach.name,
    handle: coach.handle,
    communityName: displayName,
  });
  const duoUrls = duo
    ? resolveDuoAvatarUrls({
        communityName: displayName,
        avatarUrl: coach.avatarUrl,
        handle: coach.handle,
      })
    : null;

  if (duoUrls && duoUrls.length >= 2) {
    return (
      <View style={styles.duoWrap}>
        {duoUrls.slice(0, 2).map((url, index) => (
          <Image
            key={url}
            source={resolveCommunityAvatarSource(url)}
            style={[
              styles.duoAvatar,
              index > 0 ? styles.duoAvatarTrail : styles.duoAvatarLead,
            ]}
            contentFit="cover"
            transition={0}
          />
        ))}
      </View>
    );
  }

  if (coach.avatarUrl) {
    return (
      <Image
        source={{ uri: coach.avatarUrl }}
        style={styles.avatar}
        contentFit="cover"
        transition={0}
      />
    );
  }

  return (
    <View style={styles.avatarFallback}>
      <Text style={styles.avatarInitials}>{coachInitials(displayName)}</Text>
    </View>
  );
}

export function HubCoachHeader({
  coach,
  themeMode,
  statusLabel = "Active",
  communityName = null,
  onPress,
  onMessagePress,
}: HubCoachHeaderProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const name = formatCoachDisplayName({
    coachName: coach.name,
    handle: coach.handle,
    communityName,
  });
  const isDuo = isJacobNunoDuoIdentity({
    coachName: coach.name,
    handle: coach.handle,
    communityName,
  });

  const content = (
    <>
      <CoachAvatars coach={coach} displayName={name} styles={s} />

      <View style={s.copy}>
        <Text style={s.eyebrow}>{isDuo ? "Your coaches" : "Your coach"}</Text>
        <Text style={s.name} numberOfLines={1}>
          {name}
        </Text>
      </View>

      <View style={s.trailing}>
        {onMessagePress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Message coach"
            onPress={onMessagePress}
            hitSlop={8}
            style={({ pressed }) => [s.messageBtn, pressed ? s.pressed : null]}
          >
            <Ionicons name="chatbubble" size={20} color={theme.colors.primary} />
          </Pressable>
        ) : (
          <View style={s.statusPill}>
            <View style={[s.statusDot, { backgroundColor: theme.colors.success }]} />
            <Text style={[s.statusText, { color: theme.colors.success }]}>{statusLabel}</Text>
          </View>
        )}
      </View>
    </>
  );

  if (!onPress) {
    return (
      <LinearGradient
        colors={[...coachingHubGradientColors(themeMode)]}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={[s.bubble, s.row]}
      >
        {content}
      </LinearGradient>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${name}'s coaching profile`}
      onPress={onPress}
      style={({ pressed }) => [pressed ? s.pressed : null]}
    >
      <LinearGradient
        colors={[...coachingHubGradientColors(themeMode)]}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={[s.bubble, s.row]}
      >
        {content}
      </LinearGradient>
    </Pressable>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    bubble: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 0,
      paddingVertical: 10,
      paddingHorizontal: COACHING_PAGE.cardPad,
      borderRadius: COACHING_PAGE.cardRadius,
      overflow: "hidden",
      ...theme.shadows.card,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 2,
      borderColor: "rgba(255, 255, 255, 0.28)",
    },
    duoWrap: {
      width: 64,
      height: 52,
      position: "relative",
    },
    duoAvatar: {
      position: "absolute",
      width: 44,
      height: 44,
      borderRadius: 22,
      top: 4,
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 2,
      borderColor: "rgba(255, 255, 255, 0.35)",
    },
    duoAvatarLead: {
      left: 0,
      zIndex: 2,
    },
    duoAvatarTrail: {
      left: 18,
      zIndex: 1,
    },
    avatarFallback: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 2,
      borderColor: "rgba(255, 255, 255, 0.28)",
    },
    avatarInitials: {
      fontFamily: F.bold,
      fontSize: 18,
      color: "#FFFFFF",
    },
    copy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: "rgba(255, 255, 255, 0.82)",
    },
    name: {
      fontFamily: F.bold,
      fontSize: 22,
      lineHeight: 26,
      letterSpacing: -0.5,
      color: "#FFFFFF",
    },
    trailing: {
      alignItems: "flex-end",
      gap: 8,
    },
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: "#FFFFFF",
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
    },
    statusText: {
      fontFamily: F.bold,
      fontSize: 12,
    },
    messageBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "#FFFFFF",
    },
    pressed: { opacity: 0.92 },
  });
}
