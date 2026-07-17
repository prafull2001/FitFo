import React, { type RefObject } from "react";
import {
  View,
  Pressable,
  StyleSheet,
  Image,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import {
  getImportSourceIconColor,
  getImportSourceLinkIconName,
  getImportSourcePlatform,
} from "../../lib/importSource";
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
  /** Live bpm from the Apple Watch companion when reachable. */
  watchHeartRateBpm?: number | null;
  onTogglePause: () => void;
  /** Leaves the workout for the hub without ending it (session stays alive). */
  onExit?: () => void;
  /** When set, renders a "view source video" button that opens the URL. */
  sourceUrl?: string | null;
  onOpenSource?: () => void;
  onCoach: () => void;
  onOverview: () => void;
  /** Opens the Pro workout-together invite flow. */
  onTrainWithFriends?: () => void;
  /** Opens the finish-workout flow. */
  onFinish?: () => void;
  coachButtonRef?: RefObject<View | null>;
}

export default function WorkoutTopBar({
  title,
  elapsed,
  done,
  total,
  isPaused,
  watchHeartRateBpm = null,
  onTogglePause,
  onExit,
  sourceUrl,
  onOpenSource,
  onCoach,
  onOverview,
  onTrainWithFriends,
  onFinish,
  coachButtonRef,
}: WorkoutTopBarProps) {
  const progress = total > 0 ? done / total : 0;
  const showSourceButton = Boolean(sourceUrl) && Boolean(onOpenSource);
  const sourcePlatform = getImportSourcePlatform(sourceUrl);
  const sourceIconName = getImportSourceLinkIconName(sourcePlatform);
  const sourceIconColor = getImportSourceIconColor(sourcePlatform, C.textPrimary);
  const statusLabel = isPaused ? "PAUSED" : "IN PROGRESS";
  const heartRateLabel =
    watchHeartRateBpm != null && watchHeartRateBpm > 0
      ? ` · ${watchHeartRateBpm} BPM`
      : "";

  return (
    <View style={styles.container}>
      <View style={styles.toolbarRow}>
        <View style={styles.toolbarLeftGroup}>
          {onExit ? (
            <Pressable
              onPress={onExit}
              style={styles.iconBtn}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Leave workout and keep it running"
            >
              <Ionicons name="chevron-back" size={17} color={C.textPrimary} />
            </Pressable>
          ) : null}

          <Pressable
            onPress={onTogglePause}
            style={styles.iconBtn}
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
        </View>

        <View style={styles.toolbarRightGroup}>
          <Pressable
            onPress={onOverview}
            style={styles.iconBtn}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Edit workout"
          >
            <Ionicons color={C.textPrimary} name="create-outline" size={17} />
          </Pressable>

          {onTrainWithFriends ? (
            <Pressable
              onPress={onTrainWithFriends}
              style={styles.iconBtn}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Work out with friends"
            >
              <Ionicons color={C.textPrimary} name="person-add-outline" size={17} />
            </Pressable>
          ) : null}

          {showSourceButton ? (
            <Pressable
              onPress={onOpenSource}
              style={styles.iconBtn}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Open original source video"
            >
              <Ionicons color={sourceIconColor} name={sourceIconName} size={16} />
            </Pressable>
          ) : null}

          <Pressable
            ref={coachButtonRef as RefObject<View>}
            onPress={onCoach}
            style={({ pressed }) => [
              styles.iconBtn,
              styles.coachBtn,
              pressed ? styles.btnPressed : null,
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

          {onFinish ? (
            <Pressable
              onPress={onFinish}
              style={({ pressed }) => [
                styles.finishBtn,
                pressed ? styles.btnPressed : null,
              ]}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Finish workout"
            >
              <Text style={styles.finishBtnText}>Finish</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.row2}>
        <View style={styles.row2Left}>
          <Text style={[styles.eyebrow, isPaused && styles.eyebrowPaused]}>
            {formatClock(elapsed)}
            {heartRateLabel} · {statusLabel}
          </Text>
          <Text style={styles.workoutTitle} numberOfLines={1}>
            {title}
          </Text>
        </View>
        <View style={styles.row2Right}>
          <Text style={styles.setsCounter}>
            {done}/{total} SETS
          </Text>
        </View>
      </View>

      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.max(0, progress * 100)}%` }]} />
      </View>
    </View>
  );
}

const ICON_SIZE = 34;
const TOOLBAR_BTN_HEIGHT = 34;
const TOOLBAR_GAP = 8;

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 4,
    gap: 8,
  },
  toolbarRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    minHeight: TOOLBAR_BTN_HEIGHT,
    width: "100%",
  },
  toolbarLeftGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: TOOLBAR_GAP,
    flexShrink: 0,
  },
  toolbarRightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: TOOLBAR_GAP,
    flexShrink: 0,
    marginLeft: "auto",
  },
  iconBtn: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: ICON_SIZE / 2,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  coachBtn: {
    borderWidth: 2,
    borderColor: C.primary,
    backgroundColor: "rgba(255, 111, 34, 0.1)",
  },
  finishBtn: {
    height: ICON_SIZE,
    borderRadius: ICON_SIZE / 2,
    paddingHorizontal: 14,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  finishBtnText: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.2,
    color: "#FFFFFF",
  },
  btnPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.97 }],
  },
  coachLogo: {
    width: 18,
    height: 18,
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
    backgroundColor: C.textPrimary,
  },
  playIcon: {
    width: 0,
    height: 0,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 10,
    borderTopColor: "transparent",
    borderBottomColor: "transparent",
    borderLeftColor: C.textPrimary,
    marginLeft: 2,
  },
  row2: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 10,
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
  row2Right: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flexShrink: 0,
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
  },
  progressFill: {
    height: 3,
    borderRadius: 999,
    backgroundColor: C.primary,
  },
});
