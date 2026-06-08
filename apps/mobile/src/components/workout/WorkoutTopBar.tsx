import React, { type RefObject } from "react";
import { View, Text, Pressable, StyleSheet, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { formatClock } from "./workoutUtils";

const C = darkColors;
const COACH_LOGO = require("../../../assets/coach.png");

interface WorkoutTopBarProps {
  title: string;
  elapsed: number;
  done: number;
  total: number;
  isPaused: boolean;
  onTogglePause: () => void;
  /** Leaves the workout for the hub without ending it (session stays alive). */
  onExit?: () => void;
  /** When set, renders a "view source video" button that opens the URL. */
  sourceUrl?: string | null;
  onOpenSource?: () => void;
  onCoach: () => void;
  onOverview: () => void;
  onFinish: () => void;
  onSetRestTime: () => void;
  restSeconds: number;
  coachButtonRef?: RefObject<View | null>;
}

export default function WorkoutTopBar({
  title,
  elapsed,
  done,
  total,
  isPaused,
  onTogglePause,
  onExit,
  sourceUrl,
  onOpenSource,
  onCoach,
  onOverview,
  onFinish,
  onSetRestTime,
  restSeconds,
  coachButtonRef,
}: WorkoutTopBarProps) {
  const progress = total > 0 ? done / total : 0;
  const finishActive = done > 0;
  const showSourceButton = Boolean(sourceUrl) && Boolean(onOpenSource);

  return (
    <View style={styles.container}>
      {/* Row 1: pause | coach + overview + finish */}
      <View style={styles.row1}>
        <View style={styles.leftButtons}>
          {onExit ? (
            <Pressable
              onPress={onExit}
              style={styles.iconBtn}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Leave workout and keep it running"
            >
              <Ionicons name="chevron-back" size={20} color={C.textMuted} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={onTogglePause}
            style={[styles.iconBtn, isPaused && styles.iconBtnActive]}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={isPaused ? "Resume workout" : "Pause workout"}
          >
            {isPaused ? (
              <View style={styles.playIcon} />
            ) : (
              <View style={styles.pauseIcon}>
                <View style={styles.pauseBar} />
                <View style={styles.pauseBar} />
              </View>
            )}
          </Pressable>

          {showSourceButton ? (
            <Pressable
              onPress={onOpenSource}
              style={styles.iconBtn}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Open original source video"
            >
              <Text style={styles.iconBtnText}>🎬</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.rightButtons}>
          <Pressable
            ref={coachButtonRef as RefObject<View>}
            onPress={onCoach}
            style={({ pressed }) => [
              styles.coachBtn,
              pressed ? styles.coachBtnPressed : null,
            ]}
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

          <Pressable onPress={onOverview} style={styles.iconBtn}>
            <Text style={styles.iconBtnText}>≡</Text>
          </Pressable>

          <Pressable onPress={onSetRestTime} style={styles.restBtn} accessibilityLabel="Set rest time">
            <Text style={styles.restBtnText}>SET REST</Text>
          </Pressable>

          <Pressable
            onPress={onFinish}
            style={[styles.finishBtn, finishActive && styles.finishBtnActive]}
          >
            <Text
              style={[styles.finishBtnText, finishActive && styles.finishBtnTextActive]}
            >
              FINISH
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Row 2: timer + title | sets counter */}
      <View style={styles.row2}>
        <View style={styles.row2Left}>
          <Text style={[styles.eyebrow, isPaused && styles.eyebrowPaused]}>
            {formatClock(elapsed)} · {isPaused ? "PAUSED" : "IN PROGRESS"}
          </Text>
          <Text style={styles.workoutTitle} numberOfLines={1}>
            {title}
          </Text>
        </View>
        <Text style={styles.setsCounter}>
          {done}/{total} SETS
        </Text>
      </View>

      {/* Progress bar */}
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.max(0, progress * 100)}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 8,
  },
  row1: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 38,
  },
  leftButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBtnActive: {
    backgroundColor: C.primary,
    borderColor: C.primary,
  },
  iconBtnText: {
    fontSize: 14,
    color: C.textMuted,
  },
  coachBtn: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: "rgba(249, 115, 22, 0.14)",
    borderWidth: 1.5,
    borderColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
  coachBtnPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.97 }],
  },
  coachLogo: {
    width: 22,
    height: 22,
  },
  pauseIcon: {
    flexDirection: "row",
    gap: 3,
    alignItems: "center",
  },
  pauseBar: {
    width: 3,
    height: 11,
    borderRadius: 2,
    backgroundColor: C.textMuted,
  },
  playIcon: {
    width: 0,
    height: 0,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 10,
    borderTopColor: "transparent",
    borderBottomColor: "transparent",
    borderLeftColor: "#fff",
    marginLeft: 2,
  },
  rightButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  restBtn: {
    paddingHorizontal: 10,
    height: 34,
    borderRadius: 12,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 44,
  },
  restBtnText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 0.4,
    color: C.textPrimary,
  },
  finishBtn: {
    paddingHorizontal: 14,
    height: 34,
    borderRadius: 12,
    backgroundColor: C.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  finishBtnActive: {
    backgroundColor: C.primary,
  },
  finishBtnText: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.3,
    color: C.textMuted,
  },
  finishBtnTextActive: {
    color: "#fff",
  },
  row2: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 2,
  },
  row2Left: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.primary,
  },
  eyebrowPaused: {
    color: C.textMuted,
  },
  workoutTitle: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: -0.2,
    color: C.textPrimary,
    marginTop: 1,
  },
  setsCounter: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1,
    color: C.textMuted,
  },
  progressTrack: {
    height: 3,
    backgroundColor: C.surfaceMuted,
    borderRadius: 999,
    overflow: "hidden",
    marginTop: 2,
  },
  progressFill: {
    height: 3,
    borderRadius: 999,
    backgroundColor: C.primary,
  },
});
