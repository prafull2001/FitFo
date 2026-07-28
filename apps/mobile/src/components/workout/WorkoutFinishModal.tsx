import React, { useCallback, useRef } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text, TextInput } from "../LocalizedText";
import type { ActiveExercisePreview } from "../../types";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import {
  WORKOUT_SELF_GRADES,
  WORKOUT_SELF_GRADE_META,
  type WorkoutSelfGrade,
} from "../../lib/workoutGrades";
import { countProgress, computeVolume, formatClock } from "./workoutUtils";

const C = darkColors;

/** Left = rough (F), right = elite (S). */
const GRADE_SLIDER_ORDER = [...WORKOUT_SELF_GRADES].reverse() as WorkoutSelfGrade[];

interface WorkoutFinishModalProps {
  exercises: ActiveExercisePreview[];
  elapsed: number;
  onConfirm: (
    selfGrade: WorkoutSelfGrade | null,
    notes?: string | null,
  ) => void;
  onCancel: () => void;
  /**
   * Add another movement instead of finishing. When provided, surfaces an
   * "Add another exercise" action so users aren't forced to finish and start a
   * new workout just to log one more lift.
   */
  onAddExercise?: () => void;
}

export default function WorkoutFinishModal({
  exercises,
  elapsed,
  onConfirm,
  onCancel,
  onAddExercise,
}: WorkoutFinishModalProps) {
  const progress = countProgress(exercises);
  const totalVolume = computeVolume(exercises);
  const roundedVolume = Math.round(totalVolume);
  const skippedCount = exercises.reduce(
    (n, ex) => n + ex.sets.filter((s) => s.skipped).length,
    0,
  );
  const [selfGrade, setSelfGrade] = React.useState<WorkoutSelfGrade | null>(null);
  const [notes, setNotes] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const volumeLabel =
    roundedVolume > 0 ? `${roundedVolume.toLocaleString()} lb` : "—";
  const gradeColor = selfGrade
    ? WORKOUT_SELF_GRADE_META[selfGrade].color
    : C.textMuted;

  const handleConfirm = () => {
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    const trimmed = notes.trim();
    onConfirm(selfGrade, trimmed.length > 0 ? trimmed : null);
  };

  return (
    <FitFoModal visible transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={styles.backdrop} onPress={onCancel}>
          {/* Tapping the card (outside the notes field) dismisses the keyboard so
              the Save button is always reachable — the field no longer traps it. */}
          <Pressable style={styles.modal} onPress={() => Keyboard.dismiss()}>
            <ScrollView
              contentContainerStyle={styles.modalContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              bounces={false}
            >
              <Text style={styles.title}>Finish workout?</Text>

              <View style={styles.statsRow}>
            <Text style={styles.statText}>
              <Text style={styles.statValue}>{progress.done}</Text>
              <Text style={styles.statUnit}> sets</Text>
            </Text>
            <Text style={styles.statDot}>·</Text>
            <Text style={styles.statText}>
              <Text style={styles.statValue}>{formatClock(elapsed)}</Text>
            </Text>
            <Text style={styles.statDot}>·</Text>
            <Text style={styles.statText}>
              <Text style={styles.statValue}>{volumeLabel}</Text>
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.gradeBlock}>
            <View style={styles.gradeTopRow}>
              <Text style={styles.gradePrompt}>How was it?</Text>
              <Text style={[styles.gradeLetter, { color: gradeColor }]}>
                {selfGrade ?? "—"}
              </Text>
            </View>
            <GradeSlider value={selfGrade} onChange={setSelfGrade} />
            <Text style={styles.gradeHint}>
              {selfGrade
                ? WORKOUT_SELF_GRADE_META[selfGrade].hint
                : "Optional"}
            </Text>
          </View>

          {skippedCount > 0 ? (
            <Text style={styles.skippedText}>
              {skippedCount} {skippedCount === 1 ? "set" : "sets"} skipped
            </Text>
          ) : null}

          <View style={styles.notesBlock}>
            <Text style={styles.notesLabel}>Notes</Text>
            <TextInput
              multiline
              value={notes}
              onChangeText={setNotes}
              placeholder="Different gym, equipment change…"
              placeholderTextColor="rgba(255,255,255,0.28)"
              style={styles.notesInput}
              editable={!isSubmitting}
              maxLength={5000}
            />
          </View>

          <Pressable
            disabled={isSubmitting}
            onPress={handleConfirm}
            style={({ pressed }) => [
              styles.confirmBtn,
              isSubmitting ? styles.confirmBtnDisabled : null,
              pressed && !isSubmitting ? styles.pressed : null,
            ]}
          >
            <Text style={styles.confirmBtnText}>
              {isSubmitting ? "Saving…" : "Save & finish"}
            </Text>
          </Pressable>

          <View style={styles.secondaryActions}>
            {onAddExercise ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add exercise"
                disabled={isSubmitting}
                onPress={onAddExercise}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  pressed && !isSubmitting ? styles.secondaryBtnPressed : null,
                  isSubmitting ? styles.confirmBtnDisabled : null,
                ]}
              >
                <Ionicons color={C.textPrimary} name="add" size={16} />
                <Text style={styles.secondaryBtnText}>Add exercise</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Keep going"
              onPress={onCancel}
              style={({ pressed }) => [
                styles.secondaryBtn,
                styles.secondaryBtnMuted,
                pressed ? styles.secondaryBtnPressed : null,
              ]}
            >
              <Ionicons color={C.textMuted} name="play-outline" size={15} />
              <Text style={styles.secondaryBtnTextMuted}>Keep going</Text>
            </Pressable>
          </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </FitFoModal>
  );
}

function GradeSlider({
  value,
  onChange,
}: {
  value: WorkoutSelfGrade | null;
  onChange: (grade: WorkoutSelfGrade | null) => void;
}) {
  const trackWidthRef = useRef(0);
  const index = value == null ? -1 : GRADE_SLIDER_ORDER.indexOf(value);
  const color =
    value != null ? WORKOUT_SELF_GRADE_META[value].color : "rgba(255,255,255,0.35)";

  const gradeFromX = useCallback(
    (x: number) => {
      const width = trackWidthRef.current;
      if (width <= 0) return;
      const t = Math.max(0, Math.min(1, x / width));
      const nextIndex = Math.round(t * (GRADE_SLIDER_ORDER.length - 1));
      onChange(GRADE_SLIDER_ORDER[nextIndex] ?? null);
    },
    [onChange],
  );

  const onLayout = (event: LayoutChangeEvent) => {
    trackWidthRef.current = event.nativeEvent.layout.width;
  };

  const onTouch = (event: GestureResponderEvent) => {
    gradeFromX(event.nativeEvent.locationX);
  };

  const thumbLeft =
    index < 0
      ? "50%"
      : `${(index / (GRADE_SLIDER_ORDER.length - 1)) * 100}%`;

  return (
    <View style={styles.sliderWrap}>
      <Text style={styles.sliderEndLabel}>F</Text>
      <View
        accessibilityLabel="Workout grade slider"
        accessibilityRole="adjustable"
        accessibilityValue={
          value ? { text: `Grade ${value}` } : { text: "No grade selected" }
        }
        onLayout={onLayout}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={onTouch}
        onResponderMove={onTouch}
        style={styles.sliderTrackHit}
      >
        <View style={styles.sliderTrack}>
          {index >= 0 ? (
            <View
              style={[
                styles.sliderFill,
                {
                  width: `${(index / (GRADE_SLIDER_ORDER.length - 1)) * 100}%`,
                  backgroundColor: color,
                },
              ]}
            />
          ) : null}
          <View
            pointerEvents="none"
            style={[
              styles.sliderThumb,
              {
                left: thumbLeft,
                backgroundColor: color,
                opacity: index >= 0 ? 1 : 0.4,
              },
            ]}
          />
        </View>
      </View>
      <Text style={styles.sliderEndLabel}>S</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
  },
  modal: {
    width: "100%",
    maxWidth: 320,
    // Cap the card so, when the keyboard is up, the notes field + Save button
    // stay on screen and the card scrolls instead of clipping the button.
    maxHeight: "100%",
    backgroundColor: "#111111",
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  modalContent: {
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 22,
    gap: 18,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 26,
    letterSpacing: -0.7,
    color: C.textPrimary,
    textAlign: "center",
  },
  statsRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    gap: 8,
  },
  statText: {
    color: C.textPrimary,
  },
  statValue: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: -0.2,
    color: C.textPrimary,
  },
  statUnit: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
  },
  statDot: {
    fontFamily: F.medium,
    fontSize: 13,
    color: "rgba(255,255,255,0.22)",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  gradeBlock: {
    gap: 12,
  },
  gradeTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  gradePrompt: {
    fontFamily: F.medium,
    fontSize: 14,
    color: C.textSecondary,
  },
  gradeLetter: {
    fontFamily: F.black,
    fontSize: 28,
    letterSpacing: -0.6,
    minWidth: 32,
    textAlign: "right",
  },
  sliderWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  sliderEndLabel: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 0.4,
    color: "rgba(255,255,255,0.28)",
    width: 12,
    textAlign: "center",
  },
  sliderTrackHit: {
    flex: 1,
    paddingVertical: 14,
  },
  sliderTrack: {
    height: 2,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.1)",
    justifyContent: "center",
  },
  sliderFill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
    opacity: 0.85,
  },
  sliderThumb: {
    position: "absolute",
    width: 16,
    height: 16,
    borderRadius: 999,
    marginLeft: -8,
    borderWidth: 2.5,
    borderColor: "#111111",
  },
  gradeHint: {
    fontFamily: F.regular,
    fontSize: 12,
    color: "rgba(255,255,255,0.35)",
    textAlign: "center",
  },
  skippedText: {
    fontFamily: F.regular,
    fontSize: 12,
    color: "rgba(255,255,255,0.35)",
    textAlign: "center",
    marginTop: -4,
  },
  notesBlock: {
    gap: 8,
  },
  notesLabel: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textSecondary,
  },
  notesInput: {
    minHeight: 64,
    maxHeight: 110,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.1)",
    backgroundColor: "rgba(255,255,255,0.04)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: F.medium,
    fontSize: 14,
    lineHeight: 20,
    color: C.textPrimary,
    textAlignVertical: "top",
  },
  confirmBtn: {
    paddingVertical: 15,
    borderRadius: 999,
    backgroundColor: C.primary,
    alignItems: "center",
    marginTop: 2,
  },
  confirmBtnDisabled: {
    opacity: 0.6,
  },
  confirmBtnText: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: 0.1,
    color: "#fff",
  },
  secondaryActions: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 8,
    paddingTop: 2,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 14,
    paddingHorizontal: 12,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  secondaryBtnMuted: {
    backgroundColor: "transparent",
    borderColor: "rgba(255,255,255,0.1)",
  },
  secondaryBtnPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.985 }],
  },
  secondaryBtnText: {
    fontFamily: F.bold,
    fontSize: 13,
    letterSpacing: -0.1,
    color: C.textPrimary,
  },
  secondaryBtnTextMuted: {
    fontFamily: F.bold,
    fontSize: 13,
    letterSpacing: -0.1,
    color: C.textMuted,
  },
  pressed: {
    opacity: 0.72,
  },
});
