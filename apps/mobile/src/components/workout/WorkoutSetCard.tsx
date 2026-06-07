import React, { useState, useEffect, useRef } from "react";
import {
  InputAccessoryView,
  Keyboard,
  Modal,
  Platform,
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  type KeyboardTypeOptions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { GestureDetector, Gesture } from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import type { ActiveExercisePreview, ActiveSetPreview } from "../../types";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";

const C = darkColors;
const SWIPE_THRESHOLD = 110;
const CARD_BG = "#1c1815";

interface WorkoutSetCardProps {
  exercise: ActiveExercisePreview;
  set: ActiveSetPreview;
  setIndexInExercise: number;
  exerciseIndex: number;
  isTopCard: boolean;
  offsetY: number;
  scale: number;
  zIndex: number;
  isFirstOfWorkout: boolean;
  onLog: () => void;
  onSkip: () => void;
  onBack: () => void;
  canGoBack: boolean;
  onWeightChange: (v: string) => void;
  onRepsChange: (v: string) => void;
  onRirChange: (v: string) => void;
  onNotesChange: (v: string) => void;
  onAddSet: () => void;
  onRemoveSet: () => void;
  onEditExercise: () => void;
  lastLiftLabel?: string | null;
  personalRecordLabel?: string | null;
  /**
   * Unit shown next to the weight input. Defaults to whatever the set was
   * already logged in (`set.weightUnit`), falling back to the athlete's
   * current onboarding preference.
   */
  weightUnit?: "lb" | "kg";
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
  isFirstOfWorkout,
  onLog,
  onSkip,
  onBack,
  canGoBack,
  onWeightChange,
  onRepsChange,
  onRirChange,
  onNotesChange,
  onAddSet,
  onRemoveSet,
  onEditExercise,
  lastLiftLabel,
  personalRecordLabel,
  weightUnit = "lb",
}: WorkoutSetCardProps) {
  const displayWeightUnit: "lb" | "kg" = set.weightUnit ?? weightUnit;
  const isTimed = set.targetDurationSec != null;
  const canCommit = isTimed
    ? Boolean(String(set.loggedReps).trim())
    : Boolean(String(set.loggedWeight).trim()) && Boolean(String(set.loggedReps).trim());

  const [hasDragged, setHasDragged] = useState(false);
  const holdTimeInputRef = useRef<TextInput | null>(null);
  const weightInputRef = useRef<TextInput | null>(null);
  const repsInputRef = useRef<TextInput | null>(null);
  // Once a note exists for this set (or the user explicitly opens the input),
  // keep the editor visible. Local state — there's no need to round-trip an
  // "expanded" flag through the persisted data model.
  const [noteEditorOpen, setNoteEditorOpen] = useState<boolean>(
    Boolean(set.notes && set.notes.length > 0),
  );
  useEffect(() => {
    if (set.notes && set.notes.length > 0) {
      setNoteEditorOpen(true);
    }
  }, [set.id, set.notes]);

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  const dismissKeyboard = () => {
    Keyboard.dismiss();
  };

  const canCommitSV = useSharedValue(canCommit);
  useEffect(() => {
    canCommitSV.value = canCommit;
  }, [canCommit]);

  const panGesture = Gesture.Pan()
    .enabled(isTopCard)
    .activeOffsetX([-8, 8])
    .onStart(() => {
      runOnJS(dismissKeyboard)();
      runOnJS(setHasDragged)(true);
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
  const prText = getPersonalRecordText(lastLiftLabel, personalRecordLabel);

  const handleBackPress = () => {
    if (!canGoBack) return;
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
        <View style={styles.card}>
          {/* SKIP hint (fades in on left swipe) */}
          <Animated.View style={[styles.skipHint, skipHintStyle]} pointerEvents="none">
            <Text style={styles.skipHintText}>SKIP</Text>
          </Animated.View>

          {/* LOG hint (fades in on right swipe) */}
          <Animated.View style={[styles.logHint, logHintStyle]} pointerEvents="none">
            <Text style={styles.logHintText}>LOG</Text>
          </Animated.View>

          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Text style={styles.eyebrow}>
                {exercise.blockName || "Exercise"} · {String(exerciseIndex + 1).padStart(2, "0")}
              </Text>
              <Text style={styles.exerciseName}>{exercise.name}</Text>
            </View>
            <Pressable onPress={onEditExercise} style={styles.editBtn} hitSlop={8}>
              <Text style={styles.editBtnDots}>•••</Text>
            </Pressable>
          </View>

          {/* Set pill + dots + +/− buttons */}
          <View style={styles.setRow}>
            <View style={styles.setPill}>
              <Text style={styles.setPillText}>
                SET {setIndexInExercise + 1} OF {totalSets}
              </Text>
            </View>
            <View style={styles.dots}>
              {exercise.sets.map((s, i) => {
                const isCurrent = i === setIndexInExercise;
                let dotColor: string = C.surfaceStrong;
                if (s.completed) dotColor = C.success;
                else if (s.skipped) dotColor = C.textMuted;
                else if (isCurrent) dotColor = C.primary;
                return (
                  <View
                    key={s.id}
                    style={[
                      styles.dot,
                      { width: isCurrent ? 18 : 6, backgroundColor: dotColor },
                    ]}
                  />
                );
              })}
            </View>
            <View style={styles.setCountBtns}>
              <Pressable
                onPress={onRemoveSet}
                disabled={totalSets <= 1}
                style={[styles.setCountBtn, totalSets <= 1 && styles.setCountBtnDisabled]}
                hitSlop={4}
              >
                <Text style={styles.setCountBtnText}>−</Text>
              </Pressable>
              <Pressable onPress={onAddSet} style={styles.setCountBtn} hitSlop={4}>
                <Text style={styles.setCountBtnText}>+</Text>
              </Pressable>
            </View>
          </View>

          {/* Last lift hint */}
          {lastLiftLabel || prText ? (
            <View style={styles.lastLiftRow}>
              {lastLiftLabel ? (
                <View style={styles.lastLiftLeft}>
                  <Text style={styles.lastLiftLabel}>LAST</Text>
                  <Text style={styles.lastLiftValue} numberOfLines={1}>
                    {lastLiftLabel}
                  </Text>
                </View>
              ) : null}
              {prText ? (
                <Text style={styles.personalRecordValue} numberOfLines={1}>
                  {prText}
                </Text>
              ) : null}
            </View>
          ) : null}

          {/* Inputs */}
          <View style={styles.inputsArea}>
            {isTimed ? (
              <BigInput
                inputRef={holdTimeInputRef}
                label="TIME"
                keyboardType="number-pad"
                unit="sec"
                value={set.loggedReps}
                placeholder={String(set.targetDurationSec ?? 60)}
                onChangeText={(v) => onRepsChange(v.replace(/\D/g, ""))}
              />
            ) : (
              <View style={styles.inputRow}>
                <BigInput
                  inputRef={weightInputRef}
                  label="WEIGHT"
                  unit={displayWeightUnit}
                  value={set.loggedWeight}
                  placeholder="0"
                  onChangeText={(v) => onWeightChange(v.replace(/[^0-9.]/g, ""))}
                  onSubmitEditing={() => repsInputRef.current?.focus()}
                  flex={1.2}
                />
                <View style={{ width: 8 }} />
                <BigInput
                  inputRef={repsInputRef}
                  label="REPS"
                  keyboardType="number-pad"
                  unit={set.targetReps ? `/ ${set.targetReps}` : ""}
                  value={set.loggedReps}
                  placeholder={set.targetReps ? String(set.targetReps) : "0"}
                  onChangeText={(v) => onRepsChange(v.replace(/\D/g, ""))}
                  flex={1}
                />
              </View>
            )}
            <RirInput
              value={set.rir ?? ""}
              onChangeText={(v) => onRirChange(v.replace(/\D/g, "").slice(0, 2))}
            />
            <NoteRow
              value={set.notes ?? ""}
              isOpen={noteEditorOpen}
              onOpen={() => setNoteEditorOpen(true)}
              onChange={onNotesChange}
              onClose={() => {
                if (!set.notes || set.notes.length === 0) {
                  setNoteEditorOpen(false);
                }
              }}
            />
            {isFirstOfWorkout && isTopCard && !hasDragged ? <SwipeHint /> : null}
          </View>

          {/* Bottom buttons */}
          <View style={styles.bottomRow}>
            <Pressable
              onPress={handleBackPress}
              disabled={!canGoBack}
              style={[styles.backBtn, !canGoBack && styles.backBtnDisabled]}
            >
              <Text style={[styles.backBtnText, !canGoBack && styles.backBtnTextDisabled]}>
                ← Back
              </Text>
            </Pressable>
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
        </View>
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

function BigInput({
  inputRef,
  keyboardType = "decimal-pad",
  label,
  unit,
  value,
  placeholder,
  onChangeText,
  onSubmitEditing,
  flex,
}: {
  inputRef?: React.RefObject<TextInput | null>;
  keyboardType?: KeyboardTypeOptions;
  label: string;
  unit: string;
  value: string;
  placeholder: string;
  onChangeText: (v: string) => void;
  onSubmitEditing?: () => void;
  flex?: number;
}) {
  const [focused, setFocused] = useState(false);
  const fallbackInputRef = useRef<TextInput | null>(null);
  const resolvedInputRef = inputRef ?? fallbackInputRef;
  const inputAccessoryViewID = useRef(
    `workout-set-input-${Math.random().toString(36).slice(2)}`,
  ).current;
  const accessoryActionLabel = onSubmitEditing ? "Next" : "Done";
  const returnKeyType = onSubmitEditing ? "next" : "done";
  const focusInput = () => {
    resolvedInputRef.current?.focus();
  };
  const submitInput = () => {
    if (onSubmitEditing) {
      onSubmitEditing();
      return;
    }
    resolvedInputRef.current?.blur();
    Keyboard.dismiss();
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
        <Text style={styles.bigInputLabel}>{label}</Text>
        <View style={styles.bigInputValueRow}>
          <TextInput
            ref={resolvedInputRef}
            style={styles.bigInputValue}
            value={value}
            onChangeText={onChangeText}
            placeholder={placeholder}
            placeholderTextColor={C.textMuted}
            keyboardType={keyboardType}
            returnKeyType={returnKeyType}
            blurOnSubmit={!onSubmitEditing}
            onSubmitEditing={submitInput}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            rejectResponderTermination={false}
            selectTextOnFocus
            inputAccessoryViewID={
              Platform.OS === "ios" ? inputAccessoryViewID : undefined
            }
          />
          {unit ? <Text style={styles.bigInputUnit}>{unit}</Text> : null}
        </View>
      </Pressable>
      {Platform.OS === "ios" ? (
        <InputAccessoryView nativeID={inputAccessoryViewID}>
          <View style={styles.keyboardAccessory}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={accessoryActionLabel}
              hitSlop={8}
              onPress={submitInput}
              style={styles.keyboardAccessoryButton}
            >
              <Text style={styles.keyboardAccessoryButtonText}>
                {accessoryActionLabel}
              </Text>
            </Pressable>
          </View>
        </InputAccessoryView>
      ) : null}
    </>
  );
}

function RirInput({
  value,
  onChangeText,
}: {
  value: string;
  onChangeText: (v: string) => void;
}) {
  const inputRef = useRef<TextInput | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const inputAccessoryViewID = useRef(
    `workout-rir-input-${Math.random().toString(36).slice(2)}`,
  ).current;
  const dismiss = () => {
    inputRef.current?.blur();
    Keyboard.dismiss();
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Reps In Reserve input"
        onPress={() => inputRef.current?.focus()}
        style={styles.rirCard}
      >
        <View style={styles.rirHeader}>
          <View style={styles.rirCopy}>
            <Text style={styles.rirLabel}>Reps In Reserve (RIR)</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="What is Reps In Reserve?"
              hitSlop={10}
              onPress={() => setInfoOpen(true)}
              style={styles.rirInfoBtn}
            >
              <Ionicons
                name="information-circle-outline"
                size={18}
                color={C.primary}
              />
            </Pressable>
          </View>
          <TextInput
            ref={inputRef}
            value={value}
            onChangeText={onChangeText}
            placeholder="--"
            placeholderTextColor={C.textMuted}
            keyboardType="number-pad"
            returnKeyType="done"
            blurOnSubmit
            onSubmitEditing={dismiss}
            selectTextOnFocus
            inputAccessoryViewID={
              Platform.OS === "ios" ? inputAccessoryViewID : undefined
            }
            style={styles.rirInput}
          />
        </View>
      </Pressable>
      <Modal
        visible={infoOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setInfoOpen(false)}
      >
        <Pressable
          style={styles.rirPopoverBackdrop}
          onPress={() => setInfoOpen(false)}
        >
          <Pressable style={styles.rirPopoverCard}>
            <View style={styles.rirPopoverHeader}>
              <Text style={styles.rirPopoverTitle}>Reps in Reserve</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={10}
                onPress={() => setInfoOpen(false)}
              >
                <Ionicons name="close" size={20} color={C.textMuted} />
              </Pressable>
            </View>
            <Text style={styles.rirPopoverBody}>
              How many reps could you have completed before failure? Adding RIR
              makes recovery predictions significantly more accurate.
            </Text>
            <Text style={styles.rirPopoverScale}>
              0 = failure, 1 = one rep left, 2 = two reps left, 3 = three reps
              left, 4+ = plenty left.
            </Text>
          </Pressable>
        </Pressable>
      </Modal>
      {Platform.OS === "ios" ? (
        <InputAccessoryView nativeID={inputAccessoryViewID}>
          <View style={styles.keyboardAccessory}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Done"
              hitSlop={8}
              onPress={dismiss}
              style={styles.keyboardAccessoryButton}
            >
              <Text style={styles.keyboardAccessoryButtonText}>Done</Text>
            </Pressable>
          </View>
        </InputAccessoryView>
      ) : null}
    </>
  );
}

function NoteRow({
  value,
  isOpen,
  onOpen,
  onChange,
  onClose,
}: {
  value: string;
  isOpen: boolean;
  onOpen: () => void;
  onChange: (v: string) => void;
  onClose: () => void;
}) {
  if (!isOpen) {
    return (
      <Pressable
        onPress={onOpen}
        style={styles.noteAddBtn}
        accessibilityRole="button"
        accessibilityLabel="Add a note for this set"
      >
        <Text style={styles.noteAddBtnIcon}>＋</Text>
        <Text style={styles.noteAddBtnText}>Add note</Text>
      </Pressable>
    );
  }

  return (
    <View style={styles.noteEditor}>
      <Text style={styles.noteEditorLabel}>NOTE</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        onBlur={onClose}
        placeholder="How did the set feel? RPE, form cues, drop sets…"
        placeholderTextColor={C.textMuted}
        multiline
        style={styles.noteEditorInput}
        returnKeyType="default"
      />
    </View>
  );
}

function SwipeHint() {
  return (
    <View style={styles.swipeHint}>
      <Text style={[styles.swipeHintPart, { color: C.textMuted }]}>← SKIP</Text>
      <Text style={[styles.swipeHintPart, { color: C.primaryBright }]}>SWIPE</Text>
      <Text style={[styles.swipeHintPart, { color: C.success }]}>LOG →</Text>
    </View>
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
    padding: 18,
    paddingBottom: 14,
    overflow: "hidden",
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
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 4,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.5,
    color: C.primary,
    textTransform: "uppercase",
    marginBottom: 4,
  },
  exerciseName: {
    fontFamily: F.bold,
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.5,
    color: C.textPrimary,
  },
  editBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  editBtnDots: {
    fontSize: 14,
    color: C.textMuted,
    letterSpacing: 1,
  },
  setRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 12,
  },
  setPill: {
    backgroundColor: C.primary,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  setPillText: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.2,
    color: "#fff",
  },
  dots: {
    flexDirection: "row",
    gap: 5,
    alignItems: "center",
    flex: 1,
  },
  dot: {
    height: 6,
    borderRadius: 999,
  },
  setCountBtns: {
    flexDirection: "row",
    gap: 4,
    marginLeft: "auto",
  },
  setCountBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  setCountBtnDisabled: {
    opacity: 0.35,
  },
  setCountBtnText: {
    fontSize: 16,
    fontFamily: F.bold,
    color: C.textPrimary,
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
  lastLiftLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1,
    color: C.textMuted,
  },
  lastLiftValue: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textPrimary,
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
    justifyContent: "center",
    marginTop: 12,
    gap: 12,
  },
  inputRow: {
    flexDirection: "row",
  },
  bigInput: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
    borderRadius: 18,
    backgroundColor: C.surface,
    borderWidth: 1.5,
    borderColor: C.borderSoft,
  },
  bigInputFocused: {
    backgroundColor: "rgba(255,111,34,0.06)",
    borderColor: C.primary,
  },
  bigInputLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.textMuted,
    marginBottom: 4,
  },
  bigInputValueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  bigInputValue: {
    flex: 1,
    fontFamily: F.black,
    fontSize: 40,
    letterSpacing: -1.2,
    color: C.textPrimary,
    padding: 0,
    lineHeight: 48,
  },
  bigInputUnit: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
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
  keyboardAccessory: {
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 6,
    backgroundColor: "#14110f",
    borderTopWidth: 1,
    borderTopColor: C.borderSoft,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  keyboardAccessoryButton: {
    minWidth: 72,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  keyboardAccessoryButtonText: {
    fontFamily: F.bold,
    fontSize: 14,
    color: "#fff",
  },
  swipeHint: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: "rgba(255,111,34,0.06)",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "rgba(255,111,34,0.35)",
    marginTop: 4,
  },
  noteAddBtn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: "rgba(255,255,255,0.025)",
  },
  noteAddBtnIcon: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.primary,
    lineHeight: 14,
  },
  noteAddBtnText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 0.6,
    color: C.textMuted,
  },
  noteEditor: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    borderRadius: 12,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  noteEditorLabel: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.4,
    color: C.textMuted,
    marginBottom: 4,
  },
  noteEditorInput: {
    fontFamily: F.regular,
    fontSize: 13,
    lineHeight: 18,
    color: C.textPrimary,
    minHeight: 36,
    padding: 0,
    textAlignVertical: "top",
  },
  swipeHintPart: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1,
  },
  bottomRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 14,
  },
  backBtn: {
    paddingHorizontal: 16,
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  backBtnDisabled: {
    opacity: 0.35,
  },
  backBtnText: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textPrimary,
  },
  backBtnTextDisabled: {
    color: C.textMuted,
  },
  logBtn: {
    flex: 1,
    height: 50,
    borderRadius: 14,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.32,
    shadowRadius: 11,
    elevation: 4,
  },
  logBtnDisabled: {
    backgroundColor: C.surfaceMuted,
    shadowOpacity: 0,
    elevation: 0,
  },
  logBtnText: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: 0.3,
    color: "#fff",
  },
  logBtnTextDisabled: {
    color: "#5b524b",
  },
});
