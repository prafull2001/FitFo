import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "./LocalizedText";
import { F } from "../lib/fonts";
import {
  createCardioLog,
  listCardioLogs,
  type CardioLogRecord,
  type CardioModality,
} from "../lib/api";
import { getTheme, type ThemeMode } from "../theme";

const MODALITIES: { id: CardioModality; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: "run", label: "Run", icon: "walk-outline" },
  { id: "walk", label: "Walk", icon: "walk-outline" },
  { id: "bike", label: "Bike", icon: "bicycle-outline" },
  { id: "row", label: "Row", icon: "fitness-outline" },
  { id: "elliptical", label: "Elliptical", icon: "fitness-outline" },
  { id: "swim", label: "Swim", icon: "water-outline" },
  { id: "hike", label: "Hike", icon: "map-outline" },
  { id: "jump_rope", label: "Jump rope", icon: "flash-outline" },
  { id: "hiit", label: "HIIT", icon: "pulse-outline" },
  { id: "stair_climber", label: "Stairs", icon: "trending-up-outline" },
  { id: "other", label: "Other", icon: "ellipse-outline" },
];

const INTENSITIES: { id: "easy" | "moderate" | "hard"; label: string }[] = [
  { id: "easy", label: "Easy" },
  { id: "moderate", label: "Moderate" },
  { id: "hard", label: "Hard" },
];

interface LogCardioModalProps {
  visible: boolean;
  accessToken: string;
  themeMode?: ThemeMode;
  bodyWeightLbs?: number | null;
  onClose: () => void;
  onSaved?: (log: CardioLogRecord) => void;
}

function formatModality(id: string): string {
  return MODALITIES.find((m) => m.id === id)?.label || id.replace(/_/g, " ");
}

export function LogCardioModal({
  visible,
  accessToken,
  themeMode = "dark",
  bodyWeightLbs = null,
  onClose,
  onSaved,
}: LogCardioModalProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const c = theme.colors;
  const insets = useSafeAreaInsets();

  const [modality, setModality] = useState<CardioModality>("run");
  const [duration, setDuration] = useState("30");
  const [intensity, setIntensity] = useState<"easy" | "moderate" | "hard">("moderate");
  const [distance, setDistance] = useState("");
  const [calories, setCalories] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<CardioLogRecord[]>([]);
  const [done, setDone] = useState(false);

  const loadRecent = useCallback(async () => {
    try {
      const res = await listCardioLogs(accessToken, 8);
      setRecent(res.logs ?? []);
    } catch {
      /* non-blocking */
    }
  }, [accessToken]);

  useEffect(() => {
    if (!visible) return;
    setDone(false);
    setError(null);
    void loadRecent();
  }, [visible, loadRecent]);

  const save = async () => {
    const mins = Number.parseInt(duration, 10);
    if (!Number.isFinite(mins) || mins < 1) {
      setError("Enter duration in minutes.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const dist = distance.trim() ? Number.parseFloat(distance) : undefined;
      const kcal = calories.trim() ? Number.parseInt(calories, 10) : undefined;
      const log = await createCardioLog(accessToken, {
        modality,
        durationMin: mins,
        intensity,
        distance: Number.isFinite(dist) ? dist : undefined,
        distanceUnit: Number.isFinite(dist) ? "mi" : undefined,
        calories: Number.isFinite(kcal as number) ? kcal : undefined,
        notes: notes.trim() || undefined,
        bodyWeightLbs: bodyWeightLbs ?? undefined,
      });
      setDone(true);
      setDuration("30");
      setDistance("");
      setCalories("");
      setNotes("");
      await loadRecent();
      onSaved?.(log);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Couldn't save cardio.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[s.root, { paddingTop: Math.max(insets.top, 12) }]}>
        <View style={s.header}>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button">
            <Ionicons name="close" size={24} color={c.textPrimary} />
          </Pressable>
          <Text style={s.headerTitle}>Log cardio</Text>
          <View style={{ width: 24 }} />
        </View>

        <ScrollView
          contentContainerStyle={[s.content, { paddingBottom: Math.max(insets.bottom, 20) + 24 }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={s.lede}>
            Track runs, walks, bikes, and more — calories estimate from duration if you leave kcal blank.
          </Text>

          {done ? (
            <View style={s.success}>
              <Ionicons name="checkmark-circle" size={20} color={c.primary} />
              <Text style={s.successText}>Saved. Keep logging to see activity over time.</Text>
            </View>
          ) : null}

          <Text style={s.label}>Activity</Text>
          <View style={s.chipGrid}>
            {MODALITIES.map((item) => {
              const on = modality === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setModality(item.id)}
                  style={[s.chip, on ? s.chipOn : null]}
                >
                  <Ionicons
                    name={item.icon}
                    size={16}
                    color={on ? (theme.mode === "dark" ? "#1a1208" : "#fff") : c.textSecondary}
                  />
                  <Text style={[s.chipText, on ? s.chipTextOn : null]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={s.label}>Duration (min)</Text>
          <TextInput
            value={duration}
            onChangeText={setDuration}
            keyboardType="number-pad"
            style={s.input}
            placeholder="30"
            placeholderTextColor={c.textMuted}
          />

          <Text style={s.label}>Intensity</Text>
          <View style={s.row}>
            {INTENSITIES.map((item) => {
              const on = intensity === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setIntensity(item.id)}
                  style={[s.intensityChip, on ? s.chipOn : null]}
                >
                  <Text style={[s.chipText, on ? s.chipTextOn : null]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={s.label}>Distance (mi, optional)</Text>
          <TextInput
            value={distance}
            onChangeText={setDistance}
            keyboardType="decimal-pad"
            style={s.input}
            placeholder="e.g. 3.1"
            placeholderTextColor={c.textMuted}
          />

          <Text style={s.label}>Calories (optional)</Text>
          <TextInput
            value={calories}
            onChangeText={setCalories}
            keyboardType="number-pad"
            style={s.input}
            placeholder="Auto-estimated if blank"
            placeholderTextColor={c.textMuted}
          />

          <Text style={s.label}>Notes (optional)</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            style={[s.input, s.notes]}
            placeholder="How it felt…"
            placeholderTextColor={c.textMuted}
            multiline
          />

          {error ? <Text style={s.error}>{error}</Text> : null}

          <Pressable
            style={[s.saveBtn, busy ? s.btnDisabled : null]}
            onPress={() => void save()}
            disabled={busy}
            accessibilityRole="button"
          >
            {busy ? (
              <ActivityIndicator color={theme.mode === "dark" ? "#1a1208" : "#fff"} />
            ) : (
              <Text style={s.saveBtnText}>Save cardio</Text>
            )}
          </Pressable>

          {recent.length > 0 ? (
            <View style={s.recentBlock}>
              <Text style={s.label}>Recent</Text>
              {recent.map((log) => (
                <View key={log.id} style={s.recentRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.recentTitle}>
                      {formatModality(log.modality)} · {log.duration_min} min
                    </Text>
                    <Text style={s.recentSub}>
                      {log.logged_on}
                      {log.calories != null ? ` · ${log.calories} kcal` : ""}
                      {log.intensity ? ` · ${log.intensity}` : ""}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      paddingBottom: 10,
    },
    headerTitle: {
      fontFamily: F.bold,
      fontSize: 17,
      color: c.textPrimary,
    },
    content: { paddingHorizontal: 18, gap: 8 },
    lede: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
      marginBottom: 8,
    },
    label: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.textSecondary,
      marginTop: 10,
    },
    chipGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
    },
    intensityChip: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
    },
    chipOn: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipText: { fontFamily: F.medium, fontSize: 13, color: c.textSecondary },
    chipTextOn: { color: mode === "dark" ? "#1a1208" : "#fff", fontFamily: F.bold },
    row: { flexDirection: "row", gap: 8 },
    input: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontFamily: F.medium,
      fontSize: 15,
      color: c.textPrimary,
    },
    notes: { minHeight: 72, textAlignVertical: "top" },
    saveBtn: {
      marginTop: 16,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: "center",
      backgroundColor: c.primary,
    },
    saveBtnText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    btnDisabled: { opacity: 0.6 },
    error: { fontFamily: F.medium, fontSize: 13, color: c.error, marginTop: 8 },
    success: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 12,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    successText: { flex: 1, fontFamily: F.medium, fontSize: 13, color: c.textSecondary },
    recentBlock: { marginTop: 20, gap: 8 },
    recentRow: {
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    recentTitle: { fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    recentSub: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 2 },
  });
}
