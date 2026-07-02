import { useEffect, useRef, useState } from "react";
import {
  Animated,
  AppState,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { getPublicLiveSessions, type CoachingLiveSession } from "../../lib/api";

const LIVE_GRADIENT = ["#FF9A52", "#FF6F22", "#D94E0A"] as const;
const POLL_MS = 15_000;

interface PublicLiveBannerProps {
  accessToken: string;
  themeMode: ThemeMode;
  onOpen: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * High-attention live join card. Polls public sessions quietly and renders
 * nothing when no coach is on air — safe to mount on Workouts and Coaching.
 */
export function PublicLiveBanner({
  accessToken,
  themeMode,
  onOpen,
  style,
}: PublicLiveBannerProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const [sessions, setSessions] = useState<CoachingLiveSession[]>([]);

  const pulse = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1100,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1100,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    const glowLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, {
          toValue: 0.72,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(glow, {
          toValue: 0.35,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    pulseLoop.start();
    glowLoop.start();
    return () => {
      pulseLoop.stop();
      glowLoop.stop();
    };
  }, [glow, pulse]);

  useEffect(() => {
    let cancelled = false;

    const tick = () => {
      getPublicLiveSessions(accessToken)
        .then((next) => {
          if (!cancelled) setSessions(next);
        })
        .catch(() => {
          // Non-fatal — banner stays hidden until the next poll.
        });
    };

    tick();
    const interval = setInterval(tick, POLL_MS);
    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") tick();
    });

    return () => {
      cancelled = true;
      clearInterval(interval);
      appStateSub.remove();
    };
  }, [accessToken]);

  const live = sessions[0] ?? null;
  if (!live) return null;

  const liveTitle = live.title?.trim() || "Coach is live now";
  const extraLiveCount = sessions.length > 1 ? sessions.length - 1 : 0;
  const ringScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 2.15],
  });
  const ringOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 0],
  });

  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [s.shell, style, pressed ? s.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={`Live now: ${liveTitle}. Tap to join free.`}
    >
      <Animated.View pointerEvents="none" style={[s.glow, { opacity: glow }]} />
      <LinearGradient
        colors={[...LIVE_GRADIENT]}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={s.gradient}
      >
        <View style={s.topShine} pointerEvents="none" />

        <View style={s.row}>
          <View style={s.iconColumn}>
            <View style={s.iconWrap}>
              <Ionicons color="#FFFFFF" name="radio" size={22} />
            </View>
            <View style={s.liveDotAnchor}>
              <Animated.View
                style={[
                  s.liveRing,
                  { opacity: ringOpacity, transform: [{ scale: ringScale }] },
                ]}
              />
              <View style={s.liveDot} />
            </View>
          </View>

          <View style={s.copy}>
            <View style={s.liveMetaRow}>
              <View style={s.livePill}>
                <View style={s.livePillDot} />
                <Text style={s.livePillText}>LIVE NOW</Text>
              </View>
              {extraLiveCount > 0 ? (
                <Text style={s.moreLiveText} translate={false}>
                  +{extraLiveCount} more
                </Text>
              ) : null}
            </View>
            <Text numberOfLines={2} style={s.title}>
              {liveTitle}
            </Text>
            <Text style={s.subtitle}>Free for everyone · Tap to join</Text>
          </View>

          <View style={s.joinBtn}>
            <Text style={s.joinText}>Join</Text>
            <Ionicons color="#FFFFFF" name="chevron-forward" size={16} />
          </View>
        </View>
      </LinearGradient>
    </Pressable>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    shell: {
      borderRadius: theme.radii.large,
      overflow: "hidden",
      ...theme.shadows.primary,
    },
    pressed: {
      opacity: 0.94,
      transform: [{ scale: 0.985 }],
    },
    glow: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.primary,
      transform: [{ scale: 1.02 }],
    },
    gradient: {
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.22)",
      paddingVertical: 14,
      paddingHorizontal: 14,
    },
    topShine: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: "42%",
      backgroundColor: "rgba(255, 255, 255, 0.12)",
      borderTopLeftRadius: theme.radii.large,
      borderTopRightRadius: theme.radii.large,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    iconColumn: {
      width: 48,
      alignItems: "center",
      justifyContent: "center",
    },
    iconWrap: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0, 0, 0, 0.18)",
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.2)",
    },
    liveDotAnchor: {
      position: "absolute",
      top: -2,
      right: -2,
      width: 14,
      height: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    liveRing: {
      position: "absolute",
      width: 14,
      height: 14,
      borderRadius: 999,
      backgroundColor: "#FFFFFF",
    },
    liveDot: {
      width: 10,
      height: 10,
      borderRadius: 999,
      backgroundColor: "#FFFFFF",
      borderWidth: 2,
      borderColor: "#FF6F22",
    },
    copy: {
      flex: 1,
      gap: 3,
      minWidth: 0,
    },
    liveMetaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flexWrap: "wrap",
    },
    livePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: 999,
      backgroundColor: "rgba(0, 0, 0, 0.22)",
    },
    livePillDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: "#FFFFFF",
    },
    livePillText: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.1,
      color: "#FFFFFF",
    },
    moreLiveText: {
      fontFamily: F.semiBold,
      fontSize: 11,
      color: "rgba(255, 255, 255, 0.88)",
    },
    title: {
      fontFamily: F.display,
      fontSize: 17,
      lineHeight: 21,
      color: "#FFFFFF",
      letterSpacing: -0.2,
    },
    subtitle: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: "rgba(255, 255, 255, 0.88)",
    },
    joinBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: "rgba(0, 0, 0, 0.22)",
      borderWidth: 1,
      borderColor: "rgba(255, 255, 255, 0.28)",
    },
    joinText: {
      fontFamily: F.bold,
      fontSize: 13,
      letterSpacing: 0.2,
      color: "#FFFFFF",
    },
  });
}
