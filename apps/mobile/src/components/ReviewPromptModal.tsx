import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { BlurView } from "expo-blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ReviewPromptCard, type ReviewPromptContext } from "./ReviewPromptCard";
import { getTheme, type ThemeMode } from "../theme";

const REVIEW_BODY =
  "Dropping a review helps support our team so we can keep shipping features that push you toward the best version of yourself.";

export function ReviewPromptModal({
  analyticsContext,
  eyebrow,
  onDismiss,
  title,
  visible,
  themeMode = "dark",
}: {
  analyticsContext: ReviewPromptContext;
  eyebrow: string;
  onDismiss: () => void;
  title: string;
  visible: boolean;
  themeMode?: ThemeMode;
}) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <Modal
      animationType="fade"
      onRequestClose={onDismiss}
      transparent
      visible={visible}
    >
      <View
        accessibilityViewIsModal
        style={[styles.root, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}
      >
        <Pressable accessibilityLabel="Dismiss" onPress={onDismiss} style={styles.backdropPressable}>
          <BlurView
            intensity={Platform.OS === "ios" ? 48 : 72}
            style={styles.blur}
            tint={theme.mode === "dark" ? "dark" : "light"}
          />
          <View
            pointerEvents="none"
            style={[
              styles.blurTint,
              theme.mode === "dark"
                ? { backgroundColor: "rgba(0, 0, 0, 0.52)" }
                : { backgroundColor: "rgba(18, 25, 48, 0.28)" },
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.cardRail}>
          <ReviewPromptCard
            analyticsContext={analyticsContext}
            body={REVIEW_BODY}
            eyebrow={eyebrow}
            isActive={visible}
            onClose={onDismiss}
            onContinue={onDismiss}
            showCloseButton
            themeMode={themeMode}
            title={title}
          />
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
    },
    backdropPressable: {
      ...StyleSheet.absoluteFillObject,
    },
    blur: {
      ...StyleSheet.absoluteFillObject,
    },
    blurTint: {
      ...StyleSheet.absoluteFillObject,
    },
    cardRail: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "center",
      paddingHorizontal: 24,
    },
  });
