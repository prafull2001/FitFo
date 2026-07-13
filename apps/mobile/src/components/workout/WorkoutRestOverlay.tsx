import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  AppState,
  View,
  Pressable,
  StyleSheet,
  Image,
} from "react-native";
import { Text } from "../LocalizedText";
import { useDeviceInsets } from "../../lib/appInsets";
import { hapticRestComplete } from "../../lib/haptics";
import Svg, { Circle } from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { formatClock } from "./workoutUtils";
import {
  computeRestElapsedSeconds,
  computeRestRemainingSeconds,
  resolveRestTimerNowMs,
} from "./workoutRestTimer";

const C = darkColors;
const COACH_LOGO = require("../../../assets/coach.png");
const RING = 110;
const STROKE = 8;
const R = RING - STROKE;
const CIRCUMFERENCE = 2 * Math.PI * R;
const TICK_MS = 250;

interface WorkoutRestOverlayProps {
  targetSeconds: number;
  /** Wall-clock ms when this rest period started (from the session). */
  startedAtMs: number;
  /** Wall-clock ms when this rest period ends. */
  endAtMs: number;
  exerciseName: string;
  nextSetLabel: string;
  isWorkoutPaused?: boolean;
  pausedAtWallMs?: number | null;
  onDone: () => void;
  onSkip: () => void;
  onCoach?: () => void;
  /** Opens swap/substitute flow for the upcoming exercise. */
  onSwitchExercise?: () => void;
  /** Shifts the rest duration (±15s) — must update parent endAtMs. */
  onAdjustRest?: (deltaSeconds: number) => void;
}

type TimerSnapshot = {
  endAtMs: number;
  targetSeconds: number;
  isWorkoutPaused: boolean;
  pausedAtWallMs: number | null;
};

export default function WorkoutRestOverlay({
  targetSeconds,
  startedAtMs: _startedAtMs,
  endAtMs,
  exerciseName,
  nextSetLabel,
  isWorkoutPaused = false,
  pausedAtWallMs = null,
  onDone,
  onSkip,
  onCoach,
  onSwitchExercise,
  onAdjustRest,
}: WorkoutRestOverlayProps) {
  const insets = useDeviceInsets();
  const onDoneRef = useRef(onDone);
  const timerRef = useRef<TimerSnapshot>({
    endAtMs,
    targetSeconds,
    isWorkoutPaused,
    pausedAtWallMs,
  });
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasAutoEndedRef = useRef(false);
  const prevEndAtRef = useRef(endAtMs);
  const [remaining, setRemaining] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  onDoneRef.current = onDone;
  timerRef.current = {
    endAtMs,
    targetSeconds,
    isWorkoutPaused,
    pausedAtWallMs,
  };

  const isRestTimerPaused = isWorkoutPaused && pausedAtWallMs != null;

  const readTimer = useCallback(() => {
    const {
      endAtMs: activeEndAtMs,
      targetSeconds: activeTargetSeconds,
      isWorkoutPaused: workoutPaused,
      pausedAtWallMs: pauseWallMs,
    } = timerRef.current;
    const restPaused = workoutPaused && pauseWallMs != null;
    const nowMs = resolveRestTimerNowMs(Date.now(), {
      isPaused: restPaused,
      pausedAtWallMs: pauseWallMs,
    });
    const nextRemaining = computeRestRemainingSeconds(activeEndAtMs, nowMs);
    const nextElapsed = computeRestElapsedSeconds(
      activeTargetSeconds,
      activeEndAtMs,
      nowMs,
    );
    return { remaining: nextRemaining, elapsed: nextElapsed };
  }, []);

  const stopInterval = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const tick = useCallback(() => {
    const { remaining: nextRemaining, elapsed: nextElapsed } = readTimer();
    setRemaining(nextRemaining);
    setElapsed(nextElapsed);

    if (nextRemaining <= 0 && !hasAutoEndedRef.current) {
      hasAutoEndedRef.current = true;
      stopInterval();
      hapticRestComplete();
      onDoneRef.current();
    }
  }, [readTimer, stopInterval]);

  const startInterval = useCallback(() => {
    stopInterval();
    tick();
    intervalRef.current = setInterval(tick, TICK_MS);
  }, [stopInterval, tick]);

  // Sync countdown when rest is extended; only reopen auto-end if time was added back.
  useEffect(() => {
    const extended = endAtMs > prevEndAtRef.current;
    prevEndAtRef.current = endAtMs;

    const { remaining } = readTimer();
    if (remaining > 0 || extended) {
      hasAutoEndedRef.current = false;
    }
    tick();
  }, [endAtMs, targetSeconds, tick, readTimer]);

  useEffect(() => {
    const handleAppStateChange = (nextState: string) => {
      if (nextState !== "active") {
        return;
      }
      tick();
      const pause = timerRef.current;
      if (!pause.isWorkoutPaused || pause.pausedAtWallMs == null) {
        startInterval();
      }
    };

    const appStateSub = AppState.addEventListener("change", handleAppStateChange);

    if (isRestTimerPaused) {
      stopInterval();
      return () => {
        stopInterval();
        appStateSub.remove();
      };
    }

    startInterval();

    return () => {
      stopInterval();
      appStateSub.remove();
    };
  }, [isRestTimerPaused, startInterval, stopInterval, tick]);

  const pct = Math.min(1, elapsed / Math.max(1, targetSeconds));
  const dashOffset = CIRCUMFERENCE * (1 - pct);
  const isReady = remaining <= 0 || pct >= 1;

  const adjustTimer = (deltaSeconds: number) => {
    if (!onAdjustRest) {
      return;
    }
    onAdjustRest(deltaSeconds);
  };

  return (
    <View
      style={[
        styles.overlay,
        {
          paddingTop: insets.top + 24,
          paddingBottom: 26 + insets.bottom,
        },
      ]}
    >
      {/* Header row */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.restEyebrow}>REST</Text>
          <Text style={styles.setLogged}>Set logged ✓</Text>
        </View>
        <View style={styles.headerActions}>
          {onCoach ? (
            <Pressable
              onPress={onCoach}
              style={({ pressed }) => [
                styles.coachBtn,
                pressed ? styles.btnPressed : null,
              ]}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Open coach"
            >
              <Image
                accessibilityIgnoresInvertColors
                resizeMode="contain"
                source={COACH_LOGO}
                style={styles.coachLogo}
              />
            </Pressable>
          ) : null}
          <Pressable onPress={onSkip} style={styles.skipRestBtn}>
            <Text style={styles.skipRestText}>Skip rest</Text>
          </Pressable>
        </View>
      </View>

      {/* Center content */}
      <View style={styles.center}>
        {/* SVG ring */}
        <View style={styles.ringContainer}>
          <Svg width={RING * 2} height={RING * 2} style={styles.ring}>
            {/* Track */}
            <Circle
              cx={RING}
              cy={RING}
              r={R}
              fill="none"
              stroke={C.surfaceMuted}
              strokeWidth={STROKE}
            />
            {/* Progress arc */}
            <Circle
              cx={RING}
              cy={RING}
              r={R}
              fill="none"
              stroke={C.primary}
              strokeWidth={STROKE}
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
            />
          </Svg>
          <View style={styles.ringCenter}>
            <Text style={styles.remainingText}>{formatClock(remaining)}</Text>
            <Text style={styles.restingLabel}>
              {isRestTimerPaused ? "PAUSED" : isReady ? "READY" : "RESTING"}
            </Text>
          </View>
        </View>

        {/* ±15s buttons */}
        <View style={styles.adjustRow}>
          <Pressable onPress={() => adjustTimer(-15)} style={styles.adjustBtn}>
            <Text style={styles.adjustBtnText}>− 15s</Text>
          </Pressable>
          <Pressable onPress={() => adjustTimer(15)} style={styles.adjustBtn}>
            <Text style={styles.adjustBtnText}>+ 15s</Text>
          </Pressable>
        </View>

        {/* Up next card */}
        <Pressable
          accessibilityRole={onSwitchExercise ? "button" : undefined}
          accessibilityLabel={
            onSwitchExercise
              ? `Up next: ${exerciseName}. ${nextSetLabel}. Tap to swap exercise.`
              : undefined
          }
          disabled={!onSwitchExercise}
          onPress={onSwitchExercise}
          style={({ pressed }) => [
            styles.upNextCard,
            onSwitchExercise ? styles.upNextCardInteractive : null,
            pressed && onSwitchExercise ? styles.upNextCardPressed : null,
          ]}
        >
          <Text style={styles.upNextLabel}>UP NEXT</Text>
          <Text style={styles.upNextExercise}>{exerciseName}</Text>
          <Text style={styles.upNextSet}>{nextSetLabel}</Text>
          {onSwitchExercise ? (
            <View style={styles.swapRow}>
              <Ionicons color={C.primaryBright} name="swap-horizontal" size={15} />
              <Text style={styles.swapRowText}>Swap exercise</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* Continue button */}
      <Pressable onPress={onDone} style={styles.continueBtn}>
        <Text style={styles.continueBtnText}>I'm ready to continue</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(8,8,8,0.96)",
    zIndex: 90,
    paddingHorizontal: 24,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 18,
  },
  restEyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: C.primary,
  },
  setLogged: {
    fontFamily: F.medium,
    fontSize: 14,
    color: C.textMuted,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  coachBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(255, 111, 34, 0.1)",
    borderWidth: 2,
    borderColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  coachLogo: {
    width: 18,
    height: 18,
  },
  btnPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.97 }],
  },
  skipRestBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  skipRestText: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 28,
  },
  ringContainer: {
    width: RING * 2,
    height: RING * 2,
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  ring: {
    position: "absolute",
    transform: [{ rotate: "-90deg" }],
  },
  ringCenter: {
    alignItems: "center",
    gap: 4,
  },
  remainingText: {
    fontFamily: F.black,
    fontSize: 56,
    letterSpacing: -2,
    color: C.textPrimary,
    lineHeight: 62,
  },
  restingLabel: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.6,
    color: C.textMuted,
  },
  adjustRow: {
    flexDirection: "row",
    gap: 10,
  },
  adjustBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  adjustBtnText: {
    fontFamily: F.bold,
    fontSize: 13,
    color: C.textPrimary,
  },
  upNextCard: {
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 18,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
    minWidth: 240,
    gap: 2,
  },
  upNextCardInteractive: {
    borderColor: "rgba(255, 111, 34, 0.35)",
  },
  upNextCardPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  upNextLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.textMuted,
    marginBottom: 4,
  },
  upNextExercise: {
    fontFamily: F.bold,
    fontSize: 16,
    color: C.textPrimary,
  },
  upNextSet: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
    marginTop: 2,
  },
  swapRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(255, 111, 34, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.28)",
  },
  swapRowText: {
    fontFamily: F.bold,
    fontSize: 12,
    color: C.primaryBright,
  },
  continueBtn: {
    paddingVertical: 15,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: C.textPrimary,
    alignItems: "center",
  },
  continueBtnText: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: 0.2,
    color: C.background,
  },
});
