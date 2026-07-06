import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ReviewPromptCard } from "../components/ReviewPromptCard";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";

interface OnboardingReviewScreenProps {
  onContinue: () => void;
  themeMode?: ThemeMode;
}

export function OnboardingReviewScreen({
  onContinue,
  themeMode = "dark",
}: OnboardingReviewScreenProps) {
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(12);
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.root}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: topInset,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <ReviewPromptCard
          analyticsContext="onboarding"
          eyebrow="Trusted by 20,000+ athletes"
          onContinue={onContinue}
          themeMode={themeMode}
          title="Enjoying FitFo so far?"
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: "center",
      paddingHorizontal: 24,
    },
  });
