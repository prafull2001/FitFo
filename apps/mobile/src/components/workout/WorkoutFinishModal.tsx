import React from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  View,
  Pressable,
  StyleSheet,
  ScrollView,
} from "react-native";
import { Text } from "../LocalizedText";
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

interface WorkoutFinishModalProps {
  exercises: ActiveExercisePreview[];
  elapsed: number;
  onConfirm: (selfGrade: WorkoutSelfGrade | null) => void;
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
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const handleConfirm = () => {
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    onConfirm(selfGrade);
  };

  return (
    <FitFoModal visible transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={styles.modal}>
          <View style={styles.modalHeader}>
            <Text style={styles.eyebrow}>WORKOUT SUMMARY</Text>
            <Text style={styles.title}>Finish workout?</Text>
          </View>

          <View style={styles.statsGrid}>
            <StatCell label="Sets" value={String(progress.done)} />
            <StatCell label="Time" value={formatClock(elapsed)} />
            <StatCell
              label="Volume"
              value={roundedVolume > 0 ? roundedVolume.toLocaleString() : "-"}
              suffix={roundedVolume > 0 ? "lb" : undefined}
            />
          </View>

          <View style={styles.gradeBlock}>
            <Text style={styles.gradePrompt}>How good was this workout?</Text>
            <Text style={styles.gradeSubprompt}>Rank it yourself. S is elite, F is a rough one.</Text>
            <ScrollView
              horizontal
              bounces={false}
              contentContainerStyle={styles.gradeRow}
              showsHorizontalScrollIndicator={false}
            >
              {WORKOUT_SELF_GRADES.map((grade) => {
                const selected = selfGrade === grade;
                const meta = WORKOUT_SELF_GRADE_META[grade];
                return (
                  <Pressable
                    key={grade}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Grade ${grade}`}
                    onPress={() =>
                      setSelfGrade((prev) => (prev === grade ? null : grade))
                    }
                    style={[
                      styles.gradeChip,
                      selected ? { borderColor: meta.color, backgroundColor: `${meta.color}22` } : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.gradeChipText,
                        selected ? { color: meta.color } : null,
                      ]}
                    >
                      {grade}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            {selfGrade ? (
              <Text style={styles.gradeHint}>{WORKOUT_SELF_GRADE_META[selfGrade].hint}</Text>
            ) : (
              <Text style={styles.gradeHintOptional}>Optional, but helps you track quality over time.</Text>
            )}
          </View>

          {skippedCount > 0 ? (
            <View style={styles.skippedWarning}>
              <Text style={styles.skippedText}>
                {skippedCount} {skippedCount === 1 ? "set" : "sets"} skipped. That's okay.
              </Text>
            </View>
          ) : null}

          <Pressable
            disabled={isSubmitting}
            onPress={handleConfirm}
            style={[styles.confirmBtn, isSubmitting ? styles.confirmBtnDisabled : null]}
          >
            <Text style={styles.confirmBtnText}>
              {isSubmitting ? "Saving…" : "Save & finish"}
            </Text>
          </Pressable>
          {onAddExercise ? (
            <Pressable
              disabled={isSubmitting}
              onPress={onAddExercise}
              style={styles.addExerciseBtn}
            >
              <Text style={styles.addExerciseBtnText} translate={false}>
                Add another exercise
              </Text>
            </Pressable>
          ) : null}
          <Pressable onPress={onCancel} style={styles.cancelBtn}>
            <Text style={styles.cancelBtnText}>Keep going</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

function StatCell({
  label,
  value,
  suffix,
}: {
  label: string;
  value: string;
  suffix?: string;
}) {
  return (
    <View style={styles.statCell}>
      <Text style={styles.statValue}>
        {value}
        {suffix ? <Text style={styles.statSuffix}> {suffix}</Text> : null}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  modal: {
    width: "100%",
    maxWidth: 340,
    backgroundColor: C.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 22,
    gap: 14,
  },
  modalHeader: {
    alignItems: "center",
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: C.primary,
    marginBottom: 4,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 22,
    letterSpacing: -0.3,
    color: C.textPrimary,
  },
  statsGrid: {
    flexDirection: "row",
    paddingVertical: 14,
    paddingHorizontal: 4,
    backgroundColor: C.surfaceMuted,
    borderRadius: 16,
  },
  statCell: {
    flex: 1,
    alignItems: "center",
  },
  statValue: {
    fontFamily: F.black,
    fontSize: 20,
    letterSpacing: -0.5,
    color: C.textPrimary,
  },
  statSuffix: {
    fontFamily: F.medium,
    fontSize: 10,
    color: C.textMuted,
  },
  statLabel: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.2,
    color: C.textMuted,
    marginTop: 2,
  },
  gradeBlock: {
    gap: 10,
    paddingVertical: 16,
    paddingHorizontal: 14,
    backgroundColor: C.surfaceMuted,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  gradePrompt: {
    fontFamily: F.bold,
    fontSize: 13,
    letterSpacing: 0.2,
    color: C.textPrimary,
    textAlign: "center",
  },
  gradeSubprompt: {
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 17,
    color: C.textMuted,
    textAlign: "center",
  },
  gradeRow: {
    gap: 8,
    paddingVertical: 4,
    justifyContent: "center",
    flexGrow: 1,
  },
  gradeChip: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1.5,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  gradeChipText: {
    fontFamily: F.black,
    fontSize: 18,
    color: C.textPrimary,
  },
  gradeHint: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textSecondary,
    textAlign: "center",
  },
  gradeHintOptional: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
    textAlign: "center",
  },
  skippedWarning: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: C.errorSoft,
    borderWidth: 1,
    borderColor: "rgba(255,90,76,0.25)",
    alignItems: "center",
  },
  skippedText: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
    textAlign: "center",
  },
  confirmBtn: {
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: C.primary,
    alignItems: "center",
    marginTop: 4,
  },
  confirmBtnDisabled: {
    opacity: 0.65,
  },
  confirmBtnText: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: 0.2,
    color: "#fff",
  },
  addExerciseBtn: {
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: "center",
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  addExerciseBtnText: {
    fontFamily: F.bold,
    fontSize: 14,
    letterSpacing: 0.2,
    color: C.textPrimary,
  },
  cancelBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  cancelBtnText: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
  },
});
