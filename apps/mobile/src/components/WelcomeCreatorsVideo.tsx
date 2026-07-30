import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";

/** H.264 copy of C1677.mov — HEVC .mov is unreliable on many Android devices. */
const CREATORS_ONBOARDING_VIDEO = require("../../assets/videos/C1677.mp4");

/**
 * Full-bleed muted looping creators reel for the initial app landing.
 * Pauses when the welcome slide is off-screen so the carousel stays quiet.
 */
export function WelcomeCreatorsVideo({ active = true }: { active?: boolean }) {
  const player = useVideoPlayer(CREATORS_ONBOARDING_VIDEO, (instance) => {
    instance.loop = true;
    instance.muted = true;
    instance.playbackRate = 1;
  });

  useEffect(() => {
    try {
      if (active) {
        player.muted = true;
        player.play();
      } else {
        player.pause();
      }
    } catch {
      // Autoplay / release races are fine on this decorative hero.
    }
    return () => {
      try {
        player.pause();
      } catch {
        // Player may already be released.
      }
    };
  }, [active, player]);

  return (
    <View style={styles.root} pointerEvents="none">
      <VideoView
        player={player}
        style={styles.video}
        contentFit="cover"
        nativeControls={false}
        allowsFullscreen={false}
        allowsPictureInPicture={false}
      />
      <View style={styles.scrim} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000",
  },
  video: {
    ...StyleSheet.absoluteFillObject,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.28)",
  },
});
