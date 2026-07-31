import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { openStoreReview } from "../lib/openStoreReview";
import { posthog } from "../lib/posthog";
import { getTheme, type ThemeMode } from "../theme";

export type ReviewPromptContext = "onboarding" | "intake";

export const REVIEW_PROMPT_BODY =
  "A quick App Store review helps us keep improving FitFo for lifters like you.";

export function ReviewPromptCard({
  analyticsContext,
  body = REVIEW_PROMPT_BODY,
  eyebrow,
  onContinue,
  onClose,
  showCloseButton = false,
  themeMode = "dark",
  title,
}: {
  analyticsContext: ReviewPromptContext;
  body?: string | null;
  eyebrow?: string;
  onContinue: () => void;
  onClose?: () => void;
  showCloseButton?: boolean;
  themeMode?: ThemeMode;
  title: string;
}) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [reviewRequested, setReviewRequested] = useState(false);

  const handleLeaveReview = () => {
    if (reviewRequested) {
      posthog.capture(`${analyticsContext}_review_continue_tapped`);
      onContinue();
      return;
    }

    posthog.capture(`${analyticsContext}_review_cta_tapped`);
    void (async () => {
      const result = await openStoreReview();
      if (result === "native") {
        posthog.capture(`${analyticsContext}_review_requested`);
      } else if (result === "store") {
        posthog.capture(`${analyticsContext}_review_store_opened`);
      } else {
        posthog.capture(`${analyticsContext}_review_open_failed`);
      }
      if (result !== "failed") {
        setReviewRequested(true);
      }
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
          style={({ pressed }) => [styles.closeButton, pressed ? styles.pressed : null]}
        >
          <Ionicons color={theme.colors.textMuted} name="close" size={20} />
        </Pressable>
      ) : null}

      <View style={styles.starsRow}>
        {[0, 1, 2, 3, 4].map((index) => (
          <Ionicons color={theme.colors.primary} key={index} name="star" size={15} />
        ))}
      </View>

      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        numberOfLines={2}
        style={styles.title}
      >
        {title}
      </Text>
      {body ? <Text style={styles.body}>{body}</Text> : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={handleLeaveReview}
          style={({ pressed }) => [styles.primaryButton, pressed ? styles.pressed : null]}
        >
          <Text style={styles.primaryButtonText}>
            {reviewRequested ? "Continue" : "Leave a review"}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={handleContinue}
          style={({ pressed }) => [styles.secondaryButton, pressed ? styles.pressed : null]}
        >
          <Text style={styles.secondaryButtonText}>Not now</Text>
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      alignItems: "stretch",
      alignSelf: "stretch",
      backgroundColor: theme.mode === "dark" ? "#121214" : theme.colors.surface,
      borderColor: theme.mode === "dark" ? "rgba(255,255,255,0.10)" : theme.colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      gap: 14,
      marginHorizontal: 20,
      paddingHorizontal: 16,
      paddingVertical: 16,
      width: undefined,
    },
    closeButton: {
      alignItems: "center",
      height: 32,
      justifyContent: "center",
      position: "absolute",
      right: 10,
      top: 10,
      width: 32,
      zIndex: 2,
    },
    pressed: {
      opacity: 0.78,
    },
    starsRow: {
      alignItems: "center",
      alignSelf: "center",
      flexDirection: "row",
      gap: 3,
      justifyContent: "center",
    },
    eyebrow: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 10,
      letterSpacing: 1.1,
      textAlign: "center",
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Medium",
      fontSize: 18,
      letterSpacing: -0.3,
      lineHeight: 24,
      textAlign: "center",
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Regular",
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
    },
    actions: {
      alignSelf: "stretch",
      gap: 8,
      marginTop: 2,
      width: "100%",
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 4,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 16,
      width: "100%",
    },
    primaryButtonText: {
      color: theme.mode === "dark" ? "#0A0A0A" : "#FFFFFF",
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "700",
    },
    secondaryButton: {
      alignItems: "center",
      borderColor: theme.mode === "dark" ? "rgba(255,255,255,0.12)" : theme.colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 16,
      width: "100%",
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
    },
  });
