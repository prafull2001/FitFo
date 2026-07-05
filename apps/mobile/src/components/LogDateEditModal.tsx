import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useDeviceInsets } from "../lib/appInsets";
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

function parseDateParts(iso: string): { year: number; month: number; day: number } {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
    };
  }
  return {
    year: parsed.getFullYear(),
    month: parsed.getMonth() + 1,
    day: parsed.getDate(),
  };
}

function mergeDateWithExistingTime(sourceIso: string, year: number, month: number, day: number) {
  const source = new Date(sourceIso);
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
  const initialParts = useMemo(() => parseDateParts(initialIso), [initialIso]);
  const [month, setMonth] = useState(String(initialParts.month));
  const [day, setDay] = useState(String(initialParts.day));
  const [year, setYear] = useState(String(initialParts.year));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const parts = parseDateParts(initialIso);
    setMonth(String(parts.month));
    setDay(String(parts.day));
    setYear(String(parts.year));
    setError(null);
  }, [initialIso, visible]);

  const handleSave = async () => {
    const parsedMonth = Number.parseInt(month, 10);
    const parsedDay = Number.parseInt(day, 10);
    const parsedYear = Number.parseInt(year, 10);
    if (
      !Number.isFinite(parsedMonth) ||
      !Number.isFinite(parsedDay) ||
      !Number.isFinite(parsedYear)
    ) {
      setError("Enter a valid month, day, and year.");
      return;
    }

    const nextIso = mergeDateWithExistingTime(
      initialIso,
      parsedYear,
      parsedMonth,
      parsedDay,
    );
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
            Move this session to another day on your calendar. Time of day stays the same.
          </Text>

          <View style={styles.dateRow}>
            <View style={styles.dateField}>
              <Text style={styles.dateLabel}>Month</Text>
              <TextInput
                editable={!isSaving}
                keyboardType="number-pad"
                maxLength={2}
                onChangeText={setMonth}
                placeholder="MM"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.dateInput}
                value={month}
              />
            </View>
            <View style={styles.dateField}>
              <Text style={styles.dateLabel}>Day</Text>
              <TextInput
                editable={!isSaving}
                keyboardType="number-pad"
                maxLength={2}
                onChangeText={setDay}
                placeholder="DD"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.dateInput}
                value={day}
              />
            </View>
            <View style={[styles.dateField, styles.dateFieldYear]}>
              <Text style={styles.dateLabel}>Year</Text>
              <TextInput
                editable={!isSaving}
                keyboardType="number-pad"
                maxLength={4}
                onChangeText={setYear}
                placeholder="YYYY"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.dateInput}
                value={year}
              />
            </View>
          </View>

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
    dateRow: {
      flexDirection: "row",
      gap: 10,
    },
    dateField: {
      flex: 1,
      gap: 6,
    },
    dateFieldYear: {
      flex: 1.2,
    },
    dateLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    dateInput: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
      minHeight: 52,
      paddingHorizontal: 14,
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
