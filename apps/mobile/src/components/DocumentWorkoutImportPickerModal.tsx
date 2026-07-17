import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import { Text } from "./LocalizedText";

export type DocumentWorkoutImportSource = "photo" | "document";

interface DocumentWorkoutImportPickerModalProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (source: DocumentWorkoutImportSource) => void;
  themeMode?: ThemeMode;
}

const MENU_ITEMS: ReadonlyArray<{
  source: DocumentWorkoutImportSource;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  {
    source: "photo",
    title: "Photos or screenshots",
    subtitle: "Up to 5 from camera roll",
    icon: "images-outline",
  },
  {
    source: "document",
    title: "PDFs or files",
    subtitle: "Up to 5 PDF or image files",
    icon: "document-text-outline",
  },
];

/** FitFo-styled replacement for the native import workout action sheet. */
export function DocumentWorkoutImportPickerModal({
  visible,
  onClose,
  onSelect,
  themeMode = "dark",
}: DocumentWorkoutImportPickerModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useScreenInsets();

  return (
    <FitFoModal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable accessibilityLabel="Dismiss" onPress={onClose} style={styles.backdropTap} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>
              Import workout
            </Text>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={({ pressed }) => [
                styles.closeButton,
                pressed ? styles.closeButtonPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textMuted} name="close" size={18} />
            </Pressable>
          </View>

          <View style={styles.menuShell}>
            {MENU_ITEMS.map((item, index) => (
              <View key={item.source}>
                {index > 0 ? <View style={styles.menuDivider} /> : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSelect(item.source)}
                  style={({ pressed }) => [
                    styles.menuRow,
                    pressed ? styles.menuRowPressed : null,
                  ]}
                >
                  <Ionicons
                    color={theme.colors.textMuted}
                    name={item.icon}
                    size={20}
                    style={styles.menuIcon}
                  />
                  <View style={styles.menuCopy}>
                    <Text style={styles.menuTitle}>{item.title}</Text>
                    <Text style={styles.menuBody}>{item.subtitle}</Text>
                  </View>
                  <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    backdropTap: {
      ...StyleSheet.absoluteFillObject,
    },
    sheet: {
      backgroundColor: theme.mode === "dark" ? "#1A1A1A" : theme.colors.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    handle: {
      alignSelf: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.18)"
          : theme.colors.borderSoft,
      borderRadius: 999,
      height: 4,
      marginBottom: 12,
      width: 36,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    closeButton: {
      alignItems: "center",
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    closeButtonPressed: {
      opacity: 0.7,
    },
    title: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.25,
    },
    menuShell: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.04)" : theme.colors.surfaceMuted,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      marginBottom: 4,
      overflow: "hidden",
    },
    menuDivider: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      height: StyleSheet.hairlineWidth,
      width: "100%",
    },
    menuRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    menuRowPressed: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.04)",
    },
    menuIcon: {
      flexShrink: 0,
    },
    menuCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    menuTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: -0.15,
    },
    menuBody: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      letterSpacing: -0.05,
      lineHeight: 16,
    },
  });
