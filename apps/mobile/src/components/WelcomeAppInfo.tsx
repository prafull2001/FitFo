import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";

import { Text } from "./LocalizedText";
import { WelcomeCreatorFacepile } from "./WelcomeCreatorFacepile";
import { F } from "../lib/fonts";

const FEATURES = [
  { label: "Workouts", detail: "Log sets, rest timers, and PRs" },
  { label: "Programs", detail: "Follow your creator week by week" },
  { label: "Coaching", detail: "Check-ins, chat, and form notes" },
] as const;

const ROTATING_LINES = [
  "Form feedback while you lift",
  "Programs from coaches you already follow",
  "Training and check-ins in one place",
] as const;

const ROTATE_MS = 3200;

interface WelcomeAppInfoProps {
  compact?: boolean;
  isDark?: boolean;
}

interface WelcomeLandingCopyProps {
  compact?: boolean;
  isDark?: boolean;
}

/**
 * Welcome mid-section: headline, facepile, and product info with restrained motion.
 */
export function WelcomeLandingCopy({
  compact = false,
  isDark = true,
}: WelcomeLandingCopyProps) {
  const block = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(block, {
      toValue: 1,
      duration: 480,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [block]);

  const translateY = block.interpolate({
    inputRange: [0, 1],
    outputRange: [12, 0],
  });

  return (
    <Animated.View
      style={[
        styles.landing,
        compact && styles.landingCompact,
        { opacity: block, transform: [{ translateY }] },
      ]}
    >
      <View style={styles.titleGroup}>
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          numberOfLines={1}
          style={[styles.headline, compact && styles.headlineCompact, !isDark && styles.headlineLight]}
        >
          Train with Creators.
          <Text style={styles.headlineAccent}>.</Text>
        </Text>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          style={[styles.sub, compact && styles.subCompact, !isDark && styles.subLight]}
        >
          We help you reach your goals.
        </Text>
      </View>

      <View
        style={[
          styles.panel,
          compact && styles.panelCompact,
          !isDark && styles.panelLight,
        ]}
      >
        <WelcomeCreatorFacepile compact={compact} isDark={isDark} />
        <WelcomeAppInfo compact={compact} isDark={isDark} />
      </View>
    </Animated.View>
  );
}

/**
 * Concrete product info for the welcome slide — staggered reveal + a quiet
 * rotating line. Intentionally spare: no pills, badges, or glow.
 */
export function WelcomeAppInfo({
  compact = false,
  isDark = true,
}: WelcomeAppInfoProps) {
  const rowAnim = useRef(FEATURES.map(() => new Animated.Value(0))).current;
  const lineOpacity = useRef(new Animated.Value(1)).current;
  const accent = useRef(new Animated.Value(0)).current;
  const [lineIndex, setLineIndex] = useState(0);

  useEffect(() => {
    Animated.stagger(
      90,
      rowAnim.map((value) =>
        Animated.timing(value, {
          toValue: 1,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ),
    ).start();

    const accentLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(accent, {
          toValue: 1,
          duration: 4200,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: false,
        }),
        Animated.timing(accent, {
          toValue: 0,
          duration: 4200,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: false,
        }),
      ]),
    );
    accentLoop.start();

    return () => {
      accentLoop.stop();
    };
  }, [accent, rowAnim]);

  useEffect(() => {
    const id = setInterval(() => {
      Animated.timing(lineOpacity, {
        toValue: 0,
        duration: 220,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (!finished) {
          return;
        }
        setLineIndex((prev) => (prev + 1) % ROTATING_LINES.length);
        Animated.timing(lineOpacity, {
          toValue: 1,
          duration: 280,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }).start();
      });
    }, ROTATE_MS);
    return () => clearInterval(id);
  }, [lineOpacity]);

  const accentWidth = accent.interpolate({
    inputRange: [0, 1],
    outputRange: ["18%", "72%"],
  });

  return (
    <View style={[styles.root, compact && styles.rootCompact]}>
      <View style={styles.featureList}>
        {FEATURES.map((feature, index) => {
          const translateY = rowAnim[index].interpolate({
            inputRange: [0, 1],
            outputRange: [10, 0],
          });
          return (
            <Animated.View
              key={feature.label}
              style={[
                styles.featureRow,
                compact && styles.featureRowCompact,
                index === 0 && styles.featureRowFirst,
                {
                  opacity: rowAnim[index],
                  transform: [{ translateY }],
                },
              ]}
            >
              <Text
                translate={false}
                style={[styles.featureLabel, !isDark && styles.featureLabelLight]}
              >
                {feature.label}
              </Text>
              <Text
                style={[styles.featureDetail, !isDark && styles.featureDetailLight]}
              >
                {feature.detail}
              </Text>
            </Animated.View>
          );
        })}
      </View>

      <View
        style={[
          styles.rotateBlock,
          !isDark && styles.rotateBlockLight,
        ]}
      >
        <View
          style={[styles.accentTrack, !isDark && styles.accentTrackLight]}
        >
          <Animated.View
            style={[
              styles.accentFill,
              !isDark && styles.accentFillLight,
              { width: accentWidth },
            ]}
          />
        </View>
        <Animated.View style={{ opacity: lineOpacity }}>
          <Text
            style={[styles.rotateLine, !isDark && styles.rotateLineLight]}
          >
            {ROTATING_LINES[lineIndex]}
          </Text>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  landing: {
    alignItems: "stretch",
    flex: 1,
    gap: 18,
    minHeight: 0,
    paddingTop: 14,
    width: "100%",
  },
  landingCompact: {
    gap: 14,
    paddingTop: 10,
  },
  titleGroup: {
    gap: 4,
    width: "100%",
  },
  headline: {
    color: "#FFF8F5",
    fontFamily: F.display,
    fontSize: 28,
    letterSpacing: -0.6,
    lineHeight: 32,
    textAlign: "left",
    width: "100%",
  },
  headlineCompact: {
    fontSize: 26,
    letterSpacing: -0.5,
    lineHeight: 30,
  },
  headlineLight: {
    color: "#162867",
  },
  headlineAccent: {
    color: "#FF6F22",
    fontFamily: F.display,
  },
  sub: {
    color: "rgba(196,184,178,0.95)",
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 20,
    maxWidth: 320,
    width: "100%",
  },
  subCompact: {
    fontSize: 14,
    lineHeight: 18,
  },
  subLight: {
    color: "#6E7EA8",
  },
  panel: {
    backgroundColor: "#111111",
    borderColor: "rgba(255,255,255,0.09)",
    borderRadius: 4,
    borderWidth: 1,
    flex: 1,
    gap: 18,
    justifyContent: "space-between",
    marginTop: 2,
    minHeight: 0,
    paddingHorizontal: 18,
    paddingVertical: 20,
    width: "100%",
  },
  panelCompact: {
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  panelLight: {
    backgroundColor: "#FFFFFF",
    borderColor: "rgba(22,40,103,0.12)",
  },
  root: {
    flex: 1,
    gap: 22,
    marginTop: 16,
    minHeight: 0,
    width: "100%",
  },
  rootCompact: {
    gap: 16,
    marginTop: 8,
  },
  featureList: {
    width: "100%",
  },
  featureRow: {
    borderTopColor: "rgba(255,255,255,0.08)",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 16,
    justifyContent: "space-between",
    paddingVertical: 17,
  },
  featureRowCompact: {
    paddingVertical: 14,
  },
  featureRowFirst: {
    borderTopWidth: 0,
    paddingTop: 8,
  },
  featureLabel: {
    color: "rgba(255,255,255,0.45)",
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.8,
    minWidth: 78,
    textTransform: "uppercase",
  },
  featureLabelLight: {
    color: "rgba(22,40,103,0.45)",
  },
  featureDetail: {
    color: "rgba(255,248,245,0.92)",
    flex: 1,
    fontFamily: F.medium,
    fontSize: 14,
    lineHeight: 19,
    textAlign: "right",
  },
  featureDetailLight: {
    color: "#162867",
  },
  rotateBlock: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderColor: "rgba(255,255,255,0.10)",
    borderRadius: 12,
    borderWidth: 1,
    gap: 12,
    marginTop: "auto",
    paddingHorizontal: 14,
    paddingVertical: 14,
    width: "100%",
  },
  rotateBlockLight: {
    backgroundColor: "rgba(22,40,103,0.04)",
    borderColor: "rgba(22,40,103,0.12)",
  },
  accentTrack: {
    backgroundColor: "rgba(255,255,255,0.10)",
    borderRadius: 999,
    height: 2,
    overflow: "hidden",
    width: "100%",
  },
  accentTrackLight: {
    backgroundColor: "rgba(22,40,103,0.12)",
  },
  accentFill: {
    backgroundColor: "#FF6F22",
    borderRadius: 999,
    height: 2,
  },
  accentFillLight: {
    backgroundColor: "#4758F0",
  },
  rotateLine: {
    color: "rgba(255,255,255,0.55)",
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  rotateLineLight: {
    color: "rgba(22,40,103,0.55)",
  },
});
