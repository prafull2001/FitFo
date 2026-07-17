import { useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import {
  recordWebinarFollowupOfferClick,
  respondWebinarFollowup,
  type CoachingChatMessage,
} from "../../lib/api";
import { followupView, isWebinarFollowupMetadata } from "../../lib/webinarFollowup";
import { getTheme, type ThemeMode } from "../../theme";

interface Props {
  message: CoachingChatMessage;
  accessToken: string | null;
  themeMode?: ThemeMode;
  /** Reload the thread after a successful response so stored state renders. */
  onResponded?: () => void;
}

/**
 * Interactive controls appended under a webinar follow-up DM. Renders the two
 * response buttons while awaiting, and the "View coaching" CTA once the client
 * says they're interested. Nothing is shown for the not-interested state (the
 * acknowledgement is a normal message in the thread). Free-text replies are
 * unaffected — only these buttons update the structured response.
 */
export function WebinarFollowupActions({
  message,
  accessToken,
  themeMode = "dark",
  onResponded,
}: Props) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [submitting, setSubmitting] = useState<null | "interested" | "not_interested">(
    null,
  );
  const [openingOffer, setOpeningOffer] = useState(false);

  const meta = message.metadata;
  const view = followupView(meta);
  if (view.kind === "none" || !accessToken || !isWebinarFollowupMetadata(meta)) {
    return null;
  }

  const handleRespond = async (response: "interested" | "not_interested") => {
    if (submitting) {
      return;
    }
    setSubmitting(response);
    try {
      await respondWebinarFollowup(accessToken, meta.recipient_id, response);
      onResponded?.();
    } catch {
      Alert.alert("Something went wrong", "Please try again.");
      setSubmitting(null);
    }
  };

  const handleViewCoaching = async () => {
    if (openingOffer) {
      return;
    }
    setOpeningOffer(true);
    try {
      const result = await recordWebinarFollowupOfferClick(accessToken, meta.recipient_id);
      const deeplink = result.offer?.deeplink;
      if (deeplink) {
        await Linking.openURL(deeplink).catch(() => undefined);
      }
    } catch {
      Alert.alert("Something went wrong", "Please try again.");
    } finally {
      setOpeningOffer(false);
    }
  };

  if (view.kind === "awaiting") {
    const actions = view.actions;
    return (
      <View style={styles.row}>
        {actions.map((action) => {
          const isThis = submitting === action.id;
          const primary = action.id === "interested";
          return (
            <Pressable
              key={action.id}
              accessibilityRole="button"
              disabled={submitting !== null}
              onPress={() => handleRespond(action.id as "interested" | "not_interested")}
              style={({ pressed }) => [
                styles.button,
                primary ? styles.primary : styles.secondary,
                submitting !== null && !isThis ? styles.disabled : null,
                pressed ? styles.pressed : null,
              ]}
            >
              {isThis ? (
                <ActivityIndicator
                  color={primary ? "#000" : theme.colors.primary}
                  size="small"
                />
              ) : (
                <Text
                  translate={false}
                  style={[styles.buttonText, primary ? styles.primaryText : styles.secondaryText]}
                >
                  {action.label}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>
    );
  }

  if (view.kind === "interested") {
    return (
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          disabled={openingOffer}
          onPress={handleViewCoaching}
          style={({ pressed }) => [
            styles.button,
            styles.primary,
            styles.cta,
            pressed ? styles.pressed : null,
          ]}
        >
          {openingOffer ? (
            <ActivityIndicator color={"#000"} size="small" />
          ) : (
            <Text translate={false} style={[styles.buttonText, styles.primaryText]}>
              {view.cta.label}
            </Text>
          )}
        </Pressable>
      </View>
    );
  }

  return null;
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 8,
    },
    button: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 11,
    },
    cta: {
      flexGrow: 1,
    },
    primary: {
      backgroundColor: theme.colors.primary,
    },
    secondary: {
      backgroundColor: "transparent",
      borderColor: theme.colors.borderSoft,
      borderWidth: 1,
    },
    disabled: {
      opacity: 0.5,
    },
    pressed: {
      opacity: 0.75,
    },
    buttonText: {
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "700",
    },
    primaryText: {
      color: "#000",
    },
    secondaryText: {
      color: theme.colors.textPrimary,
    },
  });
