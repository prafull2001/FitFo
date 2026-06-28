import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ReactNode } from "react";

import { getTheme, type ThemeMode } from "../theme";

interface HubQuickAccessModalProps {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  themeMode?: ThemeMode;
  presentationStyle?: "fullScreen" | "pageSheet" | "formSheet";
}

/** Slide-up modal for hub quick-access destinations (Saved, Program, Progress, etc.). */
export function HubQuickAccessModal({
  visible,
  onClose,
  children,
  themeMode = "dark",
  presentationStyle,
}: HubQuickAccessModalProps) {
  const theme = getTheme(themeMode);
  const useSheetPresentation =
    presentationStyle === undefined ? true : presentationStyle !== "fullScreen";
  const nativePresentation =
    presentationStyle ?? (Platform.OS === "ios" ? "pageSheet" : "fullScreen");

  if (Platform.OS === "android" && useSheetPresentation) {
    return (
      <Modal
        animationType="slide"
        onRequestClose={onClose}
        transparent
        visible={visible}
      >
        <View style={styles.androidOuter}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            onPress={onClose}
            style={styles.androidBackdrop}
          />
          <SafeAreaView
            edges={["left", "right", "bottom"]}
            style={[
              styles.androidSheet,
              {
                backgroundColor: theme.colors.background,
                borderColor: theme.colors.borderSoft,
              },
            ]}
          >
            <View
              style={[styles.handle, { backgroundColor: theme.colors.borderSoft }]}
            />
            <View style={styles.body}>{children}</View>
          </SafeAreaView>
        </View>
      </Modal>
    );
  }

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle={useSheetPresentation ? nativePresentation : "fullScreen"}
      visible={visible}
    >
      <SafeAreaView
        edges={["top", "left", "right"]}
        style={[styles.container, { backgroundColor: theme.colors.background }]}
      >
        {useSheetPresentation ? (
          <View
            style={[styles.handle, { backgroundColor: theme.colors.borderSoft }]}
          />
        ) : null}
        <View style={styles.body}>{children}</View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: "100%",
    alignSelf: "stretch",
    overflow: "hidden",
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: 6,
    marginBottom: 6,
  },
  body: {
    flex: 1,
    width: "100%",
    alignSelf: "stretch",
  },
  androidOuter: {
    flex: 1,
    justifyContent: "flex-end",
  },
  androidBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.52)",
  },
  androidSheet: {
    height: "92%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
});
