import { Pressable, StyleSheet, View } from "react-native";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";

import { ReviewPromptCard, type ReviewPromptContext } from "./ReviewPromptCard";
import { getTheme, type ThemeMode } from "../theme";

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
  const insets = useScreenInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <FitFoModal
      animationType="fade"
      onRequestClose={onDismiss}
      transparent
      visible={visible}
    >
      <View
        accessibilityViewIsModal
        style={[styles.root, { paddingBottom: insets.bottom + 16 }]}
      >
        <Pressable
          accessibilityLabel="Dismiss"
          onPress={onDismiss}
          style={styles.backdrop}
        />
        <View pointerEvents="box-none" style={styles.cardRail}>
          <ReviewPromptCard
            analyticsContext={analyticsContext}
            eyebrow={eyebrow}
            onContinue={onDismiss}
            themeMode={themeMode}
            title={title}
          />
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor:
        theme.mode === "dark" ? "rgba(0, 0, 0, 0.72)" : "rgba(18, 25, 48, 0.36)",
    },
    cardRail: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
  });
