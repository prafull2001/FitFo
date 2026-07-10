import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";

import {
  DocumentWorkoutImportPickerModal,
  type DocumentWorkoutImportSource,
} from "./DocumentWorkoutImportPickerModal";
import { Text } from "./LocalizedText";
import {
  createDocumentWorkoutDraft,
  MAX_DOCUMENT_WORKOUT_FILES,
  type DocumentWorkoutFile,
} from "../lib/documentWorkout";
import { F } from "../lib/fonts";
import type { VoiceWorkoutDraft, VoiceWorkoutSource } from "../lib/voiceWorkout";
import { useEntitlements } from "../context/EntitlementsContext";
import { ProBadge } from "./ProLock";
import { getTheme, type ThemeMode } from "../theme";

interface DocumentWorkoutImportButtonProps {
  accessToken: string;
  source: VoiceWorkoutSource;
  onWorkoutDraftCreated: (draft: VoiceWorkoutDraft) => void;
  onError?: (message: string) => void;
  themeMode?: ThemeMode;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  label?: string;
  sublabel?: string;
  labelStyle?: StyleProp<TextStyle>;
  sublabelStyle?: StyleProp<TextStyle>;
  variant?: "default" | "bento";
}

async function requestPhotoLibraryPermission(): Promise<boolean> {
  const current = await ImagePicker.getMediaLibraryPermissionsAsync();
  if (current.granted) {
    return true;
  }
  const next = await ImagePicker.requestMediaLibraryPermissionsAsync();
  return next.granted;
}

export function DocumentWorkoutImportButton({
  accessToken,
  source,
  onWorkoutDraftCreated,
  onError,
  themeMode = "dark",
  disabled = false,
  style,
  label = "Import from notes or PDF",
  sublabel = "Up to 5 screenshots, photos, or PDFs",
  labelStyle,
  sublabelStyle,
  variant = "default",
}: DocumentWorkoutImportButtonProps) {
  const theme = getTheme(themeMode);
  const { isPro, isProLoading, promptUpgrade } = useEntitlements();
  const importLocked = !isPro && !isProLoading;
  const importPending = isProLoading;
  const accent = theme.colors.primary;
  const isBento = variant === "bento";
  const styles = createStyles(theme, isBento);
  const [isImporting, setIsImporting] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);

  const runImport = useCallback(
    async (files: DocumentWorkoutFile[]) => {
      if (files.length === 0) {
        return;
      }
      setIsImporting(true);
      try {
        const result = await createDocumentWorkoutDraft(accessToken, {
          files,
          source,
        });
        if (result.kind === "draft") {
          onWorkoutDraftCreated(result.draft);
          return;
        }
        onError?.(result.message);
        Alert.alert("Need a clearer workout", result.message);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Couldn't import that file right now.";
        onError?.(message);
        Alert.alert("Import failed", message);
      } finally {
        setIsImporting(false);
      }
    },
    [accessToken, onError, onWorkoutDraftCreated, source],
  );

  const pickPhoto = useCallback(async () => {
    const granted = await requestPhotoLibraryPermission();
    if (!granted) {
      Alert.alert(
        "Photos access needed",
        "Allow photo library access to import a workout screenshot.",
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.92,
      allowsEditing: false,
      allowsMultipleSelection: true,
      selectionLimit: MAX_DOCUMENT_WORKOUT_FILES,
      orderedSelection: true,
    });
    if (result.canceled || !result.assets?.length) {
      return;
    }
    await runImport(
      result.assets.slice(0, MAX_DOCUMENT_WORKOUT_FILES).map((asset) => ({
        fileUri: asset.uri,
        mimeType: asset.mimeType ?? "image/jpeg",
        name: asset.fileName ?? null,
      })),
    );
  }, [runImport]);

  const pickDocument = useCallback(async () => {
    const picked = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: true,
      type: ["image/*", "application/pdf"],
    });
    if (picked.canceled || !picked.assets?.length) {
      return;
    }
    if (picked.assets.length > MAX_DOCUMENT_WORKOUT_FILES) {
      Alert.alert(
        "Too many files",
        `You can import up to ${MAX_DOCUMENT_WORKOUT_FILES} files at once. The first ${MAX_DOCUMENT_WORKOUT_FILES} were used.`,
      );
    }
    await runImport(
      picked.assets.slice(0, MAX_DOCUMENT_WORKOUT_FILES).map((asset) => ({
        fileUri: asset.uri,
        mimeType: asset.mimeType ?? null,
        name: asset.name ?? null,
      })),
    );
  }, [runImport]);

  const openPicker = useCallback(() => {
    if (disabled || isImporting || isProLoading) {
      return;
    }
    if (importLocked) {
      promptUpgrade("document_workout");
      return;
    }
    setPickerVisible(true);
  }, [disabled, importLocked, isImporting, isProLoading, promptUpgrade]);

  const handlePickerSelect = useCallback(
    (source: DocumentWorkoutImportSource) => {
      setPickerVisible(false);
      if (source === "photo") {
        void pickPhoto();
        return;
      }
      void pickDocument();
    },
    [pickDocument, pickPhoto],
  );

  return (
    <>
      <DocumentWorkoutImportPickerModal
        onClose={() => setPickerVisible(false)}
        onSelect={handlePickerSelect}
        themeMode={themeMode}
        visible={pickerVisible}
      />
      <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || isImporting || importPending}
      onPress={openPicker}
      style={({ pressed }) => [
        styles.button,
        disabled || isImporting || importPending ? styles.buttonDisabled : null,
        pressed && !disabled && !isImporting && !importPending ? styles.buttonPressed : null,
        style,
      ]}
    >
      <View style={styles.iconWrap}>
        {isImporting || importPending ? (
          <ActivityIndicator color={accent} size="small" />
        ) : (
          <Ionicons
            color={isBento ? theme.colors.textMuted : accent}
            name="document-text-outline"
            size={isBento ? 20 : 18}
          />
        )}
      </View>
      <View style={styles.copy}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, labelStyle]}>
            {isImporting
              ? "Reading your workout…"
              : importPending
                ? "Checking Pro access…"
                : label}
          </Text>
          {importLocked ? <ProBadge themeMode={themeMode} /> : null}
        </View>
        <Text style={[styles.sublabel, sublabelStyle]}>{sublabel}</Text>
      </View>
      {!isImporting && !importPending ? (
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
      ) : null}
    </Pressable>
    </>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, isBento = false) =>
  StyleSheet.create({
    button: {
      alignItems: "center",
      backgroundColor: isBento
        ? "transparent"
        : theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : theme.colors.surfaceMuted,
      borderColor: isBento ? "transparent" : theme.colors.borderSoft,
      borderRadius: isBento ? 0 : 14,
      borderStyle: isBento ? "solid" : "dashed",
      borderWidth: isBento ? 0 : 1,
      flexDirection: "row",
      gap: isBento ? 12 : 12,
      minHeight: isBento ? 56 : 64,
      paddingHorizontal: isBento ? 14 : 14,
      paddingVertical: isBento ? 12 : 12,
    },
    buttonDisabled: {
      opacity: 0.65,
    },
    buttonPressed: {
      backgroundColor: isBento
        ? theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(0, 0, 0, 0.04)"
        : undefined,
      opacity: isBento ? 1 : 0.9,
    },
    iconWrap: isBento
      ? {
          flexShrink: 0,
        }
      : {
          alignItems: "center",
          backgroundColor:
            theme.mode === "dark"
              ? "rgba(255, 111, 34, 0.12)"
              : "rgba(255, 111, 34, 0.1)",
          borderRadius: 12,
          height: 40,
          justifyContent: "center",
          width: 40,
        },
    copy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    labelRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    label: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: -0.1,
    },
    sublabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
    },
  });
