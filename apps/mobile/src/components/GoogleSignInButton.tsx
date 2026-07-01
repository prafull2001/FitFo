import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "./LocalizedText";
import { isGoogleSignInAvailable } from "../lib/googleAuth";
import { F } from "../lib/fonts";

interface GoogleSignInButtonProps {
  onPress: () => void;
  disabled?: boolean;
  themeMode?: "light" | "dark";
}

/**
 * "Continue with Google" button, styled to sit alongside the Apple button.
 * Renders nothing until {@link GOOGLE_SIGN_IN_ENABLED} is flipped on (backend
 * `/auth/google` live + a native build with the google-signin module linked).
 */
export function GoogleSignInButton({
  onPress,
  disabled = false,
  themeMode = "dark",
}: GoogleSignInButtonProps) {
  if (!isGoogleSignInAvailable()) {
    return null;
  }

  const isDark = themeMode === "dark";
  // Match the Apple button: filled white in dark mode, filled black in light.
  const background = isDark ? "#FFFFFF" : "#000000";
  const foreground = isDark ? "#000000" : "#FFFFFF";

  return (
    <View
      style={[styles.wrapper, disabled ? styles.wrapperDisabled : null]}
      pointerEvents={disabled ? "none" : "auto"}
    >
      <Pressable
        accessibilityLabel="Continue with Google"
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: background },
          pressed ? styles.buttonPressed : null,
        ]}
      >
        <Ionicons color={foreground} name="logo-google" size={17} />
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          numberOfLines={1}
          style={[styles.label, { color: foreground }]}
        >
          Continue with Google
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    minWidth: 0,
    overflow: "hidden",
    width: "100%",
  },
  wrapperDisabled: {
    opacity: 0.55,
  },
  button: {
    alignItems: "center",
    borderRadius: 16,
    flexDirection: "row",
    gap: 8,
    height: 52,
    justifyContent: "center",
    paddingHorizontal: 16,
    width: "100%",
  },
  buttonPressed: {
    opacity: 0.85,
  },
  label: {
    flexShrink: 1,
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: -0.2,
  },
});
