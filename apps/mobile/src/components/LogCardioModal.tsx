import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FitFoModal } from "../lib/appInsets";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "./LocalizedText";
import { F } from "../lib/fonts";
import {
  createCardioLog,
  type CardioLogRecord,
  type CardioModality,
} from "../lib/api";
import { getTheme, type ThemeMode } from "../theme";

const MODALITIES: {
  id: CardioModality;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { id: "run", label: "Run", icon: "speedometer-outline" },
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

type Phase = "ready" | "running" | "saving" | "done";

interface LogCardioModalProps {
  visible: boolean;
  accessToken: string;
  themeMode?: ThemeMode;
  bodyWeightLbs?: number | null;
  onClose: () => void;
  onSaved?: (log: CardioLogRecord) => void;
}

function formatElapsed(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function durationMinutesFromElapsed(elapsedSec: number): number {
  return Math.max(1, Math.round(elapsedSec / 60));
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
  const inkOnPrimary = theme.mode === "dark" ? "#1a1208" : "#fff";

  const [modality, setModality] = useState<CardioModality>("run");
  const [phase, setPhase] = useState<Phase>("ready");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [savedLog, setSavedLog] = useState<CardioLogRecord | null>(null);

  const startedAtRef = useRef<number | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isMountedRef = useRef(true);

  const clearTick = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  const resetSession = useCallback(() => {
    clearTick();
    startedAtRef.current = null;
    setElapsedSec(0);
    setPhase("ready");
    setError(null);
    setSavedLog(null);
  }, [clearTick]);

  useEffect(() => {
    if (!visible) {
      clearTick();
      startedAtRef.current = null;
      return;
    }
    startedAtRef.current = null;
    setElapsedSec(0);
    setPhase("ready");
    setError(null);
    setSavedLog(null);
  }, [visible, clearTick]);

  useEffect(
    () => () => {
      isMountedRef.current = false;
      clearTick();
    },
    [clearTick],
  );

  const start = useCallback(() => {
    setError(null);
    setSavedLog(null);
    startedAtRef.current = Date.now();
    setElapsedSec(0);
    setPhase("running");
    clearTick();
    tickRef.current = setInterval(() => {
      const started = startedAtRef.current;
      if (started == null) return;
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 250);
  }, [clearTick]);

  const finishAndLog = useCallback(async () => {
    const started = startedAtRef.current;
    const sec =
      started != null
        ? Math.max(1, Math.floor((Date.now() - started) / 1000))
        : Math.max(1, elapsedSec);
    clearTick();
    setElapsedSec(sec);
    setPhase("saving");
    setError(null);
    try {
      const log = await createCardioLog(accessToken, {
        modality,
        durationMin: durationMinutesFromElapsed(sec),
        intensity: "moderate",
        bodyWeightLbs: bodyWeightLbs ?? undefined,
      });
      if (!isMountedRef.current) return;
      setSavedLog(log);
      setPhase("done");
      onSaved?.(log);
    } catch (e: unknown) {
      // Modal closed mid-save: don't restart the tick (it would leak, since the
      // unmount cleanup already ran) or setState on an unmounted component.
      if (!isMountedRef.current) return;
      setPhase("running");
      if (startedAtRef.current != null) {
        tickRef.current = setInterval(() => {
          const origin = startedAtRef.current;
          if (origin == null) return;
          setElapsedSec(Math.floor((Date.now() - origin) / 1000));
        }, 250);
      }
      setError(e instanceof Error ? e.message : "Couldn't save cardio.");
    }
  }, [accessToken, bodyWeightLbs, clearTick, elapsedSec, modality, onSaved]);

  const requestClose = useCallback(() => {
    if (phase === "running" || phase === "saving") {
      Alert.alert("End cardio?", "Leave without saving this session?", [
        { text: "Keep going", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => {
            resetSession();
            onClose();
          },
        },
      ]);
      return;
    }
    onClose();
  }, [onClose, phase, resetSession]);

  const selected = MODALITIES.find((m) => m.id === modality);
  const modalityLabel = selected?.label ?? "Cardio";
  const modalityIcon = selected?.icon ?? "bicycle-outline";
  const bottomPad = Math.max(insets.bottom, 16) + 8;
  const topPad = Platform.OS === "ios" ? 10 : Math.max(insets.top, 12);

  return (
    <FitFoModal
      visible={visible}
      animationType="slide"
      // fullScreen is more reliable after dismissing Create workout's
      // overFullScreen modal than pageSheet (which iOS often silently drops).
      presentationStyle="fullScreen"
      onRequestClose={requestClose}
    >
      <View style={[s.root, { paddingTop: Math.max(insets.top, topPad) }]}>
        <View style={s.header}>
          <Pressable
            onPress={requestClose}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close cardio"
            style={s.headerBtn}
          >
            <Ionicons name="close" size={22} color={c.textPrimary} />
          </Pressable>
          <Text style={s.headerTitle}>Cardio</Text>
          <View style={s.headerBtn} />
        </View>

        {phase === "ready" ? (
          <ScrollView
            contentContainerStyle={[s.readyContent, { paddingBottom: bottomPad }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={s.hero}>
              <View
                style={[
                  s.heroIcon,
                  {
                    backgroundColor:
                      theme.mode === "dark"
                        ? "rgba(255, 111, 34, 0.16)"
                        : "rgba(71, 88, 240, 0.12)",
                  },
                ]}
              >
                <Ionicons name={modalityIcon} size={28} color={c.primary} />
              </View>
              <Text style={s.heroTime} translate={false}>
                00:00
              </Text>
              <Text style={s.heroSub}>
                Start the stopwatch. We log duration and calories when you finish.
              </Text>
            </View>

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
                      size={15}
                      color={on ? inkOnPrimary : c.textSecondary}
                    />
                    <Text style={[s.chipText, on ? s.chipTextOn : null]}>
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              style={s.primaryBtn}
              onPress={start}
              accessibilityRole="button"
              accessibilityLabel="Start cardio stopwatch"
            >
              <Ionicons name="play" size={20} color={inkOnPrimary} />
              <Text style={s.primaryBtnText}>Start {modalityLabel}</Text>
            </Pressable>
          </ScrollView>
        ) : (
          <View style={[s.sessionBody, { paddingBottom: bottomPad }]}>
            <View style={s.sessionCenter}>
              <View
                style={[
                  s.heroIcon,
                  {
                    backgroundColor:
                      theme.mode === "dark"
                        ? "rgba(255, 111, 34, 0.16)"
                        : "rgba(71, 88, 240, 0.12)",
                  },
                ]}
              >
                <Ionicons name={modalityIcon} size={28} color={c.primary} />
              </View>
              <Text style={s.sessionActivity}>{modalityLabel}</Text>
              <Text style={s.sessionTimer} translate={false}>
                {formatElapsed(elapsedSec)}
              </Text>
              <Text style={s.sessionHint}>
                {phase === "done"
                  ? "Logged"
                  : phase === "saving"
                    ? "Saving…"
                    : "Stopwatch running"}
              </Text>

              {error ? <Text style={s.error}>{error}</Text> : null}

              {phase === "done" && savedLog ? (
                <View style={s.success}>
                  <Ionicons name="checkmark-circle" size={22} color={c.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.successTitle}>
                      {savedLog.duration_min} min
                      {savedLog.calories != null
                        ? ` · ${savedLog.calories} kcal`
                        : ""}
                    </Text>
                    <Text style={s.successSub}>Saved to your activity log.</Text>
                  </View>
                </View>
              ) : null}
            </View>

            {phase === "done" ? (
              <Pressable
                style={s.primaryBtn}
                onPress={onClose}
                accessibilityRole="button"
              >
                <Text style={s.primaryBtnText}>Done</Text>
              </Pressable>
            ) : (
              <Pressable
                style={[s.primaryBtn, phase === "saving" ? s.btnDisabled : null]}
                onPress={() => void finishAndLog()}
                disabled={phase === "saving"}
                accessibilityRole="button"
                accessibilityLabel="Finish and log cardio"
              >
                {phase === "saving" ? (
                  <ActivityIndicator color={inkOnPrimary} />
                ) : (
                  <>
                    <Ionicons name="stop" size={20} color={inkOnPrimary} />
                    <Text style={s.primaryBtnText}>Finish & log</Text>
                  </>
                )}
              </Pressable>
            )}
          </View>
        )}
      </View>
    </FitFoModal>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  const inkOnPrimary = mode === "dark" ? "#1a1208" : "#fff";
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: c.surfaceStrong,
      marginBottom: 4,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingBottom: 4,
    },
    headerBtn: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    headerTitle: {
      fontFamily: F.bold,
      fontSize: 17,
      color: c.textPrimary,
      letterSpacing: -0.2,
    },
    readyContent: {
      paddingHorizontal: 20,
      paddingTop: 8,
      gap: 14,
    },
    hero: {
      alignItems: "center",
      paddingTop: 12,
      paddingBottom: 8,
      gap: 10,
    },
    heroIcon: {
      width: 56,
      height: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    heroTime: {
      fontFamily: F.bold,
      fontSize: 56,
      lineHeight: 62,
      letterSpacing: -1.5,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    heroSub: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
      textAlign: "center",
      paddingHorizontal: 12,
      maxWidth: 320,
    },
    label: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 4,
    },
    chipGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    chipOn: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: c.textSecondary,
    },
    chipTextOn: {
      color: inkOnPrimary,
      fontFamily: F.bold,
    },
    primaryBtn: {
      marginTop: 8,
      borderRadius: 16,
      minHeight: 54,
      paddingVertical: 15,
      paddingHorizontal: 18,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      backgroundColor: c.primary,
    },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: inkOnPrimary,
    },
    btnDisabled: { opacity: 0.6 },
    sessionBody: {
      flex: 1,
      paddingHorizontal: 20,
      justifyContent: "space-between",
    },
    sessionCenter: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingBottom: 24,
    },
    sessionActivity: {
      marginTop: 4,
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textSecondary,
    },
    sessionTimer: {
      fontFamily: F.bold,
      fontSize: 64,
      lineHeight: 70,
      letterSpacing: -1.5,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    sessionHint: {
      fontFamily: F.medium,
      fontSize: 14,
      color: c.textMuted,
    },
    error: {
      marginTop: 12,
      textAlign: "center",
      fontFamily: F.medium,
      fontSize: 13,
      color: c.error,
      paddingHorizontal: 16,
    },
    success: {
      marginTop: 20,
      width: "100%",
      maxWidth: 360,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      padding: 14,
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    successTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    successSub: {
      marginTop: 2,
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
    },
  });
}
