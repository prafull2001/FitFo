import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { MonthCalendarPicker } from "./MonthCalendarPicker";
import { useDeviceInsets } from "../lib/appInsets";
import { toIsoDate } from "../lib/workoutCalendarDates";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface LogDateEditModalProps {
  initialIso: string;
  isSaving?: boolean;
  onCancel: () => void;
  onSave: (nextIso: string) => void | Promise<void>;
  themeMode?: ThemeMode;
  visible: boolean;
  workoutTitle?: string | null;
}

function isoFromDate(date: Date): string {
  return toIsoDate(date);
}

function parseIsoToDate(iso: string): Date {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return new Date();
  }
  parsed.setHours(0, 0, 0, 0);
  return parsed;
}

function mergeDateWithExistingTime(sourceIso: string, selectedIso: string) {
  const source = new Date(sourceIso);
  const [year, month, day] = selectedIso.split("-").map(Number);
  const next = new Date(year, month - 1, day);
  if (Number.isNaN(next.getTime())) {
    return null;
  }
  next.setHours(
    Number.isNaN(source.getTime()) ? 12 : source.getHours(),
    Number.isNaN(source.getTime()) ? 0 : source.getMinutes(),
    Number.isNaN(source.getTime()) ? 0 : source.getSeconds(),
    Number.isNaN(source.getTime()) ? 0 : source.getMilliseconds(),
  );
  if (next.getTime() > Date.now()) {
    return null;
  }
  return next.toISOString();
}

export function LogDateEditModal({
  initialIso,
  isSaving = false,
  onCancel,
  onSave,
  themeMode = "dark",
  visible,
  workoutTitle,
}: LogDateEditModalProps) {
  const insets = useDeviceInsets();
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const initialSelectedIso = useMemo(() => isoFromDate(parseIsoToDate(initialIso)), [initialIso]);
  const [selectedIso, setSelectedIso] = useState(initialSelectedIso);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setSelectedIso(isoFromDate(parseIsoToDate(initialIso)));
    setError(null);
  }, [initialIso, visible]);

  const handleSave = async () => {
    const nextIso = mergeDateWithExistingTime(initialIso, selectedIso);
    if (!nextIso) {
      setError("Pick a valid date that is not in the future.");
      return;
    }

    setError(null);
    await onSave(nextIso);
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={isSaving ? undefined : onCancel}
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      visible={visible}
    >
      <View
        style={[
          styles.root,
          {
            paddingTop: Platform.OS === "android" ? insets.top : 12,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            disabled={isSaving}
            hitSlop={10}
            onPress={onCancel}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons color={theme.colors.textPrimary} name="close" size={22} />
          </Pressable>
          <Text style={styles.headerTitle}>Change workout date</Text>
          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.body}>
          {workoutTitle?.trim() ? (
            <Text numberOfLines={2} style={styles.workoutTitle}>
              {workoutTitle.trim()}
            </Text>
          ) : null}
          <Text style={styles.lead}>
            Move this session to another day. Time of day stays the same.
          </Text>

          <MonthCalendarPicker
            onSelect={setSelectedIso}
            selectedIso={selectedIso}
            themeMode={themeMode}
          />

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <Pressable
            accessibilityRole="button"
            disabled={isSaving}
            onPress={() => void handleSave()}
            style={({ pressed }) => [
              styles.saveButton,
              isSaving && styles.saveButtonDisabled,
              pressed && !isSaving ? styles.pressed : null,
            ]}
          >
            {isSaving ? (
              <ActivityIndicator color={theme.colors.surface} size="small" />
            ) : (
              <Text style={styles.saveButtonText}>Save date</Text>
            )}
          </Pressable>
        </View>
      </View>
    </Modal>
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
    body: {
      gap: 16,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
      letterSpacing: -0.3,
      textAlign: "center",
    },
    lead: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 21,
      textAlign: "center",
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
    },
    saveButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      justifyContent: "center",
      marginTop: 4,
      minHeight: 54,
      ...theme.shadows.primary,
    },
    saveButtonDisabled: {
      opacity: 0.75,
    },
    saveButtonText: {
      color: theme.colors.surface,
      fontFamily: F.bold,
      fontSize: 16,
    },
    pressed: {
      opacity: 0.88,
    },
  });
