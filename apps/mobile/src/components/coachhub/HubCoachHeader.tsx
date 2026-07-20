import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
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

const LIVE_RED = "#EF4444";

interface HubCoachHeaderProps {
  coach: CoachingHubCoach;
  themeMode: ThemeMode;
  statusLabel?: string;
  communityName?: string | null;
  /** Coach has an active livestream right now. */
  isLive?: boolean;
  onPress?: () => void;
  /** When set, shows a message-coach icon button in place of the status pill. */
  onMessagePress?: () => void;
  /** When live, trailing action joins the stream (preferred over message). */
  onLivePress?: () => void;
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

function LiveBadge({ styles }: { styles: ReturnType<typeof createStyles> }) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 900,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const ringScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.7],
  });
  const ringOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 0],
  });

  return (
    <View style={styles.liveBadge}>
      <View style={styles.liveDotWrap}>
        <Animated.View
          style={[
            styles.liveDotRing,
            { opacity: ringOpacity, transform: [{ scale: ringScale }] },
          ]}
        />
        <View style={styles.liveDot} />
      </View>
      <Text style={styles.liveBadgeText}>LIVE</Text>
    </View>
  );
}

export function HubCoachHeader({
  coach,
  themeMode,
  statusLabel = "Active",
  communityName = null,
  isLive = false,
  onPress,
  onMessagePress,
  onLivePress,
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
  const showJoinLive = isLive && Boolean(onLivePress);

  const content = (
    <>
      <View style={s.avatarWrap}>
        <CoachAvatars coach={coach} displayName={name} styles={s} />
        {isLive ? <LiveBadge styles={s} /> : null}
      </View>

      <View style={s.copy}>
        <Text style={s.eyebrow}>
          {isLive ? "Live now" : isDuo ? "Your coaches" : "Your coach"}
        </Text>
        <Text style={s.name} numberOfLines={1}>
          {name}
        </Text>
      </View>

      <View style={s.trailing}>
        {showJoinLive ? (
          <View style={s.liveJoinBtn} accessibilityElementsHidden>
            <Ionicons name="videocam" size={20} color="#fff" />
          </View>
        ) : onMessagePress ? (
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
            <View
              style={[
                s.statusDot,
                { backgroundColor: isLive ? LIVE_RED : theme.colors.success },
              ]}
            />
            <Text
              style={[
                s.statusText,
                { color: isLive ? LIVE_RED : theme.colors.success },
              ]}
            >
              {isLive ? "Live" : statusLabel}
            </Text>
          </View>
        )}
      </View>
    </>
  );

  const accessibilityLabel = isLive
    ? `${name} is live. Tap to join.`
    : onPress
      ? `View ${name}'s coaching profile`
      : undefined;

  if (!onPress && !showJoinLive) {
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

  const handlePress = () => {
    if (showJoinLive && onLivePress) {
      onLivePress();
      return;
    }
    onPress?.();
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={handlePress}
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
    avatarWrap: {
      position: "relative",
    },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: "rgba(255, 255, 255, 0.18)",
      borderWidth: 2,
      borderColor: "rgba(255, 255, 255, 0.28)",
    },
    liveBadge: {
      position: "absolute",
      right: -6,
      bottom: -4,
      zIndex: 3,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: LIVE_RED,
      borderWidth: 2,
      borderColor: "#FFFFFF",
    },
    liveDotWrap: {
      width: 8,
      height: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    liveDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: "#FFFFFF",
    },
    liveDotRing: {
      position: "absolute",
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: "#FFFFFF",
    },
    liveBadgeText: {
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.6,
      color: "#FFFFFF",
    },
    liveJoinBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: LIVE_RED,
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
      fontSize: 10,
      letterSpacing: 1.1,
      textTransform: "uppercase",
      color: "rgba(255, 255, 255, 0.82)",
    },
    name: {
      fontFamily: F.bold,
      fontSize: 16,
      lineHeight: 20,
      letterSpacing: -0.3,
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
