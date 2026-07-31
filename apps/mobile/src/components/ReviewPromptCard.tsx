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
          <Ionicons color={theme.colors.primary} key={index} name="star" size={18} />
        ))}
      </View>

      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.title}>{title}</Text>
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
      alignItems: "center",
      alignSelf: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 24,
      borderWidth: 1,
      gap: 12,
      maxWidth: 360,
      paddingHorizontal: 22,
      paddingTop: 28,
      paddingBottom: 20,
      width: "100%",
    },
    closeButton: {
      alignItems: "center",
      height: 32,
      justifyContent: "center",
      position: "absolute",
      right: 14,
      top: 14,
      width: 32,
      zIndex: 2,
    },
    pressed: {
      opacity: 0.78,
    },
    starsRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
      justifyContent: "center",
    },
    eyebrow: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.1,
      textAlign: "center",
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 24,
      fontWeight: "800",
      letterSpacing: -0.4,
      lineHeight: 30,
      textAlign: "center",
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "500",
      lineHeight: 22,
      textAlign: "center",
    },
    actions: {
      alignSelf: "stretch",
      gap: 8,
      marginTop: 8,
    },
    primaryButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      justifyContent: "center",
      minHeight: 52,
      paddingHorizontal: 18,
    },
    primaryButtonText: {
      color: "#FFFFFF",
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "800",
    },
    secondaryButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 42,
      paddingVertical: 4,
    },
    secondaryButtonText: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "600",
    },
  });
