import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  InputAccessoryView,
  Keyboard,
  Platform,
  ScrollView,
  View,
  Pressable,
  StyleSheet,
  type KeyboardTypeOptions,
} from "react-native";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import {
  GestureDetector,
  Gesture,
  Pressable as GHPressable,
} from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import type { ActiveExercisePreview, ActiveSetPreview } from "../../types";
import { resolveActiveSetCueLines } from "../../lib/exerciseFormCues";
import { hasMeaningfulSuggestedNextSet } from "../../lib/suggestedNextSet";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import type { SuggestedNextSet } from "../../lib/suggestedNextSet";
import { PlateCalculatorFloatingButton } from "./PlateCalculatorFloatingButton";
import { BarbellPlateVisual } from "./BarbellPlateVisual";
import {
  calculatePlateLoadOptions,
  formatPlatesPerSide,
  getDefaultBarWeight,
  isPlateLoadedExercise,
} from "../../lib/plateCalculator";
const C = darkColors;
const SWIPE_THRESHOLD = 110;
const CARD_BG = "#1c1815";
/** Shared iOS toolbar so number-pad / decimal-pad have a stable Done action. */
const SET_INPUT_ACCESSORY_ID = "fitfo.workoutSetNumericDone";

/** Weight nudge buttons as a 2×2 grid: adds on the top row, subtracts below. */
const WEIGHT_NUDGE_ROWS = [
  [5, 10],
  [-5, -10],
] as const;

interface WorkoutSetCardProps {
  exercise: ActiveExercisePreview;
  set: ActiveSetPreview;
  setIndexInExercise: number;
  exerciseIndex: number;
  isTopCard: boolean;
  offsetY: number;
  scale: number;
  zIndex: number;
  onLog: () => void;
  onSkip: () => void;
  onBack: () => void;
  showBackButton?: boolean;
  onWeightChange: (v: string) => void;
  onRepsChange: (v: string) => void;
  onEditExercise: () => void;
  onOpenFormGuide: () => void;
  /** Opens the coach chat from a subtle affordance beneath the form cue. */
  onAskCoach?: () => void;
  lastLiftLabel?: string | null;
  lastSessionLabel?: string | null;
  previousWeightText?: string | null;
  previousRepsText?: string | null;
  personalRecordLabel?: string | null;
  suggestedNextSet?: SuggestedNextSet | null;
  /** Tap the weight unit label to flip lb ↔ kg for this set only. */
  onToggleWeightUnit?: () => void;
  /** Opens the plate calculator sheet. */
  onOpenPlateCalculator?: () => void;
  isPro?: boolean;
  /**
   * Fallback unit when the set has no explicit `weightUnit` (user settings).
   */
  weightUnit?: "lb" | "kg";
  /** Add one more set to this exercise (top card only). */
  onAddSet?: () => void;
  /** Remove the last set from this exercise (top card only). */
  onRemoveSet?: () => void;
}

export default function WorkoutSetCard({
  exercise,
  set,
  setIndexInExercise,
  exerciseIndex,
  isTopCard,
  offsetY,
  scale,
  zIndex,
  onLog,
  onSkip,
  onBack,
  showBackButton = true,
  onWeightChange,
  onRepsChange,
  onEditExercise,
  onOpenFormGuide,
  onAskCoach,
  lastLiftLabel,
  lastSessionLabel,
  previousWeightText,
  previousRepsText,
  personalRecordLabel,
  suggestedNextSet,
  onToggleWeightUnit,
  onOpenPlateCalculator,
  isPro = false,
  weightUnit = "lb",
  onAddSet,
  onRemoveSet,
}: WorkoutSetCardProps) {
  const displayWeightUnit: "lb" | "kg" = set.weightUnit ?? weightUnit;
  const isTimed = set.targetDurationSec != null;
  const suggestedWeightPlaceholder = suggestedNextSet?.weightText ?? "0";
  const suggestedRepsPlaceholder =
    suggestedNextSet?.repsText ?? (set.targetReps ? String(set.targetReps) : "0");
  const canCommit = isTimed
    ? Boolean(String(set.loggedReps).trim())
    : Boolean(String(set.loggedWeight).trim()) && Boolean(String(set.loggedReps).trim());

  const holdTimeInputRef = useRef<TextInput | null>(null);
  const weightInputRef = useRef<TextInput | null>(null);
  const repsInputRef = useRef<TextInput | null>(null);
  /** Disable swipe-to-log while typing so weight/unit taps aren't stolen. */
  const [inputsFocused, setInputsFocused] = useState(false);
  const formCueLines = resolveActiveSetCueLines({
    exerciseName: exercise.name,
    exerciseNotes: exercise.notes,
    targetReps: set.targetReps,
    targetDurationSec: set.targetDurationSec,
  });

  /**
   * Plate breakdown for straight-bar lifts once the load reaches the bar weight.
   * Hoisted so the barbell row and the plate-calculator button can share it: the
   * button rides along in that row when it exists, and falls back to its own line
   * when it doesn't (dumbbell/machine lifts still need the calculator).
   */
  const plateLoad = useMemo(() => {
    const unit: "lb" | "kg" = displayWeightUnit === "kg" ? "kg" : "lb";
    const barWeight = getDefaultBarWeight(unit);
    const totalWeight =
      parseFloat(String(set.loggedWeight).replace(/[^0-9.]/g, "")) ||
      parseFloat(
        String(suggestedWeightPlaceholder ?? "").replace(/[^0-9.]/g, ""),
      ) ||
      0;
    if (!isPlateLoadedExercise(exercise) || totalWeight < barWeight) {
      return null;
    }
    const perSide =
      calculatePlateLoadOptions({ totalWeight, barWeight, unit }).options[0]
        ?.platesPerSide ?? [];
    return {
      unit,
      perSide,
      perSideText:
        perSide.length > 0 ? formatPlatesPerSide(perSide) : "Just the bar",
    };
  }, [
    displayWeightUnit,
    exercise,
    set.loggedWeight,
    suggestedWeightPlaceholder,
  ]);

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  const dismissKeyboard = () => {
    Keyboard.dismiss();
  };

  const canCommitSV = useSharedValue(canCommit);
  useEffect(() => {
    canCommitSV.value = canCommit;
  }, [canCommit]);

  const headerTapGesture = Gesture.Native();
  const nameTapGesture = Gesture.Native();
  const inputsNativeGesture = Gesture.Native();
  const panGesture = Gesture.Pan()
    .enabled(isTopCard && !inputsFocused)
    // Require a clear horizontal swipe before logging/skipping so header taps
    // (form guide) and weight/reps/unit interactions aren't stolen.
    .activeOffsetX([-18, 18])
    .failOffsetY([-14, 14])
    .simultaneousWithExternalGesture(
      headerTapGesture,
      nameTapGesture,
      inputsNativeGesture,
    )
    .onStart(() => {
      runOnJS(dismissKeyboard)();
    })
    .onUpdate((e) => {
      translateX.value = e.translationX;
      translateY.value = e.translationY * 0.3;
    })
    .onEnd((e) => {
      if (e.translationX > SWIPE_THRESHOLD && canCommitSV.value) {
        translateX.value = withTiming(600, { duration: 240 }, () => {
          runOnJS(onLog)();
        });
      } else if (e.translationX < -SWIPE_THRESHOLD) {
        translateX.value = withTiming(-600, { duration: 240 }, () => {
          runOnJS(onSkip)();
        });
      } else {
        translateX.value = withSpring(0);
        translateY.value = withSpring(0);
      }
    });

  const cardAnimStyle = useAnimatedStyle(() => {
    if (!isTopCard) {
      return {
        transform: [{ translateY: offsetY }, { scale }],
        opacity: 1,
      };
    }
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { rotate: `${(translateX.value * 0.04).toFixed(3)}deg` },
      ],
    };
  });

  const logHintStyle = useAnimatedStyle(() => {
    const opacity = Math.max(0, Math.min(1, translateX.value / SWIPE_THRESHOLD));
    return {
      opacity,
      transform: [
        { rotate: "12deg" },
        { scale: 0.9 + opacity * 0.2 },
      ],
    };
  });

  const skipHintStyle = useAnimatedStyle(() => {
    const opacity = Math.max(0, Math.min(1, -translateX.value / SWIPE_THRESHOLD));
    return {
      opacity,
      transform: [
        { rotate: "-12deg" },
        { scale: 0.9 + opacity * 0.2 },
      ],
    };
  });

  const totalSets = exercise.sets.length;
  const hasNextSet = setIndexInExercise < totalSets - 1;
  const hasRecommendedNextSet =
    hasMeaningfulSuggestedNextSet(suggestedNextSet) && hasNextSet;
  const prText = getPersonalRecordText(lastLiftLabel, personalRecordLabel);
  const showInlinePrevious = !(lastLiftLabel || lastSessionLabel);

  // Unilateral sets are logged as left/right pairs (Set 1 L, Set 1 R, Set 2 L…).
  // Show the per-side round + a LEFT/RIGHT badge so each limb reads clearly.
  const currentSide = set.side ?? null;
  const perSideTotal = currentSide
    ? Math.max(1, Math.ceil(totalSets / 2))
    : totalSets;
  const roundNumber = currentSide
    ? Math.floor(setIndexInExercise / 2) + 1
    : setIndexInExercise + 1;
  const sideBadgeText =
    currentSide === "left" ? "LEFT" : currentSide === "right" ? "RIGHT" : null;

  // Removing peels off the last set (a full left/right pair for unilateral). Only
  // allowed when it leaves ≥1 set and never deletes a set already logged/skipped
  // or the one currently in view.
  const removableUnit = exercise.isUnilateral ? 2 : 1;
  const removableTail = exercise.sets.slice(-removableUnit);
  const canRemoveSet =
    totalSets > removableUnit &&
    totalSets - removableUnit > setIndexInExercise &&
    !removableTail.some((s) => s.completed || s.skipped);

  const handleBackPress = () => {
    Keyboard.dismiss();
    onBack();
  };

  const handleLogPress = () => {
    if (!canCommit) return;
    Keyboard.dismiss();
    translateX.value = withTiming(600, { duration: 240 }, () => {
      runOnJS(onLog)();
    });
  };

  if (!isTopCard) {
    return (
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFillObject, { zIndex }, cardAnimStyle]}
      >
        <View style={[styles.card, styles.cardBackplate]} />
      </Animated.View>
    );
  }

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View
        pointerEvents="auto"
        style={[
          StyleSheet.absoluteFillObject,
          { zIndex },
          cardAnimStyle,
        ]}
      >
        {Platform.OS === "ios" ? (
          <InputAccessoryView nativeID={SET_INPUT_ACCESSORY_ID}>
            <View style={styles.inputAccessoryBar}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss keyboard"
                hitSlop={8}
                onPress={dismissKeyboard}
                style={styles.inputAccessoryDone}
              >
                <Text style={styles.inputAccessoryDoneText}>Done</Text>
              </Pressable>
            </View>
          </InputAccessoryView>
        ) : null}
        <Pressable style={styles.card} onPress={dismissKeyboard}>
          {/* SKIP hint (fades in on left swipe) */}
          <Animated.View style={[styles.skipHint, skipHintStyle]} pointerEvents="none">
            <Text style={styles.skipHintText}>SKIP</Text>
          </Animated.View>

          {/* LOG hint (fades in on right swipe) */}
          <Animated.View style={[styles.logHint, logHintStyle]} pointerEvents="none">
            <Text style={styles.logHintText}>LOG</Text>
          </Animated.View>

          {/* Scrollable so the form cue at the bottom is fully reachable on
              short screens. The pan gesture already fails past 14px of vertical
              travel (failOffsetY), so scrolling never fights swipe-to-log, and
              flexGrow keeps the existing spacer layout when content fits. */}
          <ScrollView
            style={styles.cardBody}
            contentContainerStyle={styles.cardBodyContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Header */}
            <View style={styles.header}>
              <View style={styles.headerTopRow}>
                <Text style={styles.eyebrow}>
                  {exercise.blockName || "Exercise"} · {String(exerciseIndex + 1).padStart(2, "0")}
                </Text>
                <GestureDetector gesture={headerTapGesture}>
                  <View style={styles.headerActions}>
                    <GHPressable
                      accessibilityRole="button"
                      accessibilityLabel={`Form guide and info for ${exercise.name}`}
                      accessibilityHint="Opens exercise info and form cues"
                      onPress={onOpenFormGuide}
                      style={styles.headerIconBtn}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="information-circle-outline"
                        size={19}
                        color={C.textSecondary}
                      />
                    </GHPressable>
                    <GHPressable
                      accessibilityRole="button"
                      accessibilityLabel={`Exercise options for ${exercise.name}`}
                      onPress={onEditExercise}
                      style={styles.headerIconBtn}
                      hitSlop={8}
                    >
                      <Text style={styles.editBtnDots}>•••</Text>
                    </GHPressable>
                  </View>
                </GestureDetector>
              </View>
              <GestureDetector gesture={nameTapGesture}>
                <GHPressable
                  accessibilityRole="button"
                  accessibilityLabel={`View form guide for ${exercise.name}`}
                  accessibilityHint="Opens exercise info and form cues"
                  onPress={onOpenFormGuide}
                >
                  <Text style={styles.exerciseName} numberOfLines={2}>
                    {exercise.name}
                  </Text>
                </GHPressable>
              </GestureDetector>
            </View>

            {/* Set pill + dots + +/− buttons */}
            <View style={styles.setRow}>
              <View style={styles.setRowTop}>
                <View style={styles.setPillRow}>
                  <View style={styles.setPill}>
                    <Text style={styles.setPillText}>
                      {set.isWarmup
                        ? `WARM-UP ${setIndexInExercise + 1}`
                        : `SET ${roundNumber} OF ${perSideTotal}`}
                    </Text>
                  </View>
                  {sideBadgeText && !set.isWarmup ? (
                    <View
                      style={[
                        styles.sideBadge,
                        currentSide === "left"
                          ? styles.sideBadgeLeft
                          : styles.sideBadgeRight,
                      ]}
                    >
                      <Text style={styles.sideBadgeText} translate={false}>
                        {sideBadgeText}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {(onAddSet || onRemoveSet) && !set.isWarmup ? (
                  <View style={styles.setStepper}>
                    <GHPressable
                      accessibilityRole="button"
                      accessibilityLabel="Remove a set"
                      hitSlop={8}
                      disabled={!canRemoveSet}
                      onPress={() => onRemoveSet?.()}
                      style={[
                        styles.stepBtn,
                        !canRemoveSet ? styles.stepBtnDisabled : null,
                      ]}
                    >
                      <Ionicons
                        name="remove"
                        size={18}
                        color={canRemoveSet ? C.textSecondary : C.textMuted}
                      />
                    </GHPressable>
                    <GHPressable
                      accessibilityRole="button"
                      accessibilityLabel="Add a set"
                      hitSlop={8}
                      onPress={() => onAddSet?.()}
                      style={styles.stepBtn}
                    >
                      <Ionicons name="add" size={18} color={C.textSecondary} />
                    </GHPressable>
                  </View>
                ) : null}
              </View>
            </View>

            {/* Last session performance — primary progress reference */}
            {lastLiftLabel || prText || lastSessionLabel ? (
              <View style={styles.lastLiftRow}>
                <View style={styles.lastLiftLeft}>
                  <Text style={styles.lastLiftLabel}>LAST</Text>
                  <View style={styles.lastLiftCopy}>
                    {lastLiftLabel ? (
                      <Text style={styles.lastLiftValue} numberOfLines={1}>
                        {lastLiftLabel}
                      </Text>
                    ) : null}
                    {lastSessionLabel ? (
                      <Text style={styles.lastSessionLabel} numberOfLines={1}>
                        {lastSessionLabel}
                      </Text>
                    ) : null}
                  </View>
                </View>
                {prText ? (
                  <Text style={styles.personalRecordValue} numberOfLines={1}>
                    {prText}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* Inputs — Native gesture so Pan doesn't eat TextInput / unit taps */}
            <GestureDetector gesture={inputsNativeGesture}>
              <View style={styles.inputsArea}>
                {isTimed ? (
                  <BigInput
                    inputRef={holdTimeInputRef}
                    label="TIME"
                    keyboardType="number-pad"
                    unit="seconds"
                    value={set.loggedReps}
                    placeholder={String(set.targetDurationSec ?? 60)}
                    previousText={previousRepsText}
                    onChangeText={(v) => onRepsChange(v.replace(/\D/g, ""))}
                    onFocusChange={setInputsFocused}
                  />
                ) : (
                  <View style={styles.inputBlock}>
                    {hasRecommendedNextSet ? (
                      <Text style={styles.recommendedLabel}>
                        Recommended next set
                      </Text>
                    ) : null}
                    <View style={styles.inputRow}>
                      <BigInput
                        inputRef={weightInputRef}
                        label="WEIGHT"
                        unit={displayWeightUnit}
                        value={set.loggedWeight}
                        placeholder={suggestedWeightPlaceholder}
                        previousText={showInlinePrevious ? previousWeightText : undefined}
                        onChangeText={(v) =>
                          onWeightChange(sanitizeWeightInput(v))
                        }
                        flex={1}
                        onUnitPress={onToggleWeightUnit}
                        onFocusChange={setInputsFocused}
                      />
                      <BigInput
                        inputRef={repsInputRef}
                        label="REPS"
                        keyboardType="number-pad"
                        unit=""
                        value={set.loggedReps}
                        placeholder={suggestedRepsPlaceholder}
                        previousText={showInlinePrevious ? previousRepsText : undefined}
                        onChangeText={(v) => onRepsChange(v.replace(/\D/g, ""))}
                        flex={1}
                        onFocusChange={setInputsFocused}
                      />
                    </View>
                    {/* Fast-entry controls under each field: weight nudges under
                        WEIGHT, rep quick-picks under REPS. Tap instead of type. */}
                    <View style={styles.controlsRow}>
                      {/* 2×2 grid — adds on top, subtracts on bottom — so the
                          weight column fills the same height as the rep column
                          and each button gets a full-size tap target. */}
                      <View style={styles.controlsCol}>
                        {WEIGHT_NUDGE_ROWS.map((row) => (
                          <View key={row.join()} style={styles.pillRow}>
                            {row.map((delta) => (
                              <Pressable
                                key={delta}
                                accessibilityRole="button"
                                accessibilityLabel={`${delta > 0 ? "Add" : "Subtract"} ${Math.abs(delta)} ${displayWeightUnit}`}
                                hitSlop={4}
                                onPress={() => {
                                  const cur = parseFloat(
                                    String(set.loggedWeight).replace(
                                      /[^0-9.]/g,
                                      "",
                                    ),
                                  );
                                  const fallback = parseFloat(
                                    String(
                                      suggestedWeightPlaceholder ?? "",
                                    ).replace(/[^0-9.]/g, ""),
                                  );
                                  const base = Number.isFinite(cur)
                                    ? cur
                                    : Number.isFinite(fallback)
                                      ? fallback
                                      : 0;
                                  const nextVal = Math.max(
                                    0,
                                    Math.round((base + delta) * 100) / 100,
                                  );
                                  onWeightChange(
                                    sanitizeWeightInput(String(nextVal)),
                                  );
                                }}
                                style={styles.adjPill}
                              >
                                <Text
                                  style={styles.adjPillText}
                                  translate={false}
                                >
                                  {delta > 0 ? `+${delta}` : `${delta}`}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        ))}
                      </View>
                      <View style={styles.controlsCol}>
                        <View style={styles.pillRow}>
                          {[6, 8, 10, 12].map((rep) => {
                            const active =
                              String(set.loggedReps).trim() === String(rep);
                            return (
                              <Pressable
                                key={rep}
                                accessibilityRole="button"
                                accessibilityLabel={`${rep} reps`}
                                hitSlop={4}
                                onPress={() => onRepsChange(String(rep))}
                                style={[
                                  styles.adjPill,
                                  active && styles.adjPillActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.adjPillText,
                                    active && styles.adjPillTextActive,
                                  ]}
                                  translate={false}
                                >
                                  {rep}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                        <View style={styles.pillRow}>
                          {[-1, 1].map((delta) => (
                            <Pressable
                              key={delta}
                              accessibilityRole="button"
                              accessibilityLabel={`${delta > 0 ? "Add" : "Subtract"} ${Math.abs(delta)} rep`}
                              hitSlop={4}
                              onPress={() => {
                                const cur = parseInt(
                                  String(set.loggedReps).replace(/\D/g, ""),
                                  10,
                                );
                                const base = Number.isFinite(cur) ? cur : 0;
                                onRepsChange(
                                  String(Math.max(0, base + delta)),
                                );
                              }}
                              style={styles.adjPill}
                            >
                              <Text style={styles.adjPillText} translate={false}>
                                {delta > 0 ? `+${delta}` : `${delta}`}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    </View>
                    {/* Barbell plate visual — shows plates per side for straight-bar
                        lifts once the load reaches the bar weight (≥45 lb / 20 kg).
                        The plate-calculator button rides on the right of this row. */}
                    {plateLoad ? (
                      <View style={styles.plateVisual}>
                        <BarbellPlateVisual
                          platesPerSide={plateLoad.perSide}
                          unit={plateLoad.unit}
                          height={34}
                          width={124}
                        />
                        <Text
                          style={styles.plateCaption}
                          numberOfLines={2}
                          translate={false}
                        >
                          {plateLoad.perSideText} per side
                        </Text>
                        {!isTimed && onOpenPlateCalculator ? (
                          <PlateCalculatorFloatingButton
                            compact
                            embedded
                            isPro={isPro}
                            onPress={onOpenPlateCalculator}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                )}
                <View style={styles.inputsSpacer} />
                {/* Fallback slot — only when there's no barbell row to sit in
                    (dumbbell/machine lifts, or a load under the bar weight). */}
                {!isTimed && onOpenPlateCalculator && !plateLoad ? (
                  <View style={styles.plateCalcAnchor}>
                    <PlateCalculatorFloatingButton
                      compact
                      embedded
                      isPro={isPro}
                      onPress={onOpenPlateCalculator}
                    />
                  </View>
                ) : null}
                {formCueLines.length > 0 ? (
                  <FormCueRow
                    lines={formCueLines}
                    onPress={onOpenFormGuide}
                    onAskCoach={onAskCoach}
                  />
                ) : onAskCoach ? (
                  <AskCoachButton onPress={onAskCoach} />
                ) : null}
              </View>
            </GestureDetector>
          </ScrollView>

          {/* Bottom buttons — the previous-set chevron only exists on Set 2+, but
              its slot is reserved on every set so Log Set is the exact same size
              throughout the workout instead of resizing as you move between sets. */}
          <View style={styles.bottomRow}>
            {showBackButton ? (
              <Pressable
                onPress={handleBackPress}
                accessibilityRole="button"
                accessibilityLabel="Go to previous set"
                hitSlop={6}
                style={styles.backChevronBtn}
              >
                <Ionicons name="chevron-back" size={22} color={C.textPrimary} />
              </Pressable>
            ) : (
              <View style={styles.bottomSpacer} />
            )}
            <Pressable
              onPress={handleLogPress}
              disabled={!canCommit}
              style={[styles.logBtn, !canCommit && styles.logBtnDisabled]}
            >
              <Text style={[styles.logBtnText, !canCommit && styles.logBtnTextDisabled]}>
                LOG SET →
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

function getPersonalRecordText(
  lastLiftLabel?: string | null,
  personalRecordLabel?: string | null,
) {
  const pr = personalRecordLabel?.trim();
  if (!pr) return null;
  return normalizeLiftLabel(pr) === normalizeLiftLabel(lastLiftLabel)
    ? "PR"
    : `PR · ${pr}`;
}

function normalizeLiftLabel(label?: string | null) {
  return String(label ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*×\s*/g, "x")
    .replace(/\s+reps?\b/g, "")
    .trim();
}

function isNumericKeyboard(keyboardType: KeyboardTypeOptions) {
  return (
    keyboardType === "decimal-pad" ||
    keyboardType === "number-pad" ||
    keyboardType === "numeric"
  );
}

/** Allow European decimal commas so metric athletes can type e.g. `92,5`. */
function sanitizeWeightInput(raw: string): string {
  const normalized = raw.replace(/,/g, ".");
  const digits = normalized.replace(/[^0-9.]/g, "");
  const firstDot = digits.indexOf(".");
  if (firstDot === -1) {
    return digits;
  }
  return (
    digits.slice(0, firstDot + 1) +
    digits.slice(firstDot + 1).replace(/\./g, "")
  );
}

function BigInput({
  inputRef,
  keyboardType = "decimal-pad",
  label,
  unit,
  value,
  placeholder,
  previousText,
  onChangeText,
  flex,
  onAccessoryPress,
  accessoryAccessibilityLabel,
  accessoryIcon,
  accessoryDisabled = false,
  onUnitPress,
  onFocusChange,
}: {
  inputRef?: React.RefObject<TextInput | null>;
  keyboardType?: KeyboardTypeOptions;
  label: string;
  unit: string;
  value: string;
  placeholder: string;
  previousText?: string | null;
  onChangeText: (v: string) => void;
  flex?: number;
  onAccessoryPress?: () => void;
  accessoryAccessibilityLabel?: string;
  accessoryIcon?: keyof typeof Ionicons.glyphMap;
  accessoryDisabled?: boolean;
  onUnitPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
}) {
  const [focused, setFocused] = useState(false);
  // Keep a focused draft so parent session sync / select-all quirks cannot
  // blank the field mid-keystroke or when tapping keyboard Done.
  const [draft, setDraft] = useState(value);
  const focusedRef = useRef(false);
  const draftRef = useRef(value);
  const valueRef = useRef(value);
  valueRef.current = value;
  const fallbackInputRef = useRef<TextInput | null>(null);
  const resolvedInputRef = inputRef ?? fallbackInputRef;

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value);
      draftRef.current = value;
      return;
    }
    // While focused: adopt real external updates (unit convert, plate calc)
    // but ignore empty parent echoes that would blank typed digits.
    if (!String(value).trim() && String(draftRef.current).trim()) {
      return;
    }
    if (value !== draftRef.current) {
      setDraft(value);
      draftRef.current = value;
    }
  }, [value]);

  const focusInput = () => {
    resolvedInputRef.current?.focus();
  };
  const dismissInput = () => {
    resolvedInputRef.current?.blur();
    Keyboard.dismiss();
  };
  const useReturnKey = !isNumericKeyboard(keyboardType);
  const commitDraft = (next: string) => {
    draftRef.current = next;
    setDraft(next);
    onChangeText(next);
  };
  const setFocus = (next: boolean) => {
    focusedRef.current = next;
    setFocused(next);
    onFocusChange?.(next);
    if (!next && draftRef.current !== valueRef.current) {
      onChangeText(draftRef.current);
    }
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label.toLowerCase()} input`}
        onPress={focusInput}
        style={[
          styles.bigInput,
          focused && styles.bigInputFocused,
          flex != null ? { flex } : {},
        ]}
      >
        <View style={styles.bigInputLabelRow}>
          <Text style={styles.bigInputLabel} translate={false}>
            {label}
          </Text>
          {onAccessoryPress && accessoryIcon ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={accessoryAccessibilityLabel ?? label}
              disabled={accessoryDisabled}
              hitSlop={8}
              onPress={(event) => {
                event.stopPropagation();
                onAccessoryPress();
              }}
              style={({ pressed }) => [
                styles.bigInputAccessory,
                accessoryDisabled ? styles.bigInputAccessoryDisabled : null,
                pressed && !accessoryDisabled ? styles.bigInputAccessoryPressed : null,
              ]}
            >
              <Ionicons
                color={accessoryDisabled ? C.textMuted : C.primary}
                name={accessoryIcon}
                size={16}
              />
            </Pressable>
          ) : null}
        </View>
        <View style={styles.bigInputValueRow}>
          <TextInput
            ref={resolvedInputRef}
            style={styles.bigInputValue}
            value={draft}
            onChangeText={commitDraft}
            placeholder={placeholder}
            translatePlaceholder={false}
            placeholderTextColor={C.textMuted}
            keyboardType={keyboardType}
            {...(useReturnKey
              ? {
                  returnKeyType: "done" as const,
                  blurOnSubmit: true,
                  onSubmitEditing: dismissInput,
                }
              : Platform.OS === "ios"
                ? { inputAccessoryViewID: SET_INPUT_ACCESSORY_ID }
                : {})}
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            rejectResponderTermination
            // Draft buffer above absorbs the iOS select-all + controlled-value
            // race that used to blank digits on Done. Always select on focus so
            // editing "90" → type "100" replaces instead of becoming "10090".
            selectTextOnFocus
          />
          <View style={styles.bigInputUnitSlot}>
            {unit ? (
              onUnitPress ? (
                <GHPressable
                  accessibilityRole="button"
                  accessibilityLabel={`Switch to ${unit === "kg" ? "pounds" : "kilograms"}`}
                  hitSlop={8}
                  onPress={onUnitPress}
                  style={({ pressed }) => [
                    styles.bigInputUnitTap,
                    pressed ? styles.bigInputUnitTapPressed : null,
                  ]}
                >
                  <Text style={styles.bigInputUnitTappable} translate={false}>
                    {unit}
                  </Text>
                </GHPressable>
              ) : (
                <Text style={styles.bigInputUnit} translate={false}>
                  {unit}
                </Text>
              )
            ) : null}
          </View>
        </View>
        {previousText ? (
          <Text style={styles.bigInputPrevious} numberOfLines={1}>
            <Text style={styles.bigInputPreviousLabel} translate={false}>
              LAST{" "}
            </Text>
            {previousText}
          </Text>
        ) : null}
      </Pressable>
    </>
  );
}

function FormCueRow({
  lines,
  onPress,
  onAskCoach,
}: {
  lines: string[];
  onPress?: () => void;
  onAskCoach?: () => void;
}) {
  const cueText = lines.join(" · ");
  return (
    <View style={styles.formCueCard}>
      <GHPressable
        accessibilityLabel={`Form cue: ${cueText}`}
        accessibilityRole={onPress ? "button" : "text"}
        onPress={onPress}
        style={styles.formCueMain}
      >
        <View style={styles.formCueIconWrap}>
          <Ionicons color={C.primaryBright} name="bulb-outline" size={14} />
        </View>
        <View style={styles.formCueCopy}>
          <Text style={styles.formCueLabel}>Form cue</Text>
          {lines.map((line, index) => (
            <View key={`${index}-${line}`} style={styles.formCueLineRow}>
              <View style={styles.formCueDot} />
              <Text style={styles.formCueText}>{line}</Text>
            </View>
          ))}
        </View>
      </GHPressable>
      {onAskCoach ? (
        <GHPressable
          accessibilityRole="button"
          accessibilityLabel="Ask your coach"
          onPress={onAskCoach}
          style={styles.askCoachInline}
        >
          <Ionicons color={C.primaryBright} name="chatbubble-ellipses-outline" size={13} />
          <Text style={styles.askCoachInlineText}>Ask coach</Text>
        </GHPressable>
      ) : null}
    </View>
  );
}

function AskCoachButton({ onPress }: { onPress: () => void }) {
  return (
    <GHPressable
      accessibilityRole="button"
      accessibilityLabel="Ask your coach"
      onPress={onPress}
      style={styles.askCoachStandalone}
    >
      <Ionicons color={C.primaryBright} name="chatbubble-ellipses-outline" size={14} />
      <Text style={styles.askCoachInlineText}>Ask coach</Text>
    </GHPressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: CARD_BG,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.borderSoft,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 24 },
    shadowOpacity: 0.55,
    shadowRadius: 30,
    elevation: 10,
    overflow: "hidden",
  },
  cardBody: {
    flex: 1,
    minHeight: 0,
  },
  cardBodyContent: {
    // flexGrow (not flex) so the inner spacers still fill the card when the
    // content fits, but the whole thing scrolls once it doesn't.
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 4,
  },
  cardBackplate: {
    backgroundColor: "#14110f",
    shadowOpacity: 0.28,
    shadowRadius: 18,
    elevation: 1,
  },
  skipHint: {
    position: "absolute",
    top: 22,
    left: 22,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: C.error,
    backgroundColor: "rgba(255,90,76,0.08)",
    zIndex: 10,
  },
  skipHintText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.2,
    color: C.error,
  },
  logHint: {
    position: "absolute",
    top: 22,
    right: 22,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: C.success,
    backgroundColor: "rgba(49,196,141,0.08)",
    zIndex: 10,
  },
  logHintText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.2,
    color: C.success,
  },
  header: {
    gap: 6,
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrow: {
    flex: 1,
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.primary,
    textTransform: "uppercase",
  },
  exerciseName: {
    fontFamily: F.bold,
    fontSize: 24,
    lineHeight: 28,
    letterSpacing: -0.4,
    color: C.textPrimary,
    paddingRight: 4,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
  },
  headerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  editBtnDots: {
    fontSize: 14,
    color: C.textMuted,
    letterSpacing: 1,
  },
  setRow: {
    gap: 8,
    marginTop: 14,
  },
  setRowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  setPillRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  setPill: {
    alignSelf: "flex-start",
    backgroundColor: C.primary,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  setPillText: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.2,
    color: "#fff",
  },
  setStepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  stepBtnDisabled: {
    opacity: 0.4,
  },
  sideBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
  },
  sideBadgeLeft: {
    backgroundColor: "rgba(80, 160, 255, 0.16)",
    borderColor: "rgba(80, 160, 255, 0.5)",
  },
  sideBadgeRight: {
    backgroundColor: "rgba(255, 160, 80, 0.16)",
    borderColor: "rgba(255, 160, 80, 0.5)",
  },
  sideBadgeText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 0.6,
    color: C.textPrimary,
  },
  dots: {
    flexDirection: "row",
    gap: 5,
    alignItems: "center",
    flexWrap: "wrap",
  },
  dot: {
    height: 6,
    borderRadius: 999,
  },
  lastLiftRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.025)",
    borderWidth: 1,
    borderColor: C.borderSoft,
    marginTop: 12,
  },
  lastLiftLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  lastLiftCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  lastLiftLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1,
    color: C.textMuted,
  },
  lastLiftValue: {
    fontFamily: F.semiBold,
    fontSize: 15,
    color: C.textPrimary,
  },
  lastSessionLabel: {
    fontFamily: F.medium,
    fontSize: 11,
    color: C.textMuted,
  },
  personalRecordValue: {
    marginLeft: "auto",
    flexShrink: 0,
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1,
    color: C.primaryBright,
  },
  inputsArea: {
    flex: 1,
    minHeight: 0,
    marginTop: 14,
    gap: 8,
  },
  inputsSpacer: {
    flex: 1,
    minHeight: 4,
  },
  inputBlock: {
    gap: 6,
    marginTop: 4,
  },
  plateCalcAnchor: {
    alignSelf: "flex-start",
  },
  recommendedLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1,
    color: C.textMuted,
    textTransform: "uppercase",
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 16,
  },
  bigInput: {
    flex: 1,
    flexDirection: "column",
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 12,
    borderRadius: 16,
    backgroundColor: C.surface,
    borderWidth: 1.5,
    borderColor: C.borderSoft,
    minHeight: 80,
  },
  bigInputFocused: {
    backgroundColor: "rgba(255,111,34,0.06)",
    borderColor: C.primary,
  },
  inputAccessoryBar: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.12)",
    backgroundColor: "#2a241f",
  },
  inputAccessoryDone: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  inputAccessoryDoneText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: C.primary,
  },
  bigInputPrevious: {
    marginTop: 6,
    fontFamily: F.medium,
    fontSize: 11,
    color: C.textPrimary,
  },
  bigInputPreviousLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 0.8,
    color: C.textMuted,
  },
  bigInputLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.textMuted,
  },
  bigInputLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
    minHeight: 18,
  },
  bigInputAccessory: {
    width: 28,
    height: 28,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,111,34,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,111,34,0.28)",
  },
  bigInputAccessoryPressed: {
    opacity: 0.85,
  },
  bigInputAccessoryDisabled: {
    opacity: 0.45,
  },
  bigInputValueRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    minHeight: 40,
    gap: 4,
  },
  bigInputValue: {
    flex: 1,
    fontFamily: F.black,
    fontSize: 36,
    letterSpacing: -1,
    color: C.textPrimary,
    padding: 0,
    lineHeight: 40,
    minHeight: 40,
  },
  bigInputUnitSlot: {
    minWidth: 44,
    minHeight: 40,
    alignItems: "flex-end",
    justifyContent: "flex-end",
    paddingBottom: 4,
  },
  bigInputUnit: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
  },
  bigInputUnitTap: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: 40,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.45)",
    backgroundColor: "rgba(255, 111, 34, 0.14)",
  },
  bigInputUnitTapPressed: {
    opacity: 0.9,
    backgroundColor: "rgba(255, 111, 34, 0.24)",
  },
  bigInputUnitTappable: {
    fontFamily: F.bold,
    fontSize: 12,
    color: C.primaryBright,
    letterSpacing: 0.3,
  },
  notesCollapsedBtn: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: "rgba(255,255,255,0.025)",
  },
  notesCollapsedText: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
  },
  notesCard: {
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.025)",
    borderWidth: 1,
    borderColor: C.borderSoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  notesHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  notesLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 0.9,
    color: C.primary,
    textTransform: "uppercase",
  },
  notesInput: {
    minHeight: 44,
    maxHeight: 88,
    fontFamily: F.medium,
    fontSize: 14,
    lineHeight: 20,
    color: C.textPrimary,
    padding: 0,
    textAlignVertical: "top",
  },
  rirCard: {
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.025)",
    borderWidth: 1,
    borderColor: C.borderSoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  rirHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  rirCopy: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  rirLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 0.9,
    color: C.primary,
    textTransform: "uppercase",
  },
  rirInfoBtn: {
    padding: 2,
  },
  rirInput: {
    width: 54,
    height: 44,
    borderRadius: 12,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
    textAlign: "center",
    fontFamily: F.black,
    fontSize: 22,
    color: C.textPrimary,
    padding: 0,
  },
  rirPopoverBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  rirPopoverCard: {
    width: "100%",
    maxWidth: 320,
    backgroundColor: C.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 20,
    gap: 12,
  },
  rirPopoverHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rirPopoverTitle: {
    fontFamily: F.bold,
    fontSize: 17,
    letterSpacing: -0.2,
    color: C.primary,
  },
  rirPopoverBody: {
    fontFamily: F.regular,
    fontSize: 13,
    lineHeight: 19,
    color: C.textSecondary,
  },
  rirPopoverScale: {
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 17,
    color: C.textMuted,
  },
  formCueCard: {
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255, 130, 56, 0.28)",
    backgroundColor: "rgba(255, 111, 34, 0.08)",
  },
  formCueMain: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  askCoachInline: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingTop: 8,
    paddingHorizontal: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255, 130, 56, 0.28)",
    width: "100%",
  },
  askCoachStandalone: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255, 130, 56, 0.28)",
    backgroundColor: "rgba(255, 111, 34, 0.08)",
  },
  askCoachInlineText: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.2,
    color: C.primaryBright,
  },
  formCueIconWrap: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 111, 34, 0.14)",
    marginTop: 1,
  },
  formCueCopy: {
    flex: 1,
    gap: 4,
  },
  formCueLineRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  formCueDot: {
    width: 4,
    height: 4,
    borderRadius: 999,
    marginTop: 7,
    backgroundColor: C.primaryBright,
  },
  formCueLabel: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1,
    color: C.primaryBright,
    textTransform: "uppercase",
  },
  formCueText: {
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
    color: C.textPrimary,
  },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 0,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 32,
    backgroundColor: CARD_BG,
  },
  backChevronBtn: {
    width: 44,
    height: 56,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  bottomSpacer: {
    width: 44,
    flexShrink: 0,
  },
  logBtn: {
    flex: 1,
    height: 86,
    borderRadius: 20,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.4,
    shadowRadius: 14,
    elevation: 6,
  },
  logBtnDisabled: {
    backgroundColor: C.surfaceMuted,
    shadowOpacity: 0,
    elevation: 0,
  },
  logBtnText: {
    fontFamily: F.bold,
    fontSize: 23,
    letterSpacing: 0.5,
    color: "#fff",
  },
  controlsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
  },
  controlsCol: {
    flex: 1,
    gap: 6,
  },
  pillRow: {
    flexDirection: "row",
    gap: 7,
  },
  adjPill: {
    flex: 1,
    height: 54,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  adjPillActive: {
    borderColor: "rgba(255, 111, 34, 0.55)",
    backgroundColor: "rgba(255, 111, 34, 0.16)",
  },
  adjPillText: {
    fontFamily: F.bold,
    fontSize: 17,
    color: C.textPrimary,
  },
  adjPillTextActive: {
    color: C.primary,
  },
  plateVisual: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 12,
    gap: 10,
  },
  plateCaption: {
    flex: 1,
    fontFamily: F.bold,
    fontSize: 13,
    color: C.textPrimary,
    opacity: 0.6,
  },
  logBtnTextDisabled: {
    color: "#5b524b",
  },
});
