import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { Text } from "./LocalizedText";
import { ApiError, importWorkoutsFromCsv } from "../lib/api";
import { useEntitlements } from "../context/EntitlementsContext";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { CsvImportResponse } from "../types";

const SUPPORTED_APPS = [
  {
    name: "Hevy",
    hint: "Profile → Settings → Export data → CSV",
  },
  {
    name: "Strong",
    hint: "Settings → Export → CSV",
  },
  {
    name: "Ladder",
    hint: "Export your workout history as CSV",
  },
] as const;

function sourceAppLabel(sourceApp: string): string {
  switch (sourceApp) {
    case "hevy":
      return "Hevy";
    case "strong":
      return "Strong";
    default:
      return "CSV";
  }
}

interface WorkoutImportModalProps {
  accessToken: string;
  onClose: () => void;
  onImported?: (result: CsvImportResponse) => void;
  themeMode?: ThemeMode;
  visible: boolean;
}

export function WorkoutImportModal({
  accessToken,
  onClose,
  onImported,
  themeMode = "dark",
  visible,
}: WorkoutImportModalProps) {
  const insets = useScreenInsets();
  const posthog = usePostHog();
  const { promptUpgrade } = useEntitlements();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CsvImportResponse | null>(null);

  const reset = useCallback(() => {
    setIsImporting(false);
    setError(null);
    setResult(null);
  }, []);

  useEffect(() => {
    if (!visible) {
      reset();
    }
  }, [reset, visible]);

  const handlePickFile = async () => {
    if (isImporting) {
      return;
    }

    setError(null);
    setResult(null);

    const picked = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
      type: [
        "text/csv",
        "text/comma-separated-values",
        "public.comma-separated-values-text",
        "application/csv",
        "application/vnd.ms-excel",
      ],
    });

    if (picked.canceled || !picked.assets?.[0]) {
      return;
    }

    const asset = picked.assets[0];
    setIsImporting(true);
    try {
      const response = await importWorkoutsFromCsv(accessToken, {
        mimeType: asset.mimeType,
        name: asset.name,
        size: asset.size,
        uri: asset.uri,
      });
      setResult(response);
      onImported?.(response);
      posthog.capture("workout_csv_import_completed", {
        imported_workouts_count: response.imported_workouts_count,
        imported_sets_count: response.imported_sets_count,
        source_app: response.source_app,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        promptUpgrade("save_limit");
        setError("Saving workouts is a Pro feature. Upgrade to Pro to save and import workouts.");
        posthog.capture("workout_csv_import_failed", {
          message: "save_limit",
        });
        return;
      }
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not import that file. Try exporting again from your app.";
      setError(message);
      posthog.capture("workout_csv_import_failed", {
        message,
      });
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      visible={visible}
    >
      <View
        style={[
          styles.root,
          {
            paddingTop: Platform.OS === "android" ? insets.top : 0,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons color={theme.colors.textPrimary} name="close" size={22} />
          </Pressable>
          <Text style={styles.headerTitle}>Import workouts</Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.lead}>
            Bring your saved workouts into Fitfo from Hevy, Strong, Ladder, or any
            app that exports a workout CSV.
          </Text>

          <View style={styles.appsCard}>
            {SUPPORTED_APPS.map((app) => (
              <View key={app.name} style={styles.appRow}>
                <View style={styles.appIcon}>
                  <Ionicons color={theme.colors.primary} name="barbell-outline" size={18} />
                </View>
                <View style={styles.appCopy}>
                  <Text style={styles.appName}>{app.name}</Text>
                  <Text style={styles.appHint}>{app.hint}</Text>
                </View>
              </View>
            ))}
          </View>

          {result ? (
            <View style={styles.successCard}>
              <Ionicons color={theme.colors.success} name="checkmark-circle" size={22} />
              <View style={styles.successCopy}>
                <Text style={styles.successTitle}>Import complete</Text>
                <Text style={styles.successBody}>
                  Added {result.imported_workouts_count}{" "}
                  {result.imported_workouts_count === 1 ? "workout" : "workouts"} (
                  {result.imported_sets_count}{" "}
                  {result.imported_sets_count === 1 ? "set" : "sets"}) from{" "}
                  {sourceAppLabel(result.source_app)}. Find them in Saved Workouts.
                </Text>
              </View>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={isImporting}
            onPress={() => void handlePickFile()}
            style={({ pressed }) => [
              styles.primaryButton,
              isImporting && styles.primaryButtonDisabled,
              pressed && !isImporting ? styles.pressed : null,
            ]}
          >
            {isImporting ? (
              <>
                <ActivityIndicator color={theme.colors.surface} size="small" />
                <Text style={styles.primaryButtonText}>Importing…</Text>
              </>
            ) : (
              <>
                <Ionicons color={theme.colors.surface} name="document-outline" size={18} />
                <Text style={styles.primaryButtonText}>
                  {result ? "Import another file" : "Choose CSV file"}
                </Text>
              </>
            )}
          </Pressable>

          <Text style={styles.footerNote}>
            We import your workout templates into Saved Workouts. Your history stays
            on your old app unless its export includes past sessions too.
          </Text>
        </ScrollView>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 52,
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 8,
    },
    closeButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 19,
      height: 38,
      justifyContent: "center",
      width: 38,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
      textAlign: "center",
    },
    headerSpacer: {
      width: 38,
    },
    content: {
      gap: 16,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    lead: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 21,
    },
    appsCard: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      borderRadius: 20,
      borderWidth: 1,
      gap: 14,
      padding: 16,
      ...theme.shadows.softCard,
    },
    appRow: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 12,
    },
    appIcon: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 12,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    appCopy: {
      flex: 1,
      gap: 2,
    },
    appName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    appHint: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    successCard: {
      alignItems: "flex-start",
      backgroundColor:
        theme.mode === "dark" ? "rgba(34, 197, 94, 0.12)" : theme.colors.successSoft,
      borderRadius: 16,
      flexDirection: "row",
      gap: 10,
      padding: 14,
    },
    successCopy: {
      flex: 1,
      gap: 4,
    },
    successTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    successBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    errorCard: {
      backgroundColor: theme.colors.errorSoft,
      borderRadius: 14,
      padding: 14,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.bold,
      fontSize: 13,
      lineHeight: 18,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 54,
      paddingHorizontal: 18,
      ...theme.shadows.primary,
    },
    primaryButtonDisabled: {
      opacity: 0.7,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontFamily: F.bold,
      fontSize: 16,
    },
    footerNote: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      textAlign: "center",
    },
    pressed: {
      opacity: 0.88,
    },
  });
