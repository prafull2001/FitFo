import { Modal, StyleSheet, View, type ReactNode } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { getTheme, type ThemeMode } from "../theme";

interface HubQuickAccessModalProps {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  themeMode?: ThemeMode;
}

/** Full-screen slide-up modal for hub quick-access destinations (Saved, Program, etc.). */
export function HubQuickAccessModal({
  visible,
  onClose,
  children,
  themeMode = "dark",
}: HubQuickAccessModalProps) {
  const theme = getTheme(themeMode);

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="fullScreen"
      visible={visible}
    >
      <SafeAreaView
        edges={["top", "left", "right"]}
        style={[styles.container, { backgroundColor: theme.colors.background }]}
      >
        <View style={styles.body}>{children}</View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  body: {
    flex: 1,
  },
});
