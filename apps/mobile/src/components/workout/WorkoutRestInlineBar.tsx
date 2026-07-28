import React, { useEffect, useMemo, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "../LocalizedText";
import { useDeviceInsets } from "../../lib/appInsets";
import { useWallClockTick } from "../../hooks/useWallClockTick";
import { hapticRestComplete } from "../../lib/haptics";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { formatClock } from "./workoutUtils";
import {
  computeRestRemainingSeconds,
  resolveRestTimerNowMs,
} from "./workoutRestTimer";

const C = darkColors;
const TICK_MS = 250;

interface WorkoutRestInlineBarProps {
  endAtMs: number;
  exerciseName: string;
  isWorkoutPaused?: boolean;
  pausedAtWallMs?: number | null;
  nowMs?: number;
  onDone: () => void;
  onSkip: () => void;
  /** Bring back the full-screen rest timer (and re-enable it for future rests). */
  onExpand?: () => void;
}

/** Compact rest countdown when the full-screen overlay is turned off. */
export default function WorkoutRestInlineBar({
  endAtMs,
  exerciseName,
  isWorkoutPaused = false,
  pausedAtWallMs = null,
  nowMs: sharedNowMs,
  onDone,
  onSkip,
  onExpand,
}: WorkoutRestInlineBarProps) {
  const insets = useDeviceInsets();
  const onDoneRef = useRef(onDone);
  const hasAutoEndedRef = useRef(false);
  const prevEndAtRef = useRef(endAtMs);

  onDoneRef.current = onDone;

  const isRestTimerPaused = isWorkoutPaused && pausedAtWallMs != null;
  const internalNowMs = useWallClockTick({
    intervalMs: TICK_MS,
    enabled: sharedNowMs == null && !isRestTimerPaused,
    pinnedMs:
      sharedNowMs == null && isRestTimerPaused && pausedAtWallMs != null
        ? pausedAtWallMs
        : undefined,
  });
  const restNowMs = sharedNowMs ?? internalNowMs;

  const remaining = useMemo(() => {
    const effectiveNow = resolveRestTimerNowMs(restNowMs, {
      isPaused: isRestTimerPaused,
      pausedAtWallMs,
    });
    return computeRestRemainingSeconds(endAtMs, effectiveNow);
  }, [endAtMs, isRestTimerPaused, pausedAtWallMs, restNowMs]);

  useEffect(() => {
    const extended = endAtMs > prevEndAtRef.current;
    prevEndAtRef.current = endAtMs;
    if (extended || remaining > 0) {
      hasAutoEndedRef.current = false;
    }
  }, [endAtMs, remaining]);

  useEffect(() => {
    if (remaining > 0 || hasAutoEndedRef.current) {
      return;
    }
    hasAutoEndedRef.current = true;
    hapticRestComplete();
    onDoneRef.current();
  }, [remaining]);

  return (
    <View
      style={[
        styles.bar,
        {
          paddingBottom: Math.max(insets.bottom, 12),
        },
      ]}
      pointerEvents="box-none"
    >
      <View style={styles.inner}>
        <View style={styles.timerBlock}>
          <Text style={styles.eyebrow}>
            {isRestTimerPaused ? "REST · PAUSED" : "REST"}
          </Text>
          <Text style={styles.timer}>{formatClock(remaining)}</Text>
        </View>
        <View style={styles.nextBlock}>
          <Text numberOfLines={1} style={styles.nextLabel}>
            Up next
          </Text>
          <Text numberOfLines={1} translate={false} style={styles.nextExercise}>
            {exerciseName}
          </Text>
        </View>
        {onExpand ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show full-screen rest timer"
            hitSlop={8}
            onPress={onExpand}
            style={styles.expandBtn}
          >
            <Ionicons name="expand-outline" size={18} color={C.textMuted} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip rest"
          onPress={onSkip}
          style={styles.skipBtn}
        >
          <Text style={styles.skipText}>Skip</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 85,
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: "rgba(8,8,8,0.94)",
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 111, 34, 0.35)",
  },
  inner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  timerBlock: {
    minWidth: 72,
    gap: 2,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.2,
    color: C.primary,
  },
  timer: {
    fontFamily: F.black,
    fontSize: 28,
    letterSpacing: -0.5,
    color: C.textPrimary,
    lineHeight: 32,
  },
  nextBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  nextLabel: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.1,
    color: C.textMuted,
  },
  nextExercise: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textPrimary,
  },
  expandBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  skipBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  skipText: {
    fontFamily: F.bold,
    fontSize: 12,
    color: C.textMuted,
  },
});
