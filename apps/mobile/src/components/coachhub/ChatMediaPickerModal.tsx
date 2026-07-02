import { useMemo } from "react";
import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { getTheme, type ThemeMode } from "../../theme";

export type ChatMediaSource = "library" | "camera";

interface ChatMediaPickerModalProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (source: ChatMediaSource) => void;
  themeMode?: ThemeMode;
}

const MENU_ITEMS: ReadonlyArray<{
  source: ChatMediaSource;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  {
    source: "library",
    title: "Photo library",
    subtitle: "Pick a photo or video from your camera roll",
    icon: "images-outline",
  },
  {
    source: "camera",
    title: "Camera",
    subtitle: "Take a new photo right now",
    icon: "camera-outline",
  },
];

/** FitFo-styled replacement for the native "Add photo or video" alert in Ask chat. */
export function ChatMediaPickerModal({
  visible,
  onClose,
  onSelect,
  themeMode = "dark",
}: ChatMediaPickerModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  return (
    <Modal animationType="fade" transparent visible={visible} onRequestClose={onClose}>
      <Pressable accessibilityLabel="Dismiss" onPress={onClose} style={styles.backdrop}>
        <Pressable
          onPress={(event) => event.stopPropagation()}
          style={[
            styles.card,
            Platform.OS === "android" ? { paddingBottom: 22 + insets.bottom } : null,
          ]}
        >
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>
              Add photo or video
            </Text>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons color={theme.colors.textMuted} name="close" size={20} />
            </Pressable>
          </View>
          <Text style={styles.subtitle}>
            Share a form video or progress pic with your coach.
          </Text>

          <View style={styles.menuList}>
            {MENU_ITEMS.map((item) => (
              <Pressable
                key={item.source}
                accessibilityRole="button"
                onPress={() => onSelect(item.source)}
                style={({ pressed }) => [
                  styles.menuRow,
                  pressed ? styles.menuRowPressed : null,
                ]}
              >
                <View style={styles.menuIcon}>
                  <Ionicons color={theme.colors.primary} name={item.icon} size={18} />
                </View>
                <View style={styles.menuCopy}>
                  <Text style={styles.menuTitle}>{item.title}</Text>
                  <Text style={styles.menuBody}>{item.subtitle}</Text>
                </View>
                <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
      padding: 20,
    },
    card: {
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    closeButton: {
      height: 32,
      width: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
    },
    menuList: {
      gap: 8,
      marginTop: 4,
    },
    menuRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    menuRowPressed: {
      opacity: 0.85,
    },
    menuIcon: {
      height: 38,
      width: 38,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 138, 76, 0.14)"
          : "rgba(255, 138, 76, 0.1)",
    },
    menuCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    menuTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    menuBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
    },
  });
