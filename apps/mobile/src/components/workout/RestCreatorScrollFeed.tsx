import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Linking,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type ListRenderItemInfo,
  type ViewToken,
} from "react-native";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { CreatorAvatar } from "../CreatorAvatar";
import { useCoachingCoaches } from "../../hooks/useCoachingCoaches";
import { fetchServerRestClips } from "../../lib/restBrowseClipsApi";
import {
  buildClipsFromServer,
  buildRestBrowseClips,
  mergeRestBrowseCreators,
  restBrowseProfileUrl,
  tikTokPlayerEmbedUrl,
  type RestBrowseClip,
  type ServerRestClip,
} from "../../lib/restBrowseCreators";
import {
  formatCreatorHandle,
  resolveCreatorAvatar,
  type CreatorWorkoutCatalog,
} from "../../lib/creatorWorkouts";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { formatClock } from "./workoutUtils";

const C = darkColors;
const PLAYER_MUTE_JS = `
(function () {
  function mutePlayer() {
    var iframe = document.querySelector("iframe");
    if (!iframe || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage(
      { type: "mute", "x-tiktok-player": true },
      "*"
    );
    iframe.contentWindow.postMessage(
      { type: "play", "x-tiktok-player": true },
      "*"
    );
  }
  setTimeout(mutePlayer, 400);
  setTimeout(mutePlayer, 1200);
  true;
})();
`;

interface RestCreatorScrollFeedProps {
  /** Optional live catalog (API) merged with bundled Jacob / Nuno / Jesse. */
  creators?: CreatorWorkoutCatalog[];
  /** Seconds left on the rest clock — shown in the full-screen feed. */
  remainingSec?: number | null;
}

function openUrl(url: string | null) {
  if (!url) {
    return;
  }
  void Linking.openURL(url).catch(() => undefined);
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

/**
 * In-app player for clips whose sourceUrl is direct media (mp4/HLS).
 * Mounted only while its page is active, so at most one native player
 * exists at a time and unmounting releases it.
 */
function RestDirectVideoPlayer({
  videoUrl,
  muted,
}: {
  videoUrl: string;
  muted: boolean;
}) {
  const player = useVideoPlayer(videoUrl, (p) => {
    p.loop = true;
    p.muted = muted;
    p.play();
  });

  useEffect(() => {
    try {
      player.muted = muted;
    } catch {
      // Player may already be released while the page unmounts.
    }
  }, [muted, player]);

  return (
    <VideoView
      contentFit="cover"
      nativeControls={false}
      player={player}
      style={styles.playerFill}
    />
  );
}

function TikTokInlinePlayer({
  videoId,
  active,
  muted,
}: {
  videoId: string;
  active: boolean;
  muted: boolean;
}) {
  const webRef = useRef<WebView>(null);
  const html = useMemo(() => {
    const src = tikTokPlayerEmbedUrl(videoId, active);
    return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        background: #000;
        overflow: hidden;
      }
      iframe {
        border: 0;
        width: 100%;
        height: 100%;
        display: block;
        background: #000;
      }
    </style>
  </head>
  <body>
    <iframe
      src="${src}"
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowfullscreen
      scrolling="no"
    ></iframe>
  </body>
</html>`;
  }, [active, videoId]);

  // Flip the embed's audio in place — reloading the WebView restarts the clip.
  useEffect(() => {
    if (!active) {
      return;
    }
    const type = muted ? "mute" : "unMute";
    webRef.current?.injectJavaScript(`
      (function () {
        var iframe = document.querySelector("iframe");
        if (iframe && iframe.contentWindow) {
          iframe.contentWindow.postMessage({ type: "${type}", "x-tiktok-player": true }, "*");
          iframe.contentWindow.postMessage({ type: "play", "x-tiktok-player": true }, "*");
        }
      })();
      true;
    `);
  }, [active, muted]);

  if (!active) {
    return <View style={styles.playerFill} />;
  }

  return (
    <WebView
      ref={webRef}
      allowsFullscreenVideo={false}
      allowsInlineMediaPlayback
      bounces={false}
      injectedJavaScript={muted ? PLAYER_MUTE_JS : undefined}
      mediaPlaybackRequiresUserAction={false}
      originWhitelist={["*"]}
      overScrollMode="never"
      pointerEvents="none"
      scrollEnabled={false}
      setSupportMultipleWindows={false}
      source={{
        html,
        baseUrl: "https://www.tiktok.com",
      }}
      style={styles.playerFill}
    />
  );
}

function RestClipPage({
  clip,
  active,
  index,
  total,
  pageHeight,
  muted,
  onToggleMute,
}: {
  clip: RestBrowseClip;
  active: boolean;
  index: number;
  total: number;
  pageHeight: number;
  muted: boolean;
  onToggleMute: () => void;
}) {
  const accent = clip.creator.accent ?? C.primary;
  const handle = formatCreatorHandle(clip.creator.handle ?? "");
  const hasDirectVideo = Boolean(clip.videoUrl);
  const hasEmbed = Boolean(clip.tikTokVideoId);
  const hasPlayer = hasDirectVideo || hasEmbed;
  const profileUrl = restBrowseProfileUrl(clip.creator);

  return (
    <View style={[styles.page, { height: pageHeight }]}>
      {hasDirectVideo && clip.videoUrl ? (
        active ? (
          <RestDirectVideoPlayer muted={muted} videoUrl={clip.videoUrl} />
        ) : (
          <Image
            accessibilityIgnoresInvertColors
            contentFit="cover"
            source={coverSource(clip)}
            style={styles.poster}
            transition={180}
          />
        )
      ) : hasEmbed && clip.tikTokVideoId ? (
        <>
          {/* Poster behind the embed while it boots, so paging never flashes white. */}
          <Image
            accessibilityIgnoresInvertColors
            contentFit="cover"
            source={coverSource(clip)}
            style={styles.poster}
            transition={120}
          />
          <TikTokInlinePlayer
            active={active}
            muted={muted}
            videoId={clip.tikTokVideoId}
          />
        </>
      ) : (
        <Image
          accessibilityIgnoresInvertColors
          contentFit="cover"
          source={coverSource(clip)}
          style={styles.poster}
          transition={180}
        />
      )}

      <View style={styles.scrim} pointerEvents="none" />

      {!hasPlayer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            clip.comingSoon
              ? `Open ${clip.creator.name} on TikTok`
              : `Play ${clip.title}`
          }
          onPress={() => openUrl(clip.openUrl)}
          style={styles.playHit}
        >
          <View style={styles.playBadge}>
            <Ionicons
              color="#fff"
              name={clip.comingSoon ? "time-outline" : "play"}
              size={22}
            />
          </View>
        </Pressable>
      ) : null}

      <View style={styles.captionBlock} pointerEvents="box-none">
        <View style={styles.creatorChip}>
          <CreatorAvatar creator={clip.creator} style={styles.chipAvatar} />
          <View style={styles.chipCopy}>
            <Text numberOfLines={1} style={styles.chipName}>
              {clip.creator.name}
            </Text>
            <Text numberOfLines={1} style={styles.chipHandle}>
              {handle}
            </Text>
          </View>
        </View>
        <Text numberOfLines={2} style={styles.clipTitle}>
          {clip.title}
        </Text>
        <Text numberOfLines={1} style={styles.clipSubtitle}>
          {clip.subtitle}
        </Text>
        <Text style={styles.pageHint}>
          {index + 1}/{total} · swipe up for more
        </Text>
      </View>

      <View style={styles.sideRail} pointerEvents="box-none">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${clip.creator.name}'s profile`}
          hitSlop={8}
          onPress={() => openUrl(profileUrl)}
          style={styles.sideAction}
        >
          <View style={[styles.railAvatarRing, { borderColor: accent }]}>
            <CreatorAvatar creator={clip.creator} style={styles.railAvatar} />
          </View>
        </Pressable>

        {hasPlayer ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={muted ? "Unmute video" : "Mute video"}
            hitSlop={8}
            onPress={onToggleMute}
            style={styles.sideAction}
          >
            <View style={styles.sideActionBubble}>
              <Ionicons
                color="#fff"
                name={muted ? "volume-mute" : "volume-high"}
                size={17}
              />
            </View>
            <Text style={styles.sideActionLabel}>
              {muted ? "Sound" : "Mute"}
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${clip.creator.name} on TikTok`}
          hitSlop={8}
          onPress={() => openUrl(clip.openUrl)}
          style={styles.sideAction}
        >
          <View style={styles.sideActionBubble}>
            <Ionicons color="#fff" name="logo-tiktok" size={17} />
          </View>
          <Text style={styles.sideActionLabel}>Open</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Full-screen in-app TikTok: vertical pager + floating rest countdown. */
function RestBrowseFullScreen({
  clips,
  remainingSec,
  onClose,
}: {
  clips: RestBrowseClip[];
  remainingSec: number | null;
  onClose: () => void;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      const next = viewableItems.find((item) => item.isViewable)?.index;
      if (typeof next === "number" && next >= 0) {
        setActiveIndex(next);
      }
    },
  ).current;

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 70,
  }).current;

  const onMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const height = event.nativeEvent.layoutMeasurement.height || windowHeight;
      const next = Math.round(event.nativeEvent.contentOffset.y / height);
      if (next >= 0 && next < clips.length) {
        setActiveIndex(next);
      }
    },
    [clips.length, windowHeight],
  );

  const toggleMute = useCallback(() => setMuted((value) => !value), []);

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<RestBrowseClip>) => (
      <RestClipPage
        active={index === activeIndex}
        clip={item}
        index={index}
        muted={muted}
        onToggleMute={toggleMute}
        pageHeight={windowHeight}
        total={clips.length}
      />
    ),
    [activeIndex, clips.length, muted, toggleMute, windowHeight],
  );

  return (
    <View style={styles.fullRoot}>
      <FlatList
        data={clips}
        decelerationRate="fast"
        disableIntervalMomentum
        extraData={`${activeIndex}-${muted}`}
        getItemLayout={(_, index) => ({
          length: windowHeight,
          offset: windowHeight * index,
          index,
        })}
        keyExtractor={(item) => item.id}
        onMomentumScrollEnd={onMomentumScrollEnd}
        onViewableItemsChanged={onViewableItemsChanged}
        pagingEnabled
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        style={styles.fullList}
        viewabilityConfig={viewabilityConfig}
        windowSize={3}
      />

      {/* Floating chrome: rest countdown + close. */}
      <View
        pointerEvents="box-none"
        style={[styles.fullTopBar, { top: insets.top + 8 }]}
      >
        <View style={styles.restChip}>
          <View style={styles.restChipDot} />
          <Text style={styles.restChipLabel}>REST</Text>
          <Text style={styles.restChipTime} translate={false}>
            {remainingSec != null ? formatClock(Math.max(0, remainingSec)) : "--:--"}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to the workout"
          hitSlop={10}
          onPress={onClose}
          style={styles.fullClose}
        >
          <Ionicons color="#fff" name="chevron-down" size={22} />
        </Pressable>
      </View>
    </View>
  );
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
  const [expanded, setExpanded] = useState(false);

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

  const teaserClip = clips[0]!;

  return (
    <>
      {/* Compact teaser — lives in the overlay scroll under "Up next". */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Browse creator videos while you rest"
        onPress={() => setExpanded(true)}
        style={({ pressed }) => [
          styles.teaser,
          pressed ? styles.teaserPressed : null,
        ]}
      >
        <Image
          accessibilityIgnoresInvertColors
          contentFit="cover"
          source={coverSource(teaserClip)}
          style={styles.teaserPoster}
          transition={180}
        />
        <View style={styles.teaserScrim} pointerEvents="none" />

        <View style={styles.teaserContent} pointerEvents="none">
          <View style={styles.teaserHeader}>
            {/* Sentence-case source string (matches translationSources); styling uppercases it. */}
            <Text style={styles.teaserEyebrow}>Browse while you rest</Text>
            <View style={styles.teaserAvatars}>
              {roster.slice(0, 3).map((creator, i) => (
                <View
                  key={creator.id}
                  style={[styles.teaserAvatarRing, i > 0 ? styles.teaserAvatarOverlap : null]}
                >
                  <CreatorAvatar creator={creator} style={styles.teaserAvatar} />
                </View>
              ))}
            </View>
          </View>

          <View style={styles.teaserCenter}>
            <View style={styles.teaserPlay}>
              <Ionicons color="#fff" name="play" size={26} />
            </View>
          </View>

          <View style={styles.teaserFooter}>
            <Text numberOfLines={1} style={styles.teaserTitle}>
              Scroll Jacob, Nuno & Jesse
            </Text>
            <View style={styles.teaserExpandPill}>
              <Ionicons color="#fff" name="expand-outline" size={13} />
              <Text style={styles.teaserExpandText}>Full screen</Text>
            </View>
          </View>
        </View>
      </Pressable>

      <Modal
        animationType="slide"
        onRequestClose={() => setExpanded(false)}
        presentationStyle="fullScreen"
        visible={expanded}
      >
        <RestBrowseFullScreen
          clips={clips}
          onClose={() => setExpanded(false)}
          remainingSec={remainingSec}
        />
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  /* ── teaser card ─────────────────────────────────────────────── */
  teaser: {
    width: "100%",
    height: 200,
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: "#0c0c0c",
    borderWidth: 1,
    borderColor: "rgba(255,111,34,0.30)",
  },
  teaserPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  teaserPoster: {
    ...StyleSheet.absoluteFillObject,
  },
  teaserScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  teaserContent: {
    flex: 1,
    padding: 14,
    justifyContent: "space-between",
  },
  teaserHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  teaserEyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: C.primary,
    textTransform: "uppercase",
  },
  teaserAvatars: {
    flexDirection: "row",
    alignItems: "center",
  },
  teaserAvatarRing: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: "#0c0c0c",
    overflow: "hidden",
  },
  teaserAvatarOverlap: {
    marginLeft: -10,
  },
  teaserAvatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
  },
  teaserCenter: {
    alignItems: "center",
  },
  teaserPlay: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.6)",
  },
  teaserFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  teaserTitle: {
    flex: 1,
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: -0.2,
    color: "#fff",
  },
  teaserExpandPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  teaserExpandText: {
    fontFamily: F.bold,
    fontSize: 11,
    color: "#fff",
  },

  /* ── full-screen feed ────────────────────────────────────────── */
  fullRoot: {
    flex: 1,
    backgroundColor: "#000",
  },
  fullList: {
    flex: 1,
  },
  fullTopBar: {
    position: "absolute",
    left: 14,
    right: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    zIndex: 10,
  },
  restChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "rgba(0,0,0,0.55)",
    borderWidth: 1,
    borderColor: "rgba(255,111,34,0.55)",
  },
  restChipDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: C.primary,
  },
  restChipLabel: {
    fontFamily: F.black,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.primary,
  },
  restChipTime: {
    fontFamily: F.black,
    fontSize: 15,
    fontVariant: ["tabular-nums"],
    color: "#fff",
  },
  fullClose: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },

  /* ── pages (shared) ──────────────────────────────────────────── */
  page: {
    width: "100%",
    backgroundColor: "#050505",
    overflow: "hidden",
  },
  playerFill: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "transparent",
  },
  poster: {
    ...StyleSheet.absoluteFillObject,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.22)",
  },
  playHit: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  playBadge: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.45)",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.55)",
  },
  captionBlock: {
    position: "absolute",
    left: 14,
    right: 78,
    bottom: 34,
    gap: 6,
    zIndex: 3,
  },
  creatorChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    alignSelf: "flex-start",
    paddingRight: 10,
    paddingVertical: 4,
    paddingLeft: 4,
    borderRadius: 999,
    backgroundColor: "rgba(0,0,0,0.42)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    maxWidth: "100%",
  },
  chipAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  chipCopy: {
    flexShrink: 1,
    minWidth: 0,
    gap: 1,
  },
  chipName: {
    fontFamily: F.bold,
    fontSize: 13,
    color: "#fff",
  },
  chipHandle: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "rgba(255,255,255,0.72)",
  },
  clipTitle: {
    fontFamily: F.bold,
    fontSize: 16,
    letterSpacing: -0.2,
    color: "#fff",
  },
  clipSubtitle: {
    fontFamily: F.medium,
    fontSize: 12.5,
    lineHeight: 17,
    color: "rgba(255,255,255,0.78)",
  },
  pageHint: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 0.4,
    color: "rgba(255,255,255,0.55)",
    textTransform: "uppercase",
    marginTop: 2,
  },
  sideRail: {
    position: "absolute",
    right: 12,
    bottom: 44,
    alignItems: "center",
    gap: 16,
    zIndex: 3,
  },
  sideAction: {
    alignItems: "center",
    gap: 4,
  },
  railAvatarRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  railAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },
  sideActionBubble: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.45)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  sideActionLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    color: "rgba(255,255,255,0.85)",
  },
});

export default RestCreatorScrollFeed;
