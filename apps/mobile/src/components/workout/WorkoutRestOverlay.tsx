import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  View,
  Platform,
  Pressable,
  StyleSheet,
  Image,
  Vibration,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../LocalizedText";
import Svg, { Circle } from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import {
  cancelRestCompleteCue,
  scheduleRestCompleteCue,
} from "../../lib/notifications";
import { formatClock } from "./workoutUtils";

const C = darkColors;
// Short double-buzz when rest ends — the in-app cue that pairs with the
// (suppressed-while-foreground) local notification.
const REST_DONE_VIBRATION_PATTERN = [0, 240, 140, 240];
const COACH_LOGO = require("../../../assets/coach.png");
const RING = 110;
const STROKE = 8;
const R = RING - STROKE;
const CIRCUMFERENCE = 2 * Math.PI * R;

interface WorkoutRestOverlayProps {
  targetSeconds: number;
  exerciseName: string;
  nextSetLabel: string;
  onDone: () => void;
  onSkip: () => void;
  onCoach?: () => void;
  /** Opens swap/substitute flow for the upcoming exercise. */
  onSwitchExercise?: () => void;
  paused?: boolean;
}

export default function WorkoutRestOverlay({
  targetSeconds,
  exerciseName,
  nextSetLabel,
  onDone,
  onSkip,
  onCoach,
  onSwitchExercise,
  paused = false,
}: WorkoutRestOverlayProps) {
  const insets = useSafeAreaInsets();
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;
  const startedAtRef = useRef(Date.now());
  const pauseStartedAtRef = useRef<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const remainingSecondsNow = useCallback(
    () =>
      Math.max(
        0,
        targetSeconds - Math.floor((Date.now() - startedAtRef.current) / 1000),
      ),
    [targetSeconds],
  );

  useEffect(() => {
    if (paused) {
      if (pauseStartedAtRef.current == null) {
        pauseStartedAtRef.current = Date.now();
      }
      void cancelRestCompleteCue();
      return;
    }

    if (pauseStartedAtRef.current != null) {
      const delta = Math.max(0, Date.now() - pauseStartedAtRef.current);
      startedAtRef.current += delta;
      pauseStartedAtRef.current = null;
      void scheduleRestCompleteCue({
        secondsRemaining: remainingSecondsNow(),
        nextExerciseName: exerciseName,
        nextSetLabel,
      });
    }

    const interval = setInterval(() => {
      const e = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setElapsed(e);
      if (e >= targetSeconds) {
        clearInterval(interval);
        // Foreground cue. The matching local notification is suppressed while
        // the app is active, so cancel it to avoid a late banner if the user
        // backgrounds the app right as rest ends.
        Vibration.vibrate(REST_DONE_VIBRATION_PATTERN);
        void cancelRestCompleteCue();
        onDone();
      }
    }, 250);
    return () => clearInterval(interval);
  }, [exerciseName, nextSetLabel, onDone, paused, remainingSecondsNow, targetSeconds]);

  // Schedule a local notification for when rest ends so a backgrounded / locked
  // phone still gets pinged. Cancel on unmount (skip, continue, swap, finish).
  useEffect(() => {
    void scheduleRestCompleteCue({
      secondsRemaining: remainingSecondsNow(),
      nextExerciseName: exerciseName,
      nextSetLabel,
    });
    return () => {
      void cancelRestCompleteCue();
    };
    // Intentionally mount/unmount only; ±15s adjustments re-schedule directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remaining = Math.max(0, targetSeconds - elapsed);
  const pct = Math.min(1, elapsed / Math.max(1, targetSeconds));
  const dashOffset = CIRCUMFERENCE * (1 - pct);
  const isReady = pct >= 1;

  const adjustTimer = (deltaSeconds: number) => {
    startedAtRef.current += deltaSeconds * 1000;
    void scheduleRestCompleteCue({
      secondsRemaining: remainingSecondsNow(),
      nextExerciseName: exerciseName,
      nextSetLabel,
    });
  };

  return (
    <View
      style={[
        styles.overlay,
        androidBottomInset > 0
          ? { paddingBottom: 26 + androidBottomInset }
          : null,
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
            <Text style={styles.restingLabel}>{isReady ? "READY" : "RESTING"}</Text>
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
    padding: 24,
    paddingBottom: 26,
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
