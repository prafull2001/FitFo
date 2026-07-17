import { useEffect, useMemo, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import { F } from "../../lib/fonts";
import {
  buildWarmUpSets,
  DEFAULT_WARMUP_FORMULA,
  insertWarmUpSetsIntoExercise,
  parseTargetWeight,
  suggestTargetWeightFromExercise,
  warmUpSetsToActiveSets,
  type WarmUpFormulaStep,
  type WeightUnit,
} from "../../lib/warmUpCalculator";
import {
  getWarmUpFormula,
  resetWarmUpFormula,
  saveWarmUpFormula,
} from "../../lib/warmUpCalculatorPrefs";
import { darkColors } from "../../theme";
import type { ActiveExercisePreview } from "../../types";

const C = darkColors;

interface WarmUpCalculatorSheetProps {
  visible: boolean;
  exercise: ActiveExercisePreview | null;
  weightUnit: WeightUnit;
  isPro: boolean;
  userId?: string | null;
  onClose: () => void;
  onInsert: (exercise: ActiveExercisePreview) => void;
  onPromptUpgrade: () => void;
}

export function WarmUpCalculatorSheet({
  visible,
  exercise,
  weightUnit,
  isPro,
  userId = null,
  onClose,
  onInsert,
  onPromptUpgrade,
}: WarmUpCalculatorSheetProps) {
  const insets = useScreenInsets();
  const [targetWeightText, setTargetWeightText] = useState("");
  const [formula, setFormula] = useState<WarmUpFormulaStep[]>([...DEFAULT_WARMUP_FORMULA]);
  const [showFormulaEditor, setShowFormulaEditor] = useState(false);

  useEffect(() => {
    if (!visible || !exercise) {
      return;
    }

    const suggested = suggestTargetWeightFromExercise(exercise, weightUnit);
    setTargetWeightText(suggested != null ? String(suggested) : "");
    setShowFormulaEditor(false);

    void getWarmUpFormula(userId).then((saved) => {
      setFormula(saved);
    });
  }, [exercise, userId, visible, weightUnit]);

  const targetWeight = parseTargetWeight(targetWeightText);
  const warmUpPreview = useMemo(() => {
    if (!exercise || targetWeight == null) {
      return [];
    }
    return buildWarmUpSets({
      targetWeight,
      unit: weightUnit,
      exerciseName: exercise.name,
      formula,
    });
  }, [exercise, formula, targetWeight, weightUnit]);

  if (!visible || !exercise) {
    return null;
  }

  const handleInsert = () => {
    if (!isPro) {
      onPromptUpgrade();
      return;
    }
    if (targetWeight == null || warmUpPreview.length === 0) {
      return;
    }

    const warmUpSets = warmUpSetsToActiveSets(warmUpPreview, exercise.id);
    onInsert(insertWarmUpSetsIntoExercise(exercise, warmUpSets));
    onClose();
  };

  const updateFormulaStep = (
    stepId: string,
    patch: Partial<Pick<WarmUpFormulaStep, "percent" | "reps">>,
  ) => {
    setFormula((current) =>
      current.map((step) => (step.id === stepId ? { ...step, ...patch } : step)),
    );
  };

  const addFormulaStep = () => {
    setFormula((current) => [
      ...current,
      {
        id: `wu-${Date.now()}`,
        percent: 50,
        reps: 5,
      },
    ]);
  };

  const removeFormulaStep = (stepId: string) => {
    setFormula((current) => {
      const next = current.filter((step) => step.id !== stepId);
      return next.length > 0 ? next : [...DEFAULT_WARMUP_FORMULA];
    });
  };

  const persistFormula = async () => {
    await saveWarmUpFormula(formula, userId);
    setShowFormulaEditor(false);
  };

  const handleResetFormula = async () => {
    setFormula([...DEFAULT_WARMUP_FORMULA]);
    await resetWarmUpFormula(userId);
  };

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.backdrop}>
        <Pressable
          onPress={(event) => event.stopPropagation()}
          style={[
            styles.sheet,
            Platform.OS === "android" ? { paddingBottom: 24 + insets.bottom } : null,
          ]}
        >
          <View style={styles.handle} />

          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>WARM-UP CALCULATOR</Text>
              <Text numberOfLines={2} style={styles.title}>
                {exercise.name}
              </Text>
            </View>
            <Pressable accessibilityLabel="Close warm-up calculator" hitSlop={8} onPress={onClose}>
              <Ionicons color={C.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <ScrollView bounces={false} contentContainerStyle={styles.content}>
            <View style={styles.targetBlock}>
              <Text style={styles.label}>Target working weight</Text>
              <View style={styles.targetInputRow}>
                <TextInput
                  keyboardType="decimal-pad"
                  onChangeText={setTargetWeightText}
                  placeholder="0"
                  placeholderTextColor={C.textMuted}
                  style={styles.targetInput}
                  value={targetWeightText}
                />
                <Text style={styles.unitLabel}>{weightUnit}</Text>
              </View>
              <Text style={styles.hint}>
                We&apos;ll build percentage-based warm-up sets from this working weight.
              </Text>
            </View>

            <View style={styles.previewBlock}>
              <Text style={styles.label}>Warm-up sets</Text>
              {warmUpPreview.length > 0 ? (
                warmUpPreview.map((set) => (
                  <View key={set.id} style={styles.previewRow}>
                    <Text style={styles.previewLabel}>{set.label}</Text>
                    <Text style={styles.previewValue}>
                      {set.weightText} {set.unit} × {set.reps}
                    </Text>
                    {set.percent > 0 ? (
                      <Text style={styles.previewMeta}>{set.percent}%</Text>
                    ) : (
                      <Text style={styles.previewMeta}>Bar</Text>
                    )}
                  </View>
                ))
              ) : (
                <Text style={styles.emptyPreview}>Enter a target weight to preview warm-ups.</Text>
              )}
            </View>

            {isPro ? (
              <View style={styles.formulaBlock}>
                <Pressable
                  onPress={() => setShowFormulaEditor((current) => !current)}
                  style={styles.formulaToggle}
                >
                  <Text style={styles.formulaToggleText}>
                    {showFormulaEditor ? "Hide formula" : "Customize formula"}
                  </Text>
                  <Ionicons
                    color={C.textMuted}
                    name={showFormulaEditor ? "chevron-up" : "chevron-down"}
                    size={16}
                  />
                </Pressable>

                {showFormulaEditor ? (
                  <View style={styles.formulaEditor}>
                    {formula.map((step) => (
                      <View key={step.id} style={styles.formulaRow}>
                        <View style={styles.formulaField}>
                          <Text style={styles.formulaFieldLabel}>%</Text>
                          <TextInput
                            editable={!step.useBar}
                            keyboardType="number-pad"
                            onChangeText={(value) =>
                              updateFormulaStep(step.id, {
                                percent: Number.parseInt(value || "0", 10) || 0,
                              })
                            }
                            style={styles.formulaInput}
                            value={step.useBar ? "Bar" : String(step.percent)}
                          />
                        </View>
                        <View style={styles.formulaField}>
                          <Text style={styles.formulaFieldLabel}>Reps</Text>
                          <TextInput
                            keyboardType="number-pad"
                            onChangeText={(value) =>
                              updateFormulaStep(step.id, {
                                reps: Number.parseInt(value || "0", 10) || 0,
                              })
                            }
                            style={styles.formulaInput}
                            value={String(step.reps)}
                          />
                        </View>
                        <Pressable
                          accessibilityLabel="Remove warm-up step"
                          disabled={formula.length <= 1}
                          onPress={() => removeFormulaStep(step.id)}
                          style={styles.formulaRemove}
                        >
                          <Ionicons color={C.textMuted} name="remove-circle-outline" size={20} />
                        </Pressable>
                      </View>
                    ))}

                    <View style={styles.formulaActions}>
                      <Pressable onPress={addFormulaStep} style={styles.formulaActionBtn}>
                        <Text style={styles.formulaActionText}>Add set</Text>
                      </Pressable>
                      <Pressable onPress={() => void handleResetFormula()} style={styles.formulaActionBtn}>
                        <Text style={styles.formulaActionText}>Reset default</Text>
                      </Pressable>
                      <Pressable onPress={() => void persistFormula()} style={styles.formulaSaveBtn}>
                        <Text style={styles.formulaSaveText}>Save formula</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            ) : (
              <Pressable onPress={onPromptUpgrade} style={styles.proTeaser}>
                <Ionicons color={C.primary} name="lock-closed" size={16} />
                <Text style={styles.proTeaserText}>
                  Pro unlocks custom warm-up formulas and plate rounding.
                </Text>
              </Pressable>
            )}
          </ScrollView>

          <Pressable
            disabled={targetWeight == null || warmUpPreview.length === 0}
            onPress={handleInsert}
            style={({ pressed }) => [
              styles.insertButton,
              pressed ? styles.insertButtonPressed : null,
              targetWeight == null || warmUpPreview.length === 0
                ? styles.insertButtonDisabled
                : null,
            ]}
          >
            <Text style={styles.insertButtonText}>
              {isPro ? "Insert warm-up sets" : "Unlock with Pro"}
            </Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: C.surface,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
  },
  handle: {
    alignSelf: "center",
    width: 44,
    height: 4,
    borderRadius: 999,
    backgroundColor: C.border,
    marginBottom: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 16,
  },
  headerCopy: {
    flex: 1,
    gap: 4,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 2,
    color: C.primary,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 22,
    lineHeight: 26,
    color: C.textPrimary,
  },
  content: {
    gap: 18,
    paddingBottom: 12,
  },
  targetBlock: {
    gap: 8,
  },
  label: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 1.4,
    color: C.textMuted,
  },
  targetInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  targetInput: {
    flex: 1,
    minHeight: 54,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surfaceMuted,
    paddingHorizontal: 16,
    fontFamily: F.condensedBlack,
    fontSize: 32,
    color: C.textPrimary,
  },
  unitLabel: {
    fontFamily: F.bold,
    fontSize: 16,
    color: C.textMuted,
    minWidth: 24,
  },
  hint: {
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
    color: C.textMuted,
  },
  previewBlock: {
    gap: 8,
  },
  previewRow: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surfaceMuted,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  previewLabel: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 1,
    color: C.primary,
  },
  previewValue: {
    fontFamily: F.semiBold,
    fontSize: 18,
    color: C.textPrimary,
  },
  previewMeta: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
  },
  emptyPreview: {
    fontFamily: F.medium,
    fontSize: 14,
    color: C.textMuted,
  },
  formulaBlock: {
    gap: 10,
  },
  formulaToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 42,
  },
  formulaToggleText: {
    fontFamily: F.semiBold,
    fontSize: 15,
    color: C.textPrimary,
  },
  formulaEditor: {
    gap: 10,
  },
  formulaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  formulaField: {
    flex: 1,
    gap: 4,
  },
  formulaFieldLabel: {
    fontFamily: F.medium,
    fontSize: 11,
    color: C.textMuted,
  },
  formulaInput: {
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surfaceMuted,
    paddingHorizontal: 12,
    fontFamily: F.semiBold,
    fontSize: 16,
    color: C.textPrimary,
  },
  formulaRemove: {
    paddingTop: 18,
  },
  formulaActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 4,
  },
  formulaActionBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  formulaActionText: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textSecondary,
  },
  formulaSaveBtn: {
    borderRadius: 999,
    backgroundColor: C.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  formulaSaveText: {
    fontFamily: F.bold,
    fontSize: 13,
    color: "#fff",
  },
  proTeaser: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 14,
    backgroundColor: "rgba(255, 107, 44, 0.1)",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  proTeaserText: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
    color: C.textSecondary,
  },
  insertButton: {
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  insertButtonPressed: {
    opacity: 0.92,
  },
  insertButtonDisabled: {
    opacity: 0.45,
  },
  insertButtonText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: "#fff",
  },
});
