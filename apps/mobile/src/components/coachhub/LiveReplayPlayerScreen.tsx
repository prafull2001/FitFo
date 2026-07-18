import { useEffect } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useKeepAwake } from "expo-keep-awake";
import { VideoView, useVideoPlayer } from "expo-video";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { HubScreenHeader } from "./HubScreenHeader";

export function isDirectVideoUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/\.(mp4|mov|m4v|webm|m3u8)(\?|#|$)/i.test(trimmed)) return true;
  // FitFo live replays land under this storage prefix (webm/mp4).
  if (/\/live-replays\//i.test(trimmed)) return true;
  if (/\/storage\/v1\/object\//i.test(trimmed) && /video|mp4|mov|webm/i.test(trimmed)) {
    return true;
  }
  return false;
}

export function sessionWatchUrl(session: {
  replay_url?: string | null;
  recording_url?: string | null;
}): string | null {
  for (const value of [session.replay_url, session.recording_url]) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

interface LiveReplayPlayerScreenProps {
  title: string;
  watchUrl: string;
  themeMode: ThemeMode;
  onBack: () => void;
}

export function LiveReplayPlayerScreen({
  title,
  watchUrl,
  themeMode,
  onBack,
}: LiveReplayPlayerScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const canPlayInline = isDirectVideoUrl(watchUrl);

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title="Video library" onBack={onBack} />
      <View style={s.body}>
        <Text style={s.title} numberOfLines={2}>
          {title}
        </Text>
        {canPlayInline ? (
          <InlineReplayVideo uri={watchUrl} style={s.video} />
        ) : (
          <View style={s.externalCard}>
            <Ionicons name="play-circle-outline" size={42} color={theme.colors.primary} />
            <Text style={s.externalBody}>
              This replay opens in your browser or the host&apos;s video app.
            </Text>
            <Pressable
              style={s.openBtn}
              onPress={() => void Linking.openURL(watchUrl)}
            >
              <Text style={s.openText}>Open replay</Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

function InlineReplayVideo({ uri, style }: { uri: string; style: object }) {
  useKeepAwake("fitfo-live-replay");
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });

  useEffect(() => {
    try {
      player.play();
    } catch {
      // Ignore autoplay races on mount.
    }
    return () => {
      try {
        player.pause();
      } catch {
        // Player may already be released.
      }
    };
  }, [player]);

  return (
    <VideoView
      player={player}
      style={style}
      nativeControls
      contentFit="contain"
      allowsFullscreen
      allowsPictureInPicture
      startsPictureInPictureAutomatically
    />
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    body: { flex: 1, padding: 20, gap: 16 },
    title: {
      fontFamily: F.display,
      fontSize: 22,
      color: c.textPrimary,
    },
    video: {
      width: "100%",
      aspectRatio: 16 / 9,
      borderRadius: theme.radii.large,
      backgroundColor: "#000",
      overflow: "hidden",
    },
    externalCard: {
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      padding: 24,
      alignItems: "center",
      gap: 12,
    },
    externalBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
      textAlign: "center",
    },
    openBtn: {
      marginTop: 4,
      backgroundColor: c.primary,
      paddingVertical: 12,
      paddingHorizontal: 20,
      borderRadius: 999,
    },
    openText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
  });
}
