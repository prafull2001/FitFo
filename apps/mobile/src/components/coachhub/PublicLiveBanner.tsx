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
import { COACHING_PAGE, coachingHubGradientColors } from "../coaching/coachingTabStyles";
import { getPublicLiveSessions, type CoachingLiveSession } from "../../lib/api";

const POLL_MS = 15_000;

/** Prefetch/poll public lives while coaching is open so the Coach tab never jumps. */
export function usePublicLiveSessions(
  accessToken: string,
  active: boolean,
): CoachingLiveSession[] {
  const [sessions, setSessions] = useState<CoachingLiveSession[]>([]);

  useEffect(() => {
    if (!active || !accessToken.trim()) {
      return;
    }
    let cancelled = false;

    const tick = () => {
      getPublicLiveSessions(accessToken)
        .then((next) => {
          if (!cancelled) setSessions(next);
        })
        .catch(() => undefined);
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
  }, [accessToken, active]);

  return sessions;
}

interface PublicLiveBannerProps {
  themeMode: ThemeMode;
  onOpen: () => void;
  /**
   * Controlled sessions from `usePublicLiveSessions` (preferred on Coach tab
   * so the banner never mounts an empty slot). When omitted, polls via
   * `accessToken` instead.
   */
  sessions?: CoachingLiveSession[];
  accessToken?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compact live join card — Satoshi typography, coaching-hub surface styling.
 * Renders nothing when no public live is on air.
 */
export function PublicLiveBanner({
  themeMode,
  onOpen,
  sessions: controlledSessions,
  accessToken = "",
  style,
}: PublicLiveBannerProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const pulse = useRef(new Animated.Value(0)).current;
  const polledSessions = usePublicLiveSessions(
    accessToken,
    controlledSessions == null && Boolean(accessToken.trim()),
  );
  const sessions = controlledSessions ?? polledSessions;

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

  const live = sessions[0] ?? null;
  if (!live) return null;

  const liveTitle = live.title?.trim() || "Coach is live";
  const extraLiveCount = sessions.length > 1 ? sessions.length - 1 : 0;
  const dotScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.55],
  });
  const dotOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 0],
  });

  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [s.shell, style, pressed ? s.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={`Live now: ${liveTitle}. Tap to join.`}
    >
      <LinearGradient
        colors={coachingHubGradientColors(themeMode)}
        end={{ x: 1, y: 1 }}
        start={{ x: 0, y: 0 }}
        style={s.accentBar}
      />

      <View style={s.row}>
        <View style={s.iconWrap}>
          <Ionicons color={theme.colors.primary} name="radio" size={18} />
          <View style={s.dotAnchor}>
            <Animated.View
              style={[s.dotRing, { opacity: dotOpacity, transform: [{ scale: dotScale }] }]}
            />
            <View style={s.dotCore} />
          </View>
        </View>

        <View style={s.copy}>
          <View style={s.metaRow}>
            <Text style={s.eyebrow}>Live now</Text>
            {extraLiveCount > 0 ? (
              <Text style={s.more} translate={false}>
                +{extraLiveCount}
              </Text>
            ) : null}
          </View>
          <Text numberOfLines={1} style={s.title}>
            {liveTitle}
          </Text>
          <Text style={s.subtitle}>Free · Tap to watch</Text>
        </View>

        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
      </View>
    </Pressable>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    shell: {
      overflow: "hidden",
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: mode === "dark" ? "rgba(255,111,34,0.32)" : "rgba(71,88,240,0.20)",
      backgroundColor: c.surface,
      paddingVertical: 12,
      paddingHorizontal: 14,
      paddingLeft: 18,
      ...theme.shadows.card,
    },
    pressed: {
      opacity: 0.9,
    },
    accentBar: {
      position: "absolute",
      left: 0,
      top: 0,
      bottom: 0,
      width: 3,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: COACHING_PAGE.iconRadius,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.10)",
    },
    dotAnchor: {
      position: "absolute",
      top: 2,
      right: 2,
      width: 10,
      height: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    dotRing: {
      position: "absolute",
      width: 10,
      height: 10,
      borderRadius: 999,
      backgroundColor: c.error,
    },
    dotCore: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: c.error,
    },
    copy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    metaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.1,
      textTransform: "uppercase",
      color: c.primary,
    },
    more: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.35,
      color: c.textPrimary,
    },
    subtitle: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textSecondary,
    },
  });
}
