import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { CreatorAvatar } from "../CreatorAvatar";
import { useCoachingCoaches } from "../../hooks/useCoachingCoaches";
import { fetchServerRestClips } from "../../lib/restBrowseClipsApi";
import {
  buildClipsFromServer,
  buildRestBrowseClips,
  mergeRestBrowseCreators,
  type RestBrowseClip,
  type ServerRestClip,
} from "../../lib/restBrowseCreators";
import {
  resolveCreatorAvatar,
  type CreatorWorkoutCatalog,
} from "../../lib/creatorWorkouts";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { formatClock } from "./workoutUtils";

const C = darkColors;

/**
 * Rest-time creator rail — tap a clip and it opens in the real TikTok app
 * (or tiktok.com if the app isn't installed).
 *
 * This deliberately does NOT scroll TikToks inside the app anymore. The
 * embedded-webview pager fought the OS over scroll gestures and stuttered;
 * the native TikTok app is the best possible player, and the rest-complete
 * local notification (scheduled the moment rest starts, fired by the OS even
 * while FitFo is backgrounded) pulls the athlete back when the clock is up.
 */

interface RestCreatorScrollFeedProps {
  /** Optional live catalog (API) merged with bundled Jacob / Nuno / Jesse. */
  creators?: CreatorWorkoutCatalog[];
  /** Seconds left on the rest clock — shown beside the ping promise. */
  remainingSec?: number | null;
}

function openClip(clip: RestBrowseClip) {
  if (!clip.openUrl) {
    return;
  }
  void Linking.openURL(clip.openUrl).catch(() => undefined);
}

function coverSource(clip: RestBrowseClip) {
  if (clip.thumbnailUrl) {
    return { uri: clip.thumbnailUrl };
  }
  return resolveCreatorAvatar({
    handle: clip.creator.handle,
    id: clip.creator.id,
    avatarUrl: clip.creator.avatarUrl,
  });
}

export function RestCreatorScrollFeed({
  creators,
  remainingSec = null,
}: RestCreatorScrollFeedProps) {
  const { catalog } = useCoachingCoaches();
  const roster = useMemo(
    () => mergeRestBrowseCreators(creators?.length ? creators : catalog),
    [catalog, creators],
  );
  const [serverClips, setServerClips] = useState<ServerRestClip[]>([]);

  // Real ingested posts, fetched once per mount; bundled cards as fallback.
  useEffect(() => {
    let cancelled = false;
    void fetchServerRestClips(roster).then((clips) => {
      if (!cancelled && clips.length) {
        setServerClips(clips);
      }
    });
    return () => {
      cancelled = true;
    };
    // roster identity is stable per catalog load; refetching per merge output
    // object would spam the endpoint on every overlay tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster.map((r) => r.id).join(",")]);

  const clips = useMemo(() => {
    const fromServer = buildClipsFromServer(roster, serverClips);
    return fromServer.length > 0 ? fromServer : buildRestBrowseClips(roster);
  }, [roster, serverClips]);

  if (clips.length === 0) {
    return null;
  }

  return (
    <View style={styles.shell}>
      <View style={styles.headerRow}>
        {/* Sentence-case source string (matches translationSources); styling uppercases it. */}
        <Text style={styles.eyebrow}>Watch on TikTok while you rest</Text>
        {remainingSec != null ? (
          <View style={styles.restChip}>
            <View style={styles.restChipDot} />
            <Text style={styles.restChipTime} translate={false}>
              {formatClock(Math.max(0, remainingSec))}
            </Text>
          </View>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.rail}
        horizontal
        showsHorizontalScrollIndicator={false}
      >
        {clips.map((clip) => {
          const disabled = clip.comingSoon || !clip.openUrl;
          return (
            <Pressable
              key={clip.id}
              accessibilityLabel={`Open ${clip.creator.name} on TikTok`}
              accessibilityRole="button"
              disabled={disabled}
              onPress={() => openClip(clip)}
              style={({ pressed }) => [
                styles.card,
                pressed ? styles.cardPressed : null,
                disabled ? styles.cardDisabled : null,
              ]}
            >
              <Image
                accessibilityIgnoresInvertColors
                contentFit="cover"
                source={coverSource(clip)}
                style={styles.cardPoster}
                transition={180}
              />
              <View pointerEvents="none" style={styles.cardScrim} />

              <View pointerEvents="none" style={styles.cardContent}>
                <View style={styles.cardTopRow}>
                  <View style={styles.creatorRing}>
                    <CreatorAvatar creator={clip.creator} style={styles.creatorAvatar} />
                  </View>
                  {disabled ? (
                    <View style={styles.soonPill}>
                      <Text style={styles.soonPillText}>Soon</Text>
                    </View>
                  ) : (
                    <View style={styles.openPill}>
                      <Ionicons color="#fff" name="open-outline" size={12} />
                    </View>
                  )}
                </View>
                <View>
                  <Text numberOfLines={1} style={styles.cardHandle} translate={false}>
                    {clip.creator.handle}
                  </Text>
                  {clip.title ? (
                    <Text numberOfLines={2} style={styles.cardTitle} translate={false}>
                      {clip.title}
                    </Text>
                  ) : null}
                </View>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.pingRow}>
        <Ionicons color={C.textMuted} name="notifications-outline" size={13} />
        <Text style={styles.pingText}>
          Go watch — we&apos;ll ping you the second rest is up.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    width: "100%",
    borderRadius: 20,
    backgroundColor: "#0c0c0c",
    borderWidth: 1,
    borderColor: "rgba(255,111,34,0.30)",
    paddingVertical: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
  },
  eyebrow: {
    color: C.textMuted,
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.1,
    textTransform: "uppercase",
    flexShrink: 1,
  },
  restChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: "rgba(255,111,34,0.16)",
  },
  restChipDot: {
    width: 5,
    height: 5,
    borderRadius: 999,
    backgroundColor: C.primary,
  },
  restChipTime: {
    color: C.textPrimary,
    fontFamily: F.bold,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  rail: {
    gap: 10,
    paddingHorizontal: 14,
  },
  card: {
    width: 128,
    height: 180,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "#151515",
  },
  cardPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  cardDisabled: {
    opacity: 0.55,
  },
  cardPoster: {
    ...StyleSheet.absoluteFillObject,
  },
  cardScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.38)",
  },
  cardContent: {
    flex: 1,
    padding: 10,
    justifyContent: "space-between",
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  creatorRing: {
    width: 30,
    height: 30,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: "#fff",
    overflow: "hidden",
  },
  creatorAvatar: {
    width: "100%",
    height: "100%",
  },
  openPill: {
    width: 24,
    height: 24,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  soonPill: {
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  soonPillText: {
    color: "#fff",
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  cardHandle: {
    color: "#fff",
    fontFamily: F.bold,
    fontSize: 12,
  },
  cardTitle: {
    color: "rgba(255,255,255,0.82)",
    fontFamily: F.medium,
    fontSize: 10,
    lineHeight: 13,
    marginTop: 2,
  },
  pingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
  },
  pingText: {
    color: C.textMuted,
    fontFamily: F.medium,
    fontSize: 11,
    flexShrink: 1,
  },
});
