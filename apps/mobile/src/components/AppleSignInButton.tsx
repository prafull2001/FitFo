import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "./LocalizedText";
import { isAppleSignInAvailable } from "../lib/appleAuth";
import { F } from "../lib/fonts";

interface AppleSignInButtonProps {
  onPress: () => void;
  disabled?: boolean;
  themeMode?: "light" | "dark";
}

export function AppleSignInButton({
  onPress,
  disabled = false,
  themeMode = "dark",
}: AppleSignInButtonProps) {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const ok = await isAppleSignInAvailable();
      if (mounted) {
        setAvailable(ok);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  if (!available) {
    return null;
  }

  const isDark = themeMode === "dark";
  const background = isDark ? "#FFFFFF" : "#000000";
  const foreground = isDark ? "#000000" : "#FFFFFF";

  return (
    <View
      style={[styles.wrapper, disabled ? styles.wrapperDisabled : null]}
      pointerEvents={disabled ? "none" : "auto"}
    >
      <Pressable
        accessibilityLabel="Sign in with Apple"
        accessibilityRole="button"
        testID="sign-in-apple"
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: background },
          pressed ? styles.buttonPressed : null,
        ]}
      >
        <Ionicons color={foreground} name="logo-apple" size={18} />
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          numberOfLines={1}
          style={[styles.label, { color: foreground }]}
        >
          Sign in with Apple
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
