import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { getPublicLiveSessions, type CoachingLiveSession } from "../../lib/api";

interface PublicLiveBannerProps {
  accessToken: string;
  themeMode: ThemeMode;
  onOpen: () => void;
}

/**
 * Thin "🔴 LIVE now — tap to join" strip that appears on the Coaching tab
 * whenever a free public coaching live is on air. Polls quietly and renders
 * nothing when no public live is running, so it's safe to always mount.
 */
export function PublicLiveBanner({ accessToken, themeMode, onOpen }: PublicLiveBannerProps) {
  const s = createStyles(themeMode);
  const [live, setLive] = useState<CoachingLiveSession | null>(null);

  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      getPublicLiveSessions(accessToken)
        .then((sessions) => {
          if (!cancelled) setLive(sessions[0] ?? null);
        })
        .catch(() => {
          // Non-fatal — banner just stays hidden.
        });
    };
    tick();
    const id = setInterval(tick, 20000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [accessToken]);

  if (!live) return null;

  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [s.banner, pressed ? s.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={`Public live now: ${live.title ?? "coaching call"}. Tap to join.`}
    >
      <View style={s.liveBadge}>
        <View style={s.dot} />
        <Text style={s.liveText}>LIVE</Text>
      </View>
      <Text style={s.title} numberOfLines={1}>
        {live.title ?? "Public coaching call happening now"}
      </Text>
      <Ionicons name="chevron-forward" size={18} color="#fff" />
    </Pressable>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    banner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginHorizontal: 16,
      marginBottom: 8,
      paddingVertical: 11,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    pressed: { opacity: 0.9 },
    liveBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.28)",
    },
    dot: { width: 7, height: 7, borderRadius: 999, backgroundColor: "#fff" },
    liveText: { fontFamily: F.bold, fontSize: 11, letterSpacing: 0.5, color: "#fff" },
    title: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
  });
}
