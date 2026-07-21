import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../LocalizedText";
import { useScreenBottomInset, useScreenTopInset } from "../../lib/appInsets";
import {
  adjustCardioGoalMinutes,
  clampCardioDurationMin,
  formatTimerClock,
} from "../../lib/coachingCardio";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingProgramCardioSession } from "../../types";

type Props = {
  session: CoachingProgramCardioSession;
  weekNumber: number;
  themeMode?: ThemeMode;
  isSaving?: boolean;
  onBack: () => void;
  onFinish: (args: {
    duration_min: number;
    modality: string;
    notes?: string;
    source_cardio_id: string;
    program_week: number;
  }) => void;
};

export function CardioTimerScreen({
  session,
  weekNumber,
  themeMode = "dark",
  isSaving = false,
  onBack,
  onFinish,
}: Props) {
  const theme = getTheme(themeMode);
  const isDark = themeMode === "dark";
  const topInset = useScreenTopInset(8);
  const bottomInset = useScreenBottomInset(16);
  const styles = useMemo(() => createStyles(theme, isDark), [theme, isDark]);

  const [goalMin, setGoalMin] = useState(() =>
    clampCardioDurationMin(session.duration_min || 20),
  );
  const [modality, setModality] = useState(session.modality);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [running, setRunning] = useState(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!running) {
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = null;
      return;
    }
    tickRef.current = setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [running]);

  const confirmFinish = () => {
    const mins = Math.max(1, Math.round(elapsedSec / 60) || (elapsedSec > 0 ? 1 : goalMin));
    Alert.alert("Finish cardio?", `Log ${mins} min of ${modality}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Log it",
        onPress: () =>
          onFinish({
            duration_min: mins,
            modality: modality.trim() || session.modality,
            notes: session.notes,
            source_cardio_id: session.id,
            program_week: weekNumber,
          }),
      },
    ]);
  };

  const confirmBack = () => {
    if (elapsedSec === 0 && !running) {
      onBack();
      return;
    }
    Alert.alert("Leave without logging?", "Your timer progress will be lost.", [
      { text: "Stay", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: onBack },
    ]);
  };

  return (
    <View style={[styles.root, { paddingTop: topInset, paddingBottom: bottomInset }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" hitSlop={12} onPress={confirmBack}>
          <Ionicons name="chevron-back" size={28} color={theme.colors.textPrimary} />
        </Pressable>
        <Text style={styles.headerLabel}>Cardio</Text>
        <View style={{ width: 28 }} />
      </View>

      <View style={styles.center}>
        {session.allow_client_modality ? (
          <TextInput
            value={modality}
            onChangeText={setModality}
            placeholder="Choose cardio modality"
            placeholderTextColor={theme.colors.textMuted}
            style={styles.modalityInput}
          />
        ) : (
          <Text style={styles.modality}>{session.modality}</Text>
        )}
        {session.notes?.trim() ? (
          <Text style={styles.notes}>{session.notes.trim()}</Text>
        ) : null}
        <Text style={styles.clock}>{formatTimerClock(elapsedSec)}</Text>
        <Text style={styles.goal}>Goal {formatTimerClock(goalMin * 60)}</Text>

        <View style={styles.adjustRow}>
          {[
            { label: "−5", delta: -5 },
            { label: "−1", delta: -1 },
            { label: "+1", delta: 1 },
            { label: "+5", delta: 5 },
          ].map((btn) => (
            <Pressable
              key={btn.label}
              style={styles.adjustBtn}
              onPress={() => setGoalMin((g) => adjustCardioGoalMinutes(g, btn.delta))}
            >
              <Text style={styles.adjustText}>{btn.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.footer}>
        <Pressable
          style={[styles.secondary, running && styles.secondaryOn]}
          onPress={() => setRunning((r) => !r)}
          disabled={isSaving}
        >
          <Text style={styles.secondaryText}>{running ? "Pause" : "Start"}</Text>
        </Pressable>
        <Pressable style={styles.primary} onPress={confirmFinish} disabled={isSaving}>
          {isSaving ? (
            <ActivityIndicator color={isDark ? "#1a1208" : "#fff"} />
          ) : (
            <Text style={styles.primaryText}>Finish</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, isDark: boolean) {
  const c = theme.colors;
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingBottom: 8,
    },
    headerLabel: { fontFamily: F.semiBold, fontSize: 15, color: c.textSecondary },
    center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
    modality: {
      fontFamily: F.bold,
      fontSize: 28,
      color: c.textPrimary,
      textAlign: "center",
    },
    modalityInput: {
      borderBottomColor: theme.colors.primary,
      borderBottomWidth: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 24,
      minWidth: 220,
      padding: 8,
      textAlign: "center",
    },
    notes: {
      marginTop: 8,
      fontFamily: F.regular,
      fontSize: 14,
      color: c.textSecondary,
      textAlign: "center",
    },
    clock: {
      marginTop: 28,
      fontFamily: F.bold,
      fontSize: 64,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    goal: { marginTop: 8, fontFamily: F.medium, fontSize: 15, color: c.primary },
    adjustRow: { flexDirection: "row", gap: 10, marginTop: 28 },
    adjustBtn: {
      minWidth: 64,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
    },
    adjustText: { fontFamily: F.semiBold, fontSize: 16, color: c.textPrimary },
    footer: { flexDirection: "row", gap: 12, paddingHorizontal: 16 },
    secondary: {
      flex: 1,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 16,
    },
    secondaryOn: { borderColor: c.primary },
    secondaryText: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary },
    primary: {
      flex: 1.2,
      borderRadius: 16,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 16,
    },
    primaryText: { fontFamily: F.bold, fontSize: 16, color: isDark ? "#1a1208" : "#fff" },
  });
}
