import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { getTheme, type ThemeMode } from "../theme";

interface HubFullScreenPageProps {
  children: ReactNode;
  themeMode?: ThemeMode;
  visible: boolean;
}

export function HubFullScreenPage({
  children,
  themeMode = "dark",
  visible,
}: HubFullScreenPageProps) {
  if (!visible) {
    return null;
  }

  const theme = getTheme(themeMode);

  return (
    <View
      style={[
        StyleSheet.absoluteFillObject,
        styles.shell,
        { backgroundColor: theme.colors.background },
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    zIndex: 30,
  },
});
