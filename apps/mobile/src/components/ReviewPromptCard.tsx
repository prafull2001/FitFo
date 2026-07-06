import { useEffect, useMemo, useRef } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { openStoreReview } from "../lib/openStoreReview";
import { posthog } from "../lib/posthog";
import { getTheme, type ThemeMode } from "../theme";

export type ReviewPromptContext = "onboarding" | "intake";

function AnimatedStar({
  accentColor,
  delayMs,
  isActive,
}: {
  accentColor: string;
  delayMs: number;
  isActive: boolean;
}) {
  const scale = useRef(new Animated.Value(0.4)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isActive) {
      scale.setValue(0.4);
      opacity.setValue(0);
      return;
    }

    const timer = setTimeout(() => {
      Animated.parallel([
        Animated.spring(scale, {
          toValue: 1,
          friction: 5,
          tension: 120,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 280,
          useNativeDriver: true,
        }),
      ]).start();
    }, delayMs);

    return () => clearTimeout(timer);
  }, [delayMs, isActive, opacity, scale]);

  return (
    <Animated.View style={{ opacity, transform: [{ scale }] }}>
      <Ionicons color={accentColor} name="star" size={22} />
    </Animated.View>
  );
}

export function ReviewPromptCard({
  analyticsContext,
  body,
  eyebrow,
  isActive = true,
  onContinue,
  onClose,
  showCloseButton = false,
  themeMode = "dark",
  title,
}: {
  analyticsContext: ReviewPromptContext;
  body: string;
  eyebrow: string;
  isActive?: boolean;
  onContinue: () => void;
  onClose?: () => void;
  showCloseButton?: boolean;
  themeMode?: ThemeMode;
  title: string;
}) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const heroOpacity = useRef(new Animated.Value(0)).current;
  const heroY = useRef(new Animated.Value(20)).current;
  const bodyOpacity = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isActive) {
      heroOpacity.setValue(0);
      heroY.setValue(20);
      bodyOpacity.setValue(0);
      pulse.setValue(0);
      return;
    }

    Animated.parallel([
      Animated.timing(heroOpacity, {
        toValue: 1,
        duration: 480,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(heroY, {
        toValue: 0,
        duration: 480,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    Animated.timing(bodyOpacity, {
      toValue: 1,
      duration: 520,
      delay: 220,
      easing: Easing.out(Easing.ease),
      useNativeDriver: true,
    }).start();

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [bodyOpacity, heroOpacity, heroY, isActive, pulse]);

  const glowScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.14],
  });
  const glowOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.28, 0.62],
  });

  const handleLeaveReview = () => {
    posthog.capture(`${analyticsContext}_review_cta_tapped`);
    void (async () => {
      const result = await openStoreReview({ direct: true });
      if (result === "native") {
        posthog.capture(`${analyticsContext}_review_requested`);
      } else if (result === "store") {
        posthog.capture(`${analyticsContext}_review_store_opened`);
      } else {
        posthog.capture(`${analyticsContext}_review_open_failed`);
      }
      onContinue();
    })();
  };

  const handleContinue = () => {
    posthog.capture(`${analyticsContext}_review_skipped`);
    onContinue();
  };

  const handleClose = () => {
    posthog.capture(`${analyticsContext}_review_dismissed`);
    (onClose ?? onContinue)();
  };

  return (
    <View style={styles.card}>
      {showCloseButton ? (
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          hitSlop={10}
          onPress={handleClose}
          style={({ pressed }) => [styles.closeButton, pressed ? styles.closeButtonPressed : null]}
        >
          <Ionicons color={theme.colors.textSecondary} name="close" size={22} />
        </Pressable>
      ) : null}

      <View style={styles.heroWrap}>
        <Animated.View
          style={[
            styles.heroGlow,
            { opacity: glowOpacity, transform: [{ scale: glowScale }] },
          ]}
        />
        <Animated.View
          style={[
            styles.heroIcon,
            { opacity: heroOpacity, transform: [{ translateY: heroY }] },
          ]}
        >
          <Ionicons color={theme.colors.primary} name="heart" size={30} />
        </Animated.View>
      </View>

      <Animated.View style={{ opacity: heroOpacity, transform: [{ translateY: heroY }] }}>
        <Text style={styles.trustEyebrow}>{eyebrow}</Text>
        <Text style={styles.title}>{title}</Text>
      </Animated.View>

      <View style={styles.starsRow}>
        {[0, 1, 2, 3, 4].map((index) => (
          <AnimatedStar
            accentColor={theme.colors.primary}
            delayMs={180 + index * 90}
            isActive={isActive}
            key={index}
          />
        ))}
      </View>

      <Animated.View style={[styles.copyBlock, { opacity: bodyOpacity }]}>
        <Text style={styles.body}>{body}</Text>
      </Animated.View>

      <Animated.View style={[styles.actions, { opacity: bodyOpacity }]}>
        <Pressable
          accessibilityRole="button"
          onPress={handleLeaveReview}
          style={({ pressed }) => [
            styles.primaryButton,
            pressed ? styles.primaryButtonPressed : null,
          ]}
        >
          <View style={styles.primaryButtonContent}>
            <Text numberOfLines={1} style={styles.primaryButtonText}>
              Leave a review
            </Text>
            <Ionicons color={theme.colors.surface} name="star" size={18} />
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={handleContinue}
          style={({ pressed }) => [
            styles.secondaryButton,
            pressed ? styles.secondaryButtonPressed : null,
          ]}
        >
          <Text style={styles.secondaryButtonText}>Continue</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      alignSelf: "stretch",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 28,
      borderWidth: 1,
      gap: 16,
      maxWidth: "100%",
      overflow: "hidden",
      padding: 24,
      width: "100%",
      ...theme.shadows.card,
    },
    closeButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 999,
      height: 36,
      justifyContent: "center",
      position: "absolute",
      right: 16,
      top: 16,
      width: 36,
      zIndex: 2,
    },
    closeButtonPressed: {
      opacity: 0.72,
    },
    heroWrap: {
      alignItems: "center",
      height: 96,
      justifyContent: "center",
      marginBottom: 4,
    },
    heroGlow: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      height: 96,
      opacity: 0.2,
      position: "absolute",
      width: 96,
    },
    heroIcon: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 24,
      borderWidth: 1,
      height: 72,
      justifyContent: "center",
      width: 72,
    },
    trustEyebrow: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 12,
      fontWeight: "800",
      letterSpacing: 1.2,
      textAlign: "center",
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "ClashDisplay-Semibold",
      fontSize: 28,
      fontWeight: "800",
      letterSpacing: -0.7,
      lineHeight: 32,
      marginTop: 8,
      textAlign: "center",
    },
    starsRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 6,
      justifyContent: "center",
      marginTop: 2,
    },
    copyBlock: {
      marginTop: 2,
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "600",
      lineHeight: 22,
      textAlign: "center",
    },
    actions: {
      gap: 10,
      marginTop: 4,
    },
    primaryButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor: theme.colors.primary,
      borderRadius: 18,
      justifyContent: "center",
      maxWidth: "100%",
      minHeight: 54,
      overflow: "hidden",
      paddingHorizontal: 18,
      width: "100%",
    },
    primaryButtonPressed: {
      opacity: 0.88,
    },
    primaryButtonContent: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      maxWidth: "100%",
    },
    primaryButtonText: {
      color: theme.colors.surface,
      flexShrink: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "800",
    },
    secondaryButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
    },
    secondaryButtonPressed: {
      opacity: 0.72,
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "600",
    },
  });
