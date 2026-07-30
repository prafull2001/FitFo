import React, { useRef, useEffect, useMemo } from "react";
import {
  View,
  Pressable,
  StyleSheet,
  Image,
  ScrollView,
} from "react-native";
import { Text } from "../LocalizedText";
import { useDeviceInsets } from "../../lib/appInsets";
import { useWallClockTick } from "../../hooks/useWallClockTick";
import { hapticRestComplete } from "../../lib/haptics";
import Svg, { Circle } from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { formatClock } from "./workoutUtils";
import {
  computeRestRemainingSeconds,
  resolveRestTimerNowMs,
} from "./workoutRestTimer";
import { RestCoachTipCard } from "./RestCoachTipCard";
import { RestCreatorScrollFeed } from "./RestCreatorScrollFeed";
import type { RestCoachTipPayload } from "../../lib/restCoachTip";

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
  /** Shared wall-clock tick from the active workout screen. */
  nowMs?: number;
  exerciseName: string;
  nextSetLabel: string;
  /** When true, the detail line is a recommended load (not set x of y). */
  showRecommendedWeight?: boolean;
  isWorkoutPaused?: boolean;
  pausedAtWallMs?: number | null;
  onDone: () => void;
  onSkip: () => void;
  onCoach?: () => void;
  /** Opens swap/substitute flow for the upcoming exercise. */
  onSwitchExercise?: () => void;
  /** Shifts the rest duration (±15s) — must update parent endAtMs. */
  onAdjustRest?: (deltaSeconds: number) => void;
  /** Internal ad — daily coach tip + join CTA (hidden for community members). */
  restCoachTip?: RestCoachTipPayload | null;
  onRestTipJoin?: () => void;
  /** "Don't show this again" — collapse future rests to the inline bar. */
  onHidePreference?: () => void;
}

export default function WorkoutRestOverlay({
  targetSeconds,
  startedAtMs: _startedAtMs,
  endAtMs,
  nowMs: sharedNowMs,
  exerciseName,
  nextSetLabel,
  showRecommendedWeight = false,
  isWorkoutPaused = false,
  pausedAtWallMs = null,
  onDone,
  onSkip,
  onCoach,
  onSwitchExercise,
  onAdjustRest,
  restCoachTip = null,
  onRestTipJoin,
  onHidePreference,
}: WorkoutRestOverlayProps) {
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
  const { remaining, progressFraction } = useMemo(() => {
    const effectiveNow = resolveRestTimerNowMs(restNowMs, {
      isPaused: isRestTimerPaused,
      pausedAtWallMs,
    });
    // The ring sweeps on raw milliseconds (the 250ms tick), not on whole
    // seconds — second-quantized fill steps in visible jumps and reads as an
    // inaccurate timer even when the countdown digits are right.
    const totalMs = Math.max(1, targetSeconds * 1000);
    const elapsedMs = Math.min(
      totalMs,
      Math.max(0, totalMs - (endAtMs - effectiveNow)),
    );
    return {
      remaining: computeRestRemainingSeconds(endAtMs, effectiveNow),
      progressFraction: elapsedMs / totalMs,
    };
  }, [
    endAtMs,
    isRestTimerPaused,
    pausedAtWallMs,
    restNowMs,
    targetSeconds,
  ]);

  // Sync countdown when rest is extended; only reopen auto-end if time was added back.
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

  const pct = Math.min(1, progressFraction);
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

      <View style={styles.body}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
        >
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
                  ? `Up next: ${exerciseName}. ${
                      showRecommendedWeight
                        ? `Recommended ${nextSetLabel}`
                        : nextSetLabel
                    }. Tap to swap exercise.`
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
              {showRecommendedWeight ? (
                <Text style={styles.upNextRecommended}>{nextSetLabel}</Text>
              ) : (
                <Text style={styles.upNextSet}>{nextSetLabel}</Text>
              )}
              {onSwitchExercise ? (
                <View style={styles.swapRow}>
                  <Ionicons color={C.primaryBright} name="swap-horizontal" size={15} />
                  <Text style={styles.swapRowText}>Swap exercise</Text>
                </View>
              ) : null}
            </Pressable>
          </View>

          {restCoachTip ? (
            <View style={styles.tipWrap}>
              <RestCoachTipCard tip={restCoachTip} onJoin={onRestTipJoin} />
            </View>
          ) : null}

          {/* Compact teaser under "Up next" — tapping it opens the full-screen
              in-app TikTok feed (its own Modal, so paging never fights this
              scroll and the timer keeps running behind it). */}
          <RestCreatorScrollFeed remainingSec={remaining} />
        </ScrollView>
      </View>

      {/* Continue button */}
      <Pressable onPress={onDone} style={styles.continueBtn}>
        <Text style={styles.continueBtnText}>I'm ready to continue</Text>
      </Pressable>

      {onHidePreference ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={onHidePreference}
          style={styles.hideLink}
        >
          <Text style={styles.hideLinkText}>Don't show this again</Text>
        </Pressable>
      ) : null}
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
  body: {
    flex: 1,
    gap: 14,
    minHeight: 0,
  },
  scroll: {
    flex: 1,
    minHeight: 0,
  },
  scrollContent: {
    gap: 16,
    paddingBottom: 12,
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
  hideLink: {
    alignSelf: "center",
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  hideLinkText: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
    textDecorationLine: "underline",
  },
  center: {
    alignItems: "center",
    gap: 20,
    paddingTop: 4,
  },
  tipWrap: {
    width: "100%",
    alignItems: "center",
    marginBottom: 12,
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
  upNextRecommended: {
    fontFamily: F.bold,
    fontSize: 15,
    color: C.primaryBright,
    marginTop: 4,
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
