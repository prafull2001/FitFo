import {
  useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { F } from "../../lib/fonts";
import { pickStoryPhotoFromSource, type StoryPhotoSource } from "../../lib/pickStoryBackgroundPhoto";
import { getTheme, type ThemeMode } from "../../theme";

interface StoryPhotoSourceModalProps {
  visible: boolean;
  themeMode?: ThemeMode;
  onClose: () => void;
  onPhotoPicked: (uri: string) => void;
}

export function StoryPhotoSourceModal({
  visible,
  themeMode = "dark",
  onClose,
  onPhotoPicked,
}: StoryPhotoSourceModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [loadingSource, setLoadingSource] = useState<StoryPhotoSource | null>(null);

  const handleSelect = async (source: StoryPhotoSource) => {
    if (loadingSource) {
      return;
    }

    setLoadingSource(source);
    const uri = await pickStoryPhotoFromSource(source);
    setLoadingSource(null);

    if (!uri) {
      return;
    }

    onPhotoPicked(uri);
  };

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="Close photo picker"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.backdropPressable}
        />

        <View style={styles.card}>
          <Pressable
            accessibilityLabel="Close"
            disabled={loadingSource != null}
            hitSlop={8}
            onPress={onClose}
            style={styles.closeButton}
          >
            <Ionicons color={theme.colors.textMuted} name="close" size={20} />
          </Pressable>

          <View style={styles.headerIcon}>
            <Ionicons color={theme.colors.primary} name="camera-outline" size={22} />
          </View>

          <Text style={styles.eyebrow}>Instagram story</Text>
          <Text style={styles.title}>Add your pump pic</Text>
          <Text style={styles.subtitle}>
            Take a fresh photo or pick one from your camera roll. We&apos;ll add your
            stats on top.
          </Text>

          <View style={styles.options}>
            <PhotoOptionRow
              icon="camera-outline"
              isLoading={loadingSource === "camera"}
              label="Take photo"
              onPress={() => {
                void handleSelect("camera");
              }}
              styles={styles}
              theme={theme}
            />
            <PhotoOptionRow
              icon="images-outline"
              isLoading={loadingSource === "library"}
              label="Camera roll"
              onPress={() => {
                void handleSelect("library");
              }}
              styles={styles}
              theme={theme}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            disabled={loadingSource != null}
            onPress={onClose}
            style={({ pressed }) => [
              styles.cancelButton,
              pressed ? styles.cancelButtonPressed : null,
            ]}
          >
            <Text style={styles.cancelButtonText}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function PhotoOptionRow({
  icon,
  isLoading,
  label,
  onPress,
  styles,
  theme,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  isLoading: boolean;
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={isLoading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionRow,
        pressed ? styles.optionRowPressed : null,
        isLoading ? styles.optionRowDisabled : null,
      ]}
    >
      <View style={styles.optionIcon}>
        <Ionicons color={theme.colors.primary} name={icon} size={20} />
      </View>
      <Text style={styles.optionLabel}>{label}</Text>
      {isLoading ? (
        <ActivityIndicator color={theme.colors.primary} size="small" />
      ) : (
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
      )}
    </Pressable>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
    },
    backdropPressable: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: theme.colors.overlay,
    },
    card: {
      width: "100%",
      maxWidth: 380,
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 10,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    closeButton: {
      position: "absolute",
      top: 16,
      right: 16,
      zIndex: 2,
      height: 32,
      width: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    headerIcon: {
      height: 44,
      width: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 6,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 26,
      letterSpacing: -0.8,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      marginBottom: 4,
    },
    options: {
      gap: 10,
      marginTop: 6,
    },
    optionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    optionRowPressed: {
      opacity: 0.82,
    },
    optionRowDisabled: {
      opacity: 0.7,
    },
    optionIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    optionLabel: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.2,
    },
    cancelButton: {
      marginTop: 8,
      minHeight: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    cancelButtonPressed: {
      opacity: 0.7,
    },
    cancelButtonText: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 15,
    },
  });
