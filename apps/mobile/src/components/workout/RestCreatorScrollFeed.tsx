import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Linking,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ListRenderItemInfo,
  type ViewToken,
} from "react-native";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { WebView } from "react-native-webview";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { CreatorAvatar } from "../CreatorAvatar";
import { useCoachingCoaches } from "../../hooks/useCoachingCoaches";
import {
  buildRestBrowseClips,
  mergeRestBrowseCreators,
  restBrowseProfileUrl,
  tikTokPlayerEmbedUrl,
  type RestBrowseClip,
} from "../../lib/restBrowseCreators";
import {
  formatCreatorHandle,
  resolveCreatorAvatar,
  type CreatorWorkoutCatalog,
} from "../../lib/creatorWorkouts";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";

const C = darkColors;
/** Fallback page height until the first onLayout lands. */
const FALLBACK_WINDOW_HEIGHT = 340;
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
 * Mounted only while its page is the active one, so at most one native
 * player exists at a time and unmounting releases it.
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

  // Keep the shared mute preference in sync without recreating the player.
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
}: {
  videoId: string;
  active: boolean;
}) {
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

  if (!active) {
    return <View style={styles.playerFill} />;
  }

  return (
    <WebView
      allowsFullscreenVideo={false}
      allowsInlineMediaPlayback
      bounces={false}
      injectedJavaScript={PLAYER_MUTE_JS}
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
      <View style={[styles.pageAccent, { backgroundColor: accent }]} />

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
        <TikTokInlinePlayer active={active} videoId={clip.tikTokVideoId} />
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
          <View style={styles.tiktokPill}>
            <Ionicons color="#fff" name="logo-tiktok" size={12} />
          </View>
        </View>
        <Text numberOfLines={2} style={styles.clipTitle}>
          {clip.title}
        </Text>
        <Text numberOfLines={2} style={styles.clipSubtitle}>
          {clip.subtitle}
        </Text>
        <Text style={styles.pageHint}>
          {index + 1}/{total} · swipe for more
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

        {hasDirectVideo ? (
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
              {muted ? "Unmute" : "Mute"}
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

export function RestCreatorScrollFeed({ creators }: RestCreatorScrollFeedProps) {
  const { catalog } = useCoachingCoaches();
  const roster = useMemo(
    () => mergeRestBrowseCreators(creators?.length ? creators : catalog),
    [catalog, creators],
  );
  const clips = useMemo(() => buildRestBrowseClips(roster), [roster]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [pageHeight, setPageHeight] = useState(FALLBACK_WINDOW_HEIGHT);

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

  const onWindowLayout = useCallback((event: LayoutChangeEvent) => {
    const height = Math.round(event.nativeEvent.layout.height);
    if (height > 120) {
      setPageHeight(height);
    }
  }, []);

  const onMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const height = event.nativeEvent.layoutMeasurement.height || pageHeight;
      const next = Math.round(event.nativeEvent.contentOffset.y / height);
      if (next >= 0 && next < clips.length) {
        setActiveIndex(next);
      }
    },
    [clips.length, pageHeight],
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
        pageHeight={pageHeight}
        total={clips.length}
      />
    ),
    [activeIndex, clips.length, muted, pageHeight, toggleMute],
  );

  if (clips.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <Ionicons color={C.primary} name="play-circle" size={15} />
        {/* Sentence-case source string (matches translationSources); styling uppercases it. */}
        <Text style={styles.eyebrow}>Browse while you rest</Text>
        <Text numberOfLines={1} style={styles.headerCaption}>
          Jacob · Nuno · Jesse
        </Text>
      </View>

      <View onLayout={onWindowLayout} style={styles.playerWindow}>
        <FlatList
          data={clips}
          decelerationRate="fast"
          disableIntervalMomentum
          extraData={`${activeIndex}-${muted}-${pageHeight}`}
          getItemLayout={(_, index) => ({
            length: pageHeight,
            offset: pageHeight * index,
            index,
          })}
          keyExtractor={(item) => item.id}
          nestedScrollEnabled
          onMomentumScrollEnd={onMomentumScrollEnd}
          onViewableItemsChanged={onViewableItemsChanged}
          pagingEnabled
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          style={styles.feedList}
          viewabilityConfig={viewabilityConfig}
          windowSize={3}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    flex: 1,
    minHeight: 0,
    borderRadius: 20,
    padding: 10,
    gap: 8,
    backgroundColor: "#121212",
    borderWidth: 1,
    borderColor: "rgba(255,111,34,0.28)",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 2,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: C.primary,
    textTransform: "uppercase",
  },
  headerCaption: {
    flex: 1,
    textAlign: "right",
    fontFamily: F.medium,
    fontSize: 11,
    color: C.textMuted,
  },
  playerWindow: {
    flex: 1,
    minHeight: 220,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "#000",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  feedList: {
    flex: 1,
  },
  page: {
    width: "100%",
    backgroundColor: "#050505",
    overflow: "hidden",
  },
  pageAccent: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    zIndex: 4,
  },
  playerFill: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000",
  },
  poster: {
    ...StyleSheet.absoluteFillObject,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.28)",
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
    left: 12,
    right: 64,
    bottom: 14,
    gap: 6,
    zIndex: 3,
  },
  creatorChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    alignSelf: "flex-start",
    paddingRight: 8,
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
  tiktokPill: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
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
    right: 10,
    bottom: 18,
    alignItems: "center",
    gap: 14,
    zIndex: 3,
  },
  sideAction: {
    alignItems: "center",
    gap: 4,
  },
  railAvatarRing: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  railAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  sideActionBubble: {
    width: 38,
    height: 38,
    borderRadius: 19,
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
