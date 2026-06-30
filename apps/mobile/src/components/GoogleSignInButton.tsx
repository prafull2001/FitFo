import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "./LocalizedText";
import { GOOGLE_SIGN_IN_ENABLED } from "../lib/googleAuth";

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
  if (!GOOGLE_SIGN_IN_ENABLED) {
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
        <Ionicons color={foreground} name="logo-google" size={18} />
        <Text style={[styles.label, { color: foreground }]}>
          Continue with Google
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: "100%",
  },
  wrapperDisabled: {
    opacity: 0.55,
  },
  button: {
    width: "100%",
    height: 52,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  buttonPressed: {
    opacity: 0.85,
  },
  label: {
    fontSize: 16,
    fontFamily: "Satoshi-Bold",
    fontWeight: "700",
  },
});
