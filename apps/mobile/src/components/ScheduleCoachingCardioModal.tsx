import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { FitFoModal, useScreenBottomInset, useScreenTopInset } from "../lib/appInsets";
import {
  applyCardioWeekdayPick,
  weekdayLabel,
} from "../lib/coachingCardio";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { CoachingProgramCardioSession } from "../types";

const WEEKDAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;

export type CoachingCardioWeekAssignment = { id: string; weekday: number };

type Props = {
  visible: boolean;
  weekNumber: number;
  sessions: CoachingProgramCardioSession[];
  initialAssignments?: CoachingCardioWeekAssignment[];
  isEditing?: boolean;
  isSaving?: boolean;
  error?: string | null;
  themeMode?: ThemeMode;
  onClose: () => void;
  onSave: (assignments: CoachingCardioWeekAssignment[]) => void;
};

export function ScheduleCoachingCardioModal({
  visible,
  weekNumber,
  sessions,
  initialAssignments,
  isEditing = false,
  isSaving = false,
  error = null,
  themeMode = "dark",
  onClose,
  onSave,
}: Props) {
  const theme = getTheme(themeMode);
  const isDark = themeMode === "dark";
  const topInset = useScreenTopInset(8);
  const bottomInset = useScreenBottomInset(16);
  const styles = useMemo(() => createStyles(theme, isDark), [theme, isDark]);
  const [picks, setPicks] = useState<Record<string, number | null>>({});

  useEffect(() => {
    if (!visible) return;
    const next: Record<string, number | null> = {};
    for (const session of sessions) {
      next[session.id] = null;
    }
    for (const row of initialAssignments ?? []) {
      if (row.id in next && row.weekday >= 0 && row.weekday <= 6) {
        next[row.id] = row.weekday;
      }
    }
    for (const session of sessions) {
      if (next[session.id] == null && session.weekday >= 0 && session.weekday <= 6) {
        next[session.id] = session.weekday;
      }
    }
    setPicks(next);
  }, [visible, sessions, initialAssignments]);

  const allAssigned =
    sessions.length > 0 && sessions.every((session) => picks[session.id] != null);

  const handleSave = () => {
    if (!allAssigned || isSaving) return;
    onSave(
      sessions.map((session) => ({
        id: session.id,
        weekday: picks[session.id] as number,
      })),
    );
  };

  return (
    <FitFoModal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: topInset }]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" hitSlop={12} onPress={onClose}>
            <Ionicons name="close" size={26} color={theme.colors.textPrimary} />
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.title}>{isEditing ? "Edit cardio schedule" : "Schedule cardio"}</Text>
            <Text style={styles.sub}>Week {weekNumber} · pick a day for each session</Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {sessions.map((session) => (
            <View key={session.id} style={styles.row}>
              <Text style={styles.rowTitle}>{session.modality}</Text>
              <Text style={styles.rowMeta}>
                {session.duration_min} min
                {session.notes?.trim() ? ` · ${session.notes.trim()}` : ""}
              </Text>
              <View style={styles.chips}>
                {WEEKDAY_LABELS.map((label, weekday) => {
                  const selected = picks[session.id] === weekday;
                  return (
                    <Pressable
                      key={`${session.id}-${weekday}`}
                      onPress={() =>
                        setPicks((prev) => applyCardioWeekdayPick(prev, session.id, weekday))
                      }
                      style={[styles.chip, selected && styles.chipOn]}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {picks[session.id] != null ? (
                <Text style={styles.picked}>{weekdayLabel(picks[session.id] as number)}</Text>
              ) : null}
            </View>
          ))}
        </ScrollView>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <View style={[styles.footer, { paddingBottom: bottomInset }]}>
          <Pressable style={styles.cancel} onPress={onClose} disabled={isSaving}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Pressable
            style={[styles.save, !allAssigned && styles.saveDisabled]}
            onPress={handleSave}
            disabled={!allAssigned || isSaving}
          >
            {isSaving ? (
              <ActivityIndicator color="#1a1208" />
            ) : (
              <Text style={styles.saveText}>Save</Text>
            )}
          </Pressable>
        </View>
      </View>
    </FitFoModal>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, isDark: boolean) {
  const c = theme.colors;
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    headerText: { flex: 1 },
    title: { fontFamily: F.bold, fontSize: 20, color: c.textPrimary },
    sub: { marginTop: 2, fontFamily: F.regular, fontSize: 13, color: c.textSecondary },
    body: { padding: 16, gap: 14, paddingBottom: 32 },
    row: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: isDark ? "rgba(255,255,255,0.04)" : c.surface,
      padding: 14,
      gap: 8,
    },
    rowTitle: { fontFamily: F.semiBold, fontSize: 16, color: c.textPrimary },
    rowMeta: { fontFamily: F.regular, fontSize: 13, color: c.textSecondary },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
    chip: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: c.border,
    },
    chipOn: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { fontFamily: F.semiBold, fontSize: 12, color: c.textMuted },
    chipTextOn: { color: isDark ? "#1a1208" : "#fff" },
    picked: { fontFamily: F.medium, fontSize: 12, color: c.primary },
    error: {
      marginHorizontal: 16,
      marginBottom: 8,
      fontFamily: F.medium,
      fontSize: 13,
      color: "#ef4444",
    },
    footer: {
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    cancel: {
      flex: 1,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 14,
    },
    cancelText: { fontFamily: F.semiBold, fontSize: 15, color: c.textSecondary },
    save: {
      flex: 1.2,
      borderRadius: 14,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 14,
    },
    saveDisabled: { opacity: 0.45 },
    saveText: { fontFamily: F.bold, fontSize: 15, color: isDark ? "#1a1208" : "#fff" },
  });
}
